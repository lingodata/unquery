import assert from "node:assert/strict";
import { test } from "node:test";
import { decode as dec } from "@ecson/core";
import {
  and,
  candidates,
  condition,
  createMatcher,
  elementCondition,
  evaluate,
  MISSING,
  nor,
  not,
  or,
  parsePath,
  type Filter,
  type Operator,
} from "@unquery/core";
import { assertCode } from "./helpers.ts";

const C = (path: string, op: Operator, v: unknown) => condition(parsePath(path), op, v);
const point = { type: "Point", coordinates: [0, 0] };

// Shared fixtures: present, null, missing, other types, arrays with and without the value, nested arrays.
const docs: unknown[] = [
  { a: 1 },
  { a: 2 },
  { a: null },
  {},
  { a: "1" },
  { a: [1, 2] },
  { a: [2, 3] },
  { a: [] },
  { a: [null] },
  { a: [[1]] },
  { a: { b: 1 } },
  { a: undefined },
  5,
  null,
];

test("candidates of a top-level field", () => {
  assert.deepEqual(candidates({ a: 1 }, ["a"]), [1]);
  assert.deepEqual(candidates({ a: [1, 2] }, ["a"]), [[1, 2]]);
  assert.deepEqual(candidates({}, ["a"]), [MISSING]);
  assert.deepEqual(candidates(5, ["a"]), [MISSING]);
});
test("candidates through array of objects", () =>
  assert.deepEqual(candidates({ a: [{ b: 1 }, {}, 5, [{ b: 2 }]] }, ["a", "b"]), [1, MISSING, MISSING, MISSING]));
test("candidates through empty array", () => assert.deepEqual(candidates({ a: [] }, ["a", "b"]), []));
test("candidates through scalar and null", () => {
  assert.deepEqual(candidates({ a: 5 }, ["a", "b"]), [MISSING]);
  assert.deepEqual(candidates({ a: null }, ["a", "b"]), [MISSING]);
});
test("candidates unwrap one array level per segment", () =>
  assert.deepEqual(candidates({ a: [{ b: [{ c: 1 }, { c: 2 }] }] }, ["a", "b", "c"]), [1, 2]));
test("numeric segments are field names (D10)", () => {
  assert.deepEqual(candidates({ a: [10, 20] }, ["a", "0"]), [MISSING, MISSING]);
  assert.deepEqual(candidates({ a: { "0": 7 } }, ["a", "0"]), [7]);
});
test("candidates only follow own keys", () => assert.deepEqual(candidates({}, ["toString"]), [MISSING]));

test("PATH_ARRAYS element match", () => assert.ok(evaluate(C("items.price", "gt", 100), { items: [{ price: 50 }, { price: 150 }] })));
test("PATH_ARRAYS: array field matches by element", () => {
  assert.ok(evaluate(C("tags", "eq", "b"), { tags: ["a", "b"] }));
  assert.equal(evaluate(C("tags", "eq", "c"), { tags: ["a", "b"] }), false);
});
test("eq compares whole array too", () => assert.ok(evaluate(C("tags", "eq", ["a", "b"]), { tags: ["a", "b"] })));
test("eq unwraps only one level", () => {
  assert.ok(evaluate(C("a", "eq", [1]), { a: [[1], 2] }));
  assert.equal(evaluate(C("a", "eq", 1), { a: [[1]] }), false);
});
test("eq null on a: null, missing, array with null", () => {
  for (const doc of [{ a: null }, {}, { a: [null, 1] }]) assert.ok(evaluate(C("a", "eq", null), doc));
  assert.equal(evaluate(C("a", "eq", null), { a: [1] }), false);
  assert.ok(evaluate(C("a", "eq", null), { a: undefined })); // NULL_UNDEFINED: undefined is missing
  assert.ok(evaluate(C("a", "eq", null), { a: [1, undefined] })); // plain JSON writes the element as null
});
test("eq null on a.b: element without b, empty array", () => {
  for (const doc of [{ a: [{ b: 1 }, {}] }, { a: [] }, { a: 5 }]) assert.ok(evaluate(C("a.b", "eq", null), doc));
  assert.equal(evaluate(C("a.b", "eq", null), { a: [{ b: 1 }] }), false);
});
test("eq never matches a missing candidate for operands other than null and undefined", () => {
  assert.equal(evaluate(C("a", "eq", 1), {}), false);
  assert.equal(evaluate(C("a", "eq", false), { a: undefined }), false);
  // NULL_UNDEFINED, S30: eq undefined is "the field is missing".
  assert.ok(evaluate(C("a", "eq", undefined), {}));
  assert.ok(evaluate(C("a", "eq", undefined), { a: undefined }));
  assert.equal(evaluate(C("a", "eq", undefined), { a: null }), false);
  assert.ok(evaluate(C("a", "in", [1, undefined]), {}));
  assert.equal(evaluate(C("a", "exists", true), { a: undefined }), false);
  assert.ok(evaluate(C("a.b", "exists", false), { a: [{ b: undefined }] }));
  // NULL_UNDEFINED_OPERAND: an undefined element is null, so the field is not missing.
  assert.equal(evaluate(C("a", "eq", undefined), { a: [undefined] }), false);
  assert.equal(evaluate(C("a", "in", [undefined]), { a: [1, undefined] }), false);
  assert.ok(evaluate(C("a", "ne", undefined), { a: [undefined] }));
});
test("eq undefined on a path through an array follows PATH_ARRAYS, like eq null (S35)", () => {
  assert.ok(evaluate(C("items.price", "eq", undefined), { items: [{ price: 1 }, {}] }));
  assert.equal(evaluate(C("items.price", "eq", undefined), { items: [{ price: 1 }, { price: null }] }), false);
  assert.ok(evaluate(C("items.price", "eq", null), { items: [{ price: 1 }, { price: null }] }));
  assert.ok(evaluate(C("items.price", "eq", undefined), { items: [] })); // PATH_ARRAY_EMPTY
  assert.ok(evaluate(C("items.price", "eq", undefined), { items: [1] })); // PATH_ARRAY_NESTED
  assert.ok(evaluate(C("items.price", "in", [undefined]), { items: [{ price: 1 }, {}] }));
  assert.equal(evaluate(C("items.price", "ne", undefined), { items: [{ price: 1 }, {}] }), false);
  assert.ok(evaluate(C("items.price", "ne", undefined), { items: [{ price: 1 }] }));
});
test("an undefined element of a document array is null (NULL_UNDEFINED_ELEMENT)", () => {
  const doc = { a: [1, undefined] };
  assert.ok(evaluate(C("a", "eq", null), doc));
  assert.ok(evaluate(C("a", "eq", [1, null]), doc));
  assert.ok(evaluate(C("a", "in", [[1, null]]), doc));
  assert.ok(evaluate(C("a", "all", [null]), doc));
  assert.ok(evaluate(C("a[1]", "exists", true), doc));
  assert.ok(evaluate(C("a[1]", "eq", null), doc));
  assert.equal(evaluate(C("a[2]", "exists", true), doc), false);
  assert.ok(evaluate(C("a", "elemMatch", elementCondition([], "exists", true)), { a: [undefined] }));
  assert.ok(evaluate(C("a", "eq", [[null]]), { a: [[undefined]] }));
  assert.ok(evaluate(C("a", "eq", { b: 1 }), { a: { b: 1, c: undefined } })); // NULL_UNDEFINED: a member is missing
});
test("eq object ignores key order (S03)", () => assert.ok(evaluate(C("a", "eq", { x: 1, y: 2 }), { a: { y: 2, x: 1 } })));
test("exists true when present, including null", () => {
  assert.ok(evaluate(C("a", "exists", true), { a: null }));
  assert.equal(evaluate(C("a", "exists", true), {}), false);
  assert.equal(evaluate(C("a.b", "exists", true), { a: [] }), false);
  assert.ok(evaluate(C("a.b", "exists", true), { a: [{}, { b: 1 }] }));
});
test("exists false only when missing", () => {
  assert.equal(evaluate(C("a", "exists", false), { a: null }), false);
  assert.ok(evaluate(C("a", "exists", false), {}));
  assert.ok(evaluate(C("a.b", "exists", false), { a: [] }));
});
test("exists is an exact complement", () => {
  for (const doc of docs) assert.equal(evaluate(C("a.b", "exists", false), doc), !evaluate(C("a.b", "exists", true), doc));
});
test("ne is the exact complement of eq", () => {
  for (const v of [1, null, [1, 2], "1"]) {
    for (const doc of docs) assert.equal(evaluate(C("a", "ne", v), doc), !evaluate(C("a", "eq", v), doc));
  }
});
test("ne matches null and missing", () => {
  assert.ok(evaluate(C("a", "ne", 1), { a: null }));
  assert.ok(evaluate(C("a", "ne", 1), {}));
  assert.equal(evaluate(C("a", "ne", 1), { a: [1, 2] }), false);
});
test("in matches any listed value", () => {
  assert.ok(evaluate(C("a", "in", [5, 2]), { a: [1, 2] }));
  assert.equal(evaluate(C("a", "in", [5, "2"]), { a: 2 }), false);
  assert.equal(evaluate(C("a", "in", []), { a: 1 }), false);
});
test("in with null behaves like eq null (S22)", () => {
  assert.ok(evaluate(C("a", "in", [null]), {}));
  assert.ok(evaluate(C("a.b", "in", [7, null]), { a: [] }));
});
test("nin is the exact complement of in", () => {
  for (const list of [[1], [null, 3], [], [[1, 2]]]) {
    for (const doc of docs) assert.equal(evaluate(C("a", "nin", list), doc), !evaluate(C("a", "in", list), doc));
  }
  assert.ok(evaluate(C("a", "nin", []), {}));
});
test("range never matches null or missing", () => {
  assert.equal(evaluate(C("a", "lt", 5), { a: null }), false);
  assert.equal(evaluate(C("a", "lt", 5), {}), false);
  assert.equal(evaluate(C("a", "lt", 5), { a: [null] }), false);
});
test("range operators", () => {
  assert.ok(evaluate(C("a", "gt", 1), { a: 2 }));
  assert.equal(evaluate(C("a", "gt", 2), { a: 2 }), false);
  assert.ok(evaluate(C("a", "gte", 2), { a: 2 }));
  assert.ok(evaluate(C("a", "lte", 2), { a: 2 }));
  assert.equal(evaluate(C("a", "lt", 2), { a: 2 }), false);
  assert.ok(evaluate(C("a", "lt", "b"), { a: "a" }));
  assert.ok(evaluate(C("d", "gte", new Date(10)), { d: new Date(10) }));
  assert.ok(evaluate(C("n", "gt", 1n), { n: 2n }));
});
test("range never matches another type (NO_COERCION)", () => {
  assert.equal(evaluate(C("a", "gt", 1), { a: "5" }), false);
  assert.equal(evaluate(C("a", "gt", 1), { a: 5n }), false);
  assert.equal(evaluate(C("a", "gt", 1), { a: NaN }), false);
  assert.equal(evaluate(C("a", "lt", 1), { a: true }), false);
});
test("range does not compare whole arrays", () => assert.equal(evaluate(C("a", "gt", 1), { a: [[5]] }), false));
test("NO_COERCION: string does not match number", () => assert.equal(evaluate(C("zip", "eq", "12345"), { zip: 12345 }), false));
test("like: % any sequence incl. newline, _ one code point, case-sensitive", () => {
  assert.ok(evaluate(C("s", "like", "a%z"), { s: "a\nz" }));
  assert.ok(evaluate(C("s", "like", "_"), { s: "\u{1F600}" }));
  assert.equal(evaluate(C("s", "like", "A%"), { s: "abc" }), false);
});
test("like matches the whole string and escapes regex syntax", () => {
  assert.equal(evaluate(C("s", "like", "b"), { s: "abc" }), false);
  assert.ok(evaluate(C("s", "like", "a.c"), { s: "a.c" }));
  assert.equal(evaluate(C("s", "like", "a.c"), { s: "abc" }), false);
  assert.ok(evaluate(C("s", "like", "(x)[y]*+?$^\\\\"), { s: "(x)[y]*+?$^\\" })); // LIKE_ESCAPE: \\ is one backslash
  assert.ok(evaluate(C("s", "like", "50\\%"), { s: "50%" }));
  assert.equal(evaluate(C("s", "like", "50\\%"), { s: "500" }), false);
  assert.ok(evaluate(C("s", "like", "a\\_%"), { s: "a_b" }));
  assert.equal(evaluate(C("s", "like", "a\\_%"), { s: "ab" }), false);
  assert.equal(evaluate(C("s", "like", "__"), { s: "\u{1F600}" }), false);
  assert.ok(evaluate(C("s", "like", "%"), { s: "" }));
  assert.equal(evaluate(C("s", "like", "abc"), { s: "abc\n" }), false);
  assert.ok(evaluate(C("s", "like", "x\uD800%"), { s: "x\uD800y" }));
  assert.ok(evaluate(C("s", "like", "_"), { s: "\uDC00" }));
});
test("like matches array elements", () => assert.ok(evaluate(C("s", "like", "b%"), { s: ["abc", "bcd"] })));
test("like does not match non-strings", () => assert.equal(evaluate(C("s", "like", "1"), { s: 1 }), false));
test("like never matches null or missing", () => {
  assert.equal(evaluate(C("s", "like", "%"), { s: null }), false);
  assert.equal(evaluate(C("s", "like", "%"), {}), false);
});
test("regex string operand has no flags; RegExp keeps flags; d and g are stateless; y anchors", () => {
  assert.equal(evaluate(C("s", "regex", "^a"), { s: "Abc" }), false);
  assert.ok(evaluate(C("s", "regex", /^a/i), { s: "Abc" }));
  const re = /b/g;
  const matcher = createMatcher(C("s", "regex", re));
  assert.ok(matcher({ s: "abc" }));
  assert.ok(matcher({ s: "abc" }));
  assert.equal(re.lastIndex, 0);
  assert.ok(evaluate(C("s", "regex", /b/d), { s: "abc" }));
  // REGEX_FLAGS: y makes the match start at the beginning of the string, on every test.
  assert.equal(evaluate(C("s", "regex", /c/y), { s: "abc" }), false);
  assert.equal(evaluate(C("s", "regex", /a/y), { s: "ba" }), false);
  const sticky = createMatcher(C("s", "regex", /a/y));
  assert.ok(sticky({ s: "ab" }));
  assert.ok(sticky({ s: "ab" }));
  assert.equal(sticky({ s: "ba" }), false);
  assert.ok(evaluate(C("s", "regex", /a/gy), { s: "a" }));
});
test("regex does not match non-strings, null or missing", () => {
  assert.equal(evaluate(C("s", "regex", "1"), { s: 1 }), false);
  assert.equal(evaluate(C("s", "regex", "null"), { s: null }), false);
  assert.equal(evaluate(C("s", "regex", ""), {}), false);
  assert.ok(evaluate(C("s", "regex", "^x"), { s: [1, "xy"] }));
});
test("all needs an array and every value", () => {
  assert.ok(evaluate(C("t", "all", ["a", "b"]), { t: ["b", "x", "a"] }));
  assert.equal(evaluate(C("t", "all", ["a"]), { t: "a" }), false);
  assert.equal(evaluate(C("t", "all", ["a", "c"]), { t: ["a", "b"] }), false);
  assert.equal(evaluate(C("t", "all", [1]), { t: [[1]] }), false);
});
test("all through an array of objects checks each candidate", () =>
  assert.ok(evaluate(C("o.t", "all", [1, 2]), { o: [{ t: [1] }, { t: [2, 1] }] })));
test("size counts the candidate array only", () => {
  assert.ok(evaluate(C("t", "size", 2), { t: [[1, 2, 3], 4] }));
  assert.equal(evaluate(C("t", "size", 3), { t: [[1, 2, 3], 4] }), false);
  assert.equal(evaluate(C("t", "size", 1), { t: "x" }), false);
  assert.ok(evaluate(C("t", "size", 0), { t: [] }));
  assert.equal(evaluate(C("t", "size", 0), {}), false);
});
test("not and nor are complements", () => {
  const filters: Filter[] = [C("a", "eq", 1), C("a", "gt", 1), C("a", "exists", true), or([C("a", "eq", 2), C("a", "eq", null)])];
  for (const doc of docs) {
    for (const f of filters) assert.equal(evaluate(not(f), doc), !evaluate(f, doc));
    assert.equal(evaluate(nor(filters), doc), !evaluate(or(filters), doc));
  }
});
test("and and or combine", () => {
  assert.ok(evaluate(and([C("a", "gte", 1), C("a", "lte", 1)]), { a: 1 }));
  assert.equal(evaluate(and([C("a", "eq", 1), C("b", "eq", 1)]), { a: 1 }), false);
  assert.ok(evaluate(or([C("a", "eq", 2), C("a", "eq", 1)]), { a: 1 }));
});
test("conditions on the same array may match different elements (S02)", () =>
  assert.ok(evaluate(and([C("p", "gt", 10), C("p", "lt", 5)]), { p: [1, 20] })));
test("and([]) matches everything", () => assert.ok(evaluate(and([]), {})));
test("or([]) matches nothing and nor([]) everything", () => {
  assert.equal(evaluate(or([]), {}), false);
  assert.ok(evaluate(nor([]), {}));
});
test("prototype names are ordinary fields", () => {
  assert.equal(evaluate(C("constructor", "exists", true), {}), false);
  assert.ok(evaluate(C("__proto__", "eq", 1), JSON.parse('{"__proto__": 1}')));
  assert.equal(evaluate(C("__proto__", "exists", true), {}), false);
});
test("geo operator fails in evaluator", () =>
  void assertCode(() => evaluate(C("loc", "geoIntersects", point), { loc: point }), "OPS_UNSUPPORTED_FAIL", "unsupported"));
test("createMatcher checks support before any document", () =>
  void assertCode(() => createMatcher(or([C("a", "eq", 1), C("loc", "near", { point, maxDistance: 1 })])), "OPS_UNSUPPORTED_FAIL"));
test("createMatcher validates hand-built conditions", () =>
  void assertCode(() => createMatcher({ type: "condition", path: ["a"], op: "gt", operand: null }), "ORDER_TYPES", "operand"));

// JSON_OPERANDS_IN_MODEL (D35): an operand that ECSON would serialize with loss makes evaluation fail,
// even when the document holds the same host value; it is never compared as null.
test("an operand outside the ECSON model makes evaluation fail", () => {
  const fn = (): number => 1;
  class Point {
    x = 1;
  }
  const error = assertCode(() => evaluate(C("a.b", "eq", fn), { a: { b: fn } }), "JSON_OPERANDS_IN_MODEL", "operand");
  assert.deepEqual(error.path, ["a", "b"]);
  for (const operand of [{ k: fn }, [1, fn], new Point(), new String("x"), { [Symbol("k")]: 1 }, new Set([{ k: fn }]), new Map([["k", new Point()]])]) {
    assertCode(() => evaluate(C("a", "eq", operand), { a: operand }), "JSON_OPERANDS_IN_MODEL", "operand");
    assertCode(() => evaluate(C("a", "ne", operand), {}), "JSON_OPERANDS_IN_MODEL", "operand");
  }
  assertCode(() => evaluate(C("a", "in", [null, fn]), {}), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => evaluate(C("a", "nin", [fn]), {}), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => evaluate(C("a", "all", [fn]), { a: [fn] }), "JSON_OPERANDS_IN_MODEL");
  // Before any document, in any branch.
  assertCode(() => createMatcher(or([C("a", "eq", 1), not(C("b", "eq", { k: fn }))])), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => createMatcher({ type: "condition", path: ["a"], op: "eq", operand: fn }), "JSON_OPERANDS_IN_MODEL");
});
test("building the condition does not fail; values in the model still evaluate", () => {
  assert.doesNotThrow(() => C("a", "eq", () => 1));
  assert.ok(evaluate(C("a", "eq", undefined), { a: undefined }));
  const s = Symbol.for("app.key");
  assert.ok(evaluate(C("a", "eq", s), { a: s }));
  assert.ok(evaluate(C("a", "eq", new Set([1, { b: null }])), { a: new Set([{ b: null }, 1]) }));
});
test("an operand ECSON cannot serialize at all fails with JSON_OPERANDS_ECSON", () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assertCode(() => evaluate(C("a", "eq", circular), { a: 1 }), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => evaluate(C("a", "eq", Symbol.iterator), { a: 1 }), "JSON_OPERANDS_ECSON", "operand");
});

test("evaluator compares ECSON dates and bigints", () => {
  assert.ok(evaluate(C("d", "gt", dec({ $date: "2024-01-01T00:00:00.000Z" })), { d: dec({ $date: "2024-06-01T00:00:00.000Z" }) }));
  assert.equal(evaluate(C("n", "eq", 1n), { n: 1 }), false);
  assert.ok(evaluate(C("n", "eq", dec({ $bigint: "1" })), { n: 1n }));
});
test("evaluator compares ECSON Temporal values", () => {
  const doc = { at: dec({ $instant: "2024-01-15T00:00:00.5Z" }), day: dec({ $plaindate: "2024-01-15" }) };
  assert.ok(evaluate(C("at", "gt", dec({ $instant: "2024-01-15T00:00:00Z" })), doc));
  assert.ok(evaluate(C("day", "eq", dec({ $plaindate: "2024-01-15" })), doc));
  assert.equal(evaluate(C("day", "eq", dec({ $plaindatetime: "2024-01-15T00:00:00" })), doc), false);
});
test("evaluator matches unknown tags structurally", () => {
  assert.ok(evaluate(C("u", "eq", dec({ $foo: { a: 1, b: 2 } })), { u: dec({ $foo: { b: 2, a: 1 } }) }));
});
test("like with a pathological pattern completes and is correct", () => {
  const text = "a".repeat(10_000);
  const pattern = "%a%a%a%a%a%a%a%a%b";
  assert.equal(evaluate(C("s", "like", pattern), { s: text }), false);
  assert.ok(evaluate(C("s", "like", pattern), { s: text + "b" }));
});
test("like matcher edge cases", () => {
  assert.ok(evaluate(C("s", "like", ""), { s: "" }));
  assert.equal(evaluate(C("s", "like", ""), { s: "a" }), false);
  assert.ok(evaluate(C("s", "like", "%%"), { s: "" }));
  assert.ok(evaluate(C("s", "like", "a%b%c"), { s: "aXbYbZc" }));
  assert.equal(evaluate(C("s", "like", "a%b%c"), { s: "aXbYbZ" }), false);
  assert.ok(evaluate(C("s", "like", "%\u{1F600}_"), { s: "x\u{1F600}\u{1F601}" }));
  assert.equal(evaluate(C("s", "like", "_"), { s: "\u{1F600}\u{1F601}" }), false);
});
