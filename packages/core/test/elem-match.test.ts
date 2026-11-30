import assert from "node:assert/strict";
import { test } from "node:test";
import { and, checkCondition, checkLimits, condition, createMatcher, elementCondition, evaluate, fromModelJson, not, parseJsonFilter, toModelJson, type Path } from "@unquery/core";
import { assertCode } from "./helpers.ts";

// ELEM_MATCH, D37.
const em = (path: Path, operand: Parameters<typeof condition>[2]) => condition(path, "elemMatch", operand);

test("value form: conditions on the element itself", () => {
  const f = em(["scores"], and([elementCondition([], "gte", 80), elementCondition([], "lt", 85)]));
  assert.ok(evaluate(f, { scores: [82, 90] }));
  assert.equal(evaluate(f, { scores: [79, 90] }), false);
  assert.equal(evaluate(f, { scores: 82 }), false); // ARRAY_SET_ARRAYS_ONLY
  assert.equal(evaluate(f, {}), false);
  assert.equal(evaluate(f, { scores: null }), false);
});

test("document form: one element matches every condition", () => {
  const f = parseJsonFilter({ items: { "@elemMatch": { price: { "@gt": 10, "@lt": 20 } } } });
  assert.ok(evaluate(f, { items: [{ price: 5 }, { price: 15 }] }));
  assert.equal(evaluate(f, { items: [{ price: 5 }, { price: 25 }] }), false);
  // A non-object element has no fields, and an element that is an array is not unwrapped.
  assert.ok(evaluate(parseJsonFilter({ a: { "@elemMatch": { b: null } } }), { a: [5] }));
  assert.equal(evaluate(parseJsonFilter({ a: { "@elemMatch": { b: 1 } } }), { a: [[{ b: 1 }]] }), false);
});

test("JSON syntax: forms, empty operand and errors", () => {
  assert.deepEqual(parseJsonFilter({ a: { "@elemMatch": { "@not": { "@eq": 1 } } } }), em(["a"], not(elementCondition([], "eq", 1))));
  assert.ok(evaluate(parseJsonFilter({ a: { "@elemMatch": {} } }), { a: [0] }));
  assert.equal(evaluate(parseJsonFilter({ a: { "@elemMatch": {} } }), { a: [] }), false);
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": 1 } }), "ELEM_MATCH_OPERAND", "syntax");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": [] } }), "ELEM_MATCH_OPERAND", "syntax");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": { "@or": [{ b: 1 }] } } }), "ELEM_MATCH_FORMS", "syntax");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": { "@gt": 1, "@and": [{ "@lt": 5 }] } } }), "ELEM_MATCH_FORMS", "syntax");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": { "@not": { "@nor": [] } } } }), "ELEM_MATCH_FORMS", "syntax");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": { "@foo": 1 } } }), "OPS_UNSUPPORTED_FAIL", "unsupported");
  assertCode(() => parseJsonFilter({ a: { "@elemMatch": { b: 1, "@gt": 1 } } }), "JSON_FILTER", "syntax");
});

test("an empty path is only valid inside elemMatch", () => {
  assertCode(() => condition([], "eq", 1), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => createMatcher(elementCondition([], "eq", 1)), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => elementCondition([0], "eq", 1), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => condition(["a"], "elemMatch", 5), "ELEM_MATCH_OPERAND", "operand");
  // Hand-built operands are re-validated (and checked against the ECSON model).
  const bad = { type: "condition", path: ["a"], op: "elemMatch", operand: { type: "condition", path: [], op: "gt", operand: null } } as const;
  assertCode(() => checkCondition(bad as never), "ORDER_TYPES", "operand");
  const fn = { type: "condition", path: ["a"], op: "elemMatch", operand: { type: "condition", path: ["b"], op: "eq", operand: () => 1 } } as const;
  assertCode(() => evaluate(fn as never, { a: [] }), "JSON_OPERANDS_IN_MODEL", "operand");
});

test("model JSON round trip", () => {
  const f = parseJsonFilter({ "items[0].tags": { "@elemMatch": { "@in": ["a", "b"] } }, items: { "@elemMatch": { "x.y": { "@exists": true } } } });
  const json = toModelJson(f);
  assert.deepEqual(json, {
    and: [
      { path: ["items", 0, "tags"], op: "elemMatch", operand: { path: [], op: "in", operand: ["a", "b"] } },
      { path: ["items"], op: "elemMatch", operand: { path: ["x", "y"], op: "exists", operand: true } },
    ],
  });
  assert.deepEqual(fromModelJson(json), f);
  assertCode(() => fromModelJson({ path: [], op: "eq", operand: 1 }), "PATH_DOT_NOTATION");
});

test("limits and canRead see inside the operand", () => {
  const f = parseJsonFilter({ items: { "@elemMatch": { price: { "@gt": 1 }, qty: { "@in": [1, 2, 3] } } } });
  assertCode(() => checkLimits(f, { maxConditions: 2 }), "SEC_LIMITS_FAIL", "limit");
  checkLimits(f, { maxConditions: 3 });
  assertCode(() => checkLimits(f, { maxDepth: 2 }), "SEC_LIMITS_FAIL", "limit"); // condition 1, and 2, conditions 3
  checkLimits(f, { maxDepth: 3 });
  assertCode(() => checkLimits(f, { maxListLength: 2 }), "SEC_LIMITS_FAIL", "limit");
  const seen: Path[] = [];
  parseJsonFilter({ items: { "@elemMatch": { price: 1, "@not": { "a[0]": 2 } } } }, { canRead: (p) => (seen.push([...p]), true) });
  assert.deepEqual(seen, [["items"], ["items", "price"], ["items", "a", 0]]);
  const error = assertCode(() => parseJsonFilter({ items: { "@elemMatch": { salary: 1 } } }, { canRead: (p) => p[1] !== "salary" }), "SEC_HIDDEN_FIELDS", "access");
  assert.deepEqual(error.path, ["items", "salary"]);
});
