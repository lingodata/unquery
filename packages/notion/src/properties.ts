// Leaf mapping per Notion property type (D27). Document convention: an empty title, rich_text,
// url, email, phone_number, select, status, number or date property is `null`; multi_select is an
// array of option names (`[]` when empty); checkbox is a boolean; created_time and
// last_edited_time are Dates. Every mapped property is present.
import { typeOf, UnQueryError } from "@unquery/core";
import type { Path } from "@unquery/core";

export type NotionPropertyType =
  | "title"
  | "rich_text"
  | "number"
  | "checkbox"
  | "select"
  | "multi_select"
  | "status"
  | "date"
  | "url"
  | "email"
  | "phone_number"
  | "created_time"
  | "last_edited_time";

/** A Notion filter object (property filter, timestamp filter or `and`/`or` compound). */
export type NotionFilter = Record<string, unknown>;

/** Intermediate tree: constants, compounds and Notion property/timestamp filters. */
export type Tree =
  | boolean
  | { readonly kind: "and" | "or"; readonly children: readonly Tree[] }
  | { readonly kind: "leaf"; readonly filter: NotionFilter };

export interface Property {
  readonly name: string;
  readonly type: NotionPropertyType;
  readonly path: Path;
}

const TEXT_TYPES: ReadonlySet<string> = new Set(["title", "rich_text", "url", "email", "phone_number", "select", "status"]);
const TIMESTAMP_TYPES: ReadonlySet<string> = new Set(["created_time", "last_edited_time"]);
export const PROPERTY_TYPES: ReadonlySet<string> = new Set([...TEXT_TYPES, ...TIMESTAMP_TYPES, "number", "checkbox", "multi_select", "date"]);

const TYPED_ECSON: ReadonlySet<string> = new Set([
  "date",
  "bigint",
  "instant",
  "zoneddatetime",
  "plaindatetime",
  "plaindate",
  "plaintime",
  "plainyearmonth",
  "plainmonthday",
  "duration",
  "decimal",
  "unknown-tag",
]);

type RangeOp = "gt" | "gte" | "lt" | "lte";
const FLIP: Readonly<Record<RangeOp, RangeOp>> = { gt: "lte", gte: "lt", lt: "gte", lte: "gt" };
const NUMBER_RANGE: Readonly<Record<RangeOp, string>> = {
  gt: "greater_than",
  gte: "greater_than_or_equal_to",
  lt: "less_than",
  lte: "less_than_or_equal_to",
};
const DATE_RANGE: Readonly<Record<RangeOp, string>> = { gt: "after", gte: "on_or_after", lt: "before", lte: "on_or_before" };
const EPOCH = "1970-01-01T00:00:00.000Z";

function fail(code: string, message: string, p: Property): UnQueryError {
  return new UnQueryError(code, "translation", message, p.path);
}

const isTimestamp = (p: Property): boolean => TIMESTAMP_TYPES.has(p.type);
const canBeEmpty = (p: Property): boolean => p.type !== "checkbox" && !isTimestamp(p);

function atom(p: Property, condition: string, value: unknown = true): Tree {
  const body = { [condition]: value };
  const filter = isTimestamp(p) ? { timestamp: p.type, [p.type]: body } : { property: p.name, [p.type]: body };
  return { kind: "leaf", filter };
}

const anyOf = (...children: Tree[]): Tree => ({ kind: "or", children });
const allOf = (...children: Tree[]): Tree => ({ kind: "and", children });

// Operand kinds: JSON scalars, typed ECSON values, or values with no Notion form at all.
type Kind = "null" | "string" | "number" | "boolean" | "typed";

function kindOf(value: unknown, p: Property): Kind {
  const type = typeOf(value);
  if (type === "null" || type === "string" || type === "number" || type === "boolean") return type;
  if (TYPED_ECSON.has(type)) return "typed";
  // D27: arrays, objects and other host values never compare equal to a Notion property value
  // under a recognizable form; fail rather than fold (NO_COERCION).
  throw fail("NO_COERCION", `a ${type} operand has no Notion filter form (property "${p.name}")`, p);
}

// S16: Notion ignores a condition with an empty string and would return every row.
function text(value: string, p: Property): string {
  if (value === "") throw fail("NO_COERCION", `an empty string cannot be sent to Notion (property "${p.name}"; use null for empty)`, p);
  return value;
}

function finite(value: number, p: Property): number {
  if (!Number.isFinite(value)) throw fail("NO_COERCION", `${String(value)} cannot be sent to Notion (property "${p.name}")`, p);
  return value === 0 ? 0 : value; // -0 equals 0 (S04)
}

// D27, S16: a date property takes only $plaindate, sent as YYYY-MM-DD (date-only values assumed).
function plainDateText(value: unknown, p: Property): string {
  const raw = (value as { value?: unknown }).value; // OpaqueTemporal (D30) or native Temporal.PlainDate
  const s = typeof raw === "string" ? raw : String(value); // canonical text: no iso8601 annotation (D30)
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) throw fail("NO_COERCION", `the date "${s}" cannot be written as YYYY-MM-DD for Notion`, p);
  return s;
}

function isoText(value: Date, p: Property): string {
  const time = value.getTime();
  if (Number.isNaN(time)) throw fail("NO_COERCION", "an invalid Date cannot be sent to Notion", p);
  const year = value.getUTCFullYear();
  if (year < 0 || year > 9999) throw fail("NO_COERCION", "a Date outside the years 0000-9999 cannot be written in ISO 8601 for Notion", p);
  return value.toISOString();
}

// Date and timestamp properties: a JSON scalar is a plain type mismatch (undefined, folds to a
// constant); a typed ECSON value other than the accepted one is ambiguous and fails (D27).
function dateOperand(value: unknown, kind: Kind, p: Property): string | undefined {
  if (kind !== "typed") return undefined;
  const type = typeOf(value);
  if (p.type === "date" && type === "plaindate") return plainDateText(value, p);
  if (isTimestamp(p) && type === "date") return isoText(value as Date, p);
  const accepted = p.type === "date" ? "$plaindate" : "$date";
  throw fail("NO_COERCION", `property "${p.name}" (${p.type}) takes only ${accepted} operands, not ${type}`, p);
}

/** `eq value` (positive) or its exact complement (negated): NULL_EQ, NULL_NE, NO_COERCION. */
export function eqTree(p: Property, value: unknown, negated: boolean): Tree {
  const kind = kindOf(value, p);
  // A constant leaf: FALSE when positive, TRUE when negated.
  const none = negated;
  if (kind === "null") return canBeEmpty(p) && p.type !== "multi_select" ? atom(p, negated ? "is_not_empty" : "is_empty") : none;
  switch (p.type) {
    case "number": {
      if (kind !== "number") return none;
      const n = finite(value as number, p);
      return negated ? anyOf(atom(p, "does_not_equal", n), atom(p, "is_empty")) : atom(p, "equals", n);
    }
    case "checkbox":
      if (kind !== "boolean") return none;
      return atom(p, "equals", negated ? !value : value);
    case "multi_select": {
      // eq on an array value matches when one element equals the operand (D11).
      if (kind !== "string") return none;
      const s = text(value as string, p);
      return negated ? anyOf(atom(p, "does_not_contain", s), atom(p, "is_empty")) : atom(p, "contains", s);
    }
    case "date":
    case "created_time":
    case "last_edited_time": {
      const s = dateOperand(value, kind, p);
      if (s === undefined) return none;
      if (!negated) return atom(p, "equals", s);
      // Notion date conditions have no does_not_equal.
      const differs = [atom(p, "before", s), atom(p, "after", s)];
      return anyOf(...differs, ...(canBeEmpty(p) ? [atom(p, "is_empty")] : []));
    }
    default: {
      // title, rich_text, url, email, phone_number, select, status
      if (kind !== "string") return none;
      const s = text(value as string, p);
      return negated ? anyOf(atom(p, "does_not_equal", s), atom(p, "is_empty")) : atom(p, "equals", s);
    }
  }
}

/** `gt`/`gte`/`lt`/`lte` (NULL_RANGE, NO_COERCION); the complement flips the operator and adds is_empty. */
export function rangeTree(p: Property, op: RangeOp, value: unknown, negated: boolean): Tree {
  const kind = kindOf(value, p);
  const cmp = negated ? FLIP[op] : op;
  const orEmpty = (t: Tree): Tree => (negated && canBeEmpty(p) ? anyOf(t, atom(p, "is_empty")) : t);
  switch (p.type) {
    case "number":
      return kind === "number" ? orEmpty(atom(p, NUMBER_RANGE[cmp], finite(value as number, p))) : negated;
    case "date":
    case "created_time":
    case "last_edited_time": {
      const s = dateOperand(value, kind, p);
      return s === undefined ? negated : orEmpty(atom(p, DATE_RANGE[cmp], s));
    }
    case "checkbox":
      return negated; // booleans are not orderable (D12): never matches
    default:
      // Text-like and multi_select: Notion has no string order (S05 order cannot be expressed).
      if (kind === "string") throw fail("OPS_UNSUPPORTED_FAIL", `Notion cannot compare ${p.type} property "${p.name}" with ${op}`, p);
      return negated;
  }
}

/** `in` is the disjunction of `eq` over its list (D11, S22). */
export function inTree(p: Property, values: readonly unknown[], negated: boolean): Tree {
  const children = values.map((v) => eqTree(p, v, negated));
  return negated ? allOf(...children) : anyOf(...children);
}

/** `all` (S18): only multi_select holds arrays; there it is the conjunction of `contains`. */
export function allTree(p: Property, values: readonly unknown[], negated: boolean): Tree {
  if (p.type === "multi_select") {
    const children = values.map((v) => eqTree(p, v, negated));
    return negated ? anyOf(...children) : allOf(...children);
  }
  for (const v of values) kindOf(v, p); // arrays and objects still fail
  return negated;
}

/** A filter no page matches, on property `p` (D27). */
export function contradiction(p: Property): Tree {
  if (p.type === "checkbox") return allOf(atom(p, "equals", true), atom(p, "equals", false));
  if (isTimestamp(p)) return allOf(atom(p, "before", EPOCH), atom(p, "after", EPOCH));
  return allOf(atom(p, "is_empty"), atom(p, "is_not_empty"));
}
