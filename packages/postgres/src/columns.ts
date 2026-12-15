// Typed columns (D26, D55, D56): each column holds exactly one model type, so a comparison whose operand
// has another type matches nothing, and the operand is bound with the column type's own cast.
import { OpaqueTemporal } from "@ecson/core";
import { parseDecimal, typeOf, UnQueryError } from "@unquery/core";
import type { Operator, Path } from "@unquery/core";
import type { TextKey } from "./collation.ts";
import { LIKE_ESCAPE, numberText, regexMatch, storable, storableBound, type View } from "./operands.ts";
import type { ParamList } from "./sql-builder.ts";

/** Storage type of a mapped column (D26, D55): the model type every value of the column has. */
export type ColumnType =
  | "string"
  | "number"
  | "bigint"
  | "decimal"
  | "boolean"
  | "bytes"
  | "date"
  | "instant"
  | "plaindate"
  | "plaindatetime"
  | "plaintime"
  | "json";

/**
 * A field stored in its own column (D26, D55).
 * - `column`: the column name, or a composite field expression as a list of names (`["_meta", "version"]`
 *   is `("_meta")."version"`).
 * - `array`: a PostgreSQL array of `type` (one dimension; a `NULL` element is a `null` element).
 * - `nullAs`: what SQL `NULL` in the column means: `"null"` (default) the value `null`, so the field always
 *   exists; `"missing"` a missing field (for `json` columns JSON `null` is then the value `null`).
 */
export interface FieldMapping {
  column: string | readonly string[];
  type: ColumnType;
  array?: boolean;
  nullAs?: "missing" | "null";
  /**
   * The column's SQL type when it is not the type's own (D55): `"uuid"` for a `string` column of type `uuid`
   * (or `uuid[]`), which PostgreSQL cannot collate; values compare as their text (`col::text`), the canonical
   * lowercase form PostgreSQL writes, so the caller stores only strings in that form.
   */
  sqlType?: "uuid";
}

export const COLUMN_TYPES: ReadonlySet<string> = new Set<ColumnType>([
  "string",
  "number",
  "bigint",
  "decimal",
  "boolean",
  "bytes",
  "date",
  "instant",
  "plaindate",
  "plaindatetime",
  "plaintime",
  "json",
]);

type ScalarType = Exclude<ColumnType, "json">;

// D56: SQL type of each column type; a bound operand gets this cast (`bytes` binds hex text, see bind()).
const SQL_TYPES: Readonly<Record<ScalarType, string>> = {
  string: "text",
  number: "float8",
  bigint: "int8",
  decimal: "numeric",
  boolean: "boolean",
  bytes: "bytea",
  date: "timestamptz",
  instant: "timestamptz",
  plaindate: "date",
  plaindatetime: "timestamp",
  plaintime: "time",
};

const SYMBOLS: Readonly<Record<string, string>> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

/**
 * An operand against the values a column can hold (D56):
 * - `none`: no stored value equals it and it has no order with them (another type, an invalid date, bytes
 *   of another class, a Temporal value with a calendar annotation);
 * - `value`: bound as is;
 * - `beyond`: a value of the column's type that the column cannot hold. With side `above` and bound `b`,
 *   every stored `x` has `x > v` exactly when `x > b` and `x < v` exactly when `x <= b`; with side `below`,
 *   `x > v` exactly when `x >= b` and `x < v` exactly when `x < b`. Without a bound, `v` lies above (below)
 *   every value the column can hold.
 */
type Operand =
  | { readonly kind: "none" }
  | { readonly kind: "value"; readonly value: unknown }
  | { readonly kind: "beyond"; readonly side: "above" | "below"; readonly bound?: unknown };

const NONE: Operand = { kind: "none" };

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

// PostgreSQL's lowest date, timestamp and timestamptz: 4714-11-24 BC (proleptic Gregorian, year -4713) at
// midnight UTC; the highest (5874897 AD for date, 294276 AD for the others) lie past every JavaScript Date and
// Temporal value (year 275760).
const PG_MIN = { year: -4713, month: 11, day: 24 };
const PG_MIN_MS = Date.UTC(-4713, 10, 24);

// EQUALITY_DECIMAL, D38: numeric reads Decimal128 text by value; written from the parsed value so the text is
// always PostgreSQL's (`NaN`, `Infinity`, `-Infinity`, digits with an exponent).
function decimalText(text: string): string {
  const d = parseDecimal(text);
  if (d === undefined) throw new TypeError("a decimal operand without Decimal128 text"); // the model rejects it first
  if (d.kind === "nan") return "NaN";
  if (d.kind === "infinity") return d.negative ? "-Infinity" : "Infinity";
  return `${d.negative ? "-" : ""}${d.digits === "" ? "0" : d.digits}E${d.exp}`;
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

// ISO 8601 date with PostgreSQL's era: year 0 is 1 BC (astronomical numbering), so year y <= 0 is (1 - y) BC.
function datePart(year: number, month: number, day: number): { date: string; era: string } {
  return { date: `${pad(year > 0 ? year : 1 - year, 4)}-${pad(month)}-${pad(day)}`, era: year > 0 ? "" : " BC" };
}

const beforeMin = (year: number, month: number, day: number): boolean =>
  year < PG_MIN.year || (year === PG_MIN.year && (month < PG_MIN.month || (month === PG_MIN.month && day < PG_MIN.day)));

function dateOperand(value: Date): Operand {
  const ms = value.getTime();
  if (Number.isNaN(ms)) return NONE; // an invalid date is never stored (and is not orderable, ORDER_UNORDERABLE)
  if (ms < PG_MIN_MS) return { kind: "beyond", side: "below" };
  const { date, era } = datePart(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  const time = `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}.${pad(value.getUTCMilliseconds(), 3)}`;
  return { kind: "value", value: `${date} ${time}+00${era}` };
}

const YEAR = "([+-][0-9]{6}|[0-9]{4})";
const TIME = "([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\\.([0-9]{1,9}))?";
const TEMPORAL_FORMS: Readonly<Record<string, RegExp>> = {
  instant: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})T${TIME}Z$`),
  plaindatetime: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})T${TIME}$`),
  plaindate: new RegExp(`^${YEAR}-([0-9]{2})-([0-9]{2})$`),
  plaintime: new RegExp(`^${TIME}$`),
};

// D30: the canonical text of a Temporal value (opaque string or native `toString()`).
const temporalText = (value: unknown): string => (value instanceof OpaqueTemporal ? value.value : String(value));

/**
 * A Temporal value against a `timestamptz` (instant), `timestamp`, `date` or `time` column (D56). PostgreSQL
 * keeps microseconds: a finer value is `beyond` with the value truncated to microseconds as its bound (every
 * stored value above the truncation is above the value). A value with a calendar annotation is never equal to
 * a stored (ISO calendar) value and is not orderable (ORDER_TYPES), so it is `none`.
 */
function temporalOperand(type: "instant" | "plaindatetime" | "plaindate" | "plaintime", value: unknown, path: Path): Operand {
  const text = temporalText(value);
  if (text.includes("[")) return NONE;
  const m = (TEMPORAL_FORMS[type] as RegExp).exec(text);
  if (m === null) throw new UnQueryError("PROVIDER_EXACT_OR_FAIL", "translation", `the ${type} text "${text}" has no PostgreSQL form`, path);
  const fields = m.slice(1);
  const timeAt = type === "plaintime" ? 0 : 3;
  let date = "";
  let era = "";
  if (type !== "plaintime") {
    const year = Number(fields[0]);
    const month = Number(fields[1]);
    const day = Number(fields[2]);
    if (beforeMin(year, month, day)) return { kind: "beyond", side: "below" };
    ({ date, era } = datePart(year, month, day));
  }
  if (type === "plaindate") return { kind: "value", value: `${date}${era}` };
  const fraction = fields[timeAt + 3] ?? "";
  const time = `${fields[timeAt]}:${fields[timeAt + 1]}:${fields[timeAt + 2]}${fraction === "" ? "" : `.${fraction.slice(0, 6)}`}`;
  const zone = type === "instant" ? "+00" : "";
  const sql = `${date === "" ? "" : `${date} `}${time}${zone}${era}`;
  return /[1-9]/.test(fraction.slice(6)) ? { kind: "beyond", side: "above", bound: sql } : { kind: "value", value: sql };
}

/** The operand against a column of `type` (D56); `view` reads the caller's extension values (D47). */
function classify(operand: unknown, type: ScalarType, view: View, path: Path): Operand {
  const value = view(operand);
  if (typeOf(value) !== type) return NONE; // NO_COERCION: a column holds one model type
  switch (type) {
    case "string": {
      const text = value as string;
      return storable(text) ? { kind: "value", value: text } : { kind: "beyond", side: "below", bound: storableBound(text) };
    }
    case "number":
      return { kind: "value", value: numberText(value as number) };
    case "bigint": {
      const n = value as bigint;
      if (n > INT64_MAX) return { kind: "beyond", side: "above" };
      if (n < INT64_MIN) return { kind: "beyond", side: "below" };
      return { kind: "value", value: n.toString() };
    }
    case "decimal":
      return { kind: "value", value: decimalText((value as { value: string }).value) };
    case "boolean":
      return { kind: "value", value };
    case "bytes":
      // EQUALITY_VALUES: bytes equal only bytes of the same class; a bytea column holds Uint8Array values.
      return (value as object).constructor === Uint8Array ? { kind: "value", value: hex(value as Uint8Array) } : NONE;
    case "date":
      return dateOperand(value as Date);
    default:
      return temporalOperand(type, value, path);
  }
}

// A bound value with the column type's cast; bytes go as hex text, so no driver needs a binary parameter.
function bind(value: unknown, type: ScalarType, params: ParamList): string {
  return type === "bytes" ? `decode(${params.add(value, "text")}, 'hex')` : params.add(value, SQL_TYPES[type]);
}

/** A test on one stored value; `total` when it is never NULL. */
interface Test {
  readonly text: string;
  readonly total?: boolean;
}

// One operand against one stored value `x` of column type `type`; undefined means it never matches. The test
// can be NULL (a NULL `x`) unless `total`; callers coalesce or only use it inside WHERE.
function valueTest(x: string, op: Operator, operand: unknown, type: ScalarType, ctx: ColumnContext): Test | undefined {
  if (op === "regex") {
    const { operator, pattern } = regexMatch(operand, ctx.path); // REGEX_DIALECT, D39; static checks first
    return type === "string" ? { text: `${textOf(x, ctx)} ${operator} ${ctx.params.add(pattern, "text")}` } : undefined;
  }
  if (op === "like") {
    // LIKE_ESCAPE, NO_COERCION: strings only; a literal U+0000 or lone surrogate is in no stored string.
    if (type !== "string" || !storable(operand as string)) return undefined;
    return { text: `${ctx.text.left(textOf(x, ctx))} LIKE ${ctx.text.right(ctx.params.add(operand, "text"))} ${LIKE_ESCAPE}` };
  }
  const typed = classify(operand, type, ctx.view, ctx.path);
  if (typed.kind === "none") return undefined;
  x = textOf(x, ctx);
  // ORDER_STRINGS, D62: strings in the condition's collation (code point order under "C" for exact).
  const left = type === "string" ? ctx.text.left(x) : x;
  const right = (bound: string): string => (type === "string" ? ctx.text.right(bound) : bound);
  if (op === "eq") return typed.kind === "value" ? { text: `${left} = ${right(bind(typed.value, type, ctx.params))}` } : undefined;
  const symbol = SYMBOLS[op];
  if (symbol === undefined) throw new TypeError(`operator "${op}" is not a value comparison`);
  const up = op === "gt" || op === "gte";
  if (typed.kind === "beyond") {
    if (typed.bound === undefined) return up === (typed.side === "below") ? { text: `${x} IS NOT NULL`, total: true } : undefined;
    const bound = right(bind(typed.bound, type, ctx.params));
    if (typed.side === "above") return { text: `${left} ${up ? ">" : "<="} ${bound}` };
    return { text: `${left} ${up ? ">=" : "<"} ${bound}` };
  }
  const test = `${left} ${symbol} ${right(bind(typed.value, type, ctx.params))}`;
  // ORDER_UNORDERABLE, D12: PostgreSQL orders a stored NaN above every number (and decimal); the model never puts
  // NaN in a range (range operands are never NaN, S29), and NaN = NaN holds in both.
  if (type === "number") return { text: `(${x} <> 'NaN'::float8 AND ${test})` };
  if (type === "decimal") return { text: `(${x} <> 'NaN'::numeric AND ${test})` };
  return { text: test };
}

// A uuid column compares as its text (sqlType "uuid"): uuid has no collation and no cast from arbitrary text.
const textOf = (x: string, ctx: ColumnContext): string => (ctx.uuid === true ? `(${x})::text` : x);

const coalesce = (test: Test): string => (test.total === true ? test.text : `COALESCE(${test.text}, false)`);

function existsElement(ref: string, where: string): string {
  return `EXISTS (SELECT 1 FROM unnest(${ref}) AS u(v) WHERE ${where})`;
}

// `ARRAY[...]` of bound elements typed as the column; undefined when an element cannot be stored.
function arrayLiteral(items: readonly unknown[], type: ScalarType, ctx: ColumnContext): string | undefined {
  const sqlType = SQL_TYPES[type];
  const typed: ({ value: unknown } | null)[] = [];
  for (const item of items) {
    if (item === null) {
      typed.push(null);
      continue;
    }
    const operand = classify(item, type, ctx.view, ctx.path);
    if (operand.kind !== "value") return undefined; // no stored element equals it
    typed.push(operand);
  }
  if (typed.length === 0) return `ARRAY[]::${sqlType}[]`;
  return `ARRAY[${typed.map((t) => (t === null ? `NULL::${sqlType}` : bind(t.value, type, ctx.params))).join(", ")}]`;
}

function anyOf(parts: readonly string[]): string {
  if (parts.length === 0) return "FALSE";
  return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" OR ")})`;
}

/** What a column predicate needs besides the condition. */
export interface ColumnContext {
  readonly params: ParamList;
  readonly view: View;
  readonly path: Path;
  /** The collation of the condition's strings (D62). */
  readonly text: TextKey;
  /** The column is a `uuid` (or `uuid[]`) column holding strings (sqlType "uuid"). */
  readonly uuid?: boolean;
}

/**
 * Predicate of one condition on a mapped column `ref` (D26, D55, D56). Handles eq, ranges, like, regex,
 * exists, elemMatch, all and size; ne, in and nin are rewritten by the caller. The result is always TRUE or
 * FALSE (never NULL), and an operand of another type than the column gives FALSE (NO_COERCION).
 */
export function columnPredicate(
  op: Operator,
  operand: unknown,
  mapping: FieldMapping,
  ref: string,
  columnCtx: ColumnContext,
  elementFilter?: (alias: string) => string,
  alias = "m",
): string {
  const ctx: ColumnContext = { ...columnCtx, uuid: mapping.sqlType === "uuid" };
  const type = mapping.type as ScalarType;
  const array = mapping.array === true;
  // D55: with nullAs "missing", SQL NULL is a missing field; otherwise the column always exists (S01).
  const missing = mapping.nullAs === "missing" ? `${ref} IS NULL` : undefined;
  switch (op) {
    case "exists":
      // NULL_EXISTS
      if (missing === undefined) return operand === true ? "TRUE" : "FALSE";
      return operand === true ? `${ref} IS NOT NULL` : missing;
    case "eq":
      if (operand === null) {
        // NULL_EQ: null or missing; on an array column also a null element (PATH_ARRAYS).
        return array ? `(${ref} IS NULL OR ${existsElement(ref, "u.v IS NULL")})` : `${ref} IS NULL`;
      }
      // NULL_UNDEFINED_OPERAND: exactly a missing field.
      if (operand === undefined) return missing ?? "FALSE";
      if (!array) {
        const test = valueTest(ref, op, operand, type, ctx);
        return test === undefined ? "FALSE" : coalesce(test);
      }
      return anyOf(arrayEq(ref, operand, type, ctx));
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "like":
    case "regex": {
      // NULL_RANGE: a NULL never matches.
      if (!array) {
        const test = valueTest(ref, op, operand, type, ctx);
        return test === undefined ? "FALSE" : coalesce(test);
      }
      const test = valueTest("u.v", op, operand, type, ctx);
      return test === undefined ? "FALSE" : existsElement(ref, test.text);
    }
    case "elemMatch":
      // ELEM_MATCH, ARRAY_SET_ARRAYS_ONLY, D37: an element of the array column that matches the operand.
      return array ? `EXISTS (SELECT 1 FROM unnest(${ref}) AS ${alias}(v) WHERE ${(elementFilter as (alias: string) => string)(alias)})` : "FALSE";
    case "all": {
      if (!array) return "FALSE"; // ARRAY_SET_ARRAYS_ONLY: only arrays match
      const values = operand as unknown[];
      if (values.length === 0) return `${ref} IS NOT NULL`; // every array holds every value of an empty list
      // A value no element can equal: checked first, so no placeholder is bound for nothing.
      if (!values.every((value) => value === null || classify(value, type, ctx.view, ctx.path).kind === "value")) return "FALSE";
      const parts = values.map((value) => existsElement(ref, value === null ? "u.v IS NULL" : (valueTest("u.v", "eq", value, type, ctx) as Test).text));
      return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" AND ")})`;
    }
    case "size":
      return array ? `COALESCE(cardinality(${ref}) = ${ctx.params.add(operand, "bigint")}, false)` : "FALSE";
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${op}" is not supported on mapped columns`);
  }
}

// D11: an array column matches when an element equals the operand or, for an array operand, the whole array
// does. The whole array is compared position by position (same cardinality, no distinct pair) rather than
// with `=` on arrays, which needs the same array type on both sides (an int4[] column against float8[]).
function arrayEq(ref: string, operand: unknown, type: ScalarType, ctx: ColumnContext): string[] {
  const parts: string[] = [];
  const element = valueTest("u.v", "eq", operand, type, ctx);
  if (element !== undefined) parts.push(existsElement(ref, element.text));
  if (Array.isArray(operand)) {
    const literal = arrayLiteral(operand, type, ctx);
    if (literal !== undefined) {
      const left = type === "string" ? ctx.text.left(textOf("u.v", ctx)) : "u.v";
      const right = type === "string" ? ctx.text.right("u.w") : "u.w";
      parts.push(
        `COALESCE(cardinality(${ref}) = cardinality(${literal}) AND NOT EXISTS (SELECT 1 FROM unnest(${ref}, ${literal}) AS u(v, w) WHERE ${left} IS DISTINCT FROM ${right}), false)`,
      );
    }
  }
  return parts;
}
