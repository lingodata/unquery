import assert from "node:assert/strict";
import { test } from "node:test";
import { OpaqueTemporal } from "@ecson/core";
import { evaluate, parseSqlFilter, toModelJson } from "@unquery/core";
import { parseSqlTail } from "../src/sql.ts";
import { assertCode } from "./helpers.ts";

const p = (text: string) => parseSqlFilter(text);
const m = (text: string) => toModelJson(parseSqlFilter(text));
const cond = (path: string | (string | number)[], op: string, operand: unknown) => ({ path: Array.isArray(path) ? path : [path], op, operand });
const operandOf = (text: string): unknown => (p(text) as { operand: unknown }).operand;

test("spec example", () =>
  assert.deepEqual(m("status IN ('paid', 'shipped') AND total >= 100"), { and: [cond("status", "in", ["paid", "shipped"]), cond("total", "gte", 100)] }));
test("precedence: AND binds tighter than OR, NOT tighter than AND", () =>
  assert.deepEqual(m("a = 1 OR NOT b = 2 AND c = 3"), { or: [cond("a", "eq", 1), { and: [{ not: cond("b", "eq", 2) }, cond("c", "eq", 3)] }] }));
test("keywords are case-insensitive", () => {
  assert.deepEqual(m("a is not null"), cond("a", "ne", null));
  assert.deepEqual(m("a Is Null"), cond("a", "eq", null));
  assert.deepEqual(m("a = 1 oR b = 2"), { or: [cond("a", "eq", 1), cond("b", "eq", 2)] });
});
test("comparison operators", () => {
  assert.deepEqual(m("a = 1"), cond("a", "eq", 1));
  assert.deepEqual(m("a != 1"), cond("a", "ne", 1));
  assert.deepEqual(m("a <> 1"), cond("a", "ne", 1));
  assert.deepEqual(m("a > 1"), cond("a", "gt", 1));
  assert.deepEqual(m("a >= 1"), cond("a", "gte", 1));
  assert.deepEqual(m("a < 1"), cond("a", "lt", 1));
  assert.deepEqual(m("a <= 1"), cond("a", "lte", 1));
  assert.deepEqual(m("a>=1"), cond("a", "gte", 1));
});
test("IN and NOT IN", () => {
  assert.deepEqual(m("a IN (1)"), cond("a", "in", [1]));
  assert.deepEqual(m("a NOT IN (1,2)"), cond("a", "nin", [1, 2]));
  assert.deepEqual(m("a in(1 ,\t2 )"), cond("a", "in", [1, 2]));
  assert.deepEqual(m("a IN (1, NULL, 'x', TRUE)"), cond("a", "in", [1, null, "x", true]));
});
test("empty IN list is rejected", () => { assertCode(() => p("a IN ()"), "SQL_REJECT"); });
test("BETWEEN and NOT BETWEEN", () => {
  assert.deepEqual(m("a BETWEEN 1 AND 2"), { and: [cond("a", "gte", 1), cond("a", "lte", 2)] });
  assert.deepEqual(m("a NOT BETWEEN 1 AND 2"), { not: { and: [cond("a", "gte", 1), cond("a", "lte", 2)] } });
  assert.deepEqual(m("a BETWEEN 1 AND 2 AND b = 3"), { and: [{ and: [cond("a", "gte", 1), cond("a", "lte", 2)] }, cond("b", "eq", 3)] });
});
test("LIKE and NOT LIKE", () => {
  assert.deepEqual(m("s LIKE 'a%'"), cond("s", "like", "a%"));
  assert.deepEqual(m("s NOT LIKE 'a%'"), { not: cond("s", "like", "a%") });
  assertCode(() => p("s LIKE 1"), "SQL_REJECT");
});
test("IS NULL and IS NOT NULL", () => {
  assert.deepEqual(m("a IS NULL"), cond("a", "eq", null));
  assert.deepEqual(m("a IS NOT NULL"), cond("a", "ne", null));
});
test("= NULL, != NULL and <> NULL (D17, S11)", () => {
  assert.deepEqual(m("a = NULL"), cond("a", "eq", null));
  assert.deepEqual(m("a != NULL"), cond("a", "ne", null));
  assert.deepEqual(m("a <> NULL"), cond("a", "ne", null));
});
test("doubled quote in string", () => assert.deepEqual(m("s = 'O''Brien'"), cond("s", "eq", "O'Brien")));
test("empty string and string of only quotes", () => {
  assert.deepEqual(m("s = ''"), cond("s", "eq", ""));
  assert.deepEqual(m("s = ''''"), cond("s", "eq", "'"));
});
test("quoted segments", () =>
  assert.deepEqual(m('"Customer name" = \'Ana\' AND order."Total.value" > 1'), {
    and: [cond(["Customer name"], "eq", "Ana"), cond(["order", "Total.value"], "gt", 1)],
  }));
test("doubled quote in a quoted segment", () => assert.deepEqual(m('"a""b" = 1'), cond(['a"b'], "eq", 1)));
test("keyword segment must be quoted", () => {
  assertCode(() => p("in = 1"), "SQL_REJECT");
  assertCode(() => p("a.AND = 1"), "SQL_REJECT");
  assertCode(() => p("Date = 1"), "SQL_REJECT");
  assert.deepEqual(m('"in" = 1'), cond("in", "eq", 1));
  assert.deepEqual(m("notes = 1"), cond("notes", "eq", 1));
  assert.deepEqual(m("NOT-x = 1"), cond("NOT-x", "eq", 1));
});
test("digits and dashes are a plain segment", () => assert.deepEqual(m("a-1.2b = 1"), cond(["a-1", "2b"], "eq", 1)));
test("segments outside letters, digits, _ and - must be quoted", () => {
  assertCode(() => p("a b = 1"), "SQL_REJECT");
  assertCode(() => p("é = 1"), "SQL_REJECT");
  assertCode(() => p("$a = 1"), "SQL_REJECT");
  assertCode(() => p("a. b = 1"), "SQL_REJECT");
  assertCode(() => p("a. = 1"), "SQL_REJECT");
  assertCode(() => p('"a"b = 1'), "SQL_REJECT");
  assertCode(() => p('"a = 1'), "SQL_REJECT");
});
test("quoted segment errors follow spec 1.2", () => {
  assertCode(() => p('"$a" = 1'), "PATH_RESERVED_START", "syntax");
  assertCode(() => p('"@a" = 1'), "PATH_RESERVED_START");
  assertCode(() => p('"" = 1'), "PATH_DOT_NOTATION");
  assertCode(() => p('"a\u0007" = 1'), "PATH_DOT_NOTATION");
});
test("numbers", () => {
  assert.deepEqual(m("a = -1.5e3"), cond("a", "eq", -1500));
  assert.deepEqual(m("a = 12"), cond("a", "eq", 12));
  assert.deepEqual(m("a = 0.25"), cond("a", "eq", 0.25));
  assert.deepEqual(m("a = 1E+2"), cond("a", "eq", 100));
  assert.deepEqual(m("a = 1e-2"), cond("a", "eq", 0.01));
});
test("malformed numbers are rejected", () => {
  for (const t of ["a = +1", "a = .5", "a = 1.", "a = 1e", "a = 1e+", "a = -", "a = - 1", "a = 1.5.3", "a = 0x10", "a = NaN", "a = Infinity"]) {
    assertCode(() => p(t), "SQL_REJECT");
  }
});
test("TRUE FALSE NULL literals", () => {
  assert.deepEqual(m("a = TRUE"), cond("a", "eq", true));
  assert.deepEqual(m("a = false"), cond("a", "eq", false));
  assert.deepEqual(m("a = Null"), cond("a", "eq", null));
});
test("non-ASCII in strings and segments", () => {
  assert.deepEqual(m("s = 'ação \u{1F600}'"), cond("s", "eq", "ação \u{1F600}"));
  assert.deepEqual(m('"ação" = 1'), cond(["ação"], "eq", 1));
});
test("non-ASCII letters never form a keyword", () => { assertCode(() => p("a ın (1)"), "SQL_REJECT"); });
test("rejects subqueries, functions, comments, statements", () => {
  for (const t of ["a IN (SELECT 1)", "lower(a) = 'x'", "a = 1 -- x", "a = 1; DROP TABLE t", "a = 1 /* x */", "a = lower('x')", "EXISTS (a = 1)", "a = ANY (1)", "a = b"]) {
    assertCode(() => p(t), "SQL_REJECT", "syntax");
  }
});
test("rejects empty input and stray tokens", () => {
  for (const t of ["", "   ", "a", "a =", "= 1", "a = 1 AND", "a = 1 OR", "AND a = 1", "(a = 1", "a = 1)", "()", "a NOT = 1", "a IS 1", "a IS NOT", "a BETWEEN 1", "a BETWEEN 1 OR 2"]) {
    assertCode(() => p(t), "SQL_REJECT");
  }
});
test("CR and LF are whitespace; other whitespace is rejected", () => {
  assert.deepEqual(m("a = 1\nAND b = 2"), { and: [cond("a", "eq", 1), cond("b", "eq", 2)] });
  assert.deepEqual(m("\r\na = 1\r\n"), cond("a", "eq", 1));
  assertCode(() => p("a\u00a0= 1"), "SQL_REJECT");
  assertCode(() => p("a = 1\u000b"), "SQL_REJECT");
});
test("tabs and spaces around everything are accepted", () => {
  assert.deepEqual(m("  \ta\t=\t1  \t"), cond("a", "eq", 1));
  assert.deepEqual(m("( a = 1 )"), cond("a", "eq", 1));
  assert.deepEqual(m("(a=1)OR(b=2)"), { or: [cond("a", "eq", 1), cond("b", "eq", 2)] });
  assert.deepEqual(m("a='x'AND b='y'"), { and: [cond("a", "eq", "x"), cond("b", "eq", "y")] });
});
test("rejects keyword without boundary", () => {
  assertCode(() => p("a = 1ORb = 2"), "SQL_REJECT");
  assertCode(() => p("a = 1OR b = 2"), "SQL_REJECT");
  assertCode(() => p("a = 1 ORb = 2"), "SQL_REJECT");
  assertCode(() => p("a = 1 AND_ b = 2"), "SQL_REJECT");
  assertCode(() => p("a = 1 OR-b = 2"), "SQL_REJECT");
  assertCode(() => p("a = TRUEx"), "SQL_REJECT");
  assertCode(() => p("a ISNULL"), "SQL_REJECT");
  assertCode(() => p("a NOTIN (1)"), "SQL_REJECT");
  assertCode(() => p("NOTa = 1 AND b"), "SQL_REJECT");
});
test("rejects double-quoted string literal", () => { assertCode(() => p('a = "x"'), "SQL_REJECT"); });
test("a number that overflows to infinity is an operand error (D17)", () => {
  assertCode(() => p("a = 1e999"), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => p("a = -1e999"), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => p("a IN (1, 1e999)"), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => parseSqlTail(["a"], ">1e999"), "JSON_OPERANDS_ECSON", "operand");
  assert.deepEqual(toModelJson(p("a = 1e-999")), { path: ["a"], op: "eq", operand: 0 });
});
test("rejects control character in string", () => {
  assertCode(() => p("a = 'x\u0007'"), "SQL_REJECT");
  assertCode(() => p("a = 'x\ny'"), "SQL_REJECT");
  assertCode(() => p("a = 'x\u007f'"), "SQL_REJECT");
});
test("rejects lone surrogates (S21)", () => {
  assertCode(() => p("a = '\ud800'"), "SQL_REJECT");
  assertCode(() => p('"\udc00" = 1'), "SQL_REJECT");
  assertCode(() => parseSqlTail(["a"], "= '\ud800'"), "SQL_REJECT");
  assert.deepEqual(m("a = '😀'"), cond("a", "eq", "\u{1F600}"));
});
test("range with NULL fails with ORDER_TYPES", () => {
  assertCode(() => p("a > NULL"), "ORDER_TYPES", "operand");
  assertCode(() => p("a BETWEEN 1 AND NULL"), "ORDER_TYPES");
  assertCode(() => p("a >= TRUE"), "ORDER_TYPES");
});
test("NOT chains (not-expr = \"NOT\" not-expr / primary)", () => {
  assert.deepEqual(m("NOT (NOT a = 1)"), { not: { not: cond("a", "eq", 1) } });
  assert.deepEqual(m("NOT (a = 1 OR b = 2)"), { not: { or: [cond("a", "eq", 1), cond("b", "eq", 2)] } });
  assert.deepEqual(m("NOT NOT a = 1"), { not: { not: cond("a", "eq", 1) } });
  assert.deepEqual(m("NOT NOT NOT a = 1 AND b = 2"), { and: [{ not: { not: { not: cond("a", "eq", 1) } } }, cond("b", "eq", 2)] });
  // Each NOT counts for the built-in depth (D20): 255 pass, 256 fail.
  p(`${"NOT ".repeat(255)}a = 1`);
  assertCode(() => p(`${"NOT ".repeat(256)}a = 1`), "SEC_LIMITS_FAIL", "limit");
});
test("index after a segment (PATH_INDEX)", () => {
  assert.deepEqual(m("items[0].price > 1"), cond(["items", 0, "price"], "gt", 1));
  assert.deepEqual(m('"a b"[2][10] = 1'), cond(["a b", 2, 10], "eq", 1));
  assertCode(() => p("a[01] = 1"), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => p("a[] = 1"), "PATH_DOT_NOTATION", "syntax");
  assertCode(() => p("a [0] = 1"), "SQL_REJECT");
});
test("parentheses override precedence; no flattening", () => {
  assert.deepEqual(m("(a = 1 OR b = 2) AND c = 3"), { and: [{ or: [cond("a", "eq", 1), cond("b", "eq", 2)] }, cond("c", "eq", 3)] });
  assert.deepEqual(m("a = 1 AND (b = 2 AND c = 3)"), { and: [cond("a", "eq", 1), { and: [cond("b", "eq", 2), cond("c", "eq", 3)] }] });
  assert.deepEqual(m("a = 1 AND b = 2 AND c = 3"), { and: [cond("a", "eq", 1), cond("b", "eq", 2), cond("c", "eq", 3)] });
  assert.deepEqual(m("((a = 1))"), cond("a", "eq", 1));
});
test("TIMESTAMP literal decodes to a Date", () => {
  const operand = operandOf("d >= TIMESTAMP '2024-01-15T00:00:00.000Z'");
  assert.ok(operand instanceof Date);
  assert.equal(operand.toISOString(), "2024-01-15T00:00:00.000Z");
  assert.equal((operandOf("d = timestamp\t'2024-01-15T03:00:00+03:00'") as Date).toISOString(), "2024-01-15T00:00:00.000Z");
  assert.equal((operandOf("d = TIMESTAMP   '2024-01-15T00:00:00Z'") as Date).getTime(), Date.UTC(2024, 0, 15));  // Grammar `ws`: carriage returns and line feeds count as whitespace before the string too.
  assert.equal((operandOf("d = TIMESTAMP\n'2024-01-15T00:00:00Z'") as Date).getTime(), Date.UTC(2024, 0, 15));
  assert.equal((operandOf("d = TIMESTAMP\r\n '2024-01-15T00:00:00Z'") as Date).getTime(), Date.UTC(2024, 0, 15));
  operandOf("d = DATE\r'2024-01-15'");
  assertCode(() => operandOf("d = TIMESTAMP'2024-01-15T00:00:00Z'"), "SQL_REJECT", "syntax");
});
test("DATE literal decodes to the ECSON plain date", () => {
  const operand = operandOf("d = DATE '2024-01-15'");
  if (typeof (globalThis as { Temporal?: unknown }).Temporal === "undefined") {
    assert.ok(operand instanceof OpaqueTemporal);
    assert.equal(operand.kind, "PlainDate");
    assert.equal(operand.value, "2024-01-15");
  } else assert.equal(String(operand), "2024-01-15");
});
test("typed literals work in IN and BETWEEN", () => {
  const f = p("d BETWEEN TIMESTAMP '2024-01-01T00:00:00Z' AND TIMESTAMP '2024-02-01T00:00:00Z'");
  assert.equal(evaluate(f, { d: new Date("2024-01-15T00:00:00Z") }), true);
  assert.equal(evaluate(f, { d: new Date("2024-03-15T00:00:00Z") }), false);
  const list = operandOf("d IN (DATE '2024-01-15', DATE '2024-01-16')") as unknown[];
  assert.equal(list.length, 2);
});
test("typed literal compares dates, string literal compares strings (spec 3.3 example)", () => {
  const typed = p("createdAt >= TIMESTAMP '2024-01-15T00:00:00.000Z'");
  const plain = p("createdAt >= '2024-01-15'");
  const doc = { createdAt: new Date("2024-02-01T00:00:00Z") };
  assert.equal(evaluate(typed, doc), true);
  assert.equal(evaluate(plain, doc), false);
});
test("invalid typed literals fail with SQL_TYPED_LITERAL_INVALID (S12)", () => {
  for (const t of [
    "d = TIMESTAMP 'ontem'",
    "d = DATE '2024-13-01'",
    "d = TIMESTAMP '2024-01-15'",
    "d = TIMESTAMP ''",
    "d = DATE '2024-02-30'",
    "d = DATE 'ontem'",
    "d = TIMESTAMP '1705276800000'",
    "d = TIMESTAMP '2024-01-15 00:00:00Z'",
  ]) {
    assertCode(() => p(t), "SQL_TYPED_LITERAL_INVALID", "syntax");
  }
});
test("typed literal needs whitespace before the string and a string after", () => {
  assertCode(() => p("d = TIMESTAMP'2024-01-01T00:00:00Z'"), "SQL_REJECT");
  assertCode(() => p("d = DATE'2024-01-01'"), "SQL_REJECT");
  assertCode(() => p("d = TIMESTAMP"), "SQL_REJECT");
  assertCode(() => p("d = TIMESTAMP 5"), "SQL_REJECT");
  assertCode(() => p('d = DATE "2024-01-01"'), "SQL_REJECT");
});
test("tail parser", () => {
  assert.deepEqual(toModelJson(parseSqlTail(["age"], "BETWEEN 18 AND 30")), { and: [cond("age", "gte", 18), cond("age", "lte", 30)] });
  assert.deepEqual(toModelJson(parseSqlTail(["a", "b"], ">= 1")), cond(["a", "b"], "gte", 1));
  assert.deepEqual(toModelJson(parseSqlTail(["a"], "  \tIS NOT NULL \t")), cond("a", "ne", null));
  assert.deepEqual(toModelJson(parseSqlTail(["a"], "NOT IN (1, 2)")), cond("a", "nin", [1, 2]));
  assert.deepEqual(toModelJson(parseSqlTail(["a"], "NOT LIKE 'x%'")), { not: cond("a", "like", "x%") });
});
test("tail parser rejects what is not a tail", () => {
  for (const t of ["", " ", "a = 1", "= 1 AND b = 2", "= 1 OR", "(= 1)", "1", "= 1\u000b"]) assertCode(() => parseSqlTail(["a"], t), "SQL_REJECT");
  assertCode(() => parseSqlTail(["a"], "> NULL"), "ORDER_TYPES");
  assertCode(() => parseSqlTail(["a"], "= TIMESTAMP 'ontem'"), "SQL_TYPED_LITERAL_INVALID");
  assertCode(() => parseSqlTail(["$a"], "= 1"), "PATH_RESERVED_START");
  assertCode(() => parseSqlTail([], "= 1"), "PATH_DOT_NOTATION");
});
test("10 000 nested parentheses fail with SEC_LIMITS_FAIL", () => { assertCode(() => p("(".repeat(10_000) + "a = 1" + ")".repeat(10_000)), "SEC_LIMITS_FAIL", "limit"); });
test("10 000 unclosed parentheses also fail with SEC_LIMITS_FAIL, not a RangeError", () => { assertCode(() => p("(".repeat(10_000)), "SEC_LIMITS_FAIL"); });
test("10 000 nested NOT ( fail with SEC_LIMITS_FAIL", () => { assertCode(() => p("NOT (".repeat(10_000) + "a = 1" + ")".repeat(10_000)), "SEC_LIMITS_FAIL"); });
test("depth cap: 255 parentheses pass, 256 fail (root counts 1)", () => {
  assert.doesNotThrow(() => p("(".repeat(255) + "a = 1" + ")".repeat(255)));
  assertCode(() => p("(".repeat(256) + "a = 1" + ")".repeat(256)), "SEC_LIMITS_FAIL");
});
test("long flat chains are fine", () => {
  const f = p(Array.from({ length: 5000 }, (_, i) => `a = ${i}`).join(" OR "));
  assert.equal(f.type, "or");
  assert.equal((f as unknown as { filters: unknown[] }).filters.length, 5000);
});
test("parsed filters work with the evaluator", () => {
  const f = p("address.city = 'Recife' AND (coupon IS NOT NULL OR customer.vip = TRUE)");
  assert.equal(evaluate(f, { address: { city: "Recife" }, customer: { vip: true } }), true);
  assert.equal(evaluate(f, { address: { city: "Recife" }, customer: { vip: false } }), false);
});
