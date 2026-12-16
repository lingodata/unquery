import { assertBuiltinDepth, assertRegexComplexity, assertSupported, checkCondition, COLLATION_OPERATORS, CORE_OPERATORS, evaluate, forEachCondition, parsePath, UnQueryError } from "@unquery/core";
import type { Condition, Filter, Operator, Path } from "@unquery/core";
import { createCodec, type Codec } from "@ecson/core";
import { textKey } from "./collation.ts";
import { COLUMN_TYPES, columnPredicate } from "./columns.ts";
import type { FieldMapping } from "./columns.ts";
import { jsonPredicate } from "./json.ts";
import { codecView, escapeDollar, type JsonEncoding, type NativeValue } from "./operands.ts";
import { columnExpression, ParamList, quoteIdentifier } from "./sql-builder.ts";

export type { ColumnType, FieldMapping } from "./columns.ts";

export interface PostgresOptions {
  /** Fields stored in their own columns; keys are field paths in dot notation (D55). */
  fields?: Readonly<Record<string, FieldMapping>>;
  /**
   * A path no mapping covers (D55): `"fail"` (default) fails with PROVIDER_EXACT_OR_FAIL; `"missing"` reads the
   * field as missing in every row, so the condition becomes TRUE or FALSE at translation time.
   */
  unmapped?: "missing" | "fail";
  /** Table alias qualifying every column. */
  tableAlias?: string;
  /** Number of the first placeholder (default 1). */
  firstParam?: number;
  /**
   * Codec the filter's operands were decoded with, usually the one given to the parser and to the evaluator
   * (`ParseOptions.ecson`, `MatchOptions.ecson`, D47). Without it, the default `@ecson/core` codec (D49).
   */
  ecson?: Codec;
  /** Stored form of typed values inside `json` columns (D55); see {@link NativeValue}. */
  nativeValue?: NativeValue;
  /**
   * Stored name of a member inside `json` columns (D55), applied to path segments and to the member names of
   * operands. Default: ECSON's escape, one more `$` before a name that starts with `$`.
   */
  escapeName?: (name: string) => string;
  /**
   * COLLATION_RESOLVE (D62): the declared collation of the field at `path` (the CRUD Schema's `collation`), for the
   * conditions that name none; `undefined` means `exact`. Not asked inside an `elemMatch` operand (relative paths).
   */
  collation?: (path: Path) => string | undefined;
  /**
   * D65: the largest complexity of a `regex` operand (`regexComplexity` of `@unquery/core`); default
   * `DEFAULT_MAX_REGEX_COMPLEXITY` (2), `Infinity` turns the check off. Above it, `SEC_LIMITS_FAIL`.
   */
  maxRegexComplexity?: number;
}

export interface PostgresQuery {
  /** Boolean SQL expression for a WHERE clause (without the word WHERE). */
  text: string;
  /** Bound parameters, in the order of the placeholders. */
  params: unknown[];
}

/** D23: core operators plus the Array and Regex sets; Geospatial unsupported (D24). */
export const supportedOperators: ReadonlySet<Operator> = new Set<Operator>([...CORE_OPERATORS, "all", "size", "elemMatch", "regex"]);

const NAME = "the PostgreSQL translator";

// The default model (D49), as in the evaluator.
const defaultCodec: Codec = createCodec();

// Inside an elemMatch operand (D37), paths are relative to an array element: a jsonb value, or an element of an
// array column (only the empty path reaches it; fields of a scalar are missing).
type Element = { readonly kind: "json"; readonly ref: string } | { readonly kind: "column"; readonly ref: string; readonly mapping: FieldMapping };

interface Context {
  readonly alias: string | undefined;
  readonly fields: ReadonlyMap<string, FieldMapping>;
  /** Field paths that lie strictly above a mapping (`_meta` when `_meta.version` is mapped). */
  readonly above: ReadonlySet<string>;
  readonly unmapped: "missing" | "fail";
  readonly params: ParamList;
  readonly encoding: JsonEncoding;
  readonly element?: Element;
  /** Nesting of elemMatch operands, for distinct element aliases (`m1`, `m2`, ...). */
  readonly depth: number;
  readonly collationOf: ((path: Path) => string | undefined) | undefined;
}

const KEY_SEPARATOR = "\u0000"; // path segments never contain control characters

function fieldKey(path: readonly string[]): string {
  return path.join(KEY_SEPARATOR);
}

// The field names before the first index.
function leadingNames(path: Path): string[] {
  const names: string[] = [];
  for (const element of path) {
    if (typeof element !== "string") break;
    names.push(element);
  }
  return names;
}

function checkMapping(key: string, mapping: FieldMapping): void {
  if (typeof mapping !== "object" || mapping === null || !COLUMN_TYPES.has(mapping.type)) {
    throw new TypeError(`field "${key}": a mapping needs a column and a known type`);
  }
  if (mapping.array === true && mapping.type === "json") throw new TypeError(`field "${key}": array columns of type json are not supported`);
  if (mapping.nullAs !== undefined && mapping.nullAs !== "missing" && mapping.nullAs !== "null") {
    throw new TypeError(`field "${key}": nullAs is "missing" or "null"`);
  }
  if (mapping.sqlType !== undefined && !(mapping.sqlType === "uuid" && mapping.type === "string")) {
    throw new TypeError(`field "${key}": sqlType "uuid" is the only one, for string columns`);
  }
  columnExpression(undefined, mapping.column); // SEC_QUOTE_FIELDS: every name can be quoted
}

function buildContext(options: PostgresOptions): Context {
  if (Object.hasOwn(options, "documentColumn")) {
    throw new TypeError("documentColumn was removed in @unquery/postgres 0.2.0 (D55): map each field, with json columns for subtrees");
  }
  const { tableAlias, firstParam = 1, fields = {}, unmapped = "fail", ecson, nativeValue, escapeName = escapeDollar, collation } = options;
  if (collation !== undefined && typeof collation !== "function") throw new TypeError("collation must be a function");
  if (!Number.isSafeInteger(firstParam) || firstParam < 1) throw new TypeError("firstParam must be a positive integer");
  if (unmapped !== "missing" && unmapped !== "fail") throw new TypeError('unmapped is "missing" or "fail"');
  if (nativeValue !== undefined && typeof nativeValue !== "function") throw new TypeError("nativeValue must be a function");
  if (typeof escapeName !== "function") throw new TypeError("escapeName must be a function");
  if (tableAlias !== undefined) quoteIdentifier(tableAlias);
  const map = new Map<string, FieldMapping>();
  const above = new Set<string>();
  for (const [key, mapping] of Object.entries(fields)) {
    let parsed: Path;
    try {
      parsed = parsePath(key);
    } catch (error) {
      if (error instanceof UnQueryError) throw new UnQueryError("SEC_QUOTE_FIELDS", "translation", `invalid field path "${key}" in the field map: ${error.message}`);
      throw error;
    }
    if (parsed.some((element) => typeof element === "number")) throw new TypeError(`field "${key}": a mapped field is named by field names, without indexes`);
    const path = parsed as string[];
    checkMapping(key, mapping);
    if (map.has(fieldKey(path))) throw new TypeError(`field "${key}" is mapped twice`);
    map.set(fieldKey(path), mapping);
    for (let length = 1; length < path.length; length++) above.add(fieldKey(path.slice(0, length)));
  }
  return {
    alias: tableAlias,
    fields: map,
    above,
    unmapped,
    params: new ParamList(firstParam),
    encoding: { codec: ecson ?? defaultCodec, view: codecView(ecson), native: nativeValue, escapeName },
    depth: 0,
    collationOf: collation,
  };
}


// Longest mapped prefix of field names wins (D55): an exact non-json column is a column predicate, and so is an
// index on an array column (its element, PATH_INDEX); a json column is the jsonb base of the rest of the path.
// Inside an elemMatch operand, the element is the base (D37).
type Resolved =
  | { kind: "column"; mapping: FieldMapping; ref: string; index?: number }
  | { kind: "json"; base: string; rest: Path; unwrapFirst: boolean }
  | { kind: "constant" };

function exactOrFail(message: string, path: Path): UnQueryError {
  return new UnQueryError("PROVIDER_EXACT_OR_FAIL", "translation", message, path);
}

function resolve(path: Path, ctx: Context): Resolved {
  const element = ctx.element;
  if (element !== undefined) {
    if (element.kind === "json") return { kind: "json", base: element.ref, rest: path, unwrapFirst: false };
    return path.length === 0 ? { kind: "column", mapping: element.mapping, ref: element.ref } : { kind: "constant" };
  }
  const names = leadingNames(path);
  // The value at the path holds a separately mapped field: no single column gives it (D55).
  if (ctx.above.has(fieldKey(names))) throw exactOrFail("the path lies above a mapped field, so no single column holds its value", path);
  for (let length = names.length; length > 0; length--) {
    const mapping = ctx.fields.get(fieldKey(names.slice(0, length)));
    if (mapping === undefined) continue;
    const column = columnExpression(ctx.alias, mapping.column);
    if (mapping.type === "json") {
      // D55: SQL NULL is a missing field with nullAs "missing", the value null otherwise.
      const base = mapping.nullAs === "missing" ? column : `COALESCE(${column}, 'null'::jsonb)`;
      return { kind: "json", base, rest: path.slice(length), unwrapFirst: true };
    }
    if (length === path.length) return { kind: "column", mapping, ref: column };
    if (typeof path[length] === "number") {
      // PATH_INDEX: an element of an array column; below it (or in a scalar column) values are scalars, so the
      // rest of the path is missing.
      if (mapping.array === true && length === path.length - 1) return { kind: "column", mapping, ref: column, index: path[length] as number };
      return { kind: "constant" };
    }
    return { kind: "constant" }; // PATH_ARRAY_NESTED: a field below a scalar (or a scalar element) is missing
  }
  if (ctx.unmapped === "missing") return { kind: "constant" };
  throw exactOrFail('the field has no column mapping (set unmapped: "missing" to read it as missing)', path);
}

function translateCondition(c: Condition, ctx: Context): string {
  const resolved = resolve(c.path, ctx); // also validates the path before any rewrite
  switch (c.op) {
    case "ne":
      return `NOT (${translateCondition({ ...c, op: "eq" }, ctx)})`; // NULL_NE, PATH_ARRAY_COMPLEMENTS
    case "in":
      return translateOr((c.operand as unknown[]).map((v) => eq(c.path, v, c.collation)), ctx); // OPS_CORE: or of eq
    case "nin":
      return `NOT (${translateCondition({ ...c, op: "in" }, ctx)})`;
    default:
      break;
  }
  // D37, PATH_INDEX, D55: a path below a scalar, or unmapped, is missing, the same for every row (or element).
  if (resolved.kind === "constant") {
    const { collation: _collation, ...plain } = c; // no text to collate: a missing field matches whatever the collation
    return evaluate({ ...plain, path: ["x"] }, {}, { ecson: ctx.encoding.codec }) ? "TRUE" : "FALSE";
  }
  // COLLATION_RESOLVE, D62: the condition's collation, else the field's declared one, else exact; an operator that
  // compares no strings (exists, size, elemMatch, all, regex) takes none.
  const declared = ctx.element === undefined && COLLATION_OPERATORS.has(c.op) ? ctx.collationOf?.(c.path) : undefined;
  const text = textKey(c.collation ?? declared, c.path, ctx.params);
  const alias = `m${ctx.depth + 1}`;
  const inner = (element: Element) => (): string => translate(c.operand as Filter, { ...ctx, element, depth: ctx.depth + 1 });
  if (resolved.kind === "column") {
    let { mapping, ref } = resolved;
    const columnCtx = { params: ctx.params, view: ctx.encoding.view, path: c.path, text };
    if (resolved.index !== undefined) {
      // PATH_INDEX: PostgreSQL arrays start at 1 and a position past the end gives NULL; the cardinality tells
      // a stored NULL element (null) from a missing one, and is NULL for a NULL column (missing either way).
      mapping = { ...mapping, array: false, nullAs: "null" };
      if (c.op !== "exists" && !(c.op === "eq" && c.operand === undefined)) {
        // A condition that never reads the element (an operand of another type) binds no position: every
        // placeholder must appear in the text.
        const probe = columnPredicate(c.op, c.operand, mapping, ELEMENT_PROBE, { ...columnCtx, params: new ParamList(1) });
        if (!probe.includes(ELEMENT_PROBE)) return probe;
      }
      const position = ctx.params.add(resolved.index + 1, "int");
      const present = `COALESCE(cardinality(${ref}) >= ${position}, false)`;
      if (c.op === "exists") return c.operand === true ? present : `NOT ${present}`;
      if (c.op === "eq" && c.operand === undefined) return `NOT ${present}`; // NULL_UNDEFINED_OPERAND: missing
      ref = `(${ref})[${position}]`;
    }
    // An element of an array column is a value (a NULL element is null, never missing).
    const elementMapping: FieldMapping = { ...mapping, array: false, nullAs: "null" };
    const elementFilter = c.op === "elemMatch" ? inner({ kind: "column", ref: `${alias}.v`, mapping: elementMapping }) : undefined;
    return columnPredicate(c.op, c.operand, mapping, ref, columnCtx, elementFilter, alias);
  }
  const elementFilter = c.op === "elemMatch" ? inner({ kind: "json", ref: `${alias}.v` }) : undefined;
  return jsonPredicate(c, resolved.base, resolved.rest, { params: ctx.params, encoding: ctx.encoding, text }, resolved.unwrapFirst, elementFilter, alias);
}

// Stands for an array element while probing whether a condition reads it (never valid SQL, never emitted).
const ELEMENT_PROBE = "\u0000element\u0000";

const eq = (path: Path, operand: unknown, collation: string | undefined): Condition => (collation === undefined ? { type: "condition", path, op: "eq", operand } : { type: "condition", path, op: "eq", operand, collation });

function translateOr(filters: readonly Filter[], ctx: Context): string {
  if (filters.length === 0) return "FALSE";
  const parts = filters.map((f) => translate(f, ctx));
  return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" OR ")})`;
}

// Every expression is two-valued (TRUE or FALSE), so negation is a plain NOT (D26).
function translate(filter: Filter, ctx: Context): string {
  switch (filter.type) {
    case "condition":
      return translateCondition(filter, ctx);
    case "not":
      return `NOT (${translate(filter.filter, ctx)})`;
    case "and": {
      if (filter.filters.length === 0) return "TRUE";
      const parts = filter.filters.map((f) => translate(f, ctx));
      return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" AND ")})`;
    }
    case "or":
      return translateOr(filter.filters, ctx);
    case "nor":
      return filter.filters.length === 0 ? "TRUE" : `NOT (${translateOr(filter.filters, ctx)})`;
    default:
      throw new TypeError(`unknown filter node type "${String((filter as { type?: unknown }).type)}"`);
  }
}

/**
 * Translates a filter into a PostgreSQL boolean expression with bound parameters (D24, D26, D55, D56). Field
 * paths and operands never reach the text as literals (SEC_BOUND_PARAMETERS, SEC_QUOTE_FIELDS). Each mapped
 * column holds one model type, so the result selects exactly the rows the evaluator matches (D56); what has
 * no exact form fails with PROVIDER_EXACT_OR_FAIL, decided by the filter and the options only.
 */
export function toPostgresWhere(filter: Filter, options: PostgresOptions = {}): PostgresQuery {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, supportedOperators, NAME);
  assertRegexComplexity(filter, options.maxRegexComplexity); // D65: before the pattern reaches the database
  forEachCondition(filter, (c) => checkCondition(c, options.ecson)); // hand-built nodes bypass condition()
  const ctx = buildContext(options);
  const text = translate(filter, ctx);
  return { text, params: ctx.params.params };
}
