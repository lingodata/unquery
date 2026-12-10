// Operands as the translator compares them (D55): the caller's codec view, storable text, the stored
// form of a value inside a `json` column, and the regex dialect.
import { CORE_TAGS, createCodec, isTypedValue, type Codec, type JsonValue } from "@ecson/core";
import { typeOf, UnQueryError } from "@unquery/core";
import type { Path } from "@unquery/core";

/**
 * A value without a plain JSON form, handed to {@link NativeValue} (D55): the ECSON typed value the codec
 * writes for it (`{ [tag]: payload }`) and the host value itself.
 */
export interface NativeContext {
  /** ECSON tag, such as `$rel`, `$bigint`, `$date` or an application tag. */
  readonly tag: string;
  /** The tag's value in the ECSON tree (nested values are ECSON trees too). */
  readonly payload: JsonValue;
  /** The host value (a `Rel`, a `bigint`, an `UnknownTag`, an application object, ...). */
  readonly value: unknown;
  /** The stored form of a host value nested in this one, with the same options; `undefined` when it has none. */
  encode(value: unknown): JsonValue | undefined;
}

/**
 * Stored form of a typed value inside a `json` column (the caller's storage convention, D55), as plain JSON,
 * or `undefined` when the caller never stores such a value there (then no stored value equals it).
 * Example: a reference (`Rel`) stored as `{ "$rel": payload }`.
 */
export type NativeValue = (context: NativeContext) => JsonValue | undefined;

const defaultCodec: Codec = createCodec();
// The core type set only (D49): a caller's extension value is read as its ECSON tree, an `UnknownTag`, as the
// evaluator reads it (extensionView, D47): `$numberDecimal` becomes a decimal.
const coreCodec: Codec = createCodec({ typeSets: { references: false, error: false } });

/** Reads a value of the caller's extension types as the core value the evaluator compares it as (D47). */
export type View = (value: unknown) => unknown;

export function codecView(codec: Codec = defaultCodec): View {
  const seen = new WeakMap<object, unknown>();
  return (value) => {
    if (typeof value !== "object" || value === null || typeOf(value) !== "other") return value;
    if (seen.has(value)) return seen.get(value);
    let core: unknown = value;
    try {
      const tree = codec.encode(value);
      const tag = isTypedValue(tree) ? Object.keys(tree)[0] : undefined;
      if (tag !== undefined && !(CORE_TAGS as readonly string[]).includes(tag)) core = coreCodec.decode(tree);
    } catch {
      // checkCondition already refused values outside the model; anything else compares as is
    }
    seen.set(value, core);
    return core;
  };
}

/** PostgreSQL `text` and `jsonb` hold neither U+0000 nor a lone surrogate (UTF-8 only). */
export function storable(text: string): boolean {
  return !text.includes("\u0000") && text.isWellFormed();
}

/**
 * For a string a column cannot hold (D56): the smallest storable string `b` such that, for every storable
 * string `x`, `x > s` exactly when `x >= b` (and `x < s` exactly when `x < b`), in code point order
 * (ORDER_STRINGS). `s` is `p + c + rest` with `c` the first U+0000 or lone surrogate: a stored string never
 * holds `c`, so after the prefix `p` it holds a code point either below `c` or above it, and the smallest
 * storable code point above `c` is U+0001 (above U+0000) or U+E000 (above the surrogates).
 */
export function storableBound(text: string): string {
  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i) as number;
    if (code === 0) return `${text.slice(0, i)}\u0001`;
    if (code >= 0xd800 && code <= 0xdfff) return `${text.slice(0, i)}`;
    i += code > 0xffff ? 2 : 1;
  }
  return text;
}

/**
 * Number text bound as `float8` (D56): the JavaScript shortest form, which PostgreSQL reads back exactly;
 * `-0`, `NaN`, `Infinity` and `-Infinity` by name.
 */
export function numberText(value: number): string {
  if (Object.is(value, -0)) return "-0";
  return String(value); // "NaN", "Infinity", "-Infinity", "1e+21", "5e-324", ...
}

/** Options of the `json` encoding (D55). */
export interface JsonEncoding {
  readonly codec: Codec;
  readonly view: View;
  readonly native: NativeValue | undefined;
  readonly escapeName: (name: string) => string;
}

/** ECSON's own escape of member names (ECSON 3, ESCAPE): a name starting with `$` gets one more `$`. */
export const escapeDollar = (name: string): string => (name.startsWith("$") ? `$${name}` : name);

const MAX_DEPTH = 1000;

/**
 * The stored form of `value` inside a `json` column under the caller's storage invariant (D55, D56): plain
 * JSON with no `-0`, `NaN` or infinities, member names escaped by `escapeName`, and typed values in the form
 * `nativeValue` gives. `undefined` when no stored value can equal it: a number without a JSON form, a
 * string a `jsonb` cannot hold, or a typed value without a native form (bigint, decimal, date, Temporal,
 * bytes, ...). `-0` is written as `0`, which it equals (EQUALITY_NUMBERS).
 */
export function jsonForm(value: unknown, encoding: JsonEncoding, depth = 0): JsonValue | undefined {
  if (depth > MAX_DEPTH) throw new UnQueryError("SEC_LIMITS_FAIL", "limit", `a value nested deeper than ${MAX_DEPTH} levels (or circular) cannot be encoded`);
  const viewed = encoding.view(value);
  switch (typeOf(viewed)) {
    case "null":
    case "boolean":
      return viewed as null | boolean;
    case "string":
      return storable(viewed as string) ? (viewed as string) : undefined;
    case "number": {
      const n = viewed as number;
      if (!Number.isFinite(n)) return undefined;
      return Object.is(n, -0) ? 0 : n;
    }
    case "array": {
      const items: JsonValue[] = [];
      for (const item of viewed as unknown[]) {
        const form = jsonForm(item === undefined ? null : item, encoding, depth + 1); // NULL_UNDEFINED_ELEMENT
        if (form === undefined) return undefined;
        items.push(form);
      }
      return items;
    }
    case "object": {
      const result: Record<string, JsonValue> = {};
      for (const [key, item] of Object.entries(viewed as Record<string, unknown>)) {
        if (item === undefined) continue; // NULL_UNDEFINED: an undefined member counts as absent
        const name = encoding.escapeName(key);
        if (!storable(name)) return undefined;
        const form = jsonForm(item, encoding, depth + 1);
        if (form === undefined) return undefined;
        Object.defineProperty(result, name, { value: form, enumerable: true, writable: true, configurable: true });
      }
      return result;
    }
    default:
      return nativeForm(value, encoding, depth);
  }
}

// A typed value: the caller's native form, if any (D55). The host value (not the view) goes to the hook, with
// the ECSON tree its codec writes.
function nativeForm(value: unknown, encoding: JsonEncoding, depth: number): JsonValue | undefined {
  if (encoding.native === undefined) return undefined;
  let tree: unknown;
  try {
    tree = encoding.codec.encode(value);
  } catch {
    return undefined;
  }
  if (!isTypedValue(tree)) return undefined;
  const tag = Object.keys(tree)[0] as string;
  const context: NativeContext = { tag, payload: tree[tag] as JsonValue, value, encode: (nested) => jsonForm(nested, encoding, depth + 1) };
  const form = encoding.native(context);
  return form === undefined || !plainStorable(form, 0) ? undefined : form;
}

// A native form must be plain JSON a jsonb can hold; anything else has no stored equal.
function plainStorable(value: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "string") return storable(value);
  if (typeof value === "number") return Number.isFinite(value) && !Object.is(value, -0);
  if (Array.isArray(value)) return value.every((item) => plainStorable(item, depth + 1));
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.entries(value).every(([key, item]) => storable(key) && plainStorable(item, depth + 1));
  }
  return false;
}

/**
 * REGEX_DIALECT, REGEX_PROVIDER_PASSTHROUGH, D39: the regex operator and the bound pattern, unchanged
 * (POSIX ARE dialect). `i` is `~*`; d and g do not change whether a string matches (REGEX_FLAGS); y
 * (anchored at the start), m, s, u and v have no form without changing the pattern, so they fail
 * (REGEX_UNSUPPORTED_FAIL), and so does a pattern PostgreSQL text cannot hold (U+0000, lone surrogate).
 */
export function regexMatch(operand: unknown, path: Path): { operator: string; pattern: string } {
  const pattern = operand instanceof RegExp ? operand.source : (operand as string);
  const flags = operand instanceof RegExp ? operand.flags.replace(/[dg]/g, "") : "";
  if (flags !== "" && flags !== "i") {
    throw new UnQueryError("REGEX_UNSUPPORTED_FAIL", "translation", `the regex flags "${flags}" have no PostgreSQL form (only i, as ~*)`, path);
  }
  if (!storable(pattern)) throw new UnQueryError("REGEX_UNSUPPORTED_FAIL", "translation", "a regex pattern with U+0000 or a lone surrogate cannot be bound as PostgreSQL text", path);
  return { operator: flags === "i" ? "~*" : "~", pattern };
}

/** LIKE_ESCAPE: `\` as the escape character, written so it does not depend on standard_conforming_strings. */
export const LIKE_ESCAPE = "ESCAPE E'\\\\'";
