// Text collations in the PostgreSQL translator (D62): exact SQL shapes; the PGlite comparison with the evaluator is
// in differential.ts (registerCollationTests).
import assert from "node:assert/strict";
import { test } from "node:test";
import { condition, parseJsonFilter, parseSqlFilter } from "@unquery/core";
import type { JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { MN_CLASS, MN_RANGES, UNICODE_VERSION } from "../src/marks.ts";
import { toPostgresWhere } from "../src/index.ts";
import type { PostgresOptions } from "../src/index.ts";

const str: PostgresOptions = { fields: { a: { column: "a", type: "string" } } };
const json: PostgresOptions = { fields: { j: { column: "j", type: "json", nullAs: "missing" } } };
const q = (filter: Record<string, JsonValue>, options: PostgresOptions = str) => toPostgresWhere(parseJsonFilter(filter), options);

const CI = (x: string) => `casefold(normalize(${x}, NFC) COLLATE "und-x-icu") COLLATE "C"`;
const CAI = (x: string, marks: string) => `normalize(regexp_replace(normalize(casefold(normalize(${x}, NFC) COLLATE "und-x-icu"), NFD), ${marks}, '', 'g'), NFC) COLLATE "C"`;

test("exact is the shape of before: COLLATE C on the stored text, the operand as bound", () => {
  assert.deepEqual(q({ a: "x" }), { text: 'COALESCE("a" COLLATE "C" = $1::text, false)', params: ["x"] });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "exact" } }), { text: 'COALESCE("a" COLLATE "C" = $1::text, false)', params: ["x"] });
});

test("case-insensitive: both sides folded, compared by code point", () => {
  assert.deepEqual(q({ a: { "@eq": "Ana", "@collate": "case-insensitive" } }), { text: `COALESCE(${CI('"a"')} = ${CI("$1::text")}, false)`, params: ["Ana"] });
  assert.deepEqual(q({ a: { "@gt": "m", "@collate": "case-insensitive" } }), { text: `COALESCE(${CI('"a"')} > ${CI("$1::text")}, false)`, params: ["m"] });
  assert.deepEqual(q({ a: { "@like": "a%", "@collate": "case-insensitive" } }), { text: `COALESCE(${CI('"a"')} LIKE ${CI("$1::text")} ESCAPE E'\\\\', false)`, params: ["a%"] });
  assert.deepEqual(q({ a: { "@in": ["x", "y"], "@collate": "case-insensitive" } }), {
    text: `(COALESCE(${CI('"a"')} = ${CI("$1::text")}, false) OR COALESCE(${CI('"a"')} = ${CI("$2::text")}, false))`,
    params: ["x", "y"],
  });
  assert.deepEqual(q({ a: { "@ne": "x", "@collate": "case-insensitive" } }), { text: `NOT (COALESCE(${CI('"a"')} = ${CI("$1::text")}, false))`, params: ["x"] });
  // A non-string operand on a string column matches nothing, whatever the collation.
  assert.deepEqual(q({ a: { "@eq": 1, "@collate": "case-insensitive" } }), { text: "FALSE", params: [] });
});

test("case-accent-insensitive: the Mn class is bound once per condition", () => {
  const { text, params } = q({ a: { "@eq": "Ângela", "@collate": "case-accent-insensitive" } });
  assert.equal(text, `COALESCE(${CAI('"a"', "$1::text")} = ${CAI("$2::text", "$1::text")}, false)`);
  assert.deepEqual(params, [MN_CLASS, "Ângela"]);
  assert.ok(MN_CLASS.startsWith("[\\u0300-\\u036f") && MN_CLASS.endsWith("]"));
});

// Another Unicode version (Bun's JavaScriptCore, an older Node) has other ranges: the check needs the version the
// file was generated with (`bun run marks` regenerates it; Node 24 has Unicode 17). Bun's node:test has no `skip`.
const sameUnicode = UNICODE_VERSION === process.versions.unicode;

test(sameUnicode ? "the Mn ranges are those of the runtime's Unicode data" : `the Mn ranges were generated from Unicode ${UNICODE_VERSION}, this runtime has ${process.versions.unicode}: not compared`, () => {
  if (!sameUnicode) return;
  const re = /\p{Mn}/u;
  const ranges: [number, number][] = [];
  let start = -1;
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    const mark = cp < 0xd800 || cp > 0xdfff ? re.test(String.fromCodePoint(cp)) : false;
    if (mark && start < 0) start = cp;
    if (!mark && start >= 0) {
      ranges.push([start, cp - 1]);
      start = -1;
    }
  }
  assert.deepEqual(MN_RANGES.map((r) => [...r]), ranges);
});

test("json paths: strings compare as transformed text under a named collation", () => {
  const { text, params } = q({ "j.name": { "@eq": "Ana", "@collate": "case-insensitive" } }, json);
  assert.ok(text.includes(`jsonb_typeof(c.v) = 'string' AND ${CI("(c.v #>> '{}')")} = ${CI("$2::text")}`), text);
  assert.deepEqual(params, ["name", "Ana"]);
  const like = q({ "j.name": { "@like": "a%", "@collate": "case-insensitive" } }, json);
  assert.ok(like.text.includes(`${CI("(c.v #>> '{}')")} LIKE ${CI("$2::text")} ESCAPE E'\\\\'`), like.text);
  const range = q({ "j.name": { "@lt": "m", "@collate": "case-accent-insensitive" } }, json);
  assert.deepEqual(range.params, ["name", MN_CLASS, "m"]);
  // A string inside an array or object operand cannot be compared as transformed text with jsonb equality.
  assertCode(() => q({ "j.tags": { "@eq": ["A"], "@collate": "case-insensitive" } }, json), "COLLATION_UNSUPPORTED_FAIL");
  assert.deepEqual(q({ "j.tags": { "@eq": [1], "@collate": "case-insensitive" } }, json).params, ["tags", "[1]"]); // no string inside: jsonb equality
  // Exact keeps jsonb equality (an array operand compares as a whole or by element).
  assert.deepEqual(q({ "j.tags": ["A"] }, json).params, ["tags", '["A"]']);
});

test("array columns: elements and whole arrays in the collation", () => {
  const arr: PostgresOptions = { fields: { a: { column: "a", type: "string", array: true } } };
  const whole = q({ a: { "@eq": ["x", "y"], "@collate": "case-insensitive" } }, arr).text;
  assert.ok(whole.includes(`${CI("u.v")} IS DISTINCT FROM ${CI("u.w")}`), whole);
  const element = q({ a: { "@eq": "x", "@collate": "case-insensitive" } }, arr).text;
  assert.ok(element.includes(`${CI("u.v")} = ${CI("$1::text")}`), element);
});

test("a native collation applies with COLLATE, on the stored text", () => {
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "postgres:und-x-icu" } }), { text: 'COALESCE("a" COLLATE "und-x-icu" = $1::text, false)', params: ["x"] });
  assert.deepEqual(q({ a: { "@like": "x%", "@collate": "postgres:en-US-x-icu" } }), { text: `COALESCE("a" COLLATE "en-US-x-icu" LIKE $1::text ESCAPE E'\\\\', false)`, params: ["x%"] });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": 'postgres:we"ird' } }).text, 'COALESCE("a" COLLATE "we""ird" = $1::text, false)');
  assertCode(() => q({ a: { "@eq": "x", "@collate": "postgres:" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "notion" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "mongodb:en" } }), "COLLATION_UNSUPPORTED_FAIL");
});

test("the declared collation of a field applies when the condition names none", () => {
  const declared: PostgresOptions = { ...str, collation: (path) => (path[0] === "a" ? "case-insensitive" : undefined) };
  assert.equal(q({ a: "x" }, declared).text, `COALESCE(${CI('"a"')} = ${CI("$1::text")}, false)`);
  assert.equal(q({ a: { "@eq": "x", "@collate": "exact" } }, declared).text, 'COALESCE("a" COLLATE "C" = $1::text, false)');
  assertCode(() => q({ a: "x" }, { ...str, collation: () => "notion" }), "COLLATION_UNSUPPORTED_FAIL");
  assert.throws(() => q({ a: "x" }, { ...str, collation: "x" as unknown as () => undefined }), TypeError);
  // Not asked inside an elemMatch operand (relative paths).
  const arr: PostgresOptions = { fields: { a: { column: "a", type: "string", array: true } }, collation: () => "notion" };
  assert.ok(toPostgresWhere(parseJsonFilter({ a: { "@elemMatch": { "@eq": "x" } } }), arr).text.includes('COLLATE "C"'));
  // A missing field needs no collation, whatever it names.
  assert.equal(toPostgresWhere(parseSqlFilter("zz COLLATE 'notion' = 'x'"), { ...str, unmapped: "missing" }).text, "FALSE");
});

test("the SQL syntax and the model carry it as the JSON syntax does", () => {
  const sql = toPostgresWhere(parseSqlFilter("a COLLATE 'case-insensitive' = 'x'"), str);
  assert.equal(sql.text, `COALESCE(${CI('"a"')} = ${CI("$1::text")}, false)`);
  const model = toPostgresWhere(condition(["a"], "eq", "x", undefined, "case-insensitive"), str);
  assert.equal(model.text, sql.text);
});
