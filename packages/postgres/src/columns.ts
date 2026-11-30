import { parseDecimal, typeOf, UnQueryError } from "@unquery/core";
import { LIKE_ESCAPE, regexMatch } from "./jsonb.ts";
import type { Operator } from "@unquery/core";
import type { ParamList } from "./sql-builder.ts";

/** Storage type of a mapped column (D26): the ECSON type the column holds. */
export type ColumnType =
  | "string"
  | "number"
  | "bigint"
  | "decimal"
  | "boolean"
  | "date"
  | "instant"
  | "plaindate"
  | "plaindatetime"
  | "plaintime"
  | "json";

/** A field stored in its own column (D26); `array` marks a PostgreSQL array of `type`. */
export interface FieldMapping {
  column: string;
  type: ColumnType;
  array?: boolean;
}

export const COLUMN_TYPES: ReadonlySet<string> = new Set<ColumnType>([
  "string",
  "number",
  "bigint",
  "decimal",
  "boolean",
  "date",
  "instant",
  "plaindate",
  "plaindatetime",
  "plaintime",
  "json",
]);

type ScalarType = Exclude<ColumnType, "json">;

// D26: cast applied to every bound operand.
const CASTS: Readonly<Record<ScalarType, string>> = {
  string: "text",
  number: "numeric",
  bigint: "numeric",
  decimal: "numeric",
  boolean: "boolean",
  date: "timestamptz",
  instant: "timestamptz",
  plaindate: "date",
  plaindatetime: "timestamp",
  plaintime: "time",
};

const SYMBOLS: Readonly<Record<string, string>> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

/** An operand that can be stored in a column: its ECSON type, bound value and SQL cast. */
interface Typed {
  readonly kind: ScalarType;
  readonly value: unknown;
}

function noCoercion(message: string): UnQueryError {
  return new UnQueryError("NO_COERCION", "translation", message);
}

// PostgreSQL text cannot hold U+0000 and rejects ill-formed UTF-16.
function checkedString(value: string): string {
  if (value.includes("\u0000") || !value.isWellFormed()) throw noCoercion("a string with U+0000 or a lone surrogate cannot be bound as PostgreSQL text");
  return value;
}

// EQUALITY_DECIMAL, D38: Decimal128 text (the model already rejects anything else); PostgreSQL numeric
// reads every form of it, `inf` and `.5` included, and compares by value.
function decimalText(value: unknown): string {
  if (typeof value !== "string" || parseDecimal(value) === undefined) throw noCoercion("a $numberDecimal operand needs Decimal128 text");
  return value;
}

function dateText(value: Date): string {
  const time = value.getTime();
  if (Number.isNaN(time)) throw noCoercion("an invalid Date cannot be bound as PostgreSQL timestamptz");
  const year = value.getUTCFullYear();
  if (year < 0 || year > 9999) throw noCoercion("a Date outside years 0000-9999 cannot be written as ISO 8601 for PostgreSQL");
  return value.toISOString();
}

// D30: text of a Temporal value: the opaque string or the native `toString()` (both canonical, no
// default calendar annotation). PostgreSQL keeps microseconds, so finer precision fails.
function temporalText(value: unknown): string {
  const raw = value as { value?: unknown };
  const text = typeof raw.value === "string" ? raw.value : String(value);
  const fraction = /\.(\d+)/.exec(text);
  if (fraction !== null && /[1-9]/.test((fraction[1] as string).slice(6))) {
    throw noCoercion("a Temporal value finer than microseconds cannot be bound without losing precision in PostgreSQL");
  }
  return text;
}

// D26: operands as `params` in plain JSON-friendly forms; undefined means "not storable in any
// column type" (arrays, objects, Set, bytes, other Temporal kinds, ...), which matches nothing.
function classify(value: unknown): Typed | undefined {
  const type = typeOf(value);
  switch (type) {
    case "string":
      return { kind: "string", value: checkedString(value as string) };
    case "number": {
      const n = value as number;
      return { kind: "number", value: Number.isFinite(n) ? n : String(n) }; // numeric accepts 'NaN', 'Infinity'
    }
    case "bigint":
      return { kind: "bigint", value: String(value) };
    case "boolean":
      return { kind: "boolean", value };
    case "date":
      return { kind: "date", value: dateText(value as Date) };
    case "instant":
    case "plaindate":
    case "plaindatetime":
    case "plaintime":
      return { kind: type, value: temporalText(value) };
    case "decimal": // EQUALITY_DECIMAL, D38: the core reads a valid $numberDecimal as a decimal
      return { kind: "decimal", value: decimalText((value as { value: unknown }).value) };
    default:
      return undefined;
  }
}

// One value against one stored value `x` of column type `type`; undefined means it never matches.
// The result can be NULL (a NULL `x`); callers coalesce or only use it inside WHERE.
function valueTest(x: string, op: Operator, operand: unknown, type: ScalarType, params: ParamList): string | undefined {
  if (op === "regex") {
    const { operator, pattern } = regexMatch(operand, []); // REGEX_DIALECT, D39
    return type === "string" ? `${x} ${operator} ${params.add(checkedString(pattern), "text")}` : undefined;
  }
  if (op === "like") {
    if (type !== "string") return undefined; // NO_COERCION
    return `${x} COLLATE "C" LIKE ${params.add(checkedString(operand as string), "text")} ${LIKE_ESCAPE}`; // LIKE_ESCAPE
  }
  const typed = classify(operand);
  if (typed === undefined || typed.kind !== type) return undefined; // NO_COERCION
  const symbol = op === "eq" ? "=" : SYMBOLS[op];
  if (symbol === undefined) throw new TypeError(`operator "${op}" is not a value comparison`);
  const left = type === "string" ? `${x} COLLATE "C"` : x; // S05: byte order
  const test = `${left} ${symbol} ${params.add(typed.value, CASTS[type])}`;
  // D12: PostgreSQL orders a stored NaN above every number (and decimal); the evaluator never puts NaN
  // in a range. Range operands are never NaN (the model rejects them, S29), and NaN = NaN holds in both.
  return (type === "number" || type === "decimal") && op !== "eq" ? `(${x} <> 'NaN'::numeric AND ${test})` : test;
}

function existsElement(ref: string, where: string): string {
  return `EXISTS (SELECT 1 FROM unnest(${ref}) AS u(v) WHERE ${where})`;
}

// `ARRAY[...]` of bound elements typed as the column; undefined when an element cannot be stored.
function arrayLiteral(items: readonly unknown[], type: ScalarType, params: ParamList): string | undefined {
  const cast = CASTS[type];
  const typed: (Typed | null)[] = [];
  for (const item of items) {
    if (item === null) {
      typed.push(null);
      continue;
    }
    const t = classify(item);
    if (t === undefined || t.kind !== type) return undefined;
    typed.push(t);
  }
  if (typed.length === 0) return `ARRAY[]::${cast}[]`;
  return `ARRAY[${typed.map((t) => (t === null ? `NULL::${cast}` : params.add(t.value, cast))).join(", ")}]`;
}

function anyOf(parts: readonly string[]): string {
  if (parts.length === 0) return "FALSE";
  return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" OR ")})`;
}

/**
 * Predicate of one condition on a mapped column `ref` (D26). Handles eq, ranges, like, exists,
 * all and size; ne, in and nin are rewritten by the caller. The result is always TRUE or FALSE
 * (never NULL), and an operand of another type than the column gives FALSE (NO_COERCION).
 */
export function columnPredicate(
  op: Operator,
  operand: unknown,
  mapping: FieldMapping,
  ref: string,
  params: ParamList,
  elementFilter?: (alias: string) => string,
  alias = "m",
): string {
  const type = mapping.type as ScalarType;
  const array = mapping.array === true;
  switch (op) {
    case "exists":
      return operand === true ? "TRUE" : "FALSE"; // a column always exists (spec 1.3, S01)
    case "eq":
      if (operand === null) {
        return array ? `(${ref} IS NULL OR ${existsElement(ref, "u.v IS NULL")})` : `${ref} IS NULL`; // NULL_EQ
      }
      if (!array) {
        const test = valueTest(ref, op, operand, type, params);
        return test === undefined ? "FALSE" : `COALESCE(${test}, false)`;
      }
      return anyOf(arrayEq(ref, operand, type, params));
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "like":
    case "regex": {
      if (!array) {
        const test = valueTest(ref, op, operand, type, params);
        return test === undefined ? "FALSE" : `COALESCE(${test}, false)`; // NULL_RANGE
      }
      const test = valueTest("u.v", op, operand, type, params);
      return test === undefined ? "FALSE" : existsElement(ref, test);
    }
    case "elemMatch":
      // ELEM_MATCH, ARRAY_SET_ARRAYS_ONLY, D37: an element of the array column that matches the operand.
      return array ? `EXISTS (SELECT 1 FROM unnest(${ref}) AS ${alias}(v) WHERE ${(elementFilter as (alias: string) => string)(alias)})` : "FALSE";
    case "all": {
      if (!array) return "FALSE"; // ARRAY_SET_ARRAYS_ONLY: only arrays match
      const parts = (operand as unknown[]).map((value) => {
        const test = value === null ? "u.v IS NULL" : valueTest("u.v", "eq", value, type, params);
        return test === undefined ? "FALSE" : existsElement(ref, test);
      });
      return parts.length === 1 ? (parts[0] as string) : `(${parts.join(" AND ")})`;
    }
    case "size":
      return array ? `COALESCE(cardinality(${ref}) = ${params.add(operand, "bigint")}, false)` : "FALSE";
    default:
      throw new UnQueryError("OPS_UNSUPPORTED_FAIL", "unsupported", `operator "${op}" is not supported on mapped columns`);
  }
}

// D11: an array column matches when an element equals the operand or, for an array operand,
// the whole array does. The whole array is compared position by position (same cardinality, no
// distinct pair) rather than with `=` on arrays, which needs the same array type on both sides
// and fails on a double precision[] column against numeric[] (found on PGlite, D26).
function arrayEq(ref: string, operand: unknown, type: ScalarType, params: ParamList): string[] {
  const parts: string[] = [];
  const element = valueTest("u.v", "eq", operand, type, params);
  if (element !== undefined) parts.push(existsElement(ref, element));
  if (Array.isArray(operand)) {
    const literal = arrayLiteral(operand, type, params);
    if (literal !== undefined) {
      const left = type === "string" ? `u.v COLLATE "C"` : "u.v"; // S05: byte order
      parts.push(
        `COALESCE(cardinality(${ref}) = cardinality(${literal}) AND NOT EXISTS (SELECT 1 FROM unnest(${ref}, ${literal}) AS u(v, w) WHERE ${left} IS DISTINCT FROM u.w), false)`,
      );
    }
  }
  return parts;
}
