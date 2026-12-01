// Value types, equality and order of the in-memory evaluator (D12, D30, D38; EQUALITY_VALUES,
// EQUALITY_DECIMAL, ORDER_TYPES, ORDER_STRINGS).
import { OpaqueTemporal, UnknownTag } from "@ecson/core";
import { compareDecimals, parseDecimal, type Decimal } from "./decimal.ts";
import { compareTemporalKeys, durationOrderKey, temporalOrderKey } from "./temporal-order.ts";

/** Marks an absent field among path candidates (D10). */
export const MISSING: unique symbol = Symbol("unquery.missing");

export type ValueType =
  | "missing"
  | "null"
  | "undefined"
  | "boolean"
  | "number"
  | "string"
  | "bigint"
  | "date"
  | "regexp"
  | "array"
  | "object"
  | "set"
  | "map"
  | "bytes"
  | "decimal"
  | "instant"
  | "zoneddatetime"
  | "plaindatetime"
  | "plaindate"
  | "plaintime"
  | "plainyearmonth"
  | "plainmonthday"
  | "duration"
  | "unknown-tag"
  | "other";

type TemporalType =
  | "instant"
  | "zoneddatetime"
  | "plaindatetime"
  | "plaindate"
  | "plaintime"
  | "plainyearmonth"
  | "plainmonthday"
  | "duration";

interface TemporalClass {
  compare?(a: unknown, b: unknown): number;
}

const TEMPORAL_CLASSES: ReadonlyArray<readonly [string, TemporalType]> = [
  ["Instant", "instant"],
  ["ZonedDateTime", "zoneddatetime"],
  ["PlainDateTime", "plaindatetime"],
  ["PlainDate", "plaindate"],
  ["PlainTime", "plaintime"],
  ["PlainYearMonth", "plainyearmonth"],
  ["PlainMonthDay", "plainmonthday"],
  ["Duration", "duration"],
];

// Temporal is optional at runtime (Node 24 lacks it); classes are looked up on each call
// so a polyfill installed after module load is honoured.
function temporalClass(type: TemporalType): TemporalClass | undefined {
  const temporal = (globalThis as { Temporal?: Record<string, unknown> }).Temporal;
  if (temporal === undefined) return undefined;
  const entry = TEMPORAL_CLASSES.find(([, t]) => t === type);
  return entry === undefined ? undefined : (temporal[entry[0]] as TemporalClass | undefined);
}

function temporalTypeOf(value: object): TemporalType | undefined {
  const temporal = (globalThis as { Temporal?: Record<string, unknown> }).Temporal;
  if (temporal === undefined) return undefined;
  for (const [name, type] of TEMPORAL_CLASSES) {
    const cls = temporal[name];
    if (typeof cls === "function" && value instanceof cls) return type;
  }
  return undefined;
}

// ORDER_TYPES, D12: Temporal types ordered by their `compare`; PlainMonthDay is not. ZonedDateTime is
// ordered by its instant and Duration by its length, without calendar units (S29).
const ORDERED_TEMPORAL: ReadonlySet<ValueType> = new Set([
  "instant",
  "zoneddatetime",
  "plaindatetime",
  "plaindate",
  "plaintime",
  "plainyearmonth",
  "duration",
]);

function isBytes(value: object): value is ArrayBuffer | ArrayBufferView {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

function bytesOf(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  return value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

/** Classifies a host value for comparison (D12). */
export function typeOf(value: unknown): ValueType {
  if (value === MISSING) return "missing";
  if (value === null) return "null";
  switch (typeof value) {
    case "undefined":
      return "undefined"; // S13: present, with its own type
    case "boolean":
    case "number":
    case "string":
    case "bigint":
      return typeof value as ValueType;
    case "object":
      break;
    default:
      return "other"; // symbols, functions
  }
  const object = value as object;
  if (Array.isArray(object)) return "array";
  if (object instanceof Date) return "date";
  if (object instanceof RegExp) return "regexp";
  if (object instanceof Set) return "set";
  if (object instanceof Map) return "map";
  if (isBytes(object)) return "bytes";
  const temporal = temporalTypeOf(object);
  if (temporal !== undefined) return temporal;
  // ECSON values without a native host form (D30): opaque Temporal by kind, unknown tags apart.
  if (object instanceof OpaqueTemporal) return object.kind.toLowerCase() as TemporalType;
  if (object instanceof UnknownTag) return decimalOf(object) === undefined ? "unknown-tag" : "decimal";
  // Extension point (D21): further ECSON extension types (decimal, ObjectId, ...) are classified
  // here, before the plain-object check, so they never compare as plain objects.
  const proto = Object.getPrototypeOf(object);
  if (proto === Object.prototype || proto === null) return "object";
  return "other";
}

// EQUALITY_DECIMAL, D38: the core ECSON codec reads `$numberDecimal` as an unknown tag; one with
// valid Decimal128 text is a decimal, compared by value.
function decimalOf(tag: UnknownTag): Decimal | undefined {
  return tag.tag === "$numberDecimal" && typeof tag.value === "string" ? parseDecimal(tag.value) : undefined;
}

const decimalValue = (value: unknown): Decimal => decimalOf(value as UnknownTag) as Decimal;

/** D38: a description of the problem when `value` is a `$numberDecimal` that is not Decimal128 text. */
export function invalidDecimal(value: unknown): string | undefined {
  if (!(value instanceof UnknownTag) || value.tag !== "$numberDecimal" || decimalOf(value) !== undefined) return undefined;
  return "a $numberDecimal value must be a string with an exact Decimal128 number";
}

/** True when `value` is a plain object (prototype `Object.prototype` or `null`). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeOf(value) === "object";
}

// Matches each element of `a` to a distinct equal element of `b`. `equal` is an equivalence
// relation, so a greedy match is exact.
function matchUnordered<T>(a: readonly T[], b: readonly T[], equal: (x: T, y: T) => boolean): boolean {
  if (a.length !== b.length) return false;
  const used = new Array<boolean>(b.length).fill(false);
  outer: for (const x of a) {
    for (let i = 0; i < b.length; i++) {
      if (!used[i] && equal(x, b[i] as T)) {
        used[i] = true;
        continue outer;
      }
    }
    return false;
  }
  return true;
}

// D28: Temporal.Duration has no `equals`; compare field by field (P1D differs from PT24H).
const DURATION_FIELDS = ["years", "months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds", "microseconds", "nanoseconds"];

// D30: a Temporal value as text: the opaque string or the `toString()` of a native value. ECSON
// only accepts the canonical `toString()` form (no `[u-ca=iso8601]`, no trailing fraction zeros),
// so equal values have equal text.
function temporalText(value: unknown): string {
  return value instanceof OpaqueTemporal ? value.value : String(value);
}

function temporalKind(type: ValueType): string {
  return (TEMPORAL_CLASSES.find(([, t]) => t === type) as readonly [string, TemporalType])[0];
}

const isOpaque = (value: unknown): boolean => value instanceof OpaqueTemporal;

/**
 * D47: maps a value of a caller's ECSON extension type (a class object the caller's codec writes
 * with a tag outside the core set) to the core value it compares as; any other value unchanged.
 */
export type ValueView = (value: unknown) => unknown;

/**
 * Value equality (D12): no coercion between types (NO_COERCION). `view` (D47) reads values of the
 * caller's extension types, at any depth, as core values.
 */
export function valuesEqual(a: unknown, b: unknown, view?: ValueView): boolean {
  if (view !== undefined) {
    a = view(a);
    b = view(b);
  }
  const equal = (x: unknown, y: unknown): boolean => valuesEqual(x, y, view);
  const type = typeOf(a);
  if (type !== typeOf(b)) return false;
  switch (type) {
    case "missing":
    case "null":
    case "undefined":
      return true;
    case "number":
      return a === b || (Number.isNaN(a) && Number.isNaN(b)); // EQUALITY_VALUES: 1 equals 1.0; SameValueZero (S04)
    case "decimal": {
      // EQUALITY_DECIMAL: by value (1.0 equals 1.00); NaN equals NaN, like numbers (S04).
      const x = decimalValue(a);
      const y = decimalValue(b);
      return x.kind === "nan" ? y.kind === "nan" : compareDecimals(x, y) === 0;
    }
    case "boolean":
    case "string":
    case "bigint":
      return a === b;
    case "date": {
      const x = (a as Date).getTime();
      const y = (b as Date).getTime();
      return x === y || (Number.isNaN(x) && Number.isNaN(y));
    }
    case "regexp":
      return (a as RegExp).source === (b as RegExp).source && (a as RegExp).flags === (b as RegExp).flags;
    case "array": {
      const x = a as unknown[];
      const y = b as unknown[];
      // NULL_UNDEFINED_ELEMENT: an `undefined` element is `null` (operands never hold one).
      return x.length === y.length && x.every((v, i) => equal(v ?? null, y[i] ?? null));
    }
    case "object": {
      // S03: key order does not matter. NULL_UNDEFINED: a member holding `undefined` is missing.
      const x = a as Record<string, unknown>;
      const y = b as Record<string, unknown>;
      const keys = Object.keys(x).filter((k) => x[k] !== undefined);
      if (keys.length !== Object.keys(y).filter((k) => y[k] !== undefined).length) return false;
      return keys.every((k) => y[k] !== undefined && Object.hasOwn(y, k) && equal(x[k], y[k]));
    }
    case "set":
      return matchUnordered([...(a as Set<unknown>)], [...(b as Set<unknown>)], equal);
    case "map":
      return matchUnordered(
        [...(a as Map<unknown, unknown>)],
        [...(b as Map<unknown, unknown>)],
        ([k1, v1], [k2, v2]) => equal(k1, k2) && equal(v1, v2),
      );
    case "bytes": {
      if ((a as object).constructor !== (b as object).constructor) return false;
      const x = bytesOf(a as ArrayBuffer | ArrayBufferView);
      const y = bytesOf(b as ArrayBuffer | ArrayBufferView);
      return x.length === y.length && x.every((v, i) => v === y[i]);
    }
    case "duration": {
      if (isOpaque(a) || isOpaque(b)) return temporalText(a) === temporalText(b); // D30 (equality stays by fields, D28)
      const x = a as Record<string, unknown>;
      const y = b as Record<string, unknown>;
      return DURATION_FIELDS.every((f) => x[f] === y[f]);
    }
    case "instant":
    case "zoneddatetime":
    case "plaindatetime":
    case "plaindate":
    case "plaintime":
    case "plainyearmonth":
    case "plainmonthday": {
      if (!isOpaque(a) && !isOpaque(b)) return (a as { equals(other: unknown): boolean }).equals(b);
      // D30: with an opaque side, same text; for ordered kinds, also the same numeric fields
      // (the ECSON check is syntactic: "…00.5Z" and "…00.500Z" are the same instant).
      const x = temporalText(a);
      const y = temporalText(b);
      if (x === y) return true;
      if (type === "zoneddatetime") return false; // equal values have the same canonical text (zone and calendar included)
      const kind = temporalKind(type);
      const kx = temporalOrderKey(kind, x);
      const ky = temporalOrderKey(kind, y);
      return kx !== undefined && ky !== undefined && compareTemporalKeys(kx, ky) === 0;
    }
    case "unknown-tag":
      // D30: same tag and same raw JSON (object keys in any order).
      return (a as UnknownTag).tag === (b as UnknownTag).tag && equal((a as UnknownTag).value, (b as UnknownTag).value);
    default:
      return Object.is(a, b);
  }
}

/** True when `value` can be a range operand (D12, S06). */
export function isOrderable(value: unknown): boolean {
  const type = typeOf(value);
  switch (type) {
    case "number":
      return !Number.isNaN(value);
    case "string":
    case "bigint":
      return true;
    case "decimal":
      return decimalValue(value).kind !== "nan"; // S29: NaN has no place in an order
    case "date":
      return !Number.isNaN((value as Date).getTime());
    case "zoneddatetime":
      // S29: by its instant (the date, time and offset of the text); the calendar does not change it.
      return zonedKey(value) !== undefined;
    case "duration":
      // S29: years, months and weeks have no fixed length without a reference date.
      return durationOrderKey(temporalText(value)) !== undefined;
    default: {
      if (!ORDERED_TEMPORAL.has(type)) return false;
      // D30: both forms must be unannotated (no `[u-ca=...]`; the default ISO calendar prints no
      // annotation) and, for opaque values, parsable, so the answer does not depend on the
      // runtime having Temporal.
      const text = temporalText(value);
      return !text.includes("[") && (!isOpaque(value) || temporalOrderKey(temporalKind(type), text) !== undefined);
    }
  }
}

// S05: Unicode code point order (not UTF-16 code unit order).
function compareStrings(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length) {
    const x = a.codePointAt(i) as number;
    const y = b.codePointAt(i) as number;
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
  }
  return a.length === b.length ? 0 : i < a.length ? 1 : -1;
}

// S29: the instant of a ZonedDateTime, from its text (opaque string or native toString()).
function zonedKey(value: unknown): number[] | undefined {
  return temporalOrderKey("ZonedDateTime", temporalText(value));
}

function sign(x: number): number {
  return x < 0 ? -1 : x > 0 ? 1 : 0;
}

/**
 * Orders two values of the same orderable type (D12): -1, 0 or 1; `undefined` when the
 * values are not comparable (different types, NaN, invalid date, unordered type). `view`: as in
 * `valuesEqual` (D47).
 */
export function compareValues(a: unknown, b: unknown, view?: ValueView): number | undefined {
  if (view !== undefined) {
    a = view(a);
    b = view(b);
  }
  const type = typeOf(a);
  if (type !== typeOf(b) || !isOrderable(a) || !isOrderable(b)) return undefined;
  switch (type) {
    case "number":
    case "bigint":
      return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
    case "string":
      return compareStrings(a as string, b as string); // ORDER_STRINGS
    case "decimal":
      return compareDecimals(decimalValue(a), decimalValue(b));
    case "date":
      return sign((a as Date).getTime() - (b as Date).getTime());
    case "zoneddatetime":
      return compareTemporalKeys(zonedKey(a) as number[], zonedKey(b) as number[]);
    case "duration": {
      const x = durationOrderKey(temporalText(a)) as bigint;
      const y = durationOrderKey(temporalText(b)) as bigint;
      return x < y ? -1 : x > y ? 1 : 0;
    }
    default: {
      if (isOpaque(a) || isOpaque(b)) {
        const kind = temporalKind(type);
        const ka = temporalOrderKey(kind, temporalText(a));
        const kb = temporalOrderKey(kind, temporalText(b));
        return ka === undefined || kb === undefined ? undefined : compareTemporalKeys(ka, kb);
      }
      const cls = temporalClass(type as TemporalType);
      if (cls?.compare === undefined) return undefined;
      return sign(cls.compare(a, b));
    }
  }
}
