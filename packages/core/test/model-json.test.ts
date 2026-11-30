import assert from "node:assert/strict";
import { test } from "node:test";
import { createCodec } from "@ecson/core";
import { and, condition, fromModelJson, not, nor, or, toModelJson, type Filter } from "@unquery/core";
import { assertCode } from "./helpers.ts";

test("condition shape (D06)", () => assert.deepEqual(toModelJson(condition(["a", "b"], "gt", 1)), { path: ["a", "b"], op: "gt", operand: 1 }));
test("logical shapes", () => {
  const c = condition(["a"], "eq", 1);
  assert.deepEqual(toModelJson(and([c])), { and: [{ path: ["a"], op: "eq", operand: 1 }] });
  assert.deepEqual(toModelJson(or([])), { or: [] });
  assert.deepEqual(toModelJson(nor([c])), { nor: [{ path: ["a"], op: "eq", operand: 1 }] });
  assert.deepEqual(toModelJson(not(c)), { not: { path: ["a"], op: "eq", operand: 1 } });
});
test("operands are written as ECSON trees", () => {
  assert.deepEqual(toModelJson(condition(["d"], "eq", new Date(0))), { path: ["d"], op: "eq", operand: { $date: "1970-01-01T00:00:00.000Z" } });
  assert.deepEqual(toModelJson(condition(["p"], "eq", { $price: 1 })), { path: ["p"], op: "eq", operand: { $$price: 1 } });
});
test("the result is plain JSON", () => {
  const model = toModelJson(and([condition(["n"], "in", [1n, new Date(0)])]));
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
});
test("an operand outside the ECSON model fails, never null nor omitted (JSON_OPERANDS_IN_MODEL)", () => {
  const error = assertCode(() => toModelJson(condition(["f"], "eq", () => 1)), "JSON_OPERANDS_IN_MODEL", "operand");
  assert.deepEqual(error.path, ["f"]);
  assertCode(() => toModelJson(condition(["f"], "eq", { a: () => 1, b: 1 })), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => toModelJson(condition(["f"], "in", [1, () => 1])), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => toModelJson(condition(["f"], "eq", new (class Point { x = 1; })())), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => toModelJson(condition(["f"], "eq", { [Symbol("k")]: 1 })), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => toModelJson(or([condition(["a"], "eq", 1), not(condition(["f"], "ne", [new Number(1)]))])), "JSON_OPERANDS_IN_MODEL");
});
test("a caller's codec does not let an operand outside its model through", () => {
  const lenient = createCodec();
  const error = assertCode(() => toModelJson(condition(["f", "g"], "eq", { a: () => 1, b: 1 }), lenient), "JSON_OPERANDS_IN_MODEL", "operand");
  assert.deepEqual(error.path, ["f", "g"]);
  assert.match(error.message, /operand member a /);
  assert.deepEqual(toModelJson(condition(["n"], "eq", 1n), lenient), { path: ["n"], op: "eq", operand: { $bigint: "1" } });
});

const fixtures: Filter[] = [
  condition(["a", "b"], "gt", 1),
  and([]),
  or([condition(["a"], "in", [1, "x", null])]),
  nor([condition(["a"], "like", "x%"), not(condition(["b"], "exists", true))]),
  condition(["d"], "eq", new Date(0)),
  condition(["n"], "eq", 10n),
  condition(["p"], "eq", { $price: 1 }),
  condition(["r"], "regex", "^a"),
  condition(["g"], "geoWithin", { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }),
];

test("fromModelJson(toModelJson(f)) round trip", () => {
  for (const f of fixtures) {
    const json = toModelJson(f);
    assert.deepEqual(toModelJson(fromModelJson(json)), json);
    assert.deepEqual(toModelJson(fromModelJson(JSON.parse(JSON.stringify(json)))), json);
  }
});
test("fromModelJson rebuilds typed operands", () => {
  const f = fromModelJson({ path: ["d"], op: "eq", operand: { $date: "1970-01-01T00:00:00.000Z" } });
  assert.deepEqual(f, condition(["d"], "eq", new Date(0)));
});
test("fromModelJson validates like parsed input", () => {
  assertCode(() => fromModelJson({ path: ["a"], op: "exists", operand: 1 }), "OPS_CORE");
  assertCode(() => fromModelJson({ path: ["a"], op: "foo", operand: 1 }), "OPS_UNSUPPORTED_FAIL");
  assertCode(() => fromModelJson({ path: ["$a"], op: "eq", operand: 1 }), "PATH_RESERVED_START");
  assertCode(() => fromModelJson({ path: [], op: "eq", operand: 1 }), "PATH_DOT_NOTATION");
  assertCode(() => fromModelJson({ path: ["a"], op: "eq", operand: { $bigint: "01" } }), "JSON_OPERANDS_ECSON");
  assertCode(() => fromModelJson({ path: ["a"], op: "size", operand: -1 }), "OPS_SETS");
  assertCode(() => fromModelJson({ path: ["a"], op: "near", operand: {} }), "GEO_GEOJSON");
});
test("fromModelJson fails on a model nested beyond the built-in cap", () => {
  let json: unknown = { path: ["a"], op: "eq", operand: 1 };
  for (let i = 0; i < 300; i++) json = { not: json };
  assertCode(() => fromModelJson(json), "SEC_LIMITS_FAIL", "limit");
});
test("fromModelJson throws TypeError for a malformed shape", () => {
  for (const bad of [null, 1, "x", [], {}, { and: {} }, { or: [], and: [] }, { not: [] }, { path: ["a"], op: "eq" }, { path: ["a"], op: "eq", operand: 1, extra: 1 }, { xor: [] }, { and: [1] }]) {
    assert.throws(() => fromModelJson(bad), TypeError, JSON.stringify(bad));
  }
});
