import assert from "node:assert/strict";
import { test } from "node:test";
import { createCodec, defineType } from "@ecson/core";
import { evaluate, parseJsonFilter, toModelJson, type Filter, type JsonValue } from "@unquery/core";
import { assertCode } from "./helpers.ts";

const p = (input: string | Record<string, JsonValue>) => parseJsonFilter(input);
const m = (input: string | Record<string, JsonValue>) => toModelJson(parseJsonFilter(input));
const cond = (path: string | string[], op: string, operand: unknown) => ({ path: Array.isArray(path) ? path : [path], op, operand });
const nestedAnd = (depth: number): string => '{"@and":['.repeat(depth) + "{}" + "]}".repeat(depth);

test("implicit eq", () => assert.deepEqual(m({ status: "paid" }), cond("status", "eq", "paid")));
test("several keys combine with and", () => assert.deepEqual(m({ a: 1, b: 2 }), { and: [cond("a", "eq", 1), cond("b", "eq", 2)] }));
test("operator object with two operators", () =>
  assert.deepEqual(m({ total: { "@gte": 100, "@lt": 1000 } }), { and: [cond("total", "gte", 100), cond("total", "lt", 1000)] }));
test("single operator is the condition itself", () => assert.deepEqual(m({ total: { "@gt": 1 } }), cond("total", "gt", 1)));
test("field-level @not", () => assert.deepEqual(m({ a: { "@not": { "@gt": 5 } } }), { not: cond("a", "gt", 5) }));
test("field-level @not with two operators negates the conjunction", () =>
  assert.deepEqual(m({ a: { "@not": { "@gt": 1, "@lt": 5 } } }), { not: { and: [cond("a", "gt", 1), cond("a", "lt", 5)] } }));
test("field-level @not next to other operators", () =>
  assert.deepEqual(m({ a: { "@gt": 1, "@not": { "@eq": 3 } } }), { and: [cond("a", "gt", 1), { not: cond("a", "eq", 3) }] }));
test("top-level @and, @or, @nor, @not", () => {
  assert.deepEqual(m({ "@and": [{ a: 1 }, { b: 2 }] }), { and: [cond("a", "eq", 1), cond("b", "eq", 2)] });
  assert.deepEqual(m({ "@or": [{ a: 1 }, { b: 2 }] }), { or: [cond("a", "eq", 1), cond("b", "eq", 2)] });
  assert.deepEqual(m({ "@nor": [{ a: 1 }] }), { nor: [cond("a", "eq", 1)] });
  assert.deepEqual(m({ "@not": { a: 1 } }), { not: cond("a", "eq", 1) });
});
test("logical key next to field keys combines with and, in key order", () =>
  assert.deepEqual(m({ a: 1, "@or": [{ b: 2 }] }), { and: [cond("a", "eq", 1), { or: [cond("b", "eq", 2)] }] }));
test("no flattening of nested and", () => assert.deepEqual(m({ "@and": [{ "@and": [{ a: 1 }] }] }), { and: [{ and: [cond("a", "eq", 1)] }] }));
test("quoted segment key", () => assert.deepEqual(m({ '"Total.value"': { "@gt": 10 } }), cond(["Total.value"], "gt", 10)));
test("dotted key is a nested path", () => assert.deepEqual(m({ "address.city": "Recife" }), cond(["address", "city"], "eq", "Recife")));
test("object operand is eq", () => assert.deepEqual(m({ shipping: { carrier: "acme" } }), cond("shipping", "eq", { carrier: "acme" })));
test("array operand is eq", () => assert.deepEqual(m({ tags: ["a", "b"] }), cond("tags", "eq", ["a", "b"])));
test("explicit @eq with @-keyed object", () => assert.deepEqual(m({ shipping: { "@eq": { "@id": 1 } } }), cond("shipping", "eq", { "@id": 1 })));
test("empty operator object is eq {}", () => assert.deepEqual(m({ a: {} }), cond("a", "eq", {})));
test("{} matches everything", () => assert.deepEqual(m({}), { and: [] }));
test("input may be JSON text", () => assert.deepEqual(m('{"a":{"@in":[1,2]}}'), cond("a", "in", [1, 2])));
test("mixed object rejected", () => {
  assertCode(() => p({ a: { "@gt": 1, b: 2 } }), "JSON_OPERATOR_OBJECT", "syntax");
});
test("mixed object rejected inside @not", () => {
  assertCode(() => p({ a: { "@not": { "@gt": 1, b: 2 } } }), "JSON_OPERATOR_OBJECT");
});
test("@not under a field needs a non-empty operator object", () => {
  assertCode(() => p({ a: { "@not": {} } }), "JSON_OPERATOR_OBJECT");
  assertCode(() => p({ a: { "@not": 5 } }), "JSON_OPERATOR_OBJECT");
  assertCode(() => p({ a: { "@not": [1] } }), "JSON_OPERATOR_OBJECT");
});
test("unknown field operator", () => {
  assertCode(() => p({ a: { "@foo": 1 } }), "OPS_UNSUPPORTED_FAIL", "unsupported");
});
test("unknown field operator is reported before its operand is decoded", () => {
  assertCode(() => p({ a: { "@foo": { $bigint: "01" } } }), "OPS_UNSUPPORTED_FAIL");
});
test("prototype names are not operators", () => {
  assertCode(() => p({ a: { "@__proto__": 1 } }), "OPS_UNSUPPORTED_FAIL");
});
test("unknown top-level @ key", () => {
  assertCode(() => p({ "@eq": 1 }), "JSON_FILTER", "syntax");
  assertCode(() => p({ "@foo": 1 }), "JSON_FILTER");
});
test("empty lists rejected (JSON_EMPTY_LISTS)", () => {
  for (const f of [{ "@or": [] }, { "@and": [] }, { "@nor": [] }, { a: { "@in": [] } }, { a: { "@nin": [] } }, { a: { "@all": [] } }]) {
    assertCode(() => p(f as never), "JSON_EMPTY_LISTS", "syntax");
  }
  assert.deepEqual(m({}), { and: [] });
});
test("logical operators need arrays of filters", () => {
  assertCode(() => p({ "@and": { a: 1 } }), "JSON_FILTER");
  assertCode(() => p({ "@or": [1] }), "JSON_FILTER");
  assertCode(() => p({ "@not": [] }), "JSON_FILTER");
  assertCode(() => p({ "@not": null }), "JSON_FILTER");
});
test("non-object filter rejected", () => {
  assertCode(() => p("[1]"), "JSON_FILTER", "syntax");
  assertCode(() => p("null"), "JSON_FILTER");
  assertCode(() => p("5"), "JSON_FILTER");
  assertCode(() => p([1] as never), "JSON_FILTER");
  assertCode(() => p(null as never), "JSON_FILTER");
});
test("invalid JSON text rejected", () => {
  assertCode(() => p('{"a":'), "JSON_FILTER", "syntax");
});
test("path errors surface with their own codes", () => {
  assertCode(() => p({ "": 1 }), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => p({ "a..b": 1 }), "PATH_DOT_NOTATION");
  assertCode(() => p({ $a: 1 }), "PATH_RESERVED_START", "syntax");
  assertCode(() => p({ "a.@b": 1 }), "PATH_RESERVED_START");
});
test("operand validation surfaces D08 codes", () => {
  assertCode(() => p({ a: { "@in": 1 } }), "OPS_CORE", "operand");
  assertCode(() => p({ a: { "@gt": null } }), "ORDER_TYPES", "operand");
  assertCode(() => p({ a: { "@all": [1, 2] , "@size": -1 } }), "OPS_SETS", "operand");
  assertCode(() => p({ a: { "@geoWithin": { type: "Point", coordinates: [0, 0] } } }), "GEO_GEOJSON", "operand");
});
test("geo operators parse (translators decide support)", () =>
  assert.deepEqual(
    m({ loc: { "@near": { point: { type: "Point", coordinates: [1, 2] }, maxDistance: 5 } } }),
    cond("loc", "near", { point: { type: "Point", coordinates: [1, 2] }, maxDistance: 5 }),
  ));
test("typed operand decodes to its type", () => {
  const filter = p({ d: { $date: "2024-01-01T00:00:00.000Z" } });
  assert.equal(filter.type, "condition");
  const operand = (filter as { operand: unknown }).operand;
  assert.ok(operand instanceof Date);
  assert.equal(operand.toISOString(), "2024-01-01T00:00:00.000Z");
  assert.deepEqual(m({ d: { $date: "2024-01-01T00:00:00.000Z" } }), cond("d", "eq", { $date: "2024-01-01T00:00:00.000Z" }));
});
test("typed operand under an operator", () => {
  const filter = p({ d: { "@gte": { $date: "2024-01-01T00:00:00.000Z" } } }) as { operand: unknown };
  assert.ok(filter.operand instanceof Date);
});
test("typed operand inside a list", () => {
  const filter = p({ n: { "@in": [{ $bigint: "1" }, 2] } }) as { operand: unknown[] };
  assert.deepEqual(filter.operand, [1n, 2]);
});
test("escaped key is restored", () => {
  assert.deepEqual((p({ p: { $$price: 10 } }) as { operand: unknown }).operand, { $price: 10 });
  assert.deepEqual(m({ p: { $$price: 10 } }), cond("p", "eq", { $$price: 10 }));
});
test("invalid typed operand fails with JSON_OPERANDS_ECSON", () => {
  assertCode(() => p({ d: { $bigint: "01" } }), "JSON_OPERANDS_ECSON", "operand");
});
test("a host tree with a value that is not JSON fails, never read as null (JSON_OPERANDS_ECSON, D35)", () => {
  const fn = (): number => 1;
  for (const input of [{ a: fn }, { a: { "@eq": { k: fn } } }, { a: { "@in": [1, fn] } }, { a: { "@ne": new (class Point { x = 1; })() } }]) {
    assertCode(() => p(input as never), "JSON_OPERANDS_ECSON", "operand");
  }
});
test("unknown $ tag is preserved, not an error", () => assert.doesNotThrow(() => p({ d: { $foo: 1 } })));
test("custom codec decodes extension types", () => {
  const money = defineType<{ cents: number }>({
    tag: "$acme.money",
    is: (v) => typeof v === "object" && v !== null && "cents" in v,
    serialize: (v) => v.cents,
    deserialize: (form, ctx) => (typeof form === "number" ? { cents: form } : ctx.malformed("number expected")),
  });
  const codec = createCodec({ types: [money] });
  const filter = parseJsonFilter({ a: { "@eq": { "$acme.money": 1 } } }, { ecson: codec }) as { operand: unknown };
  assert.deepEqual(filter.operand, { cents: 1 });
});
test("__proto__ key is a field", () => {
  assert.deepEqual(m('{"__proto__": 1}'), cond(["__proto__"], "eq", 1));
  assert.deepEqual((p('{"a": {"@eq": {"__proto__": 1}}}') as { operand: unknown }).operand, JSON.parse('{"__proto__": 1}'));
});
test("duplicate keys in text: the last wins (JSON.parse)", () => assert.deepEqual(m('{"a":1,"a":2}'), cond("a", "eq", 2)));
test("10 000 nested @and fails with SEC_LIMITS_FAIL", () => {
  assertCode(() => p(nestedAnd(10_000)), "SEC_LIMITS_FAIL", "limit");
});
test("10 000 nested tree fails with SEC_LIMITS_FAIL", () => {
  let tree: Record<string, JsonValue> = {};
  for (let i = 0; i < 10_000; i++) tree = { "@not": tree };
  assertCode(() => p(tree), "SEC_LIMITS_FAIL", "limit");
});
test("depth cap: 256 levels pass, 257 fail (root counts 1)", () => {
  assert.doesNotThrow(() => p(nestedAnd(255))); // 255 and nodes + the empty {} (and([])) = 256 levels
  assertCode(() => p(nestedAnd(256)), "SEC_LIMITS_FAIL");
});
test("a multi-key object counts as one level (implicit and)", () => {
  let tree: Record<string, JsonValue> = { a: 1 };
  for (let i = 0; i < 100; i++) tree = { "@not": tree, b: 1 };
  // each layer: implicit and + not = 2 levels
  assert.doesNotThrow(() => p(tree));
  for (let i = 0; i < 100; i++) tree = { "@not": tree, b: 1 };
  assertCode(() => p(tree), "SEC_LIMITS_FAIL");
});
test("parsed filters work with the evaluator", () => {
  const f: Filter = p({ "address.city": "Recife", "@or": [{ coupon: { "@exists": true } }, { "customer.vip": true }] });
  assert.equal(evaluate(f, { address: { city: "Recife" }, coupon: null }), true);
  assert.equal(evaluate(f, { address: { city: "Recife" } }), false);
});
test("a hostile deeply nested operand fails with a UnQueryError", () => {
  const text = '{"a":' + "[".repeat(100_000) + "]".repeat(100_000) + "}";
  assertCode(() => p(text), "JSON_OPERANDS_ECSON", "operand");
});

test("a JSON number that overflows to infinity is an operand error (D31)", () => {
  for (const text of ['{"a":1e999}', '{"a":{"@gt":-1e999}}', '{"a":{"@in":[1,1e999]}}', '{"@or":[{"a":{"b":1e999}}]}']) {
    assertCode(() => p(text), "JSON_OPERANDS_ECSON", "operand");
  }
  // underflow is not an overflow: the text still denotes a finite double
  assert.deepEqual(m('{"a":1e-999}'), cond("a", "eq", 0));
});
