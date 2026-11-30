import assert from "node:assert/strict";
import { test } from "node:test";
import { createCodec, defineType } from "@ecson/core";
import { parseQueryString, toModelJson, type QueryStringOptions } from "@unquery/core";
import { assertCode } from "./helpers.ts";

const p = (input: string | URLSearchParams, options?: QueryStringOptions) => parseQueryString(input, options);
const m = (input: string | URLSearchParams, options?: QueryStringOptions) => toModelJson(parseQueryString(input, options).filter);
const cond = (path: string | string[], op: string, operand: unknown) => ({ path: Array.isArray(path) ? path : [path], op, operand });
const ts = (iso: string) => ({ $date: iso });

// The twelve rows of the table in spec 4.3 (QS_VALUE_ORDER).
test("row: age=30", () => assert.deepEqual(m("age=30"), cond("age", "eq", 30)));
test("row: active=true", () => assert.deepEqual(m("active=true"), cond("active", "eq", true)));
test("row: name=Ana", () => assert.deepEqual(m("name=Ana"), cond("name", "eq", "Ana")));
test('row: zip="01234" (quoted JSON)', () => assert.deepEqual(m("zip=%2201234%22"), cond("zip", "eq", "01234")));
test("row: zip=01234 (not JSON, not SQL)", () => assert.deepEqual(m("zip=01234"), cond("zip", "eq", "01234")));
test("row: age=BETWEEN 18 AND 30", () =>
  assert.deepEqual(m("age=BETWEEN%2018%20AND%2030"), { and: [cond("age", "gte", 18), cond("age", "lte", 30)] }));
test("row: status=IN ('paid', 'shipped')", () =>
  assert.deepEqual(m("status=IN%20('paid',%20'shipped')"), cond("status", "in", ["paid", "shipped"])));
test('row: total={"@gte":100}', () => assert.deepEqual(m("total=%7B%22@gte%22:100%7D"), cond("total", "gte", 100)));
test("row: deletedAt=null", () => assert.deepEqual(m("deletedAt=null"), cond("deletedAt", "eq", null)));
test("row: address.city=Recife", () => assert.deepEqual(m("address.city=Recife"), cond(["address", "city"], "eq", "Recife")));
test("row: Customer%20name=Ana", () => assert.deepEqual(m("Customer%20name=Ana"), cond("Customer name", "eq", "Ana")));
test('row: %22Total.value%22=%3E10', () => assert.deepEqual(m("%22Total.value%22=%3E10"), cond(["Total.value"], "gt", 10)));

test("SQL tails: comparison and typed literal", () => {
  assert.deepEqual(m("total=>100"), cond("total", "gt", 100));
  assert.deepEqual(m("createdAt=>=%20TIMESTAMP%20'2024-01-01T00:00:00.000Z'"), cond("createdAt", "gte", ts("2024-01-01T00:00:00.000Z")));
});
test("typed literal failure fails, never falls back (S12)", () => {
  assertCode(() => p("createdAt=>=%20TIMESTAMP%20'nope'"), "SQL_TYPED_LITERAL_INVALID");
});
test("ECSON tree in a JSON value is decoded", () =>
  assert.deepEqual(m("d=" + encodeURIComponent(JSON.stringify(ts("2024-01-01T00:00:00.000Z")))), cond("d", "eq", ts("2024-01-01T00:00:00.000Z"))));
test("ecson codec option reaches JSON values and @q", () => {
  const money = defineType<{ cents: number }>({
    tag: "$acme.money",
    is: (v) => typeof v === "object" && v !== null && "cents" in v,
    serialize: (v) => v.cents,
    deserialize: (form, ctx) => (typeof form === "number" ? { cents: form } : ctx.malformed("number expected")),
  });
  const ecson = createCodec({ types: [money] });
  const r = p("a=" + encodeURIComponent('{"@eq":{"$acme.money":1}}') + "&@q=" + encodeURIComponent('{"b":{"$acme.money":2}}'), { ecson });
  assert.deepEqual(r.filter, { type: "and", filters: [{ type: "condition", path: ["a"], op: "eq", operand: { cents: 1 } }, { type: "condition", path: ["b"], op: "eq", operand: { cents: 2 } }] });
});
test("repeated keys and @q combine with and", () =>
  assert.deepEqual(m("age=>18&age=<30&@q=status = 'paid'"), { and: [cond("age", "gt", 18), cond("age", "lt", 30), cond("status", "eq", "paid")] }));
test("@q JSON filter", () =>
  assert.deepEqual(m('@q={"@or":[{"status":"paid"},{"total":{"@gt":100}}]}'), { or: [cond("status", "eq", "paid"), cond("total", "gt", 100)] }));
test("@q JSON error fails with the JSON code, no SQL fallback (QS_VALUE_COMMITTED)", () => {
  assertCode(() => p('@q={"@or":[]}'), "JSON_EMPTY_LISTS");
  assertCode(() => p('@q={"a":{"@foo":1}}'), "OPS_UNSUPPORTED_FAIL");
});
test("@q that parses as neither fails", () => { assertCode(() => p("@q=hello"), "QS_Q_FILTER", "syntax"); });
test("empty @q fails", () => { assertCode(() => p("@q="), "QS_Q_FILTER"); });
test("@q typed literal failure fails with its own code", () => { assertCode(() => p("@q=d = TIMESTAMP 'nope'"), "SQL_TYPED_LITERAL_INVALID"); });
test("@q is listed in controls, in order, as known", () =>
  assert.deepEqual(p("a=1&@q=b = 2").controls, [{ name: "@q", value: "b = 2", known: true }]));
test("%40sort equals @sort and + is a space", () =>
  assert.deepEqual(p("%40sort=-createdAt&name=Ana+Maria", { controls: ["@sort"] }).controls, [{ name: "@sort", value: "-createdAt", known: true }]));
test("name=Ana+Maria is the string 'Ana Maria'", () => assert.deepEqual(m("name=Ana+Maria"), cond("name", "eq", "Ana Maria")));
test("a=1+2 is the string '1 2'", () => assert.deepEqual(m("a=1+2"), cond("a", "eq", "1 2")));
test("%2B decodes to +", () => assert.deepEqual(m("a=%2B1"), cond("a", "eq", "+1")));
test("empty value is empty string", () => assert.deepEqual(m("nickname="), cond("nickname", "eq", "")));
test("key without = is empty string", () => assert.deepEqual(m("nickname"), cond("nickname", "eq", "")));
test("unknown control reported, not a condition", () =>
  assert.deepEqual(p("@srot=x&a=1"), { filter: p("a=1").filter, controls: [{ name: "@srot", value: "x", known: false }] }));
test("unknown control is not a condition", () => assert.deepEqual(m("@srot=x&a=1"), cond("a", "eq", 1)));
test("strict mode fails on unknown control", () => { assertCode(() => p("@srot=x", { strict: true }), "QS_CONTROL_UNKNOWN", "syntax"); });
test("strict mode accepts @q and configured controls", () => {
  assert.deepEqual(m("@sort=x&@q=a = 1", { strict: true, controls: ["@sort"] }), cond("a", "eq", 1));
});
test("ignored keys are neither conditions nor errors", () => {
  assert.deepEqual(m("utm_source=x&a=1", { ignore: ["utm_source"] }), cond("a", "eq", 1));
  assert.deepEqual(m("a..b=x&a=1", { ignore: ["a..b"] }), cond("a", "eq", 1));
});
test("invalid key fails", () => {
  assertCode(() => p("a..b=1"), "QS_KEY_PATH", "syntax");
  assertCode(() => p("=1"), "QS_KEY_PATH");
  assertCode(() => p("%22%40x%22=1"), "QS_KEY_PATH");
});
test("mixed JSON object fails, never falls back to string (S08)", () => { assertCode(() => p('a={"@gt":1,"b":2}'), "JSON_OPERATOR_OBJECT"); });
test("unknown operator in JSON value fails", () => { assertCode(() => p('a={"@foo":1}'), "OPS_UNSUPPORTED_FAIL"); });
test("plain JSON object value is eq with an object operand", () => assert.deepEqual(m("a=%7B%22b%22:1%7D"), cond("a", "eq", { b: 1 })));
test("JSON array value is eq", () => assert.deepEqual(m("a=[1,2]"), cond("a", "eq", [1, 2])));
test("no conditions is and([])", () => assert.deepEqual(m("@sort=x", { controls: ["@sort"] }), { and: [] }));
test("empty input is and([])", () => assert.deepEqual(m(""), { and: [] }));
test("leading ? accepted", () => assert.deepEqual(m("?a=1"), cond("a", "eq", 1)));
test("URLSearchParams input", () => assert.deepEqual(m(new URLSearchParams([["a", "1"], ["b", ">2"]])), { and: [cond("a", "eq", 1), cond("b", "gt", 2)] }));
test("conditions keep the order of the keys, @q in position", () =>
  assert.deepEqual(m("a=1&@q=b = 2&c=3"), { and: [cond("a", "eq", 1), cond("b", "eq", 2), cond("c", "eq", 3)] }));
test("deeply nested JSON value fails with SEC_LIMITS_FAIL", () => {
  const value = '{"@not":'.repeat(10_000) + '{"@eq":1}' + "}".repeat(10_000);
  assertCode(() => p("a=" + encodeURIComponent(value)), "SEC_LIMITS_FAIL", "limit");
});

test("a JSON value or @q that overflows to infinity is an operand error (D31)", () => {
  assertCode(() => p("a=1e999"), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => p("a=%5B1,-1e999%5D"), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => p("a=%3E1e999"), "JSON_OPERANDS_ECSON", "operand"); // SQL tail: no fallback to a string (D17, D31g)
  assertCode(() => p("@q=" + encodeURIComponent('{"a":1e999}')), "JSON_OPERANDS_ECSON", "operand");
});
