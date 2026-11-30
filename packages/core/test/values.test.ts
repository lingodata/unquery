import assert from "node:assert/strict";
import { test } from "node:test";
import { decode as dec, createCodec } from "@ecson/core";
import { compareValues, MISSING, typeOf, valuesEqual } from "@unquery/core";
import { isOrderable } from "../src/values.ts";

const Temporal = (globalThis as { Temporal?: any }).Temporal;
const noTemporal = Temporal === undefined;

test("1 equals 1.0 and NaN equals NaN", () => {
  assert.ok(valuesEqual(1, 1.0));
  assert.ok(valuesEqual(NaN, NaN));
  assert.ok(valuesEqual(-0, 0));
});
test("bigint never equals number", () => assert.equal(valuesEqual(1n, 1), false));
test("bigint equals bigint", () => assert.ok(valuesEqual(10n, 10n)));
test("object equality ignores key order", () =>
  assert.ok(valuesEqual({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })));
test("object equality needs the same keys", () => {
  assert.equal(valuesEqual({ a: 1 }, { a: 1, b: 2 }), false);
  // NULL_UNDEFINED: a member holding undefined is missing.
  assert.ok(valuesEqual({ a: undefined }, {}));
  assert.equal(valuesEqual({ a: undefined }, { a: null }), false);
});
test("array equality keeps order", () => assert.equal(valuesEqual([1, 2], [2, 1]), false));
test("an undefined element equals null (NULL_UNDEFINED_ELEMENT)", () => {
  assert.ok(valuesEqual([1, undefined], [1, null]));
  assert.equal(valuesEqual([undefined], []), false);
});
test("null, undefined and missing are distinct types (S13)", () => {
  assert.equal(valuesEqual(null, undefined), false);
  assert.equal(valuesEqual(null, MISSING), false);
  assert.ok(valuesEqual(undefined, undefined));
});
test("different types are never equal (NO_COERCION)", () => {
  assert.equal(valuesEqual("1", 1), false);
  assert.equal(valuesEqual(0, false), false);
  assert.equal(valuesEqual([], {}), false);
});
test("dates compare by instant; invalid equals invalid", () => {
  assert.ok(valuesEqual(new Date(5), new Date(5)));
  assert.equal(valuesEqual(new Date(5), new Date(6)), false);
  assert.ok(valuesEqual(new Date(NaN), new Date("x")));
  assert.equal(valuesEqual(new Date(5), 5), false);
});
test("regexps compare by source and flags", () => {
  assert.ok(valuesEqual(/a+/i, new RegExp("a+", "i")));
  assert.equal(valuesEqual(/a+/i, /a+/), false);
});
test("sets and maps compare without order", () => {
  assert.ok(valuesEqual(new Set([1, { a: 1 }]), new Set([{ a: 1 }, 1])));
  assert.equal(valuesEqual(new Set([1, 2]), new Set([1, 3])), false);
  assert.ok(valuesEqual(new Map<unknown, unknown>([["a", 1], [{ k: 1 }, [2]]]), new Map<unknown, unknown>([[{ k: 1 }, [2]], ["a", 1]])));
  assert.equal(valuesEqual(new Map([["a", 1]]), new Map([["a", 2]])), false);
  assert.equal(valuesEqual(new Set([{ a: 1 }, { a: 1 }]), new Set([{ a: 1 }, { a: 2 }])), false);
});
test("bytes compare by type and content", () => {
  assert.ok(valuesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])));
  assert.equal(valuesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(valuesEqual(new Uint8Array([1, 0]), new Uint16Array([1])), false);
  assert.ok(valuesEqual(new Uint8Array([1, 2]).buffer, new Uint8Array([1, 2]).buffer));
  assert.ok(valuesEqual(new Uint8Array([9, 1, 2]).subarray(1), new Uint8Array([1, 2])));
  assert.equal(typeOf(new DataView(new ArrayBuffer(2))), "bytes");
});
test("typeOf classifies values", () => {
  assert.equal(typeOf(MISSING), "missing");
  assert.equal(typeOf(null), "null");
  assert.equal(typeOf(undefined), "undefined");
  assert.equal(typeOf(1), "number");
  assert.equal(typeOf(1n), "bigint");
  assert.equal(typeOf("s"), "string");
  assert.equal(typeOf(true), "boolean");
  assert.equal(typeOf(new Date()), "date");
  assert.equal(typeOf(/x/), "regexp");
  assert.equal(typeOf([]), "array");
  assert.equal(typeOf({}), "object");
  assert.equal(typeOf(Object.create(null)), "object");
  assert.equal(typeOf(new Set()), "set");
  assert.equal(typeOf(new Map()), "map");
  assert.equal(typeOf(new ArrayBuffer(1)), "bytes");
  assert.equal(typeOf(new (class X {})()), "other");
  assert.equal(typeOf(() => 1), "other");
});
test("strings order by code point", () => assert.equal(compareValues("\u{1F600}", "￿"), 1));
test("string order basics", () => {
  assert.equal(compareValues("a", "b"), -1);
  assert.equal(compareValues("ab", "a"), 1);
  assert.equal(compareValues("B", "a"), -1);
  assert.equal(compareValues("x", "x"), 0);
});
test("numbers, bigints and dates order", () => {
  assert.equal(compareValues(2, 10), -1);
  assert.equal(compareValues(10n, 2n), 1);
  assert.equal(compareValues(new Date(1), new Date(1)), 0);
  assert.equal(compareValues(new Date(1), new Date(NaN)), undefined);
  assert.equal(compareValues(NaN, 1), undefined);
});
test("different types are not comparable", () => assert.equal(compareValues(1, "1"), undefined));
test("bigint and number are not comparable (S04)", () => assert.equal(compareValues(1n, 2), undefined));
test("booleans are not orderable", () => assert.equal(isOrderable(true), false));
test("orderable types (D12)", () => {
  for (const v of [1, "a", 1n, new Date(0)]) assert.ok(isOrderable(v));
  for (const v of [null, NaN, new Date(NaN), [1], {}, undefined, MISSING]) assert.equal(isOrderable(v), false);
});
(noTemporal ? test.skip : test)("Temporal values: equals and compare", () => {
  const d1 = Temporal.PlainDate.from("2024-01-01");
  const d2 = Temporal.PlainDate.from("2024-02-01");
  assert.equal(typeOf(d1), "plaindate");
  assert.ok(valuesEqual(d1, Temporal.PlainDate.from("2024-01-01")));
  assert.equal(compareValues(d1, d2), -1);
  assert.ok(isOrderable(Temporal.Instant.from("2024-01-01T00:00:00Z")));
  assert.equal(isOrderable(Temporal.PlainMonthDay.from("01-01")), false);
  assert.equal(compareValues(d1, Temporal.PlainDateTime.from("2024-01-01T00:00")), undefined);
});

test("UnknownTag equality ignores key order", () => {
  const a = dec({ $foo: { a: 1, b: [1, { c: 2, d: 3 }] } });
  const b = dec({ $foo: { b: [1, { d: 3, c: 2 }], a: 1 } });
  assert.equal(typeOf(a), "unknown-tag");
  assert.ok(valuesEqual(a, b));
  assert.equal(valuesEqual(a, dec({ $foo: { a: 1, b: [1, { c: 2, d: 4 }] } })), false);
  assert.equal(valuesEqual(a, dec({ $bar: { a: 1, b: [1, { c: 2, d: 3 }] } })), false);
  assert.equal(valuesEqual(dec({ $foo: [1, 2] }), dec({ $foo: [2, 1] })), false);
});
test("UnknownTag is not a plain object and not orderable", () => {
  const u = dec({ $foo: 1 });
  assert.equal(valuesEqual(u, { tag: "$foo", value: 1 }), false);
  assert.equal(isOrderable(u), false);
  assert.equal(compareValues(u, u), undefined);
});
test("ECSON dates and bigints compare", () => {
  assert.equal(compareValues(dec({ $date: "2024-06-01T00:00:00.000Z" }), dec({ $date: "2024-01-01T00:00:00.000Z" })), 1);
  assert.equal(compareValues(dec({ $bigint: "10" }), dec({ $bigint: "9" })), 1);
  assert.equal(valuesEqual(dec({ $number: "NaN" }), NaN), true);
});
test("opaque and native Temporal mix through their string form", () => {
  const opaque = createCodec({ temporal: "opaque" });
  const a = opaque.decode({ $plaindate: "2024-01-15" });
  const b = dec({ $plaindate: "2024-01-15" }); // native when the runtime has Temporal
  assert.ok(valuesEqual(a, b));
  assert.equal(compareValues(a, dec({ $plaindate: "2024-02-01" })), -1);
  assert.equal(compareValues(dec({ $plaindate: "2024-02-01" }), a), 1);
});
