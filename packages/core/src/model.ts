// Abstract filter model (spec 1.1, D05) and operand validation (D08, D18).
import type { Codec } from "@ecson/core";
import { UnQueryError } from "./errors.ts";
import { COLLATION_OPERATORS } from "./collation.ts";
import { likeTokens } from "./like.ts";
import { assertInModel, extensionView } from "./operand.ts";
import { validatePath, type Path } from "./path.ts";
import { invalidDecimal, isOrderable, isPlainObject } from "./values.ts";

export type Operator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "nin"
  | "exists"
  | "like"
  | "all"
  | "size"
  | "elemMatch"
  | "regex"
  | "geoWithin"
  | "geoIntersects"
  | "near";

/**
 * A condition (D05). `path` holds field names and indexes (D36); it is empty only for a condition on
 * the array element itself, inside an `elemMatch` operand (D37). For `elemMatch`, `operand` is a Filter.
 */
export interface Condition {
  readonly type: "condition";
  readonly path: Path;
  readonly op: Operator;
  readonly operand: unknown;
  /**
   * The text collation the condition names (COLLATION_RESOLVE, D61): a named collation of the spec or a native one of
   * a provider. Absent: the field's declared collation, else `exact`.
   */
  readonly collation?: string;
}

export interface Logical {
  readonly type: "and" | "or" | "nor";
  readonly filters: readonly Filter[];
}

export interface Not {
  readonly type: "not";
  readonly filter: Filter;
}

export type Filter = Condition | Logical | Not;

/** OPS_CORE: operators every implementation supports. */
export const CORE_OPERATORS: ReadonlySet<Operator> = new Set<Operator>(["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin", "exists", "like"]);

/** OPS_SETS: optional operator sets, supported in whole or not at all. */
export const OPERATOR_SETS: Readonly<Record<"Array" | "Regex" | "Geospatial", readonly Operator[]>> = Object.freeze({
  Array: Object.freeze(["all", "size", "elemMatch"] as Operator[]),
  Regex: Object.freeze(["regex"] as Operator[]),
  Geospatial: Object.freeze(["geoWithin", "geoIntersects", "near"] as Operator[]),
});

const ALL_OPERATORS: ReadonlySet<string> = new Set<string>([...CORE_OPERATORS, ...Object.values(OPERATOR_SETS).flat()]);

function operandError(code: string, message: string, path: Path): UnQueryError {
  return new UnQueryError(code, "operand", message, path);
}

// ---- GeoJSON (GEO_GEOJSON, D18, RFC 7946) ----

type GeoCheck = (value: unknown) => string | undefined; // returns a problem description, or undefined

function hasOnlyKeys(object: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(object).every((k) => allowed.includes(k));
}

function positionProblem(value: unknown): string | undefined {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3)) return "a position must have 2 or 3 numbers";
  if (!value.every((n) => typeof n === "number" && Number.isFinite(n))) return "position coordinates must be finite numbers";
  const [lon, lat] = value as number[];
  if ((lon as number) < -180 || (lon as number) > 180) return "longitude must be in [-180, 180]";
  if ((lat as number) < -90 || (lat as number) > 90) return "latitude must be in [-90, 90]";
  return undefined;
}

// GEO_GEOJSON_MEMBERS: empty coordinate arrays (allowed by RFC 7946 as "null" geometries) fail.
function listProblem(value: unknown, item: GeoCheck, min: number, what: string): string | undefined {
  if (!Array.isArray(value) || value.length < min) return `${what} needs at least ${min} element(s)`;
  for (const v of value) {
    const problem = item(v);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

const lineProblem: GeoCheck = (v) => listProblem(v, positionProblem, 2, "a LineString");

const ringProblem: GeoCheck = (v) => {
  const problem = listProblem(v, positionProblem, 4, "a linear ring");
  if (problem !== undefined) return problem;
  const ring = v as number[][];
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first.length !== last.length || first.some((n, i) => n !== last[i])) return "a linear ring must be closed";
  return undefined;
};

const polygonProblem: GeoCheck = (v) => listProblem(v, ringProblem, 1, "a Polygon");

const COORDINATE_CHECKS: Readonly<Record<string, GeoCheck>> = {
  Point: positionProblem,
  MultiPoint: (v) => listProblem(v, positionProblem, 1, "a MultiPoint"),
  LineString: lineProblem,
  MultiLineString: (v) => listProblem(v, lineProblem, 1, "a MultiLineString"),
  Polygon: polygonProblem,
  MultiPolygon: (v) => listProblem(v, polygonProblem, 1, "a MultiPolygon"),
};

// GEO_GEOJSON_MEMBERS: `bbox` and foreign members are accepted and ignored (kept in the operand,
// never read); empty coordinates and a GeometryCollection without geometries fail (listProblem).
function geometryProblem(value: unknown, types?: readonly string[]): string | undefined {
  if (!isPlainObject(value)) return "a GeoJSON geometry object is required";
  const type = value.type;
  if (typeof type !== "string") return "a GeoJSON geometry needs a string type";
  if (types !== undefined && !types.includes(type)) return `expected a GeoJSON ${types.join(" or ")}`;
  if (type === "GeometryCollection") return listProblem(value.geometries, (g) => geometryProblem(g), 1, "a GeometryCollection");
  const check = COORDINATE_CHECKS[type];
  if (check === undefined) return `"${type}" is not a GeoJSON geometry type`;
  return check(value.coordinates);
}

function isDistance(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function nearProblem(value: unknown): string | undefined {
  if (!isPlainObject(value)) return "near needs an object { point, maxDistance, minDistance? }";
  if (!hasOnlyKeys(value, ["point", "maxDistance", "minDistance"])) return "near accepts only point, maxDistance and minDistance";
  const problem = geometryProblem(value.point, ["Point"]);
  if (problem !== undefined) return problem;
  if (!isDistance(value.maxDistance)) return "near needs maxDistance, a finite number of meters >= 0";
  if (Object.hasOwn(value, "minDistance") && !isDistance(value.minDistance)) return "minDistance must be a finite number of meters >= 0";
  return undefined;
}

// ---- operand validation (D08) ----

// EQUALITY_DECIMAL, D38: a `$numberDecimal` operand (at any depth of arrays and plain objects) must be
// Decimal128 text, as @ecson/bson reads it (BSON_FORMS), so it can be compared by value.
// NULL_UNDEFINED_IN_OPERAND, S36: an `undefined` inside an array, object, `$set` or `$map` operand fails;
// an element of the list of in/nin is not inside (`in [undefined]` is valid, `in [[undefined]]` is not).
function checkNested(op: Operator, operand: unknown, path: Path): void {
  // Iterative, and each object once: a circular operand fails later, in ECSON (JSON_OPERANDS_ECSON).
  const list = (op === "in" || op === "nin") && Array.isArray(operand);
  const stack: { value: unknown; inside: boolean }[] = [{ value: operand, inside: false }];
  const seen = new Set<unknown>();
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, inside } = item;
    if (value === undefined && inside) {
      throw operandError("NULL_UNDEFINED_IN_OPERAND", "undefined inside an array or object operand makes the filter fail", path);
    }
    const problem = invalidDecimal(value);
    if (problem !== undefined) throw operandError("JSON_OPERANDS_ECSON", `${problem} (BSON_FORMS)`, path);
    if (typeof value !== "object" || value === null || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) for (const child of value) stack.push({ value: child, inside: !(list && value === operand) });
    else if (isPlainObject(value)) for (const child of Object.values(value)) stack.push({ value: child, inside: true });
    else if (value instanceof Set) for (const child of value) stack.push({ value: child, inside: true });
    else if (value instanceof Map) for (const entry of value) for (const child of entry) stack.push({ value: child, inside: true });
  }
}

// GEO_GEOJSON_EMPTY: empty coordinates, or a GeometryCollection without geometries (or with an empty one).
function emptyGeometry(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (value.type === "GeometryCollection") {
    return Array.isArray(value.geometries) && (value.geometries.length === 0 || value.geometries.some(emptyGeometry));
  }
  return Object.hasOwn(COORDINATE_CHECKS, String(value.type)) && Array.isArray(value.coordinates) && value.coordinates.length === 0;
}

function validateOperand(op: Operator, operand: unknown, path: Path): void {
  if (op !== "elemMatch") checkNested(op, operand, path);
  switch (op) {
    case "eq":
    case "ne":
      return; // any value
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      // ORDER_TYPES, D12: only orderable values; null, booleans, arrays, objects fail (also NaN, S29).
      if (!isOrderable(operand)) throw operandError("ORDER_TYPES", `${op} needs an operand of an orderable type`, path);
      return;
    case "in":
    case "nin":
      if (!Array.isArray(operand)) throw operandError("OPS_CORE", `${op} needs an array operand`, path);
      return;
    case "exists":
      if (typeof operand !== "boolean") throw operandError("OPS_CORE", "exists needs a boolean operand", path);
      return;
    case "like":
      if (typeof operand !== "string") throw operandError("OPS_CORE", "like needs a string operand", path);
      // LIKE_ESCAPE: `\` only before `%`, `_` or `\`.
      if (likeTokens(operand) === undefined) throw operandError("LIKE_ESCAPE", "in a like pattern, \\ must be followed by %, _ or \\", path);
      return;
    case "elemMatch":
      if (!isFilterNode(operand)) throw operandError("ELEM_MATCH_OPERAND", "elemMatch needs a filter operand", path);
      return;
    case "all":
      // S09: an empty list is an error.
      if (!Array.isArray(operand) || operand.length === 0) throw operandError("OPS_SETS", "all needs a non-empty array operand", path);
      return;
    case "size":
      if (typeof operand !== "number" || !Number.isInteger(operand) || operand < 0) {
        throw operandError("OPS_SETS", "size needs a non-negative integer operand", path);
      }
      return;
    case "regex":
      if (operand instanceof RegExp) return;
      if (typeof operand !== "string") throw operandError("OPS_SETS", "regex needs a string or RegExp operand", path);
      try {
        new RegExp(operand); // D14: no flags
      } catch {
        throw operandError("OPS_SETS", "regex operand is not a valid ECMAScript regular expression", path);
      }
      return;
    case "geoWithin":
    case "geoIntersects":
    case "near": {
      if (emptyGeometry(op === "near" && isPlainObject(operand) ? operand.point : operand)) {
        throw operandError("GEO_GEOJSON_EMPTY", `${op}: an empty geometry has no point to compare`, path);
      }
      const problem =
        op === "near" ? nearProblem(operand) : geometryProblem(operand, op === "geoWithin" ? ["Polygon", "MultiPolygon"] : undefined);
      if (problem !== undefined) throw operandError("GEO_GEOJSON", `${op}: ${problem}`, path);
      return;
    }
  }
}

const FILTER_TYPES: ReadonlySet<unknown> = new Set(["condition", "and", "or", "nor", "not"]);

function isFilterNode(value: unknown): value is Filter {
  return typeof value === "object" && value !== null && FILTER_TYPES.has((value as { type?: unknown }).type);
}

// ---- builders ----

// `inModel`: also check that the operand is in the core ECSON model (JSON_OPERANDS_IN_MODEL, D35),
// after the path and the operator and before the operator-specific operand rules. `element`: the
// condition is inside an elemMatch operand, so an empty path (the element itself) is allowed (D37).
// `codec` (D47): the operator rules see a value of its extension types (without it, those of the default
// model, D49) as the core value it compares as (a Decimal128 is orderable, a Rel is not), and, with
// `inModel`, the model is the caller's codec's.
function buildCondition(path: Path, op: Operator, operand: unknown, inModel: boolean, element: boolean, codec?: Codec, collation?: string): Condition {
  validatePath(path, element);
  const frozenPath = Object.freeze([...path]);
  if (!ALL_OPERATORS.has(op)) throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `unknown operator "${String(op)}"`, frozenPath);
  if (collation !== undefined) {
    // COLLATION_OPERATORS: a collation names how strings compare, so it goes only with the operators that compare them.
    if (typeof collation !== "string" || collation === "") throw new UnQueryError("COLLATION_OPERATORS", "syntax", "a collation is a non-empty name", frozenPath);
    if (!COLLATION_OPERATORS.has(op)) throw new UnQueryError("COLLATION_OPERATORS", "syntax", `a collation does not apply to ${op}`, frozenPath);
  }
  if (op === "elemMatch") {
    validateOperand(op, operand, frozenPath);
    if (inModel) checkElementFilter(operand as Filter, codec);
  } else {
    if (inModel) assertInModel(operand, frozenPath, codec);
    validateOperand(op, extensionView(codec)(operand), frozenPath);
  }
  return Object.freeze(collation === undefined ? { type: "condition", path: frozenPath, op, operand } : { type: "condition", path: frozenPath, op, operand, collation });
}

// D37: re-validates every node of an elemMatch operand (conditions may have an empty path).
function checkElementFilter(filter: Filter, codec: Codec | undefined): void {
  switch (filter.type) {
    case "condition":
      buildCondition(filter.path, filter.op, filter.operand, true, true, codec, filter.collation);
      return;
    case "not":
      if (!isFilterNode(filter.filter)) throw new TypeError("not needs a filter");
      checkElementFilter(filter.filter, codec);
      return;
    case "and":
    case "or":
    case "nor":
      if (!Array.isArray(filter.filters)) throw new TypeError(`${filter.type} needs an array of filters`);
      for (const f of filter.filters) {
        if (!isFilterNode(f)) throw new TypeError(`${filter.type} needs an array of filters`);
        checkElementFilter(f, codec);
      }
      return;
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

/**
 * Builds a condition, validating the path and the operand (D08). The operand is not yet checked
 * against the ECSON model (a parser's codec may supply extension types): a filter whose operand is
 * outside the model fails when it is evaluated, translated or converted (JSON_OPERANDS_IN_MODEL, D35).
 * For `elemMatch`, the operand is a filter applied to each element (ELEM_MATCH, D37). `ecson` (D47): the
 * codec the operand was decoded with, so a value of its extension types meets the operator rules as the
 * core value it compares as (a Decimal128 operand of `gt` is orderable).
 */
export function condition(path: Path, op: Operator, operand: unknown, ecson?: Codec, collation?: string): Condition {
  return buildCondition(path, op, operand, false, false, ecson, collation);
}

/**
 * Builds a condition for an elemMatch operand (D37): `path` is relative to the array element, and an
 * empty path is the element itself (the value form of ELEM_MATCH). Valid only inside elemMatch.
 * `ecson`: as in `condition` (D47).
 */
export function elementCondition(path: Path, op: Operator, operand: unknown, ecson?: Codec, collation?: string): Condition {
  return buildCondition(path, op, operand, false, true, ecson, collation);
}

/**
 * The conditions of `filter` with the collation `name` (COLLATION_RESOLVE, D61), rebuilt through the builders so the
 * operators are checked (COLLATION_OPERATORS). A condition that already names a collation fails: the two would
 * conflict. The operand of an `elemMatch` is not entered (the operator itself takes no collation, so it fails).
 */
export function withCollation(filter: Filter, name: string, ecson?: Codec): Filter {
  switch (filter.type) {
    case "condition":
      if (filter.collation !== undefined) {
        throw new UnQueryError("COLLATION_OPERATORS", "syntax", `the condition already names the collation "${filter.collation}"`, filter.path);
      }
      return buildCondition(filter.path, filter.op, filter.operand, false, false, ecson, name);
    case "not":
      return not(withCollation(filter.filter, name, ecson));
    case "and":
    case "or":
    case "nor":
      return logical(filter.type, filter.filters.map((f) => withCollation(f, name, ecson)));
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

function logical(type: Logical["type"], filters: readonly Filter[]): Logical {
  if (!Array.isArray(filters)) throw new TypeError(`${type} needs an array of filters`);
  return Object.freeze({ type, filters: Object.freeze([...filters]) });
}

/** Conjunction; `and([])` matches every document (D07). */
export function and(filters: readonly Filter[]): Logical {
  return logical("and", filters);
}

/** Disjunction; `or([])` matches no document. */
export function or(filters: readonly Filter[]): Logical {
  return logical("or", filters);
}

/** Complement of `or` (NULL_NE, D11). */
export function nor(filters: readonly Filter[]): Logical {
  return logical("nor", filters);
}

/** Complement of a filter. */
export function not(filter: Filter): Not {
  return Object.freeze({ type: "not", filter });
}

/** Visits every condition of `filter`, depth first, in order. */
export function forEachCondition(filter: Filter, fn: (c: Condition) => void): void {
  switch (filter.type) {
    case "condition":
      fn(filter);
      return;
    case "not":
      forEachCondition(filter.filter, fn);
      return;
    case "and":
    case "or":
    case "nor":
      for (const f of filter.filters) forEachCondition(f, fn);
      return;
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

/** OPS_UNSUPPORTED_FAIL, D15: fails if any condition (inside elemMatch operands too) uses an operator outside `supported`. */
export function assertSupported(filter: Filter, supported: ReadonlySet<Operator>, implementation: string): void {
  forEachCondition(filter, (c) => {
    if (!supported.has(c.op)) {
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${c.op}" is not supported by ${implementation}`, c.path);
    }
    if (c.op === "elemMatch" && isFilterNode(c.operand)) assertSupported(c.operand, supported, implementation);
  });
}

/**
 * Re-validates a condition that may not come from `condition()` (hand-built objects), including
 * JSON_OPERANDS_IN_MODEL (D35): the evaluator and every translator call it before using the operand.
 * With `ecson` (D47), the operand may hold values of that codec's extension types.
 */
export function checkCondition(c: Condition, ecson?: Codec): void {
  buildCondition(c.path, c.op, c.operand, true, false, ecson, c.collation);
}
