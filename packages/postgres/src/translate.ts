import { assertBuiltinDepth, assertSupported, checkCondition, CORE_OPERATORS, evaluate, forEachCondition, parsePath, UnQueryError } from "@unquery/core";
import type { Condition, Filter, Operator, Path } from "@unquery/core";
import { COLUMN_TYPES, columnPredicate } from "./columns.ts";
import type { FieldMapping } from "./columns.ts";
import { asElement, jsonbPredicate } from "./jsonb.ts";
import { ParamList, qualifiedColumn, quoteIdentifier } from "./sql-builder.ts";

export type { ColumnType, FieldMapping } from "./columns.ts";

export interface PostgresOptions {
  /** Column holding the document as `jsonb` (default "doc"); `null` requires a mapping for every field. */
  documentColumn?: string | null;
  /** Table alias qualifying every column. */
  tableAlias?: string;
  /** Number of the first placeholder (default 1). */
  firstParam?: number;
  /** Fields stored in their own columns; keys are field paths in dot notation. */
  fields?: Readonly<Record<string, FieldMapping>>;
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

// Inside an elemMatch operand (D37), paths are relative to an array element: a jsonb value, or an
// element of an array column (only the empty path reaches it; fields of a scalar are missing).
type Element = { readonly kind: "jsonb"; readonly ref: string } | { readonly kind: "column"; readonly ref: string; readonly mapping: FieldMapping };

interface Context {
  readonly alias: string | undefined;
  readonly documentColumn: string | null;
  readonly fields: ReadonlyMap<string, FieldMapping>;
  readonly params: ParamList;
  readonly element?: Element;
  /** Nesting of elemMatch operands, for distinct element aliases (`m1`, `m2`, ...). */
  readonly depth: number;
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

function buildContext(options: PostgresOptions): Context {
  const { documentColumn = "doc", tableAlias, firstParam = 1, fields = {} } = options;
  if (!Number.isSafeInteger(firstParam) || firstParam < 1) throw new TypeError("firstParam must be a positive integer");
  if (tableAlias !== undefined) quoteIdentifier(tableAlias);
  if (documentColumn !== null) quoteIdentifier(documentColumn);
  const map = new Map<string, FieldMapping>();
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
    if (typeof mapping !== "object" || mapping === null || !COLUMN_TYPES.has(mapping.type)) {
      throw new TypeError(`field "${key}": a mapping needs a column and a known type`);
    }
    if (mapping.array === true && mapping.type === "json") throw new TypeError(`field "${key}": array columns of type json are not supported`);
    quoteIdentifier(mapping.column);
    if (map.has(fieldKey(path))) throw new TypeError(`field "${key}" is mapped twice`);
    map.set(fieldKey(path), mapping);
  }
  return { alias: tableAlias, documentColumn, fields: map, params: new ParamList(firstParam), depth: 0 };
}

// Longest mapped prefix of field names wins: an exact non-json column is a column predicate, and so is
// an index on an array column (its element, PATH_INDEX); a json column is a JSONB base for the rest of
// the path; anything else lives in the document column. Inside an elemMatch operand, the element is
// the base (D37).
type Resolved =
  | { kind: "column"; mapping: FieldMapping; ref: string; index?: number }
  | { kind: "jsonb"; base: string; rest: Path; unwrapFirst: boolean }
  | { kind: "constant" };

function resolve(path: Path, ctx: Context): Resolved {
  const element = ctx.element;
  if (element !== undefined) {
    if (element.kind === "jsonb") return { kind: "jsonb", base: asElement(element.ref), rest: path, unwrapFirst: false };
    return path.length === 0 ? { kind: "column", mapping: element.mapping, ref: element.ref } : { kind: "constant" };
  }
  const names = leadingNames(path);
  for (let length = names.length; length > 0; length--) {
    const mapping = ctx.fields.get(fieldKey(names.slice(0, length)));
    if (mapping === undefined) continue;
    const column = qualifiedColumn(ctx.alias, mapping.column);
    if (mapping.type === "json") return { kind: "jsonb", base: column, rest: path.slice(length), unwrapFirst: true };
    if (length === path.length) return { kind: "column", mapping, ref: column };
    if (typeof path[length] === "number") {
      // PATH_INDEX: an element of an array column; below it (or in a scalar column) values are scalars,
      // so the rest of the path is missing.
      if (mapping.array === true && length === path.length - 1) return { kind: "column", mapping, ref: column, index: path[length] as number };
      return { kind: "constant" };
    }
  }
  if (ctx.documentColumn === null) {
    throw new UnQueryError("SEC_QUOTE_FIELDS", "translation", "the field has no column mapping and the document column is disabled", path);
  }
  return { kind: "jsonb", base: qualifiedColumn(ctx.alias, ctx.documentColumn), rest: path, unwrapFirst: true };
}

function translateCondition(c: Condition, ctx: Context): string {
  const resolved = resolve(c.path, ctx); // also validates the path before any rewrite
  switch (c.op) {
    case "ne":
      return `NOT (${translateCondition({ ...c, op: "eq" }, ctx)})`; // NULL_NE
    case "in":
      return translateOr((c.operand as unknown[]).map((v) => eq(c.path, v)), ctx); // OPS_CORE: or of eq
    case "nin":
      return `NOT (${translateCondition({ ...c, op: "in" }, ctx)})`;
    default:
      break;
  }
  // D37, PATH_INDEX: a path below a scalar is missing, the same for every row (or element).
  if (resolved.kind === "constant") return evaluate({ ...c, path: ["x"] }, {}) ? "TRUE" : "FALSE";
  const alias = `m${ctx.depth + 1}`;
  const inner = (element: Element) => (): string =>
    translate(c.operand as Filter, { ...ctx, element, depth: ctx.depth + 1 });
  if (resolved.kind === "column") {
    let { mapping, ref } = resolved;
    if (resolved.index !== undefined) {
      // PATH_INDEX: PostgreSQL arrays start at 1 and a position past the end gives NULL; the
      // cardinality tells a stored NULL element (null) from a missing one.
      const position = ctx.params.add(resolved.index + 1, "int");
      const present = `COALESCE(cardinality(${ref}) >= ${position}, false)`;
      if (c.op === "exists") return c.operand === true ? present : `NOT ${present}`;
      if (c.op === "eq" && c.operand === undefined) return `NOT ${present}`; // NULL_UNDEFINED_OPERAND: missing
      mapping = { ...mapping, array: false };
      ref = `(${ref})[${position}]`;
    }
    // NULL_UNDEFINED_OPERAND: a column (and an element of an array column) is never missing.
    if (c.op === "eq" && c.operand === undefined) return "FALSE";
    const elementFilter = c.op === "elemMatch" ? inner({ kind: "column", ref: `${alias}.v`, mapping: { ...mapping, array: false } }) : undefined;
    return columnPredicate(c.op, c.operand, mapping, ref, ctx.params, elementFilter, alias);
  }
  const elementFilter = c.op === "elemMatch" ? inner({ kind: "jsonb", ref: `${alias}.v` }) : undefined;
  return jsonbPredicate(c, resolved.base, resolved.rest, ctx.params, resolved.unwrapFirst, elementFilter, alias);
}

const eq = (path: Path, operand: unknown): Condition => ({ type: "condition", path, op: "eq", operand });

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
 * Translates a filter into a PostgreSQL boolean expression with bound parameters (D24, D26).
 * Field paths and operands never reach the text as literals (SEC_BOUND_PARAMETERS,
 * SEC_QUOTE_FIELDS).
 */
export function toPostgresWhere(filter: Filter, options: PostgresOptions = {}): PostgresQuery {
  assertBuiltinDepth(filter); // M2: iterative, before the recursive walks below
  assertSupported(filter, supportedOperators, NAME);
  forEachCondition(filter, checkCondition); // hand-built nodes bypass condition()
  const ctx = buildContext(options);
  const text = translate(filter, ctx);
  return { text, params: ctx.params.params };
}
