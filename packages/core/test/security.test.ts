import assert from "node:assert/strict";
import { test } from "node:test";
import { and, assertBuiltinDepth, DEFAULT_MAX_REGEX_COMPLEXITY, fromModelJson, regexComplexity, assertReadable, checkLimits, condition, createMatcher, evaluate, not, or, parseJsonFilter, parseQueryString, parseSqlFilter, toModelJson, type Filter, type JsonValue, type Path, type PathElement } from "@unquery/core";
import { assertCode } from "./helpers.ts";

const nested = (levels: number): string => '{"@and":['.repeat(levels) + '{"a":1}' + "]}".repeat(levels);

test("maxDepth counts model levels: root 1, each logical node adds 1", () => {
  assertCode(() => parseJsonFilter({ "@and": [{ "@or": [{ a: 1 }] }] }, { limits: { maxDepth: 2 } }), "SEC_LIMITS_FAIL", "limit");
  parseJsonFilter({ "@and": [{ "@or": [{ a: 1 }] }] }, { limits: { maxDepth: 3 } });
  parseJsonFilter({ a: 1 }, { limits: { maxDepth: 1 } });
  assertCode(() => parseJsonFilter({ a: 1, b: 2 }, { limits: { maxDepth: 1 } }), "SEC_LIMITS_FAIL");
});
test("maxDepth is the same definition in the SQL syntax", () => {
  // ((a = 1)) has parentheses but a model depth of 1; NOT adds a level; AND/OR add one level for the whole chain.
  parseSqlFilter("((a = 1))", { limits: { maxDepth: 1 } });
  assertCode(() => parseSqlFilter("NOT a = 1", { limits: { maxDepth: 1 } }), "SEC_LIMITS_FAIL");
  parseSqlFilter("NOT a = 1", { limits: { maxDepth: 2 } });
  assertCode(() => parseSqlFilter("a = 1 AND b = 2", { limits: { maxDepth: 1 } }), "SEC_LIMITS_FAIL");
  parseSqlFilter("a = 1 AND b = 2", { limits: { maxDepth: 2 } });
});
test("maxDepth in the query string is checked on the combined filter", () => {
  parseQueryString("a=1", { limits: { maxDepth: 1 } });
  assertCode(() => parseQueryString("a=1&b=2", { limits: { maxDepth: 1 } }), "SEC_LIMITS_FAIL");
  parseQueryString("a=1&b=2", { limits: { maxDepth: 2 } });
});
test("the built-in depth cap applies without limits", () => {
  parseJsonFilter(nested(100));
  assertCode(() => parseJsonFilter(nested(300)), "SEC_LIMITS_FAIL", "limit");
});
test("maxConditions", () => {
  assertCode(() => parseJsonFilter({ a: 1, b: 2, c: 3 }, { limits: { maxConditions: 2 } }), "SEC_LIMITS_FAIL");
  parseJsonFilter({ a: 1, b: 2 }, { limits: { maxConditions: 2 } });
  assertCode(() => parseSqlFilter("a = 1 OR b = 2 OR c = 3", { limits: { maxConditions: 2 } }), "SEC_LIMITS_FAIL");
});
test("maxConditions counts the combined query string once", () => {
  parseQueryString("a=1&b=2", { limits: { maxConditions: 2 } });
  assertCode(() => parseQueryString("a=1&b=2&c=3", { limits: { maxConditions: 2 } }), "SEC_LIMITS_FAIL");
  // a condition from @q plus one from a field key: 2, not more
  parseQueryString("@q=a%20=%201&b=2", { limits: { maxConditions: 2 } });
  assertCode(() => parseQueryString("@q=a%20=%201%20AND%20b%20=%202&c=3", { limits: { maxConditions: 2 } }), "SEC_LIMITS_FAIL");
  // a range tail makes two conditions
  assertCode(() => parseQueryString("age=BETWEEN%2018%20AND%2030", { limits: { maxConditions: 1 } }), "SEC_LIMITS_FAIL");
});
test("maxListLength applies to in and nin", () => {
  assertCode(() => parseJsonFilter({ a: { "@in": [1, 2, 3] } }, { limits: { maxListLength: 2 } }), "SEC_LIMITS_FAIL");
  assertCode(() => parseJsonFilter({ a: { "@nin": [1, 2, 3] } }, { limits: { maxListLength: 2 } }), "SEC_LIMITS_FAIL");
  assertCode(() => parseSqlFilter("a IN (1, 2, 3)", { limits: { maxListLength: 2 } }), "SEC_LIMITS_FAIL");
  parseJsonFilter({ a: { "@in": [1, 2] } }, { limits: { maxListLength: 2 } });
  // eq with an array operand is not a list of alternatives
  parseJsonFilter({ a: [1, 2, 3] }, { limits: { maxListLength: 2 } });
});
test("maxRegexLength", () => {
  assertCode(() => parseJsonFilter({ a: { "@regex": "^abcdef" } }, { limits: { maxRegexLength: 5 } }), "SEC_LIMITS_FAIL");
  parseJsonFilter({ a: { "@regex": "^abcd" } }, { limits: { maxRegexLength: 5 } });
  assertCode(() => checkLimits(condition(["a"], "regex", /abcdef/), { maxRegexLength: 5 }), "SEC_LIMITS_FAIL");
});
test("regexComplexity: variable repeats in sequence add up, nesting and backreferences are unbounded (D65)", () => {
  const cases: [string, number][] = [
    ["^abc", 0], ["^(foo|bar)$", 0], ["(\\d{2}:){2}", 0], ["a?b?c?", 0], ["(?<=a)b", 0], ["(", 0],
    ["^a\\d+$", 1], ["[a-z]+", 1], ["[[:digit:]]+", 1], ["^\\(?\\d{2}\\)? ?\\d{4,5}-?\\d{4}$", 1],
    [".*.*x", 2], ["^\\d+(\\.\\d+)?$", 2], ["^(a+b+|c+)$", 2], [".*.*.*x", 3], ["^[\\w.+-]+@[\\w-]+\\.[\\w.]+$", 3],
    ["^(a+)+$", Infinity], ["(.*a){30}", Infinity], ["(a|aa)+$", Infinity], ["(a?){26}", Infinity], ["(a)\\1", Infinity],
    ["\\k<n>", Infinity], ["(?P=n)", Infinity], ["(?R)", Infinity], ["(?1)", Infinity], ["(?&n)", Infinity],
    ["(?:\\p{1,})+", Infinity], ["(a{1 ,})+", Infinity], ["[](a+)+]", Infinity],
  ];
  for (const [source, expected] of cases) assert.equal(regexComplexity(source), expected, source);
  assert.equal(DEFAULT_MAX_REGEX_COMPLEXITY, 2);
});
test("maxRegexComplexity is on by default in the parsers, fromModelJson and the evaluator (D65)", () => {
  assertCode(() => parseJsonFilter({ a: { "@regex": "^(a+)+$" } }), "SEC_LIMITS_FAIL", "limit");
  assertCode(() => parseJsonFilter({ a: { "@regex": ".*.*.*x" } }, { limits: { maxDepth: 5 } }), "SEC_LIMITS_FAIL", "limit");
  parseJsonFilter({ a: { "@regex": ".*.*x" } });
  assertCode(() => fromModelJson({ path: ["a"], op: "regex", operand: "^(a+)+$" }), "SEC_LIMITS_FAIL", "limit");
  const evil = condition(["a"], "regex", /^(a+)+$/);
  assertCode(() => createMatcher(evil), "SEC_LIMITS_FAIL", "limit");
  assertCode(() => evaluate(evil, { a: "a".repeat(40) + "!" }), "SEC_LIMITS_FAIL", "limit");
  assert.equal(evaluate(condition(["a"], "regex", /.*.*.*x/), { a: "abx" }, { maxRegexComplexity: 3 }), true);
});
test("maxRegexComplexity: Infinity turns it off, other values must be non-negative integers", () => {
  const off = { limits: { maxRegexComplexity: Infinity } };
  parseJsonFilter({ a: { "@regex": "^(a)\\1$" } }, off);
  assert.equal(evaluate(condition(["a"], "regex", /^(a)\1$/), { a: "aa" }, { maxRegexComplexity: Infinity }), true);
  checkLimits(condition(["a"], "regex", /^(a+)+$/), {}); // checkLimits checks only the keys given
  for (const bad of [-1, 1.5, NaN, -Infinity, "3"]) {
    assert.throws(() => checkLimits(condition(["a"], "regex", "a"), { maxRegexComplexity: bad as number }), TypeError);
    assert.throws(() => checkLimits(condition(["a"], "like", "a"), { maxLikeLength: bad as number }), TypeError);
  }
  assert.throws(() => checkLimits(condition(["a"], "like", "a"), { maxLikeLength: Infinity }), TypeError);
});
test("maxLikeLength counts UTF-16 code units, as maxRegexLength (D66)", () => {
  assertCode(() => parseSqlFilter("a LIKE '%a%b%'", { limits: { maxLikeLength: 4 } }), "SEC_LIMITS_FAIL", "limit");
  parseSqlFilter("a LIKE '%a%b%'", { limits: { maxLikeLength: 5 } });
  assertCode(() => checkLimits(condition(["a"], "like", "\u{1F600}"), { maxLikeLength: 1 }), "SEC_LIMITS_FAIL");
  checkLimits(condition(["a"], "like", "\u{1F600}"), { maxLikeLength: 2 });
});
test("limits never truncate: within limit parses unchanged", () => {
  const input: Record<string, JsonValue> = { a: { "@in": [1, 2, 3] }, "@or": [{ b: 1 }, { c: { "@regex": "x+" } }] };
  const limits = { maxDepth: 5, maxConditions: 5, maxListLength: 3, maxRegexLength: 2 };
  assert.deepEqual(toModelJson(parseJsonFilter(input, { limits })), toModelJson(parseJsonFilter(input)));
});
test("a limit of zero is honored", () => {
  assertCode(() => parseJsonFilter({}, { limits: { maxDepth: 0 } }), "SEC_LIMITS_FAIL");
});
test("invalid limit values are programming errors", () => {
  for (const bad of [-1, 1.5, NaN, Infinity, "3"]) {
    assert.throws(() => checkLimits(condition(["a"], "eq", 1), { maxDepth: bad as number }), TypeError);
  }
});
test("checkLimits on a hand-built deep filter does not overflow the stack", () => {
  let f = condition(["a"], "eq", 1) as ReturnType<typeof not>["filter"];
  for (let i = 0; i < 100_000; i++) f = not(f);
  assertCode(() => checkLimits(f, { maxDepth: 1000 }), "SEC_LIMITS_FAIL");
});
test("malformed hand-built nodes throw TypeError", () => {
  assert.throws(() => checkLimits({ type: "and", filters: 1 } as never, {}), TypeError);
  assert.throws(() => checkLimits({ type: "xor" } as never, {}), TypeError);
  assert.throws(() => assertReadable({ type: "xor" } as never, () => true), TypeError);
});

test("hidden field rejected in nested filters", () => {
  const canRead = (p: Path) => p[0] !== "salary";
  const error = assertCode(() => parseSqlFilter("a = 1 OR salary > 10", { canRead }), "SEC_HIDDEN_FIELDS", "access");
  assert.deepEqual(error.path, ["salary"]);
  assertCode(() => parseJsonFilter({ "@not": { "@or": [{ a: 1 }, { salary: { "@gt": 10 } }] } }, { canRead }), "SEC_HIDDEN_FIELDS");
  assertCode(() => parseQueryString("a=1&salary=%3E10", { canRead }), "SEC_HIDDEN_FIELDS");
  assertCode(() => parseQueryString("@q=salary%20%3E%2010", { canRead }), "SEC_HIDDEN_FIELDS");
  parseSqlFilter("a = 1", { canRead });
});
test("canRead receives the whole path", () => {
  const seen: PathElement[][] = [];
  parseJsonFilter({ "a.b": 1 }, { canRead: (p) => (seen.push([...p]), true) });
  assert.deepEqual(seen, [["a", "b"]]);
});
test("canRead fails closed: only true allows", () => {
  assertCode(() => assertReadable(condition(["a"], "eq", 1), (() => undefined) as never), "SEC_HIDDEN_FIELDS");
  assertReadable(and([or([condition(["a"], "eq", 1)])]), () => true);
});
test("limits are checked before readability", () => {
  assertCode(() => parseJsonFilter({ salary: 1, b: 2 }, { limits: { maxConditions: 1 }, canRead: () => false }), "SEC_LIMITS_FAIL");
});

// M2: a hand-built filter deeper than the built-in cap fails with SEC_LIMITS_FAIL, never a RangeError.
const deepNot = (levels: number): Filter => {
  let f: Filter = condition(["a"], "eq", 1);
  for (let i = 0; i < levels; i++) f = not(f);
  return f;
};
test("assertBuiltinDepth enforces the built-in cap on hand-built filters", () => {
  assertCode(() => assertBuiltinDepth(deepNot(200_000)), "SEC_LIMITS_FAIL", "limit");
  assertBuiltinDepth(deepNot(255)); // root + 255 nots = 256 levels
  assertCode(() => assertBuiltinDepth(deepNot(256)), "SEC_LIMITS_FAIL", "limit");
});
test("createMatcher, evaluate and toModelJson reject a 200000-deep filter", () => {
  const f = deepNot(200_000);
  assertCode(() => createMatcher(f), "SEC_LIMITS_FAIL", "limit");
  assertCode(() => evaluate(f, { a: 1 }), "SEC_LIMITS_FAIL", "limit");
  assertCode(() => toModelJson(f), "SEC_LIMITS_FAIL", "limit");
});
