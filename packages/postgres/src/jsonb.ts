// JSONB document paths (D10, D11, D12, D26): the document is the ECSON tree of the value, stored
// as jsonb; MISSING is SQL NULL and JSON null is 'null'::jsonb.
import { encode } from "@ecson/core";
import { typeOf, UnQueryError } from "@unquery/core";
import type { Condition, Path } from "@unquery/core";
import type { ParamList } from "./sql-builder.ts";

function noCoercion(message: string, path: Path): UnQueryError {
  return new UnQueryError("NO_COERCION", "translation", message, path);
}

// jsonb (and text) cannot hold U+0000 or a lone surrogate.
function checkText(text: string, path: Path): string {
  if (text.includes("\u0000") || !text.isWellFormed()) throw noCoercion("a string with U+0000 or a lone surrogate cannot be stored in PostgreSQL jsonb", path);
  return text;
}

// D26: only JSON values (plus the numbers ECSON types as {"$number": ...}) can be compared with
// the stored tree. A typed ECSON value (Date, bigint, Temporal, Set, ...) has several stored forms
// or none, so it needs a typed column.
function checkJson(value: unknown, path: Path): void {
  const type = typeOf(value);
  switch (type) {
    case "null":
    case "boolean":
    case "number":
      return;
    case "string":
      checkText(value as string, path);
      return;
    case "array":
      for (const item of value as unknown[]) checkJson(item, path);
      return;
    case "object":
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        checkText(key, path);
        checkJson(item, path);
      }
      return;
    default:
      throw noCoercion(`a ${type} operand has no unique ECSON form in jsonb; map the field to a typed column (D26)`, path);
  }
}

/** The ECSON tree of an operand (keys starting with "$" escaped, typed numbers as {"$number": ...}). */
function ecsonTree(value: unknown, path: Path): unknown {
  checkJson(value, path);
  return encode(value);
}

const SYMBOLS: Readonly<Record<string, string>> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

type Bind = (value: unknown, cast: string) => string;

/**
 * REGEX_DIALECT, REGEX_PROVIDER_PASSTHROUGH, D39: the regex operator and the bound pattern, unchanged
 * (POSIX ARE dialect). `i` is `~*`; d and g do not change whether a string matches (REGEX_FLAGS); y
 * (anchored at the start), m, s, u and v have no form without changing the pattern, so they fail
 * (REGEX_UNSUPPORTED_FAIL).
 */
export function regexMatch(operand: unknown, path: Path): { operator: string; pattern: string } {
  const pattern = operand instanceof RegExp ? operand.source : (operand as string);
  const flags = operand instanceof RegExp ? operand.flags.replace(/[dg]/g, "") : "";
  if (flags !== "" && flags !== "i") {
    throw new UnQueryError("REGEX_UNSUPPORTED_FAIL", "translation", `the regex flags "${flags}" have no PostgreSQL form (only i, as ~*)`, path);
  }
  return { operator: flags === "i" ? "~*" : "~", pattern: checkText(pattern, path) };
}

/** LIKE_ESCAPE: `\` as the escape character, written so it does not depend on standard_conforming_strings. */
export const LIKE_ESCAPE = "ESCAPE E'\\\\'";

// One placeholder per distinct value within a predicate (each test runs on c.v and on a.v).
function binder(params: ParamList): Bind {
  const seen = new Map<string, string>();
  return (value, cast) => {
    const key = `${cast}\u0000${String(value)}`;
    let placeholder = seen.get(key);
    if (placeholder === undefined) {
      placeholder = params.add(value, cast);
      seen.set(key, placeholder);
    }
    return placeholder;
  };
}

type SpecialNumber = "-0" | "NaN" | "Infinity" | "-Infinity";

// D26: ECSON stores -0, NaN and the infinities as {"$number": text}; a plain key "$number" is
// escaped to "$$number", so a one-key object with that key is always a typed number.
const special = (text: SpecialNumber): string => JSON.stringify({ $number: text });

function isSpecial(tree: unknown, text: SpecialNumber): boolean {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) return false;
  const keys = Object.keys(tree);
  return keys.length === 1 && keys[0] === "$number" && (tree as Record<string, unknown>).$number === text;
}

// 0 and -0 are equal for the evaluator (SameValueZero, S04) but have two stored forms.
const isZero = (tree: unknown): boolean => tree === 0 || isSpecial(tree, "-0");

const isNumberTree = (tree: unknown): boolean =>
  typeof tree === "object" && tree !== null && !Array.isArray(tree) && Object.keys(tree).length === 1 && Object.hasOwn(tree, "$number");

// Whether jsonb equality differs from the evaluator's for `tree`: a zero inside (two stored forms), a
// null element (a stored {"$undefined": true} element is null, NULL_UNDEFINED_ELEMENT) or a plain
// object (a stored {"$undefined": true} member is missing, NULL_UNDEFINED).
function needsWalk(tree: unknown, element = false): boolean {
  if (isZero(tree) || (element && tree === null)) return true;
  if (Array.isArray(tree)) return tree.some((item) => needsWalk(item, true));
  return typeof tree === "object" && tree !== null && !isNumberTree(tree);
}

// D12, D26: `x` equals the ECSON tree `tree` as the evaluator compares values. jsonb equality is
// numeric for numbers, ordered for arrays, key-order independent for objects and exact for the
// {"$number": ...} objects (NaN equals only NaN), so it is enough unless `needsWalk`; then the tree
// is compared structurally: a zero matches either stored form, a null element also matches a stored
// undefined, and an object ignores members holding undefined. A missing key or index gives NULL,
// which only appears inside an EXISTS (never in the result). `element`: `x` is an array element.
function treeEquals(x: string, tree: unknown, bind: Bind, element = false): string {
  if (!needsWalk(tree, element)) return `${x} = ${bind(JSON.stringify(tree), "jsonb")}`;
  if (isZero(tree)) return `(${x} = ${bind("0", "jsonb")} OR ${x} = ${bind(special("-0"), "jsonb")})`;
  if (tree === null) return `(${x} = 'null'::jsonb OR ${x} = ${UNDEFINED})`;
  if (Array.isArray(tree)) {
    const items = tree.map((item, i) => treeEquals(`(${x} -> ${bind(i, "int")})`, item, bind, true));
    return `(${[`jsonb_array_length(CASE WHEN jsonb_typeof(${x}) = 'array' THEN ${x} END) = ${bind(tree.length, "int")}`, ...items].join(" AND ")})`;
  }
  const entries = Object.entries(tree as Record<string, unknown>);
  const items = entries.map(([key, item]) => treeEquals(`(${x} -> ${bind(key, "text")})`, item, bind));
  const count = `(SELECT count(*) FROM jsonb_each(CASE WHEN jsonb_typeof(${x}) = 'object' THEN ${x} END) AS m(k, v) WHERE m.v <> ${UNDEFINED})`;
  return `(${[`jsonb_typeof(${x}) = 'object'`, `${count} = ${bind(entries.length, "bigint")}`, ...items].join(" AND ")})`;
}

// D12, D26: `x` against a number operand in the evaluator's order: finite numbers by jsonb, a
// stored -0 as 0, Infinity above and -Infinity below every finite number, a stored NaN never.
// The caller handles the empty ranges (gt Infinity, lt -Infinity).
function numberRange(op: string, operand: number, bind: Bind): (x: string) => string {
  const symbol = SYMBOLS[op] as string;
  const up = op === "gt" || op === "gte";
  const strict = op === "gt" || op === "lt";
  if (Number.isFinite(operand)) {
    const value = bind(JSON.stringify(operand), "jsonb"); // -0 is written as 0
    const negZero = bind(special("-0"), "jsonb");
    const beyond = bind(special(up ? "Infinity" : "-Infinity"), "jsonb");
    return (x) => `((jsonb_typeof(${x}) = 'number' AND ${x} ${symbol} ${value}) OR (${x} = ${negZero} AND '0'::jsonb ${symbol} ${value}) OR ${x} = ${beyond})`;
  }
  const itself = operand > 0 ? "Infinity" : "-Infinity";
  if (up === operand > 0) {
    // The range points past the operand: only the operand itself (gte Infinity, lte -Infinity).
    const same = bind(special(itself), "jsonb");
    return (x) => `${x} = ${same}`;
  }
  const negZero = bind(special("-0"), "jsonb");
  const opposite = bind(special(operand > 0 ? "-Infinity" : "Infinity"), "jsonb");
  const same = strict ? undefined : bind(special(itself), "jsonb");
  return (x) => `(jsonb_typeof(${x}) = 'number' OR ${x} = ${negZero} OR ${x} = ${opposite}${same === undefined ? "" : ` OR ${x} = ${same}`})`;
}

const elements = (v: string): string => `jsonb_array_elements(CASE WHEN jsonb_typeof(${v}) = 'array' THEN ${v} END)`;

/** NULL_UNDEFINED: the ECSON tree of `undefined`; a member or element holding it is missing (SQL NULL). */
export const UNDEFINED = `'{"$undefined": true}'::jsonb`;

/** NULL_UNDEFINED: `v`, or SQL NULL (missing) when it holds `undefined`. */
export const present = (v: string): string => `NULLIF(${v}, ${UNDEFINED})`;

/** NULL_UNDEFINED_ELEMENT: the array element `v`, or JSON null when it holds `undefined`. */
export const asElement = (v: string): string => `(CASE WHEN ${v} = ${UNDEFINED} THEN 'null'::jsonb ELSE ${v} END)`;

// D10, D36: candidate values as a subquery of one jsonb column `v`, one LATERAL level per element of
// `rest`. A name unwraps one level of array (PATH_ARRAYS) unless it follows an index or is the first
// element and `unwrapFirst` is false (an elemMatch element, D37); an index selects an element of an
// array (PATH_INDEX). Non-object values, absent keys and positions are NULL (MISSING); the last
// element is not unwrapped. Keys and indexes are bound parameters (SEC_BOUND_PARAMETERS).
function candidates(base: string, rest: Path, params: ParamList, unwrapFirst: boolean): string {
  let level = `(SELECT ${base} AS v)`;
  let unwrap = unwrapFirst;
  for (const element of rest) {
    if (typeof element === "number") {
      const index = params.add(element, "int");
      level = `(SELECT ${asElement(`(CASE WHEN jsonb_typeof(p.v) = 'array' THEN p.v -> ${index} END)`)} AS v FROM ${level} AS p(v))`;
      unwrap = false;
      continue;
    }
    const key = params.add(element, "text");
    const member = (v: string): string => present(`CASE WHEN jsonb_typeof(${v}) = 'object' THEN ${v} -> ${key} END`);
    level = unwrap
      ? `(SELECT x.v FROM ${level} AS p(v) CROSS JOIN LATERAL (` +
        `SELECT ${member("p.v")} WHERE jsonb_typeof(p.v) IS DISTINCT FROM 'array' ` +
        `UNION ALL SELECT ${member("e.v")} ` +
        `FROM ${elements("p.v")} AS e(v)) AS x(v))`
      : `(SELECT ${member("p.v")} AS v FROM ${level} AS p(v))`;
    unwrap = true;
  }
  return level;
}

// D11, PATH_ARRAY_VALUE: the candidate matches as a whole or, for an array, by one element (one level).
function elementWise(test: (x: string) => string): string {
  return `(${test("c.v")} OR EXISTS (SELECT 1 FROM ${elements("c.v")} AS a(v) WHERE ${test("a.v")}))`;
}

/** Translates an elemMatch operand for one array element (D37), given the alias of the element. */
export type ElementFilter = (alias: string) => string;

/**
 * Predicate of one condition on a JSONB path (D26): `base` is the jsonb expression and `rest` the
 * segments below it. Handles eq, ranges, like, exists, all and size (ne, in and nin are rewritten
 * by the caller). The result is always TRUE or FALSE, never NULL.
 */
export function jsonbPredicate(
  c: Condition,
  base: string,
  rest: Path,
  params: ParamList,
  unwrapFirst: boolean,
  elementFilter: ElementFilter | undefined,
  alias: string,
): string {
  const { op, operand, path } = c;
  // Operands are checked before any parameter is registered.
  if ((op === "eq" && operand !== undefined) || op === "all" || Object.hasOwn(SYMBOLS, op)) checkJson(operand, path);
  if (op === "like") checkText(operand as string, path);
  if (Object.hasOwn(SYMBOLS, op) && typeof operand !== "number" && typeof operand !== "string") return "FALSE"; // NULL_RANGE, NO_COERCION
  if ((op === "gt" && operand === Infinity) || (op === "lt" && operand === -Infinity)) return "FALSE"; // D12: nothing lies beyond
  const bind = binder(params);
  const cands = candidates(base, rest, params, unwrapFirst);
  const some = (where: string): string => `EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE ${where})`;
  switch (op) {
    case "exists": {
      const present = some("c.v IS NOT NULL"); // NULL_EXISTS: JSON null is present
      return operand === true ? present : `NOT (${present})`;
    }
    case "eq": {
      if (operand === null) {
        // NULL_EQ, PATH_ARRAY_EMPTY, D11: no candidate (empty array), a MISSING candidate, null, or an
        // array holding null or undefined (NULL_UNDEFINED).
        return `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${some(`c.v IS NULL OR ${elementWise((x) => `(${x} = 'null'::jsonb OR ${x} = ${UNDEFINED})`)}`)})`;
      }
      if (operand === undefined) {
        // NULL_UNDEFINED_OPERAND, S35: like eq null without the null values (a stored undefined member
        // is already SQL NULL, and an undefined element is null).
        return `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${some("c.v IS NULL")})`;
      }
      const tree = ecsonTree(operand, path);
      return some(elementWise((x) => treeEquals(x, tree, bind)));
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      // D12: only values of the operand's type compare; strings in code point order (UTF-8 bytes, S05).
      if (typeof operand === "number") return some(elementWise(numberRange(op, operand, bind)));
      const symbol = SYMBOLS[op] as string;
      const value = params.add(operand, "text");
      return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') COLLATE "C" ${symbol} ${value})`));
    }
    case "like": {
      // D13, LIKE_ESCAPE: the model only admits `\%`, `\_` and `\\`, which PostgreSQL reads the same
      // with `\` as the escape character; case-sensitive, whole string.
      const pattern = params.add(operand, "text");
      return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') COLLATE "C" LIKE ${pattern} ${LIKE_ESCAPE})`));
    }
    case "regex": {
      const { operator, pattern } = regexMatch(operand, path);
      const value = params.add(pattern, "text");
      return some(elementWise((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') ${operator} ${value})`));
    }
    case "elemMatch":
      // ELEM_MATCH, ARRAY_SET_ARRAYS_ONLY, D37: an array candidate with an element that matches the operand.
      return some(`EXISTS (SELECT 1 FROM ${elements("c.v")} AS ${alias}(v) WHERE ${(elementFilter as ElementFilter)(alias)})`);
    case "all": {
      // ARRAY_SET_ARRAYS_ONLY: only an array candidate, by its own elements.
      const parts = (operand as unknown[]).map((w) => `EXISTS (SELECT 1 FROM ${elements("c.v")} AS a(v) WHERE ${treeEquals("a.v", ecsonTree(w, path), bind, true)})`);
      return some([`jsonb_typeof(c.v) = 'array'`, ...parts].join(" AND "));
    }
    case "size":
      // ARRAY_SET_ARRAYS_ONLY: the length of the candidate array itself.
      return some(`jsonb_array_length(CASE WHEN jsonb_typeof(c.v) = 'array' THEN c.v END) = ${params.add(operand, "bigint")}`);
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${op}" is not supported on JSONB paths`, path);
  }
}
