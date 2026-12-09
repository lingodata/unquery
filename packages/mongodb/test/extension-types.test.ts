// D51: the translator's codec (S34) and the native forms of values without a BSON equivalent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Binary, bson, Decimal128, MaxKey, MinKey, ObjectId, Timestamp } from "@ecson/bson";
import { createCodec, Rel, UnknownTag } from "@ecson/core";
import { condition, evaluate, parseJsonFilter } from "@unquery/core";
import type { JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { num, numIn, plainOf } from "./forms.ts";
import { defaultNativeValue, encodeOperand, encodeValue, toMongoFilter, type Ejson, type NativeValue } from "@unquery/mongodb";

const withBson = createCodec({ types: [bson] });
const setsOff = createCodec({ typeSets: { references: false, error: false } });
const OID = "507f1f77bcf86cd799439011";

// Parsed and translated with the same codec, as a provider does with the parser's codec.
const t = (input: Record<string, JsonValue>, ecson = withBson) => toMongoFilter(parseJsonFilter(input, { ecson }), { ecson });

test("BSON values of @ecson/bson become their canonical Extended JSON v2 forms", () => {
  assert.deepEqual(t({ p: { $numberDecimal: "1.50" } }), num("p", "$eq", { $numberDecimal: "1.50" }));
  assert.deepEqual(t({ _id: { $oid: OID.toUpperCase() } }), { _id: { $eq: { $oid: OID } } });
  assert.deepEqual(t({ b: { $binary: { base64: "AQID", subType: "04" } } }), { b: { $eq: { $binary: { base64: "AQID", subType: "04" } } } });
  assert.deepEqual(t({ ts: { $timestamp: { t: 5, i: 1 } } }), { ts: { $eq: { $timestamp: { t: 5, i: 1 } } } });
  assert.deepEqual(t({ k: { $minKey: 1 } }), { k: { $eq: { $minKey: 1 } } });
  assert.deepEqual(t({ k: { $maxKey: 1 } }), { k: { $eq: { $maxKey: 1 } } });
});

test("a Decimal128 range operand is translated with the codec (EQUALITY_DECIMAL, ORDER_TYPES)", () => {
  assert.deepEqual(t({ p: { "@gt": { $numberDecimal: "10.5" } } }), num("p", "$gt", { $numberDecimal: "10.5" }));
  assert.deepEqual(t({ p: { "@in": [{ $numberDecimal: "1" }, { $oid: OID }] } }), { $or: [{ p: { $in: [{ $oid: OID }] } }, ...numIn("p", [{ $numberDecimal: "1" }]).$or] });
});

test("hand-built conditions with @ecson/bson class values", () => {
  const options = { ecson: withBson };
  const cases: [unknown, unknown][] = [
    [new Decimal128("-0"), { $numberDecimal: "-0" }],
    [new ObjectId(OID), { $oid: OID }],
    [new Binary(new Uint8Array([1, 2, 3])), { $binary: { base64: "AQID", subType: "00" } }],
    [new Timestamp({ t: 1, i: 2 }), { $timestamp: { t: 1, i: 2 } }],
    [new MinKey(), { $minKey: 1 }],
    [new MaxKey(), { $maxKey: 1 }],
  ];
  for (const [value, form] of cases) {
    const expected = value instanceof Decimal128 ? num("a", "$eq", form) : { a: { $eq: form } };
    assert.deepEqual(toMongoFilter(condition(["a"], "eq", value, withBson), options), expected);
    assert.deepEqual(encodeOperand(value, options), form);
  }
});

test("without the codec a Decimal128 is outside the model and fails explicitly (JSON_OPERANDS_IN_MODEL, S34)", () => {
  assertCode(() => toMongoFilter(condition(["a"], "eq", new Decimal128("1"))), "JSON_OPERANDS_IN_MODEL", "operand");
});

test("a range on a BSON value other than a decimal fails in the core (ORDER_TYPES)", () => {
  assertCode(() => t({ _id: { "@gt": { $oid: OID } } }), "ORDER_TYPES", "operand");
});

test("BSON tags read as unknown tags are validated through @ecson/bson", () => {
  assert.deepEqual(t({ b: { $binary: { base64: "AQID", subType: "00" } } }, undefined), { b: { $eq: { $binary: { base64: "AQID", subType: "00" } } } });
  for (const operand of [new UnknownTag("$binary", { base64: 1, subType: "00" }), new UnknownTag("$timestamp", { t: -1, i: 0 }), new UnknownTag("$minKey", 2)]) {
    assertCode(() => toMongoFilter(condition(["a"], "eq", operand)), "NO_COERCION", "translation");
  }
});

test("default: a $rel collection object with one id is a DBRef (D51)", () => {
  assert.deepEqual(t({ author: { $rel: { collection: "users", id: "u1" } } }, undefined), { author: { $eq: { $ref: "users", $id: "u1" } } });
  assert.deepEqual(t({ author: { $rel: { collection: "users", id: { $oid: OID } } } }, undefined), { author: { $eq: { $ref: "users", $id: { $oid: OID } } } });
  // A numeric id: the same DBRef, and an `$expr` on the type of `$id` (D53).
  assert.deepEqual(plainOf(t({ author: { $rel: { collection: "users", id: { $bigint: "42" } } } }, undefined)), {
    author: { $eq: { $ref: "users", $id: { $numberLong: "42" } } },
  });
  assert.deepEqual(plainOf(toMongoFilter(condition(["author"], "eq", new Rel({ collection: "users", id: 7 })))), { author: { $eq: { $ref: "users", $id: { $numberInt: "7" } } } });
  // Same form whether $rel is a Rel or, with the References set off, an unknown tag (they compare equal, D49).
  assert.deepEqual(t({ author: { $rel: { collection: "users", id: "u1" } } }, setsOff), { author: { $eq: { $ref: "users", $id: "u1" } } });
  assert.deepEqual(t({ author: { "@in": [{ $rel: { collection: "users", id: "u1" } }, null] } }, undefined), {
    author: { $in: [{ $ref: "users", $id: "u1" }, null] },
  });
});

test("default: other $rel forms and $error have no MongoDB form (NO_COERCION, TYPE_UNSUPPORTED_FAIL)", () => {
  const refs: JsonValue[] = [
    "https://example.com/u/42",
    "<https://example.com/u/42>; rel=\"author\"",
    { href: "https://example.com/u/42" },
    { collection: "tags", ids: ["a", "b"] },
    { collection: "users", id: "u1", data: { name: "Ana" } },
    ["https://example.com/a"],
    null,
  ];
  for (const ref of refs) {
    const error = assertCode(() => t({ a: { $rel: ref } }, undefined), "NO_COERCION", "translation");
    assert.match(error.message, /nativeValue/);
  }
  assertCode(() => t({ a: { $error: { name: "TypeError", message: "x" } } }, undefined), "NO_COERCION", "translation");
});

test("nativeValue gives the provider's form first; undefined falls back to the default (D51)", () => {
  const seen: string[] = [];
  const nativeValue: NativeValue = ({ tag, payload, value, encode }): Ejson | undefined => {
    seen.push(tag);
    if (tag === "$rel" && typeof payload === "string") return payload; // a URI stored as a string
    if (tag === "$error") return { name: encode((value as Error).name), message: encode((value as Error).message) };
    if (tag === "$instant") return { $date: { $numberLong: String(Date.parse(payload as string)) } };
    return undefined;
  };
  const options = { nativeValue };
  assert.deepEqual(toMongoFilter(parseJsonFilter({ a: { $rel: "urn:isbn:9780262033848" } }), options), { a: { $eq: "urn:isbn:9780262033848" } });
  assert.deepEqual(toMongoFilter(parseJsonFilter({ a: { $rel: { collection: "users", id: "u1" } } }), options), { a: { $eq: { $ref: "users", $id: "u1" } } });
  assert.deepEqual(toMongoFilter(parseJsonFilter({ e: { $error: { name: "RangeError", message: "x" } } }), options), { e: { $eq: { name: "RangeError", message: "x" } } });
  assert.deepEqual(toMongoFilter(parseJsonFilter({ t: { "@gte": { $instant: "2026-01-01T00:00:00Z" } } }), options), {
    t: { $gte: { $date: { $numberLong: "1767225600000" } } },
  });
  assertCode(() => toMongoFilter(parseJsonFilter({ s: { $set: [1] } }), options), "NO_COERCION", "translation");
  assert.deepEqual(seen, ["$rel", "$rel", "$error", "$instant", "$set"]);
  // Core types with a BSON form never reach the hook.
  toMongoFilter(parseJsonFilter({ d: { $date: "2026-01-01T00:00:00Z" }, n: { $bigint: "1" } }), options);
  assert.equal(seen.length, 5);
});

test("defaultNativeValue is exported for providers that compose their own", () => {
  const encode = (v: unknown) => encodeOperand(v);
  assert.deepEqual(defaultNativeValue({ tag: "$rel", payload: { collection: "c", id: "x" }, value: undefined, encode }), { $ref: "c", $id: "x" });
  assert.equal(defaultNativeValue({ tag: "$rel", payload: "urn:x:y", value: undefined, encode }), undefined);
  assert.equal(defaultNativeValue({ tag: "$set", payload: [], value: undefined, encode }), undefined);
});

test("the elemMatch check over an element without fields uses the codec", () => {
  const ecson = withBson;
  const filter = parseJsonFilter({ items: { "@elemMatch": { price: { $numberDecimal: "1.5" } } } }, { ecson });
  assert.equal(evaluate(filter, { items: [{ price: new Decimal128("1.50") }] }, { ecson }), true);
  assert.deepEqual(toMongoFilter(filter, { ecson }), { items: { $elemMatch: num("price", "$eq", { $numberDecimal: "1.5" }) } });
});

test("encodeValue writes documents with the same mapping (REPR_NATIVE_STORAGE)", () => {
  const doc = {
    _id: new ObjectId(OID),
    name: "Ana",
    total: new Decimal128("10.50"),
    count: 3,
    big: 2n ** 40n,
    at: new Date(0),
    author: new Rel({ collection: "users", id: "u1" }),
    tags: ["a", undefined, { x: 1, y: 2 }],
    gone: undefined,
  };
  assert.deepEqual(encodeValue(doc, { ecson: withBson }), {
    _id: { $oid: OID },
    name: "Ana",
    total: { $numberDecimal: "10.50" },
    count: { $numberInt: "3" },
    big: { $numberLong: "1099511627776" },
    at: { $date: { $numberLong: "0" } },
    author: { $ref: "users", $id: "u1" },
    tags: ["a", null, { x: { $numberInt: "1" }, y: { $numberInt: "2" } }],
  });
  assert.deepEqual(Object.keys(encodeValue({ b: 1, a: 2 }) as object), ["b", "a"]);
  assertCode(() => encodeValue({ a: { $where: 1 } }), "PATH_DOT_NOTATION", "translation");
  assertCode(() => encodeValue({ "a.b": 1 }), "PATH_DOT_NOTATION", "translation");
  assertCode(() => encodeValue({ a: new Set([1]) }), "NO_COERCION", "translation");
  assertCode(() => encodeValue({ a: () => 1 }), "NO_COERCION", "translation");
  assertCode(() => encodeValue(new Decimal128("1")), "NO_COERCION", "translation"); // without the @ecson/bson codec
});

test("a nativeValue that returns null gives null; only undefined falls back", () => {
  const nativeValue: NativeValue = ({ tag, payload }) => (tag === "$rel" && payload === null ? null : undefined);
  assert.deepEqual(encodeValue({ a: new Rel(null) }, { nativeValue }), { a: null });
  assertCode(() => encodeValue({ a: new Rel(null) }), "NO_COERCION", "translation");
});

test("deep or circular values fail with SEC_LIMITS_FAIL, not RangeError", () => {
  let deep: unknown = 1;
  for (let i = 0; i < 200_000; i++) deep = [deep];
  assertCode(() => encodeValue({ a: deep }), "SEC_LIMITS_FAIL", "limit");
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assertCode(() => encodeValue(circular), "SEC_LIMITS_FAIL", "limit");
  assertCode(() => encodeValue({ ["a\0b"]: 1 }), "PATH_DOT_NOTATION", "translation");
});
