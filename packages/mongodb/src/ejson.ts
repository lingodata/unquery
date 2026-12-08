import { typeOf, UnQueryError } from "@unquery/core";

/** Canonical Extended JSON v2 value: plain JSON. */
export type Ejson = null | boolean | string | Ejson[] | { [key: string]: Ejson };

const INT32_MIN = -(2 ** 31);
const INT32_MAX = 2 ** 31 - 1;

// S14: numbers are emitted as native BSON numbers; MongoDB compares int32, int64, double and
// Decimal128 as one family, so the translator assumes a field keeps a single numeric ECSON type.
function encodeNumber(value: number): Ejson {
  if (Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX && !Object.is(value, -0)) {
    return { $numberInt: String(value) };
  }
  if (Object.is(value, -0)) return { $numberDouble: "-0.0" };
  return { $numberDouble: String(value) }; // 1.5, 1099511627776, "Infinity", "-Infinity", "NaN"
}

function operandError(code: string, message: string): UnQueryError {
  return new UnQueryError(code, "translation", message);
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

function encodeUnknownTag(value: unknown): Ejson {
  // Duck-typed (typeOf already established it is an ECSON UnknownTag), so no runtime dependency on @ecson/core.
  const { tag, value: payload } = value as { tag: string; value: unknown };
  if (tag === "$oid" && typeof payload === "string" && OBJECT_ID.test(payload)) return { $oid: payload.toLowerCase() };
  if (tag === "$numberDecimal" && typeof payload === "string") return { $numberDecimal: payload };
  throw operandError("NO_COERCION", `the MongoDB translator has no storage mapping for the tag "${tag}" with this value`);
}

/**
 * Encodes a filter operand as canonical Extended JSON v2 (D25).
 *
 * Typed ECSON values: Date -> $date/$numberLong, bigint -> $numberLong, UnknownTag $oid and
 * $numberDecimal (@ecson/bson is not available, so they arrive as UnknownTag). Everything else
 * without a MongoDB storage mapping fails with NO_COERCION.
 */
export function encodeOperand(value: unknown): Ejson {
  const type = typeOf(value);
  switch (type) {
    case "null":
    case "boolean":
    case "string":
      return value as null | boolean | string;
    case "number":
      return encodeNumber(value as number);
    case "array":
      return (value as unknown[]).map(encodeOperand);
    case "object":
      return encodeObject(value as Record<string, unknown>);
    case "date": {
      const ms = (value as Date).getTime();
      if (Number.isNaN(ms)) throw operandError("NO_COERCION", "an invalid Date has no MongoDB representation");
      return { $date: { $numberLong: String(ms) } };
    }
    case "bigint": {
      const n = value as bigint;
      if (n < INT64_MIN || n > INT64_MAX) throw operandError("NO_COERCION", "a bigint outside the signed 64-bit range has no MongoDB representation");
      return { $numberLong: n.toString() };
    }
    case "decimal": // EQUALITY_DECIMAL, D38: Decimal128 text, compared by value by MongoDB
    case "unknown-tag":
      return encodeUnknownTag(value);
    default:
      throw operandError("NO_COERCION", `the MongoDB translator has no storage mapping for the type "${type}"`);
  }
}

function encodeObject(object: Record<string, unknown>): Ejson {
  const keys = Object.keys(object);
  // S15: MongoDB compares documents by key order, the model by key set, so only one key is exact.
  if (keys.length > 1) {
    throw operandError("OPS_CORE", "an object operand with more than one key is not supported (MongoDB compares documents by key order)");
  }
  const result: { [key: string]: Ejson } = {};
  for (const key of keys) {
    if (key.startsWith("$") || key.includes(".")) {
      throw operandError("OPS_CORE", `object operand key "${key}" must not start with "$" or contain "."`);
    }
    // defineProperty keeps a key such as "__proto__" as an own property
    Object.defineProperty(result, key, { value: encodeOperand(object[key]), enumerable: true, writable: true, configurable: true });
  }
  return result;
}
