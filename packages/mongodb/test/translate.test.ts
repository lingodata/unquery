import assert from "node:assert/strict";
import { test } from "node:test";
import { Rel } from "@ecson/core";
import { and, condition, elementCondition, evaluate, nor, not, or, parseJsonFilter, UnQueryError } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { num, numIn, plainOf, str, typed } from "./forms.ts";
import { conformance, supportedOperators, toMongoFilter } from "@unquery/mongodb";

const t = (input: Record<string, JsonValue>) => toMongoFilter(parseJsonFilter(input));
const int = (n: number) => ({ $numberInt: String(n) });

test("eq number as $numberInt", () => assert.deepEqual(t({ a: 5 }), num("a", "$eq", int(5))));

test("non-int32 numbers as $numberDouble", () => {
  assert.deepEqual(t({ a: 1.5 }), num("a", "$eq", { $numberDouble: "1.5" }));
  assert.deepEqual(t({ a: 2 ** 40 }), num("a", "$eq", { $numberDouble: "1099511627776" }));
  assert.deepEqual(t({ a: 2 ** 31 }), num("a", "$eq", { $numberDouble: "2147483648" }));
  assert.deepEqual(t({ a: -(2 ** 31) }), num("a", "$eq", int(-(2 ** 31))));
  assert.deepEqual(t({ a: 2 ** 31 - 1 }), num("a", "$eq", int(2 ** 31 - 1)));
});

test("special doubles", () => {
  const d = (n: number) => toMongoFilter(condition(["a"], "eq", n));
  assert.deepEqual(d(Infinity), num("a", "$eq", { $numberDouble: "Infinity" }));
  assert.deepEqual(d(-Infinity), num("a", "$eq", { $numberDouble: "-Infinity" }));
  assert.deepEqual(d(NaN), num("a", "$eq", { $numberDouble: "NaN" }));
  assert.deepEqual(d(-0), num("a", "$eq", { $numberDouble: "-0.0" }));
  assert.deepEqual(d(0), num("a", "$eq", int(0)));
});

test("string and boolean operands are direct", () => {
  assert.deepEqual(t({ a: "x" }), { a: { $eq: "x" } });
  assert.deepEqual(t({ a: true }), { a: { $eq: true } });
});

test("eq null is native", () => assert.deepEqual(t({ a: null }), { a: null }));

test("ne, in, nin, ranges, exists", () => {
  assert.deepEqual(t({ a: { "@ne": 1 } }), { $nor: [num("a", "$eq", int(1))] });
  assert.deepEqual(t({ a: { "@ne": null } }), { a: { $ne: null } });
  assert.deepEqual(t({ a: { "@in": [1, "x", null] } }), { $or: [{ a: { $in: ["x", null] } }, ...numIn("a", [int(1)]).$or] });
  assert.deepEqual(t({ a: { "@nin": [1, 2] } }), { $nor: [numIn("a", [int(1), int(2)])] });
  assert.deepEqual(t({ a: { "@nin": ["x", null] } }), { a: { $nin: ["x", null] } });
  assert.deepEqual(t({ a: { "@ne": "x" } }), { a: { $ne: "x" } });
  assert.deepEqual(t({ a: { "@gt": 1 } }), num("a", "$gt", int(1)));
  assert.deepEqual(t({ a: { "@gte": 1 } }), num("a", "$gte", int(1)));
  assert.deepEqual(t({ a: { "@lt": "m" } }), { a: { $lt: "m" } });
  assert.deepEqual(t({ a: { "@lte": 1.5 } }), num("a", "$lte", { $numberDouble: "1.5" }));
  assert.deepEqual(t({ a: { "@exists": false } }), { a: { $exists: false } });
  assert.deepEqual(t({ a: { "@exists": true } }), { a: { $exists: true } });
});

test("array and object operands are encoded recursively", () => {
  assert.deepEqual(plainOf(t({ a: [1, [2, "x"]] })), { a: { $eq: [int(1), [int(2), "x"]] } });
  assert.deepEqual(plainOf(t({ a: { b: 1 } })), { a: { $eq: { b: int(1) } } });
  assert.deepEqual(t({ a: { "@eq": {} } }), { a: { $eq: {} } });
  assert.deepEqual(t({ a: [{ b: [null] }] }), { a: { $eq: [{ b: [null] }] } });
});

test("like becomes an anchored dotall regex", () =>
  assert.deepEqual(t({ s: { "@like": "a.b%_" } }), str("s", { $regularExpression: { pattern: "\\Aa\\.b.*.\\z", options: "s" } })));

test("like escapes every PCRE metacharacter", () => {
  assert.deepEqual(t({ s: { "@like": "\\\\^$.|?*+()[]{}" } }), str("s", { $regularExpression: { pattern: "\\A\\\\\\^\\$\\.\\|\\?\\*\\+\\(\\)\\[\\]\\{\\}\\z", options: "s" } }));
  assert.deepEqual(t({ s: { "@like": "" } }), str("s", { $regularExpression: { pattern: "\\A\\z", options: "s" } }));
  assert.deepEqual(t({ s: { "@like": "ação" } }), str("s", { $regularExpression: { pattern: "\\Aação\\z", options: "s" } }));
});

test("like with a NUL character is escaped", () =>
  assert.deepEqual(toMongoFilter(condition(["s"], "like", "a\u0000b")), str("s", { $regularExpression: { pattern: "\\Aa\\x00b\\z", options: "s" } })));

test("all uses $elemMatch per value", () =>
  assert.deepEqual(t({ t: { "@all": ["x", "y"] } }), { t: { $all: [{ $elemMatch: { $eq: "x" } }, { $elemMatch: { $eq: "y" } }] } }));

test("size", () => assert.deepEqual(t({ t: { "@size": 3 } }), { t: { $size: int(3) } }));

test("not becomes $nor", () => assert.deepEqual(t({ "@not": { a: 1 } }), { $nor: [num("a", "$eq", int(1))] }));

test("and/or/nor are explicit", () => {
  assert.deepEqual(t({ "@and": [{ a: 1 }, { b: 2 }] }), { $and: [num("a", "$eq", int(1)), num("b", "$eq", int(2))] });
  assert.deepEqual(t({ "@or": [{ a: 1 }, { b: 2 }] }), { $or: [num("a", "$eq", int(1)), num("b", "$eq", int(2))] });
  assert.deepEqual(t({ "@nor": [{ a: 1 }] }), { $nor: [num("a", "$eq", int(1))] });
  assert.deepEqual(t({ a: { "@gte": 1, "@lt": 5 } }), { $and: [num("a", "$gte", int(1)), num("a", "$lt", int(5))] });
});

test("a single child is still wrapped", () => {
  const c = condition(["a"], "eq", "x");
  assert.deepEqual(toMongoFilter(and([c])), { $and: [{ a: { $eq: "x" } }] });
  assert.deepEqual(toMongoFilter(or([c])), { $or: [{ a: { $eq: "x" } }] });
});

test("empty logical nodes", () => {
  assert.deepEqual(toMongoFilter(and([])), {});
  assert.deepEqual(toMongoFilter(nor([])), {});
  assert.deepEqual(toMongoFilter(or([])), { $nor: [{}] });
  assert.deepEqual(toMongoFilter(not(and([]))), { $nor: [{}] });
});

test("dotted path joins segments", () => assert.deepEqual(t({ "address.city": "Recife" }), { "address.city": { $eq: "Recife" } }));

test("segment with a dot fails", () => {
  assertCode(() => t({ '"Total.value"': 1 }), "PATH_DOT_NOTATION", "translation");
});
test("like escapes: \\%, \\_ and \\\\ are literals (LIKE_ESCAPE)", () => {
  assert.deepEqual(t({ s: { "@like": "50\\%_\\_%" } }), str("s", { $regularExpression: { pattern: "\\A50%._.*\\z", options: "s" } }));
});
test("numeric segment and index fail", () => {
  assertCode(() => t({ "items.0": 1 }), "PATH_NUMERIC_SEGMENT", "translation");
  assertCode(() => t({ "007": 1 }), "PATH_NUMERIC_SEGMENT", "translation");
  assertCode(() => t({ "items[0]": 1 }), "PATH_INDEX", "translation");
  assert.deepEqual(t({ "items.0a": "x" }), { "items.0a": { $eq: "x" } });
});

test("operand errors carry the path", () => {
  const error = assertCode(() => t({ "a.b": { x: 1, y: 2 } }), "OPS_CORE", "translation");
  assert.deepEqual(error.path, ["a", "b"]);
});

test("multi-key object operand fails (key order)", () => {
  assertCode(() => t({ s: { a: 1, b: 2 } }), "OPS_CORE", "translation");
  assertCode(() => t({ s: [{ a: { b: 1, c: 2 } }] }), "OPS_CORE", "translation");
  assertCode(() => t({ s: { "@in": [{ a: 1, b: 2 }] } }), "OPS_CORE", "translation");
});

test("operand key starting with $ or containing a dot fails", () => {
  assertCode(() => toMongoFilter(condition(["s"], "eq", { $gt: 1 })), "OPS_CORE", "translation");
  assertCode(() => toMongoFilter(condition(["s"], "eq", { "a.b": 1 })), "OPS_CORE", "translation");
  assertCode(() => toMongoFilter(condition(["s"], "eq", [{ ok: { $x: 1 } }])), "OPS_CORE", "translation");
});

test("regex passes the pattern unchanged (REGEX_PROVIDER_PASSTHROUGH); geo is unsupported", () => {
  assert.deepEqual(t({ s: { "@regex": "^a(?=b)\\d" } }), str("s", { $regularExpression: { pattern: "^a(?=b)\\d", options: "" } }));
  assert.deepEqual(toMongoFilter(condition(["s"], "regex", /x/gmis)), str("s", { $regularExpression: { pattern: "x", options: "ims" } }));
  assertCode(() => toMongoFilter(condition(["s"], "regex", /x/u)), "REGEX_UNSUPPORTED_FAIL", "translation");
  assertCode(() => toMongoFilter(condition(["s"], "regex", /x/y)), "REGEX_UNSUPPORTED_FAIL", "translation"); // REGEX_FLAGS: y anchors
  assertCode(() => toMongoFilter(condition(["s"], "regex", "a\0")), "REGEX_UNSUPPORTED_FAIL", "translation");
  const point = { type: "Point", coordinates: [0, 0] };
  assertCode(() => toMongoFilter(condition(["g"], "near", { point, maxDistance: 10 })), "OPS_UNSUPPORTED_FAIL", "unsupported");
});

test("Date becomes $date with $numberLong milliseconds", () => {
  assert.deepEqual(toMongoFilter(condition(["d"], "gte", new Date(1704067200000))), { d: { $gte: { $date: { $numberLong: "1704067200000" } } } });
  assert.deepEqual(t({ d: { $date: "2024-01-01T00:00:00.000Z" } }), { d: { $eq: { $date: { $numberLong: "1704067200000" } } } });
  assert.deepEqual(toMongoFilter(condition(["d"], "eq", new Date(-1))), { d: { $eq: { $date: { $numberLong: "-1" } } } });
});

test("invalid Date fails", () => {
  assertCode(() => toMongoFilter(condition(["d"], "eq", new Date(Number.NaN))), "NO_COERCION", "translation");
});

test("bigint becomes $numberLong within int64", () => {
  assert.deepEqual(t({ n: { $bigint: "9223372036854775807" } }), num("n", "$eq", { $numberLong: "9223372036854775807" }));
  assert.deepEqual(t({ n: { $bigint: "-9223372036854775808" } }), num("n", "$eq", { $numberLong: "-9223372036854775808" }));
  assert.deepEqual(t({ n: { "@in": [{ $bigint: "1" }, 2] } }), { $or: [...numIn("n", [{ $numberLong: "1" }]).$or, ...numIn("n", [int(2)]).$or] });
});

test("bigint outside int64 fails", () => {
  assertCode(() => t({ n: { $bigint: "9223372036854775808" } }), "NO_COERCION", "translation");
  assertCode(() => t({ n: { $bigint: "-9223372036854775809" } }), "NO_COERCION", "translation");
});

test("$oid unknown tag becomes lowercase $oid", () => {
  assert.deepEqual(t({ _id: { $oid: "507F1F77BCF86CD799439011" } }), { _id: { $eq: { $oid: "507f1f77bcf86cd799439011" } } });
});

test("$numberDecimal unknown tag is passed through", () => {
  assert.deepEqual(t({ p: { $numberDecimal: "1.50" } }), num("p", "$eq", { $numberDecimal: "1.50" }));
});

test("malformed $oid, $numberDecimal and other tags fail", () => {
  const malformed: Record<string, JsonValue>[] = [
    { _id: { $oid: "xyz" } },
    { _id: { $oid: "507f1f77bcf86cd79943901" } },
    { _id: { $oid: 5 } },
    { p: { $numberDecimal: 1 } },
    { p: { $numberDecimal: { a: 1 } } },
    { p: { $foo: 1 } },
  ];
  for (const input of malformed) {
    // EQUALITY_DECIMAL, D38: a $numberDecimal without Decimal128 text fails in the model.
    if ("p" in input && typeof input.p === "object" && input.p !== null && "$numberDecimal" in input.p) assertCode(() => t(input), "JSON_OPERANDS_ECSON", "operand");
    else assertCode(() => t(input), "NO_COERCION", "translation");
  }
});

test("typed values inside arrays and objects are encoded", () => {
  assert.deepEqual(plainOf(t({ a: { b: { $bigint: "1" } } })), { a: { $eq: { b: { $numberLong: "1" } } } });
  assert.deepEqual(t({ a: [{ $date: "1970-01-01T00:00:00.000Z" }] }), { a: { $eq: [{ $date: { $numberLong: "0" } }] } });
});

test("eq undefined is $exists false on a one-segment path (NULL_UNDEFINED_OPERAND, S35)", () => {
  assert.deepEqual(t({ a: { $undefined: true } }), { a: { $exists: false } });
  assert.deepEqual(t({ a: { "@ne": { $undefined: true } } }), { $nor: [{ a: { $exists: false } }] });
  assert.deepEqual(t({ a: { "@in": [{ $undefined: true }] } }), { a: { $exists: false } });
  assert.deepEqual(t({ a: { "@in": [{ $undefined: true }, null] } }), { $or: [{ a: { $exists: false } }, { a: { $in: [null] } }] });
  assert.deepEqual(t({ a: { "@nin": [{ $undefined: true }, "x"] } }), { $nor: [{ $or: [{ a: { $exists: false } }, { a: { $in: ["x"] } }] }] });
  // On a longer path, $exists: false asks that no element has the field (PROVIDER_EXACT_OR_FAIL).
  assertCode(() => t({ "a.b": { $undefined: true } }), "NULL_UNDEFINED_OPERAND", "translation");
  assertCode(() => t({ "a.b": { "@nin": [{ $undefined: true }] } }), "NULL_UNDEFINED_OPERAND", "translation");
});

test("types without a MongoDB storage mapping fail", () => {
  for (const value of [/a/, Symbol("s"), new Set([1]), new Map(), new Uint8Array(1), new ArrayBuffer(1)]) {
    assertCode(() => toMongoFilter(condition(["a"], "eq", value)), "NO_COERCION", "translation");
  }
  const typedOperands: JsonValue[] = [{ $instant: "2024-01-01T00:00:00Z" }, { $plaindate: "2024-01-01" }, { $set: [1] }, { $map: [] }, { $regexp: { source: "a", flags: "" } }];
  for (const typed of typedOperands) {
    const error = assertCode(() => t({ a: typed }), "NO_COERCION", "translation");
    assert.match(error.message, /no storage mapping/);
  }
  // NULL_UNDEFINED_IN_OPERAND: an undefined inside an operand fails before translation.
  assertCode(() => toMongoFilter(condition(["a"], "eq", { nested: undefined })), "NULL_UNDEFINED_IN_OPERAND", "operand");
});

test("output is plain JSON", () => {
  const out = t({ a: { "@in": [1, 2.5, "x", null, true] }, b: { "@like": "x%" } });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
});

test("supportedOperators and conformance", () => {
  assert.deepEqual(
    [...supportedOperators].sort(),
    ["all", "elemMatch", "eq", "exists", "gt", "gte", "in", "like", "lt", "lte", "ne", "nin", "regex", "size"].sort(),
  );
  assert.equal(conformance.spec, "unquery");
  assert.equal(conformance.version, "0.3.0");
  assert.equal(conformance.translator, "mongodb");
  assert.equal(conformance.level, "Core");
  assert.deepEqual(conformance.sets, ["Array", "Regex"]);
  assert.deepEqual([...conformance.operators].sort(), [...supportedOperators].sort());
});

test("errors are UnQueryError", () => {
  try {
    t({ s: { "@near": { point: { type: "Point", coordinates: [0, 0] }, maxDistance: 1 } } });
    assert.fail("should throw");
  } catch (error) {
    assert.ok(error instanceof UnQueryError);
  }
});

test("all and size on multi-segment paths fail (D25)", () => {
  assertCode(() => toMongoFilter(condition(["a", "b"], "all", [1, 2])), "PATH_ARRAYS", "translation");
  assertCode(() => toMongoFilter(condition(["a", "b"], "size", 1)), "PATH_ARRAYS", "translation");
  // single segment stays exact
  assert.deepEqual(toMongoFilter(condition(["a"], "size", 1)), { a: { $size: int(1) } });
});

test("hand-built invalid conditions are rejected (checkCondition)", () => {
  assertCode(() => toMongoFilter({ type: "condition", path: ["a"], op: "gte", operand: null } as never), "ORDER_TYPES");
  assertCode(() => toMongoFilter({ type: "condition", path: ["a"], op: "exists", operand: "no" } as never), "OPS_CORE");
});

test("an operand outside the ECSON model fails with JSON_OPERANDS_IN_MODEL, not NO_COERCION (D35)", () => {
  const fn = (): number => 1;
  for (const operand of [fn, { k: fn }, [1, fn], new (class Point { x = 1; })(), new String("x"), { [Symbol("k")]: 1 }]) {
    const error = assertCode(() => toMongoFilter(condition(["a", "b"], "eq", operand)), "JSON_OPERANDS_IN_MODEL", "operand");
    assert.deepEqual(error.path, ["a", "b"]);
  }
  assertCode(() => toMongoFilter(condition(["a"], "in", [1, fn])), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => toMongoFilter(and([condition(["a"], "eq", 1), not(condition(["b"], "ne", { k: fn }))])), "JSON_OPERANDS_IN_MODEL");
});

test("a 200000-deep hand-built filter fails with SEC_LIMITS_FAIL, not RangeError (M2)", () => {
  let f: Filter = condition(["a"], "eq", 1);
  for (let i = 0; i < 200_000; i++) f = not(f);
  assertCode(() => toMongoFilter(f), "SEC_LIMITS_FAIL", "limit");
});

test("elemMatch: document form and value form (ELEM_MATCH, D37)", () => {
  assert.deepEqual(t({ items: { "@elemMatch": { price: { "@gt": 10, "@lt": 20 } } } }), {
    items: { $elemMatch: { $and: [num("price", "$gt", int(10)), num("price", "$lt", int(20))] } },
  });
  // Value form: the element itself, or (PATH_ARRAY_VALUE) one inner element per condition.
  // D53: with the operands' BSON types, on the same value as the operators.
  const both = (field: string, ops: Record<string, unknown>, types?: string[]) => {
    const type = types === undefined ? {} : { $type: types };
    return {
      $or: [{ [field]: { $elemMatch: { ...ops, ...type } } }, { [field]: { $elemMatch: { $all: Object.entries(ops).map(([k, v]) => ({ $elemMatch: { [k]: v, ...type } })) } } }],
    };
  };
  const NUMBER = ["int", "double"];
  assert.deepEqual(t({ scores: { "@elemMatch": { "@gte": 80, "@lt": 85 } } }), both("scores", { $gte: int(80), $lt: int(85) }, NUMBER));
  assert.deepEqual(t({ tags: { "@elemMatch": { "@like": "a%" } } }), both("tags", { $regex: { $regularExpression: { pattern: "\\Aa.*\\z", options: "s" } } }, ["string"]));
  assert.deepEqual(t({ a: { "@elemMatch": { b: { "@elemMatch": { "@in": [1, 2] } } } } }), { a: { $elemMatch: both("b", { $in: [int(1), int(2)] }, NUMBER) } });
  assert.deepEqual(t({ a: { "@elemMatch": { "@eq": ["x"] } } }), both("a", { $eq: ["x"] }));
  assert.deepEqual(t({ tags: { "@elemMatch": { "@in": ["x", "y"] } } }), both("tags", { $in: ["x", "y"] }));
  // Conditions of two numeric families on the element itself never hold together: only the inner branch.
  assert.deepEqual(t({ a: { "@elemMatch": { "@gt": 1, "@lt": { $bigint: "5" } } } }), {
    a: { $elemMatch: { $all: [{ $elemMatch: { $gt: int(1), $type: NUMBER } }, { $elemMatch: { $lt: { $numberLong: "5" }, $type: ["long"] } }] } },
  });
  assertCode(() => t({ a: { "@elemMatch": { "@eq": ["x"], "@gt": 0 } } }), "ELEM_MATCH", "translation");
});

test("elemMatch forms without an exact MongoDB translation fail", () => {
  for (const operand of [{}, { b: null }, { b: { "@exists": false } }, { "@nor": [{ b: 1 }], c: { "@ne": 2 } }, { "@ne": 1 }, { "@gt": 1, "@not": { "@gt": 5 } }, { "@in": [1, null] }]) {
    assertCode(() => t({ a: { "@elemMatch": operand } } as never), "ELEM_MATCH", "translation");
  }
  // Two operators of the same kind cannot share one operator document.
  assertCode(() => toMongoFilter(condition(["a"], "elemMatch", and([elementCondition([], "gt", 1), elementCondition([], "gt", 2)]))), "ELEM_MATCH", "translation");
  // Mixed forms.
  assertCode(() => toMongoFilter(condition(["a"], "elemMatch", and([elementCondition([], "gt", 1), elementCondition(["b"], "gt", 2)]))), "ELEM_MATCH", "translation");
});

test("forms that cannot be made exact in one query fail at translation, never by reading data (D53)", () => {
  // $expr cannot appear inside $elemMatch, and no query operator reaches a position or a member of the compared value.
  assertCode(() => t({ a: { "@elemMatch": { "@eq": [1] } } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => t({ a: { "@elemMatch": { "@in": [[1], "x"] } } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => t({ a: { "@elemMatch": { b: [1, 2] } } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => t({ a: { "@elemMatch": { b: { "@ne": { k: 1 } }, c: 1 } } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => t({ a: { "@elemMatch": { b: { "@all": [[1]] } } } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => toMongoFilter(condition(["a"], "elemMatch", condition(["r"], "eq", new Rel({ collection: "users", id: 5 })))), "PROVIDER_EXACT_OR_FAIL", "translation");
  // The exact form of a typed comparison doubles per path segment: at most six.
  assertCode(() => t({ "a.b.c.d.e.f.g": 1 }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => t({ "a.b.c.d.e.f.g": { "@like": "x" } }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assert.equal(JSON.stringify(t({ "a.b.c.d.e.f": 1 })).split("$elemMatch").length - 1, 2 ** 6 - 1); // one per segment and branch
  // The same operands outside elemMatch, or without numbers, have exact forms.
  assert.doesNotThrow(() => t({ a: [1], b: { k: 1 }, "c.d": { "@ne": [1] }, e: { "@in": [[1], "x"] }, f: { "@all": [[1]] } }));
  assert.doesNotThrow(() => t({ a: { "@elemMatch": { b: ["x"], c: { k: "y" } } }, "a.b.c.d.e.f.g": "x" }));
});

// D67: like with two or more % uses atomic groups. JavaScript has no `(?>X)`, but a lookahead is atomic, so
// `(?=(X))\N` matches as `(?>X)` does; with it, the translated pattern must match exactly the strings the
// evaluator matches, on every pattern and string over a small alphabet.
function likeRegExp(pattern: string): RegExp {
  const out = toMongoFilter(condition(["s"], "like", pattern)) as { $or: [unknown, { s: { $regex: { $regularExpression: { pattern: string } } } }] };
  let group = 0;
  const source = out.$or[1].s.$regex.$regularExpression.pattern
    .replace(/\(\?>(\.\*\?[^)]*)\)/g, (_, inner: string) => `(?=(${inner}))\\${++group}`)
    .replace(/^\\A/, "^")
    .replace(/\\z$/, "$");
  return new RegExp(source, "su");
}

test("like with atomic groups matches the same strings as the evaluator (D67)", () => {
  let seed = 7;
  const random = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed % n;
  };
  const strings: string[] = [""];
  for (let length = 1; length <= 6; length++) {
    for (let i = 0; i < 2 ** length; i++) strings.push([...i.toString(2).padStart(length, "0")].map((bit) => (bit === "0" ? "a" : "b")).join(""));
  }
  for (let n = 0; n < 400; n++) {
    const pattern = Array.from({ length: 1 + random(7) }, () => "ab%_"[random(4)]).join("");
    const regex = likeRegExp(pattern);
    const filter = condition(["s"], "like", pattern);
    for (const s of strings) assert.equal(regex.test(s), evaluate(filter, { s }), `${pattern} on "${s}"`);
  }
});

test("like joins consecutive % and keeps 0 or 1 % as before (D67)", () => {
  assert.deepEqual(t({ s: { "@like": "%%" } }), str("s", { $regularExpression: { pattern: "\\A.*\\z", options: "s" } }));
  assert.deepEqual(t({ s: { "@like": "%a%" } }), str("s", { $regularExpression: { pattern: "\\A(?>.*?a).*\\z", options: "s" } }));
  assert.deepEqual(t({ s: { "@like": "a%%b%c" } }), str("s", { $regularExpression: { pattern: "\\Aa(?>.*?b).*c\\z", options: "s" } }));
  assert.deepEqual(t({ s: { "@like": "%(%" } }), str("s", { $regularExpression: { pattern: "\\A(?>.*?\\().*\\z", options: "s" } }));
});

test("maxRegexComplexity is on by default and can be raised or turned off (D65)", () => {
  assertCode(() => toMongoFilter(condition(["s"], "regex", /^(a+)+$/)), "SEC_LIMITS_FAIL", "limit");
  toMongoFilter(condition(["s"], "regex", /^(a+)+$/), { maxRegexComplexity: Infinity });
  toMongoFilter(condition(["s"], "regex", /.*.*.*x/), { maxRegexComplexity: 3 });
});
