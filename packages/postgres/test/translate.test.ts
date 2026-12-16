import assert from "node:assert/strict";
import { test } from "node:test";
import { bson, Decimal128, ObjectId } from "@ecson/bson";
import { createCodec, OpaqueTemporal, Rel, UnknownTag, type JsonValue as EcsonJson } from "@ecson/core";
import { and, condition, elementCondition, nor, not, or, parseJsonFilter } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { conformance, quoteIdentifier, supportedOperators, toPostgresWhere } from "../src/index.ts";
import type { ColumnType, FieldMapping, NativeValue, PostgresOptions } from "../src/index.ts";

const q = (filter: Record<string, JsonValue>, options?: PostgresOptions) => toPostgresWhere(parseJsonFilter(filter), options);
const c = (path: string, op: Parameters<typeof condition>[1], operand: unknown, options?: PostgresOptions) =>
  toPostgresWhere(condition(path.split("."), op, operand), options);

const col = (type: string, extra: Partial<FieldMapping> = {}): PostgresOptions => ({ fields: { a: { column: "a", type: type as ColumnType, ...extra } } });
const str = col("string");
const num = col("number");
const arr = (type: string, extra: Partial<FieldMapping> = {}) => col(type, { array: true, ...extra });
const missing = (type: string, extra: Partial<FieldMapping> = {}) => col(type, { nullAs: "missing", ...extra });
const json = (extra: Partial<FieldMapping> = {}): PostgresOptions => ({ fields: { j: { column: "j", type: "json", nullAs: "missing", ...extra } } });

test("conformance and supported operators", () => {
  assert.deepEqual([...supportedOperators].sort(), ["all", "elemMatch", "eq", "exists", "gt", "gte", "in", "like", "lt", "lte", "ne", "nin", "regex", "size"].sort());
  assert.equal(conformance.translator, "postgres");
  assert.equal(conformance.level, "Core");
  assert.deepEqual(conformance.sets, ["Array", "Regex"]);
  assert.equal(conformance.spec, "unquery");
  assert.deepEqual([...conformance.operators].sort(), [...supportedOperators].sort());
});

// ---- options (D55) ----

test("documentColumn is gone: every path needs a mapping, or unmapped: missing", () => {
  assert.throws(() => toPostgresWhere(and([]), { documentColumn: "doc" } as PostgresOptions), /documentColumn was removed/);
  // PROVIDER_EXACT_OR_FAIL: no column holds the field.
  assertCode(() => q({ x: 1 }), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => q({ x: 1 }, num), "PROVIDER_EXACT_OR_FAIL", "translation");
  assert.equal(q({}).text, "TRUE");
});

test("unmapped: missing folds a condition with the evaluator at translation time", () => {
  const o: PostgresOptions = { unmapped: "missing" };
  assert.deepEqual(q({ x: null }, o), { text: "TRUE", params: [] }); // NULL_EQ: missing matches null
  assert.equal(q({ x: { "@exists": true } }, o).text, "FALSE");
  assert.equal(q({ x: { "@exists": false } }, o).text, "TRUE");
  assert.equal(q({ x: 1 }, o).text, "FALSE");
  assert.equal(q({ x: { "@ne": 1 } }, o).text, "NOT (FALSE)");
  assert.equal(q({ "x.y[0]": { "@gt": 1 } }, o).text, "FALSE");
  assert.equal(c("x", "eq", undefined, o).text, "TRUE");
  assert.throws(() => q({}, { unmapped: "bogus" as never }), TypeError);
});

test("a path above a mapped field fails, whatever unmapped says", () => {
  const o: PostgresOptions = { fields: { "_meta.version": { column: ["_meta", "version"], type: "number" } }, unmapped: "missing" };
  assertCode(() => q({ _meta: { "@exists": true } }, o), "PROVIDER_EXACT_OR_FAIL", "translation");
  assertCode(() => q({ "_meta[0]": 1 }, o), "PROVIDER_EXACT_OR_FAIL", "translation");
  // A json column with a separately mapped member below it: the member's value is not in the json column.
  const p: PostgresOptions = { fields: { a: { column: "a", type: "json" }, "a.b": { column: "b", type: "number" } } };
  assertCode(() => q({ a: { "@eq": { b: 1 } } }, p), "PROVIDER_EXACT_OR_FAIL", "translation");
  assert.equal(q({ "a.b": 1 }, p).text, 'COALESCE("b" = $1::float8, false)');
  assert.match(q({ "a.c": 1 }, p).text, /^EXISTS/);
  assert.equal(q({ "_meta.hash": 1 }, o).text, "FALSE"); // a sibling, unmapped, is missing
});

test("composite field expressions", () => {
  const o: PostgresOptions = { fields: { "_meta.version": { column: ["_meta", "version"], type: "number", nullAs: "missing" } }, tableAlias: "t" };
  assert.deepEqual(q({ "_meta.version": 3 }, o), { text: 'COALESCE(("t"."_meta")."version" = $1::float8, false)', params: ["3"] });
  assert.equal(q({ "_meta.version": { "@exists": true } }, o).text, '("t"."_meta")."version" IS NOT NULL');
  assert.equal(q({ "a.b": "x" }, { fields: { "a.b": { column: ["a", "b", "c"], type: "string" } } }).text, 'COALESCE((("a")."b")."c" COLLATE "C" = $1::text, false)');
  assert.equal(q({ a: 1 }, { fields: { a: { column: ["a"], type: "number" } } }).text, 'COALESCE("a" = $1::float8, false)');
  assertCode(() => q({}, { fields: { a: { column: [], type: "number" } } }), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => q({}, { fields: { a: { column: ["a", ""], type: "number" } } }), "SEC_QUOTE_FIELDS", "translation");
});

test("mapping validation", () => {
  assertCode(() => toPostgresWhere(and([]), { fields: { "a..b": { column: "x", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => toPostgresWhere(and([]), { fields: { "": { column: "x", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "bogus" as never } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "json", array: true } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "string", nullAs: "none" as never } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "number", sqlType: "uuid" } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { "a[0]": { column: "x", type: "string" } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "string" }, '"a"': { column: "y", type: "string" } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { nativeValue: 1 as never }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { escapeName: "x" as never }), TypeError);
  for (const bad of [0, -1, 1.5, NaN, 2 ** 53]) assert.throws(() => q({}, { firstParam: bad }), TypeError);
});

test("identifiers are quoted and injection stays inert", () => {
  const evil = 'x"; DROP TABLE t; --';
  const r = toPostgresWhere(condition(["f"], "eq", "v"), { fields: { f: { column: evil, type: "string" } }, tableAlias: 'a"b' });
  assert.equal(r.text, `COALESCE("a""b"."x""; DROP TABLE t; --" COLLATE "C" = $1::text, false)`);
  assert.deepEqual(r.params, ["v"]);
  assert.equal(quoteIdentifier('a"b'), '"a""b"');
  assertCode(() => quoteIdentifier("a\u0000b"), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => quoteIdentifier(""), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => toPostgresWhere(and([]), { tableAlias: "a\u0000" }), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => toPostgresWhere(and([]), { fields: { a: { column: "a\u0000", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
  const value = "'; DROP TABLE t; --";
  const s = q({ a: value }, str);
  assert.ok(!s.text.includes("DROP"));
  assert.deepEqual(s.params, [value]);
});

test("quoted path keys with dots map to one field; firstParam and tableAlias", () => {
  assert.equal(toPostgresWhere(condition(["a.b"], "eq", "v"), { fields: { '"a.b"': { column: "ab", type: "string" } } }).text, 'COALESCE("ab" COLLATE "C" = $1::text, false)');
  assert.deepEqual(q({ status: "x" }, { fields: { status: { column: "status", type: "string" } }, firstParam: 5, tableAlias: "t" }), {
    text: 'COALESCE("t"."status" COLLATE "C" = $5::text, false)',
    params: ["x"],
  });
  assert.deepEqual(q({ a: { "@in": [1, 2] } }, { ...num, firstParam: 3 }).text, '(COALESCE("a" = $3::float8, false) OR COALESCE("a" = $4::float8, false))');
});

// ---- typed columns (D26, D55, D56) ----

test("spec 5.1 example; eq null, ne, in and nin", () => {
  assert.deepEqual(q({ status: "paid" }, { fields: { status: { column: "status", type: "string" } } }), { text: 'COALESCE("status" COLLATE "C" = $1::text, false)', params: ["paid"] });
  assert.deepEqual(q({ a: null }, num), { text: '"a" IS NULL', params: [] });
  assert.deepEqual(q({ a: { "@ne": 1 } }, num), { text: 'NOT (COALESCE("a" = $1::float8, false))', params: ["1"] });
  assert.deepEqual(q({ a: { "@ne": null } }, num), { text: 'NOT ("a" IS NULL)', params: [] });
  assert.deepEqual(q({ a: { "@in": ["x", null] } }, str), { text: '(COALESCE("a" COLLATE "C" = $1::text, false) OR "a" IS NULL)', params: ["x"] });
  assert.equal(q({ a: { "@nin": ["x", "y"] } }, str).text, 'NOT ((COALESCE("a" COLLATE "C" = $1::text, false) OR COALESCE("a" COLLATE "C" = $2::text, false)))');
  assert.equal(toPostgresWhere(condition(["a"], "in", []), num).text, "FALSE");
  assert.equal(toPostgresWhere(condition(["a"], "nin", []), num).text, "NOT (FALSE)");
});

test("nullAs: null (default) and missing", () => {
  // Default: SQL NULL is the value null, so the column always exists (0.1 behaviour).
  assert.equal(q({ a: { "@exists": true } }, num).text, "TRUE");
  assert.equal(q({ a: { "@exists": false } }, num).text, "FALSE");
  assert.equal(c("a", "eq", undefined, num).text, "FALSE");
  // D55: SQL NULL is a missing field.
  assert.deepEqual(q({ a: { "@exists": true } }, missing("number")), { text: '"a" IS NOT NULL', params: [] });
  assert.equal(q({ a: { "@exists": false } }, missing("number")).text, '"a" IS NULL');
  assert.equal(q({ a: null }, missing("number")).text, '"a" IS NULL');
  assert.equal(c("a", "eq", undefined, missing("number")).text, '"a" IS NULL');
  assert.equal(c("a", "in", ["x", undefined], missing("string")).text, '(COALESCE("a" COLLATE "C" = $1::text, false) OR "a" IS NULL)');
  // NULL_NE: ne matches the NULL rows, since the positive form never does.
  assert.equal(q({ a: { "@ne": 5 } }, missing("number")).text, 'NOT (COALESCE("a" = $1::float8, false))');
  // Array columns: SQL NULL is missing, a NULL element is null.
  assert.equal(q({ a: { "@exists": false } }, arr("string", { nullAs: "missing" })).text, '"a" IS NULL');
  assert.equal(q({ a: null }, arr("string", { nullAs: "missing" })).text, '("a" IS NULL OR EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v IS NULL))');
});

test("another model type is FALSE and its complement TRUE, never a refusal (D56)", () => {
  assert.deepEqual(q({ a: "x" }, num), { text: "FALSE", params: [] });
  assert.equal(q({ a: { "@ne": "x" } }, num).text, "NOT (FALSE)");
  assert.equal(q({ a: true }, str).text, "FALSE");
  assert.equal(c("a", "gt", 1n, num).text, "FALSE");
  assert.equal(c("a", "eq", 5, col("bigint")).text, "FALSE");
  assert.equal(c("a", "ne", 5, col("bigint")).text, "NOT (FALSE)");
  assert.equal(c("a", "eq", 5n, num).text, "FALSE");
  assert.equal(c("a", "eq", [1], num).text, "FALSE");
  assert.equal(c("a", "eq", { k: 1 }, str).text, "FALSE");
  assert.equal(c("a", "eq", new Date(0), num).text, "FALSE");
  assert.equal(c("a", "eq", new UnknownTag("$numberDecimal", "1"), num).text, "FALSE");
  assert.equal(c("a", "eq", 1, col("decimal")).text, "FALSE");
  assert.equal(c("a", "like", "x", num).text, "FALSE");
  assert.equal(c("a", "regex", "x", num).text, "FALSE");
  assert.equal(q({ a: { "@gt": "x" } }, num).text, "FALSE");
});

test("numbers bind as float8 text in the shortest form (D56)", () => {
  assert.deepEqual(c("a", "eq", 1.5, num), { text: 'COALESCE("a" = $1::float8, false)', params: ["1.5"] });
  assert.deepEqual(c("a", "eq", -0, num).params, ["-0"]);
  assert.deepEqual(c("a", "eq", NaN, num).params, ["NaN"]);
  assert.deepEqual(c("a", "eq", Infinity, num).params, ["Infinity"]);
  assert.deepEqual(c("a", "eq", -Infinity, num).params, ["-Infinity"]);
  assert.deepEqual(c("a", "eq", 0.1 + 0.2, num).params, ["0.30000000000000004"]);
  assert.deepEqual(c("a", "eq", 5e-324, num).params, ["5e-324"]);
  assert.deepEqual(c("a", "eq", 1e21, num).params, ["1e+21"]);
});

test("ranges exclude NaN; strings compare with COLLATE C", () => {
  assert.deepEqual(q({ a: { "@gt": 1 } }, num), { text: `COALESCE(("a" <> 'NaN'::float8 AND "a" > $1::float8), false)`, params: ["1"] });
  assert.equal(q({ a: { "@lte": 1 } }, num).text, `COALESCE(("a" <> 'NaN'::float8 AND "a" <= $1::float8), false)`);
  assert.equal(c("a", "lt", Infinity, num).text, `COALESCE(("a" <> 'NaN'::float8 AND "a" < $1::float8), false)`);
  assert.deepEqual(q({ a: { "@lte": "m" } }, str), { text: 'COALESCE("a" COLLATE "C" <= $1::text, false)', params: ["m"] });
  assert.equal(q({ a: { "@gte": "m", "@lt": "n" } }, str).text, '(COALESCE("a" COLLATE "C" >= $1::text, false) AND COALESCE("a" COLLATE "C" < $2::text, false))');
});

test("strings a text column cannot hold: eq FALSE, ranges by their storable bound", () => {
  assert.deepEqual(c("a", "eq", "a\u0000b", str), { text: "FALSE", params: [] });
  assert.equal(c("a", "eq", "\ud800", str).text, "FALSE");
  // "a\0b": a stored string is above it exactly when it is at least "a\u0001".
  assert.deepEqual(c("a", "gt", "a\u0000b", str), { text: 'COALESCE("a" COLLATE "C" >= $1::text, false)', params: ["a\u0001"] });
  assert.deepEqual(c("a", "lte", "a\u0000b", str), { text: 'COALESCE("a" COLLATE "C" < $1::text, false)', params: ["a\u0001"] });
  assert.deepEqual(c("a", "gte", "x\udc00", str).params, ["x"]);
  assert.deepEqual(c("a", "lt", "\ud83d", str).params, [""]);
  // like: a literal no stored string holds.
  assert.equal(c("a", "like", "a\u0000%", str).text, "FALSE");
});

test("like uses ESCAPE \\ and COLLATE C on strings only", () => {
  assert.deepEqual(q({ a: { "@like": "a\\_%" } }, str), { text: `COALESCE("a" COLLATE "C" LIKE $1::text ESCAPE E'\\\\', false)`, params: ["a\\_%"] });
  assert.equal(q({ a: { "@like": "x" } }, num).text, "FALSE");
});

test("regex: pattern unchanged, i as ~*, d and g ignored, other flags fail", () => {
  assert.deepEqual(c("a", "regex", /^a/i, str), { text: 'COALESCE("a" ~* $1::text, false)', params: ["^a"] });
  assert.deepEqual(c("a", "regex", /^a/dg, str), { text: 'COALESCE("a" ~ $1::text, false)', params: ["^a"] });
  assert.deepEqual(q({ a: { "@regex": "[[:digit:]]" } }, str).params, ["[[:digit:]]"]);
  for (const flags of ["m", "s", "u", "v", "y", "iy"]) assertCode(() => c("a", "regex", new RegExp("a", flags), str), "REGEX_UNSUPPORTED_FAIL", "translation");
  assertCode(() => c("a", "regex", new RegExp("a", "y"), num), "REGEX_UNSUPPORTED_FAIL", "translation"); // static, any column
  assertCode(() => c("a", "regex", "a\u0000", str), "REGEX_UNSUPPORTED_FAIL", "translation");
  assertCode(() => c("j", "regex", new RegExp("a", "y"), json()), "REGEX_UNSUPPORTED_FAIL", "translation");
});

test("bigint binds as int8; values outside int64 fold", () => {
  const o = col("bigint");
  assert.deepEqual(c("a", "eq", 42n, o), { text: 'COALESCE("a" = $1::int8, false)', params: ["42"] });
  assert.equal(c("a", "gte", 1n, o).text, 'COALESCE("a" >= $1::int8, false)');
  const big = 2n ** 63n;
  assert.deepEqual(c("a", "eq", big, o), { text: "FALSE", params: [] });
  assert.equal(c("a", "gt", big, o).text, "FALSE");
  assert.equal(c("a", "lte", big, o).text, '"a" IS NOT NULL');
  assert.equal(c("a", "gte", -big - 1n, o).text, '"a" IS NOT NULL');
  assert.equal(c("a", "lt", -big - 1n, o).text, "FALSE");
  assert.deepEqual(c("a", "eq", -big, o).params, [String(-big)]);
});

test("decimal binds as numeric text; NaN excluded from ranges", () => {
  const o = col("decimal");
  const D = (s: string) => new UnknownTag("$numberDecimal", s);
  assert.deepEqual(c("a", "eq", D("1.50"), o), { text: 'COALESCE("a" = $1::numeric, false)', params: ["15E-1"] });
  assert.deepEqual(c("a", "eq", D("-0"), o).params, ["-0E0"]);
  assert.deepEqual(c("a", "eq", D("NaN"), o).params, ["NaN"]);
  assert.deepEqual(c("a", "eq", D("-inf"), o).params, ["-Infinity"]);
  assert.deepEqual(c("a", "eq", D("1E-6176"), o).params, ["1E-6176"]);
  assert.deepEqual(c("a", "gt", D("1.5"), o), { text: `COALESCE(("a" <> 'NaN'::numeric AND "a" > $1::numeric), false)`, params: ["15E-1"] });
  // The caller's codec: a Decimal128 of @ecson/bson compares as its $numberDecimal (D47).
  const ecson = createCodec({ types: [bson] });
  assert.deepEqual(toPostgresWhere(condition(["a"], "eq", new Decimal128("2.5"), ecson), { ...o, ecson }).params, ["25E-1"]);
  assert.equal(toPostgresWhere(condition(["a"], "eq", new ObjectId("5f1d7f3e5f1d7f3e5f1d7f3e"), ecson), { ...o, ecson }).text, "FALSE");
});

test("boolean and bytes columns", () => {
  assert.deepEqual(c("a", "eq", true, col("boolean")), { text: 'COALESCE("a" = $1::boolean, false)', params: [true] });
  assert.equal(c("a", "eq", "true", col("boolean")).text, "FALSE");
  assert.deepEqual(c("a", "eq", new Uint8Array([1, 2, 255]), col("bytes")), { text: `COALESCE("a" = decode($1::text, 'hex'), false)`, params: ["0102ff"] });
  // EQUALITY_VALUES: bytes of another class are another value; a bytea column holds Uint8Array values.
  assert.equal(c("a", "eq", new Int8Array([1]), col("bytes")).text, "FALSE");
  assert.equal(c("a", "eq", new Uint8Array([1]).buffer, col("bytes")).text, "FALSE");
  assert.equal(c("a", "eq", [new Uint8Array([1])], arr("bytes")).text, `(COALESCE(cardinality("a") = cardinality(ARRAY[decode($1::text, 'hex')]) AND NOT EXISTS (SELECT 1 FROM unnest("a", ARRAY[decode($1::text, 'hex')]) AS u(v, w) WHERE u.v IS DISTINCT FROM u.w), false))`.slice(1, -1));
  assert.equal(c("a", "eq", [null], arr("bytes")).text, `COALESCE(cardinality("a") = cardinality(ARRAY[NULL::bytea]) AND NOT EXISTS (SELECT 1 FROM unnest("a", ARRAY[NULL::bytea]) AS u(v, w) WHERE u.v IS DISTINCT FROM u.w), false)`);
});

test("uuid columns compare as text (sqlType uuid)", () => {
  const o = col("string", { sqlType: "uuid" });
  const id = "0b8f2c1e-3c3a-4f43-9f7e-2a0b6f1c9d11";
  assert.deepEqual(c("a", "eq", id, o), { text: 'COALESCE(("a")::text COLLATE "C" = $1::text, false)', params: [id] });
  assert.equal(c("a", "gt", "0", o).text, 'COALESCE(("a")::text COLLATE "C" > $1::text, false)');
  assert.equal(c("a", "like", "0b%", o).text, `COALESCE(("a")::text COLLATE "C" LIKE $1::text ESCAPE E'\\\\', false)`);
  assert.equal(c("a", "regex", "^0", o).text, 'COALESCE(("a")::text ~ $1::text, false)');
  assert.equal(c("a", "eq", null, o).text, '"a" IS NULL');
  const a = arr("string", { sqlType: "uuid" });
  assert.equal(c("a", "eq", id, a).text, 'EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE (u.v)::text COLLATE "C" = $1::text)');
  assert.match(c("a", "eq", [id], a).text, /WHERE \(u\.v\)::text COLLATE "C" IS DISTINCT FROM u\.w/);
});

test("Date on a date column: PostgreSQL text with the era; below PostgreSQL's range folds", () => {
  const o = col("date");
  assert.deepEqual(c("a", "eq", new Date("2024-03-01T10:00:00.000Z"), o), { text: 'COALESCE("a" = $1::timestamptz, false)', params: ["2024-03-01 10:00:00.000+00"] });
  assert.deepEqual(c("a", "eq", new Date(Date.UTC(12345, 0, 1)), o).params, ["12345-01-01 00:00:00.000+00"]);
  const bc = new Date(0);
  bc.setUTCFullYear(0, 0, 1); // year 0 is 1 BC
  assert.deepEqual(c("a", "eq", bc, o).params, ["0001-01-01 00:00:00.000+00 BC"]);
  const lowest = new Date(Date.UTC(-4713, 10, 24));
  assert.deepEqual(c("a", "eq", lowest, o).params, ["4714-11-24 00:00:00.000+00 BC"]);
  const below = new Date(lowest.getTime() - 1);
  assert.equal(c("a", "eq", below, o).text, "FALSE");
  assert.equal(c("a", "gt", below, o).text, '"a" IS NOT NULL');
  assert.equal(c("a", "lte", below, o).text, "FALSE");
  assert.equal(c("a", "eq", new Date(NaN), o).text, "FALSE");
});

test("Temporal operands: own casts, microseconds, calendars", () => {
  const T = (kind: string, text: string) => new OpaqueTemporal(kind as never, text);
  assert.deepEqual(c("a", "eq", T("Instant", "2024-01-15T00:00:00.5Z"), col("instant")), { text: 'COALESCE("a" = $1::timestamptz, false)', params: ["2024-01-15 00:00:00.5+00"] });
  assert.deepEqual(c("a", "eq", T("PlainDate", "2024-01-15"), col("plaindate")), { text: 'COALESCE("a" = $1::date, false)', params: ["2024-01-15"] });
  assert.deepEqual(c("a", "eq", T("PlainDateTime", "-000001-01-15T12:30:00"), col("plaindatetime")), { text: 'COALESCE("a" = $1::timestamp, false)', params: ["0002-01-15 12:30:00 BC"] });
  assert.deepEqual(c("a", "eq", T("PlainTime", "12:30:00.123456"), col("plaintime")), { text: 'COALESCE("a" = $1::time, false)', params: ["12:30:00.123456"] });
  assert.deepEqual(c("a", "eq", T("PlainDate", "+010000-01-01"), col("plaindate")).params, ["10000-01-01"]);
  // Finer than microseconds: no stored value equals it; ranges compare with the truncation.
  const fine = T("PlainTime", "12:30:00.1234567");
  assert.equal(c("a", "eq", fine, col("plaintime")).text, "FALSE");
  assert.deepEqual(c("a", "gte", fine, col("plaintime")), { text: 'COALESCE("a" > $1::time, false)', params: ["12:30:00.123456"] });
  assert.deepEqual(c("a", "lt", fine, col("plaintime")), { text: 'COALESCE("a" <= $1::time, false)', params: ["12:30:00.123456"] });
  assert.deepEqual(c("a", "eq", T("Instant", "2024-01-15T00:00:00.123456Z"), col("instant")).params, ["2024-01-15 00:00:00.123456+00"]);
  // Below PostgreSQL's lowest date.
  assert.equal(c("a", "gt", T("PlainDate", "-005000-01-01"), col("plaindate")).text, '"a" IS NOT NULL');
  assert.equal(c("a", "eq", T("PlainDate", "-005000-01-01"), col("plaindate")).text, "FALSE");
  // A calendar annotation is never equal to a stored ISO value.
  assert.equal(c("a", "eq", T("PlainDate", "2024-01-15[u-ca=hebrew]"), col("plaindate")).text, "FALSE");
  // Each kind only meets its own column type.
  assert.equal(c("a", "eq", T("PlainDate", "2024-01-15"), col("instant")).text, "FALSE");
  assert.equal(c("a", "eq", T("Instant", "2024-01-15T00:00:00Z"), col("date")).text, "FALSE");
  assert.equal(c("a", "eq", new Date(0), col("instant")).text, "FALSE");
});

test("array columns: elements, whole array, null elements, all, size", () => {
  const whole = (literal: string, left = "u.v") =>
    `COALESCE(cardinality("a") = cardinality(${literal}) AND NOT EXISTS (SELECT 1 FROM unnest("a", ${literal}) AS u(v, w) WHERE ${left} IS DISTINCT FROM u.w), false)`;
  assert.deepEqual(q({ a: "x" }, arr("string")), { text: 'EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text)', params: ["x"] });
  assert.deepEqual(c("a", "eq", [1, null], arr("number")), { text: whole("ARRAY[$1::float8, NULL::float8]"), params: ["1"] });
  assert.equal(c("a", "eq", [1, "x"], arr("number")).text, "FALSE");
  assert.equal(c("a", "eq", [], arr("number")).text, whole("ARRAY[]::float8[]"));
  assert.equal(c("a", "ne", [1], arr("number")).text, `NOT (${whole("ARRAY[$1::float8]")})`);
  assert.equal(c("a", "eq", ["x"], arr("string")).text, whole("ARRAY[$1::text]", 'u.v COLLATE "C"'));
  assert.equal(c("a", "gt", 1, arr("number")).text, `EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE (u.v <> 'NaN'::float8 AND u.v > $1::float8))`);
  assert.equal(c("a", "like", "a%", arr("string")).text, `EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" LIKE $1::text ESCAPE E'\\\\')`);
  assert.equal(c("a", "lte", 2n ** 64n, arr("bigint")).text, `EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v IS NOT NULL)`);
  assert.equal(c("a", "all", ["x", null], arr("string")).text, '(EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text) AND EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v IS NULL))');
  assert.equal(c("a", "all", ["x", 1], arr("string")).text, "FALSE");
  assert.deepEqual(c("a", "size", 3, arr("string")), { text: 'COALESCE(cardinality("a") = $1::bigint, false)', params: [3] });
  assert.equal(c("a", "all", ["x"], str).text, "FALSE");
  assert.equal(c("a", "size", 1, str).text, "FALSE");
  assert.equal(c("a", "eq", "x", { ...arr("string"), tableAlias: "t", firstParam: 2 }).text, 'EXISTS (SELECT 1 FROM unnest("t"."a") AS u(v) WHERE u.v COLLATE "C" = $2::text)');
});

test("PATH_INDEX on array columns; a field below a scalar is missing", () => {
  const o = arr("string", { nullAs: "missing" });
  assert.deepEqual(q({ "a[0]": "x" }, o), { text: 'COALESCE(("a")[$1::int] COLLATE "C" = $2::text, false)', params: [1, "x"] });
  assert.equal(q({ "a[1]": { "@exists": false } }, o).text, 'NOT COALESCE(cardinality("a") >= $1::int, false)');
  assert.equal(q({ "a[0]": null }, o).text, '("a")[$1::int] IS NULL');
  assert.equal(c("a", "eq", undefined, o).text, '"a" IS NULL');
  assert.equal(toPostgresWhere(condition(["a", 2], "eq", undefined), o).text, 'NOT COALESCE(cardinality("a") >= $1::int, false)');
  assert.equal(q({ "a[0][1]": "x" }, o).text, "FALSE");
  assert.equal(q({ "a.b": null }, o).text, "TRUE");
  assert.equal(q({ "a.b": { "@exists": true } }, num).text, "FALSE");
  assert.equal(q({ "a[0]": "x" }, str).text, "FALSE");
  // Every placeholder appears in the text: a condition that never reads the element binds no position.
  assert.deepEqual(q({ "a[1]": { "@ne": 5 } }, o), { text: "NOT (FALSE)", params: [] });
  assert.deepEqual(c("a", "all", ["x", 5], o), { text: "FALSE", params: [] });
});

test("elemMatch on array columns", () => {
  assert.equal(
    q({ a: { "@elemMatch": { "@gte": 1, "@lt": 5 } } }, arr("number")).text,
    `EXISTS (SELECT 1 FROM unnest("a") AS m1(v) WHERE (COALESCE((m1.v <> 'NaN'::float8 AND m1.v >= $1::float8), false) AND COALESCE((m1.v <> 'NaN'::float8 AND m1.v < $2::float8), false)))`,
  );
  assert.equal(q({ a: { "@elemMatch": {} } }, arr("string")).text, 'EXISTS (SELECT 1 FROM unnest("a") AS m1(v) WHERE TRUE)');
  assert.equal(q({ a: { "@elemMatch": { "@exists": true } } }, arr("string", { nullAs: "missing" })).text, 'EXISTS (SELECT 1 FROM unnest("a") AS m1(v) WHERE TRUE)');
  assert.equal(q({ a: { "@elemMatch": { "@eq": null } } }, arr("string")).text, 'EXISTS (SELECT 1 FROM unnest("a") AS m1(v) WHERE m1.v IS NULL)');
  assert.equal(q({ a: { "@elemMatch": { x: 1 } } }, arr("string")).text, 'EXISTS (SELECT 1 FROM unnest("a") AS m1(v) WHERE FALSE)');
  assert.equal(q({ a: { "@elemMatch": { "@eq": "a" } } }, str).text, "FALSE");
});

test("logical nodes are two-valued; placeholders keep their order", () => {
  assert.equal(toPostgresWhere(and([])).text, "TRUE");
  assert.equal(toPostgresWhere(or([])).text, "FALSE");
  assert.equal(toPostgresWhere(nor([])).text, "TRUE");
  const a = condition(["a"], "eq", 1);
  const b = condition(["b"], "eq", 2);
  const o: PostgresOptions = { fields: { a: { column: "a", type: "number" }, b: { column: "b", type: "number" } } };
  assert.deepEqual(toPostgresWhere(and([a, b]), o), { text: '(COALESCE("a" = $1::float8, false) AND COALESCE("b" = $2::float8, false))', params: ["1", "2"] });
  assert.equal(toPostgresWhere(nor([a, b]), o).text, 'NOT ((COALESCE("a" = $1::float8, false) OR COALESCE("b" = $2::float8, false)))');
  assert.equal(toPostgresWhere(not(not(a)), o).text, 'NOT (NOT (COALESCE("a" = $1::float8, false)))');
  const p: PostgresOptions = { fields: { a: { column: "a", type: "number" }, s: { column: "s", type: "string" } } };
  const r = toPostgresWhere(and([condition(["a"], "gt", 1), or([condition(["s"], "like", "x%"), condition(["a"], "in", [7, 8])])]), p);
  assert.deepEqual(r.params, ["1", "x%", "7", "8"]);
  assert.deepEqual([...r.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])), [1, 2, 3, 4]);
});

// ---- json columns (D55, D56) ----

const LEVEL1 = (base: string, key: string) =>
  `(SELECT x.v FROM (SELECT ${base} AS v) AS p(v) CROSS JOIN LATERAL (` +
  `SELECT CASE WHEN jsonb_typeof(p.v) = 'object' THEN p.v -> ${key}::text END WHERE jsonb_typeof(p.v) IS DISTINCT FROM 'array' ` +
  `UNION ALL SELECT CASE WHEN jsonb_typeof(e.v) = 'object' THEN e.v -> ${key}::text END ` +
  `FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.v) = 'array' THEN p.v END) AS e(v)) AS x(v))`;
const ELEMENTS = (v: string) => `jsonb_array_elements(CASE WHEN jsonb_typeof(${v}) = 'array' THEN ${v} END)`;
const SOME = (cands: string, where: string) => `EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE ${where})`;
const WISE = (test: (x: string) => string) => `(${test("c.v")} OR EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE ${test("a.v")}))`;

test("json eq: the stored form as jsonb, element by element", () => {
  assert.deepEqual(q({ "j.x": 1 }, json()), { text: SOME(LEVEL1('"j"', "$1"), WISE((x) => `${x} = $2::jsonb`)), params: ["x", "1"] });
  assert.deepEqual(q({ j: { "@eq": { x: 1, y: [true, null] } } }, json()), { text: SOME('(SELECT "j" AS v)', WISE((x) => `${x} = $1::jsonb`)), params: ['{"x":1,"y":[true,null]}'] });
  // nullAs "null": SQL NULL is JSON null.
  assert.equal(q({ j: null }, json({ nullAs: "null" })).text.includes(`(SELECT COALESCE("j", 'null'::jsonb) AS v)`), true);
  // -0 is stored as 0 (EQUALITY_NUMBERS).
  assert.deepEqual(c("j", "eq", -0, json()).params, ["0"]);
  assert.deepEqual(c("j", "eq", [-0], json()).params, ["[0]"]);
});

test("json: what no stored value can equal is FALSE, without NO_COERCION (D56)", () => {
  for (const operand of [5n, new UnknownTag("$numberDecimal", "1"), new Date(0), new OpaqueTemporal("PlainDate", "2024-01-01"), new Uint8Array([1]), NaN, Infinity, "a\u0000", [1, NaN], { k: 5n }, new Rel({ collection: "users", id: "a" })]) {
    assert.deepEqual(c("j", "eq", operand, json()), { text: "FALSE", params: [] }, String(operand));
    assert.equal(c("j", "ne", operand, json()).text, "NOT (FALSE)");
  }
  assert.equal(c("j", "gt", 5n, json()).text, "FALSE");
  assert.equal(c("j", "lt", new Date(0), json()).text, "FALSE");
  assert.equal(c("j", "all", [1, 5n], json()).text, "FALSE");
  assert.equal(c("j", "like", "\u0000", json()).text, "FALSE");
  assert.deepEqual(c("j", "in", [5n, "x"], json()).params, ['"x"']);
});

test("json: nativeValue gives the stored form of typed values; escapeName the stored member names", () => {
  const nativeValue: NativeValue = ({ tag, payload }) => (tag === "$rel" ? { $rel: payload } : undefined);
  const o = json({});
  const rel = new Rel({ collection: "users", id: "a" });
  assert.deepEqual(c("j", "eq", rel, { ...o, nativeValue }).params, ['{"$rel":{"collection":"users","id":"a"}}']);
  assert.deepEqual(c("j", "eq", [rel], { ...o, nativeValue }).params, ['[{"$rel":{"collection":"users","id":"a"}}]']);
  // A range has no order over native forms.
  assertCode(() => c("j", "gt", 5n, { ...o, nativeValue: () => ({ n: "5" }) }), "PROVIDER_EXACT_OR_FAIL", "translation");
  // The hook sees nested values through encode; a form a jsonb cannot hold has no stored equal.
  const nested: NativeValue = ({ tag, payload, encode }) => (tag === "$set" ? { set: (payload as EcsonJson[]).map((v) => encode(v) ?? null) } : undefined);
  assert.deepEqual(c("j", "eq", new Set([1, "a"]), { ...o, nativeValue: nested }).params, ['{"set":[1,"a"]}']);
  assert.equal(c("j", "eq", 5n, { ...o, nativeValue: () => "\u0000" }).text, "FALSE");
  // Member names: ECSON's escape by default; the caller's otherwise.
  assert.deepEqual(c("j", "eq", { $a: 1 }, o).params, ['{"$$a":1}']);
  assert.deepEqual(c("j", "eq", { $a: 1 }, { ...o, escapeName: (n) => `_${n}` }).params, ['{"_$a":1}']);
  assert.deepEqual(q({ "j.k": 1 }, { ...o, escapeName: (n) => `_${n}` }).params, ["_k", "1"]);
});

test("json exists, eq null and eq undefined", () => {
  const cands = LEVEL1('"j"', "$1");
  assert.equal(q({ "j.b": { "@exists": true } }, json()).text, SOME(cands, "c.v IS NOT NULL"));
  assert.equal(q({ "j.b": { "@exists": false } }, json()).text, `NOT (${SOME(cands, "c.v IS NOT NULL")})`);
  assert.equal(q({ "j.b": null }, json()).text, `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${SOME(cands, `c.v IS NULL OR ${WISE((x) => `${x} = 'null'::jsonb`)}`)})`);
  assert.equal(c("j.b", "eq", undefined, json()).text, `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR ${SOME(cands, "c.v IS NULL")})`);
});

test("json ranges: numbers among numbers, strings by COLLATE C", () => {
  const base = '(SELECT "j" AS v)';
  assert.deepEqual(q({ j: { "@gt": 5 } }, json()), { text: SOME(base, WISE((x) => `(jsonb_typeof(${x}) = 'number' AND ${x} > $1::jsonb)`)), params: ["5"] });
  assert.deepEqual(q({ j: { "@lt": "m" } }, json()), { text: SOME(base, WISE((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') COLLATE "C" < $1::text)`)), params: ["m"] });
  assert.equal(c("j", "gte", Infinity, json()).text, "FALSE");
  assert.equal(c("j", "lt", Infinity, json()).text, SOME(base, WISE((x) => `jsonb_typeof(${x}) = 'number'`)));
  assert.equal(c("j", "gt", -Infinity, json()).text, SOME(base, WISE((x) => `jsonb_typeof(${x}) = 'number'`)));
  assert.equal(c("j", "lte", -Infinity, json()).text, "FALSE");
  assert.deepEqual(c("j", "gt", -0, json()).params, ["0"]);
  assert.deepEqual(c("j", "gt", "a\u0000", json()), { text: SOME(base, WISE((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') COLLATE "C" >= $1::text)`)), params: ["a\u0001"] });
});

test("json like, regex, all, size, elemMatch and indexes", () => {
  const base = '(SELECT "j" AS v)';
  assert.equal(q({ j: { "@like": "50\\%" } }, json()).text, SOME(base, WISE((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') COLLATE "C" LIKE $1::text ESCAPE E'\\\\')`)));
  assert.equal(c("j", "regex", /^a/i, json()).text, SOME(base, WISE((x) => `(jsonb_typeof(${x}) = 'string' AND (${x} #>> '{}') ~* $1::text)`)));
  assert.deepEqual(q({ j: { "@all": [1, 2] } }, json()), {
    text: SOME(base, `jsonb_typeof(c.v) = 'array' AND EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE a.v = $1::jsonb) AND EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE a.v = $2::jsonb)`),
    params: ["1", "2"],
  });
  assert.deepEqual(q({ j: { "@size": 3 } }, json()), { text: SOME(base, `jsonb_array_length(CASE WHEN jsonb_typeof(c.v) = 'array' THEN c.v END) = $1::bigint`), params: [3] });
  assert.equal(
    q({ j: { "@elemMatch": { "@gt": 1 } } }, json()).text,
    SOME(base, `EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS m1(v) WHERE ${SOME("(SELECT m1.v AS v)", WISE((x) => `(jsonb_typeof(${x}) = 'number' AND ${x} > $1::jsonb)`))})`),
  );
  assert.deepEqual(q({ "j[1]": "k" }, json()).params, [1, '"k"']);
  assert.match(q({ "j[1]": "k" }, json()).text, /THEN p\.v -> \$1::int END\) AS v FROM \(SELECT "j" AS v\)/);
});

test("a json column holds a subtree: the rest of the path below it", () => {
  const o: PostgresOptions = { fields: { meta: { column: "meta", type: "json", nullAs: "missing" } }, tableAlias: "t" };
  assert.deepEqual(q({ "meta.k": "x" }, o), { text: SOME(LEVEL1('"t"."meta"', "$1"), WISE((x) => `${x} = $2::jsonb`)), params: ["k", '"x"'] });
  // Longest mapped prefix wins.
  const p: PostgresOptions = { fields: { a: { column: "a", type: "json" }, "a.b": { column: "ab", type: "string" } } };
  assert.equal(q({ "a.b": "x" }, p).text, 'COALESCE("ab" COLLATE "C" = $1::text, false)');
});

// ---- model checks ----

test("hand-built invalid conditions are rejected (checkCondition)", () => {
  assertCode(() => toPostgresWhere({ type: "condition", path: ["a"], op: "gte", operand: null } as never, num), "ORDER_TYPES");
  assertCode(() => toPostgresWhere({ type: "condition", path: ["a"], op: "exists", operand: 1 } as never, num), "OPS_CORE");
  assertCode(() => toPostgresWhere(parseJsonFilter({ g: { "@geoIntersects": { type: "Point", coordinates: [1, 2] } } }), num), "OPS_UNSUPPORTED_FAIL", "unsupported");
});

test("an operand outside the ECSON model fails with JSON_OPERANDS_IN_MODEL (D35)", () => {
  assertCode(() => toPostgresWhere({ type: "condition", path: ["a"], op: "eq", operand: () => 1 } as never, str), "JSON_OPERANDS_IN_MODEL", "operand");
  assertCode(() => toPostgresWhere({ type: "condition", path: ["j"], op: "eq", operand: { k: new (class X {})() } } as never, json()), "JSON_OPERANDS_IN_MODEL", "operand");
});

test("a 200000-deep hand-built filter fails with SEC_LIMITS_FAIL, not RangeError (M2)", () => {
  let filter: Filter = condition(["a"], "eq", 1);
  for (let i = 0; i < 200_000; i++) filter = { type: "not", filter };
  assertCode(() => toPostgresWhere(filter, num), "SEC_LIMITS_FAIL", "limit");
});

test("elemMatch document form on json elements", () => {
  const f = toPostgresWhere(condition(["j"], "elemMatch", and([elementCondition(["p"], "gt", 10)])), json());
  assert.match(f.text, /AS m1\(v\) WHERE EXISTS \(SELECT 1 FROM \(SELECT CASE WHEN jsonb_typeof\(p\.v\) = 'object' THEN p\.v -> \$1::text END AS v FROM \(SELECT m1\.v AS v\) AS p\(v\)\) AS c\(v\)/);
});

test("maxRegexComplexity is on by default and can be raised or turned off (D65)", () => {
  const fields = { s: { column: "s", type: "string" as const } };
  assertCode(() => toPostgresWhere(condition(["s"], "regex", /^(a+)+$/), { fields }), "SEC_LIMITS_FAIL", "limit");
  toPostgresWhere(condition(["s"], "regex", /^(a+)+$/), { fields, maxRegexComplexity: Infinity });
  toPostgresWhere(condition(["s"], "regex", /.*.*.*x/), { fields, maxRegexComplexity: 3 });
});
