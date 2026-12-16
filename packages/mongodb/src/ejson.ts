import type { Path } from "@unquery/core";
import { bson } from "@ecson/bson";
import { createCodec, decode, isTypedValue, type Codec, type JsonValue } from "@ecson/core";
import { typeOf, UnQueryError } from "@unquery/core";

/** Canonical Extended JSON v2 value: plain JSON. */
export type Ejson = null | boolean | string | Ejson[] | { [key: string]: Ejson };

/**
 * A value with no built-in MongoDB form, handed to {@link MongoOptions.nativeValue} (D51): the ECSON
 * typed value the codec writes for it (`{ [tag]: payload }`) and the host value itself.
 */
export interface NativeContext {
  /** ECSON tag, such as `$rel`, `$error`, `$instant` or an application tag. */
  readonly tag: string;
  /** The tag's value in the ECSON tree (nested values are ECSON trees too). */
  readonly payload: JsonValue;
  /** The host value (a `Rel`, an `Error`, a Temporal value, an `UnknownTag`, an application object). */
  readonly value: unknown;
  /** Encodes a host value nested in this one, with the same options. */
  encode(value: unknown): Ejson;
}

/**
 * Native form chosen by a provider (REPR_NATIVE_STORAGE of the CRUD API Base): canonical Extended JSON v2,
 * or `undefined` to leave the value to {@link defaultNativeValue}, and then to fail.
 */
export type NativeValue = (context: NativeContext) => Ejson | undefined;

/** Options of the translator and of the encoders. */
export interface MongoOptions {
  /**
   * Codec the filter's operands were decoded with, usually the one given to the parser and to the
   * evaluator (`ParseOptions.ecson`, `MatchOptions.ecson`, D47). Without it, the default `@ecson/core`
   * codec (core types, References and Error, D49).
   */
  ecson?: Codec;
  /** Native form of values without a BSON equivalent (D51); see {@link NativeValue}. */
  nativeValue?: NativeValue;
  /**
   * COLLATION_RESOLVE (D63): the declared collation of the field at `path` (the CRUD Schema's `collation`), for the
   * conditions that name none; `undefined` means `exact`. Not asked inside an `elemMatch` operand (relative paths).
   */
  collation?: (path: Path) => string | undefined;
  /**
   * D65: the largest complexity of a `regex` operand (`regexComplexity` of `@unquery/core`); default
   * `DEFAULT_MAX_REGEX_COMPLEXITY` (2), `Infinity` turns the check off. Above it, `SEC_LIMITS_FAIL`.
   */
  maxRegexComplexity?: number;
}

const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

// The default model (D49), as in the evaluator; and the BSON type set, whose ECSON forms are the canonical
// Extended JSON v2 forms (ECSON section 4.1), to validate a BSON value and write it canonically.
const defaultCodec: Codec = createCodec();
const bsonCodec: Codec = createCodec({ types: [bson] });
const BSON_TAGS: ReadonlySet<string> = new Set(["$oid", "$numberDecimal", "$binary", "$timestamp", "$minKey", "$maxKey"]);
// Nesting ceiling of a value (ECSON's own ceiling): deeper or circular input fails with SEC_LIMITS_FAIL
// instead of overflowing the stack (filters are already bounded by assertBuiltinDepth, D20).
const MAX_DEPTH = 1000;

function noCoercion(message: string): UnQueryError {
  return new UnQueryError("NO_COERCION", "translation", message);
}

// S14: numbers are emitted as native BSON numbers (int or double); MongoDB compares int32, int64, double and
// Decimal128 as one family, so the translator restricts each comparison to the operand's BSON types (D53).
function encodeNumber(value: number): Ejson {
  if (Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX && !Object.is(value, -0)) {
    return { $numberInt: String(value) };
  }
  if (Object.is(value, -0)) return { $numberDouble: "-0.0" };
  return { $numberDouble: String(value) }; // 1.5, 1099511627776, "Infinity", "-Infinity", "NaN"
}

/**
 * D51 default: a `$rel` collection object with a single `id` and no `data` is a DBRef
 * (`{ "$ref": collection, "$id": id }`), MongoDB's own convention for a reference to a document of a
 * collection (REF_COLLECTION_SAME_SOURCE). Every other value has no default and fails: the other `$rel`
 * forms (URI, Link header, link object, `ids`, `null`), which MongoDB has no type for; `ids` and `data`
 * also because an array of DBRefs would match a single one by array traversal, and stored references
 * never hold `data` (REF_COLLECTION_DATA).
 */
export function defaultNativeValue(context: NativeContext): Ejson | undefined {
  if (context.tag !== "$rel") return undefined;
  const ref = context.payload;
  if (typeof ref !== "object" || ref === null || Array.isArray(ref)) return undefined;
  const keys = Object.keys(ref);
  if (keys.length !== 2 || typeof ref.collection !== "string" || !Object.hasOwn(ref, "id")) return undefined;
  return { $ref: ref.collection, $id: context.encode(decode(ref.id as JsonValue)) };
}

interface Walk {
  codec: Codec;
  native?: NativeValue;
  // Objects of a filter operand: one key only (S15), keys checked with OPS_CORE. Of a document: any
  // number of keys, `undefined` members left out (NULL_UNDEFINED).
  document: boolean;
  depth: number;
}

// A value without a core BSON form, written as its ECSON typed value: BSON tags are canonical Extended
// JSON v2 already; anything else is the provider's (nativeValue), then the default's, or fails.
function encodeTyped(value: unknown, walk: Walk): Ejson {
  let tree: unknown;
  let reason = "";
  try {
    tree = walk.codec.encode(value);
  } catch (error) {
    reason = ` (${error instanceof Error ? error.message : String(error)})`;
  }
  const type = typeOf(value);
  if (!isTypedValue(tree)) throw noCoercion(`the MongoDB translator has no storage mapping for the type "${type}"${reason}`);
  const tag = Object.keys(tree)[0] as string;
  const payload = tree[tag] as JsonValue;
  if (BSON_TAGS.has(tag)) {
    try {
      return bsonCodec.encode(bsonCodec.decode(tree)) as Ejson;
    } catch {
      throw noCoercion(`the MongoDB translator has no storage mapping for the tag "${tag}" with this value`);
    }
  }
  const context: NativeContext = { tag, payload, value, encode: (nested) => encode(nested, { ...walk, depth: walk.depth + 1 }) };
  // `null` is a form too (an empty reference stored as null); only `undefined` falls back.
  const provided = walk.native?.(context);
  const native = provided !== undefined ? provided : defaultNativeValue(context);
  if (native === undefined) {
    throw noCoercion(`the MongoDB translator has no storage mapping for the tag "${tag}" (type "${type}"); a provider can give one with the nativeValue option`);
  }
  return native;
}

function encode(value: unknown, walk: Walk): Ejson {
  if (walk.depth > MAX_DEPTH) throw new UnQueryError("SEC_LIMITS_FAIL", "limit", `a value nested deeper than ${MAX_DEPTH} levels (or circular) cannot be encoded`);
  const type = typeOf(value);
  switch (type) {
    case "null":
    case "boolean":
    case "string":
      return value as null | boolean | string;
    case "number":
      return encodeNumber(value as number);
    case "array":
      // NULL_UNDEFINED_ELEMENT: an undefined element of a document is null, as the driver writes it.
      return (value as unknown[]).map((v) => (walk.document && v === undefined ? null : encode(v, { ...walk, depth: walk.depth + 1 })));
    case "object":
      return encodeObject(value as Record<string, unknown>, walk);
    case "date": {
      const ms = (value as Date).getTime();
      if (Number.isNaN(ms)) throw noCoercion("an invalid Date has no MongoDB representation");
      return { $date: { $numberLong: String(ms) } };
    }
    case "bigint": {
      const n = value as bigint;
      if (n < INT64_MIN || n > INT64_MAX) throw noCoercion("a bigint outside the signed 64-bit range has no MongoDB representation");
      return { $numberLong: n.toString() };
    }
    default:
      // EQUALITY_DECIMAL, D38: a core decimal is a $numberDecimal; ObjectId, Decimal128, Binary and the
      // other BSON values of @ecson/bson, unknown tags, and every type without a BSON form (D51).
      return encodeTyped(value, walk);
  }
}

function encodeObject(object: Record<string, unknown>, walk: Walk): Ejson {
  const keys = Object.keys(object).filter((key) => !(walk.document && object[key] === undefined));
  // S15: MongoDB compares documents by key order, the model by key set, so only one key is exact.
  if (!walk.document && keys.length > 1) {
    throw new UnQueryError("OPS_CORE", "translation", "an object operand with more than one key is not supported (MongoDB compares documents by key order)");
  }
  const result: { [key: string]: Ejson } = {};
  for (const key of keys) {
    if (walk.document && key.includes("\0")) throw new UnQueryError("PATH_DOT_NOTATION", "translation", "a member name with U+0000 cannot be stored in BSON");
    if (key.startsWith("$") || key.includes(".")) {
      // A filter operand would be read as an operator or a path (SEC_BOUND_PARAMETERS); a stored member
      // could not be reached by a filter path (PATH_DOT_NOTATION).
      if (walk.document) throw new UnQueryError("PATH_DOT_NOTATION", "translation", `member name "${key}" cannot be reached by a MongoDB filter path`);
      throw new UnQueryError("OPS_CORE", "translation", `object operand key "${key}" must not start with "$" or contain "."`);
    }
    // defineProperty keeps a key such as "__proto__" as an own property
    Object.defineProperty(result, key, { value: encode(object[key], { ...walk, depth: walk.depth + 1 }), enumerable: true, writable: true, configurable: true });
  }
  return result;
}

/**
 * Encodes a filter operand as canonical Extended JSON v2 (D25, D51).
 *
 * Core values: numbers as `$numberInt` or `$numberDouble`, `bigint` as `$numberLong`, `Date` as `$date`,
 * arrays, and objects with a single key (S15). BSON values (`ObjectId`, `Decimal128`, `Binary`,
 * `Timestamp`, `MinKey`, `MaxKey` of `@ecson/bson`, the core decimal, and the same tags read as unknown
 * tags) in their canonical forms. Anything else goes to `options.nativeValue`, then to
 * {@link defaultNativeValue}, and fails with NO_COERCION when neither gives a form.
 */
export function encodeOperand(value: unknown, options?: MongoOptions): Ejson {
  return encode(value, { codec: options?.ecson ?? defaultCodec, native: options?.nativeValue, document: false, depth: 0 });
}

/**
 * Encodes a value to store (a document or a member of one) with the same mapping as filter operands
 * (D51), so a provider stores what the translator's filters compare against (REPR_NATIVE_STORAGE). Objects
 * keep every member in order; an `undefined` member is left out and an `undefined` element is `null`
 * (NULL_UNDEFINED, NULL_UNDEFINED_ELEMENT). A member name that starts with `$` or holds `.` fails
 * (PATH_DOT_NOTATION): no filter path could reach it.
 */
export function encodeValue(value: unknown, options?: MongoOptions): Ejson {
  return encode(value, { codec: options?.ecson ?? defaultCodec, native: options?.nativeValue, document: true, depth: 0 });
}
