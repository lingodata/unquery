import assert from "node:assert/strict";
import { test } from "node:test";
import { and, condition, nor, not, or, parseJsonFilter } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { OpaqueTemporal, UnknownTag } from "@ecson/core";
import { assertCode } from "../../core/test/helpers.ts";
import { conformance, quoteIdentifier, supportedOperators, toPostgresWhere } from "../src/index.ts";
import type { ColumnType, PostgresOptions } from "../src/index.ts";

const q = (filter: Record<string, JsonValue>, options?: PostgresOptions) => toPostgresWhere(parseJsonFilter(filter), options);
const c = (path: string, op: Parameters<typeof condition>[1], operand: unknown, options?: PostgresOptions) =>
  toPostgresWhere(condition(path.split("."), op, operand), options);
const col = (type: string, extra: object = {}): PostgresOptions => ({ fields: { a: { column: "a", type: type as ColumnType, ...extra } } });

const str = col("string");
const num = col("number");
const arr = (type: string) => col(type, { array: true });

test("conformance and supported operators", () => {
  assert.deepEqual([...supportedOperators].sort(), ["all", "elemMatch", "eq", "exists", "gt", "gte", "in", "like", "lt", "lte", "ne", "nin", "regex", "size"].sort());
  assert.equal(conformance.translator, "postgres");
  assert.equal(conformance.level, "Core");
  assert.deepEqual(conformance.sets, ["Array", "Regex"]);
  assert.equal(conformance.spec, "unquery");
  assert.deepEqual([...conformance.operators].sort(), [...supportedOperators].sort());
});

test("regex passes the pattern unchanged; geo operators fail", () => {
  // REGEX_PROVIDER_PASSTHROUGH, D39: bound pattern, `~` or `~*`; other flags fail (REGEX_UNSUPPORTED_FAIL).
  assert.deepEqual(c("a", "regex", "^a.c$", str), { text: 'COALESCE("a" ~ $1::text, false)', params: ["^a.c$"] });
  assert.deepEqual(c("a", "regex", /^A/gi, str), { text: 'COALESCE("a" ~* $1::text, false)', params: ["^A"] });
  assert.equal(c("a", "regex", "x", num).text, "FALSE");
  assertCode(() => c("a", "regex", /x/s, str), "REGEX_UNSUPPORTED_FAIL", "translation");
  assertCode(() => c("a", "regex", /x/m, num), "REGEX_UNSUPPORTED_FAIL", "translation");
  assertCode(() => c("a", "regex", /x/y, str), "REGEX_UNSUPPORTED_FAIL", "translation"); // REGEX_FLAGS: y anchors
  assertCode(() => c("a", "near", { point: { type: "Point", coordinates: [0, 0] }, maxDistance: 1 }, num), "OPS_UNSUPPORTED_FAIL", "unsupported");
});

test("spec 5.1 example on a column", () => {
  assert.deepEqual(q({ status: "paid" }, { fields: { status: { column: "status", type: "string" } } }), {
    text: 'COALESCE("status" COLLATE "C" = $1::text, false)',
    params: ["paid"],
  });
});

test("eq null on a column", () => {
  assert.deepEqual(q({ a: null }, str), { text: '"a" IS NULL', params: [] });
});

test("ne is NOT of eq", () => {
  assert.deepEqual(q({ a: { "@ne": 1 } }, num), { text: 'NOT (COALESCE("a" = $1::numeric, false))', params: [1] });
  assert.deepEqual(q({ a: { "@ne": null } }, num), { text: 'NOT ("a" IS NULL)', params: [] });
});

test("type mismatch is FALSE and its negation TRUE", () => {
  assert.deepEqual(q({ a: "x" }, num), { text: "FALSE", params: [] });
  assert.equal(q({ a: { "@ne": "x" } }, num).text, "NOT (FALSE)");
  assert.equal(q({ a: true }, str).text, "FALSE");
  assert.equal(c("a", "gt", 1n, num).text, "FALSE");
  assert.equal(c("a", "eq", [1], num).text, "FALSE");
  assert.equal(c("a", "eq", { x: 1 }, num).text, "FALSE");
});

test("exists on a column", () => {
  assert.equal(q({ a: { "@exists": true } }, num).text, "TRUE");
  assert.equal(q({ a: { "@exists": false } }, num).text, "FALSE");
  assert.equal(q({ a: { "@exists": false } }, arr("number")).text, "FALSE");
});

test("ranges on number and string columns", () => {
  // I2: PostgreSQL orders NaN above every number; the evaluator never puts NaN in a range (D12).
  assert.deepEqual(q({ a: { "@gt": 1 } }, num), { text: `COALESCE(("a" <> 'NaN'::numeric AND "a" > $1::numeric), false)`, params: [1] });
  assert.equal(q({ a: { "@gte": 1 } }, num).text, `COALESCE(("a" <> 'NaN'::numeric AND "a" >= $1::numeric), false)`);
  assert.equal(q({ a: { "@lt": 1 } }, num).text, `COALESCE(("a" <> 'NaN'::numeric AND "a" < $1::numeric), false)`);
  assert.equal(q({ a: { "@lte": 1 } }, num).text, `COALESCE(("a" <> 'NaN'::numeric AND "a" <= $1::numeric), false)`);
  assert.equal(q({ a: 1 }, num).text, 'COALESCE("a" = $1::numeric, false)'); // NaN = NaN, as SameValueZero
  assert.deepEqual(q({ a: { "@gt": "m" } }, str), { text: 'COALESCE("a" COLLATE "C" > $1::text, false)', params: ["m"] });
  assert.equal(q({ a: { "@gt": "m" } }, num).text, "FALSE");
});

test("like uses ESCAPE \\ and only matches strings", () => {
  assert.deepEqual(q({ a: { "@like": "a%_b" } }, str), { text: `COALESCE("a" COLLATE "C" LIKE $1::text ESCAPE E'\\\\', false)`, params: ["a%_b"] });
  assert.equal(q({ a: { "@like": "a%" } }, num).text, "FALSE");
});

test("in is an or of eq, nin its negation", () => {
  assert.deepEqual(q({ a: { "@in": [1, 2] } }, num), {
    text: '(COALESCE("a" = $1::numeric, false) OR COALESCE("a" = $2::numeric, false))',
    params: [1, 2],
  });
  assert.deepEqual(q({ a: { "@in": [1] } }, num), { text: 'COALESCE("a" = $1::numeric, false)', params: [1] });
  assert.deepEqual(c("a", "in", [], num), { text: "FALSE", params: [] }); // model only (JSON_EMPTY_LISTS)
  assert.deepEqual(c("a", "nin", [], num), { text: "NOT (FALSE)", params: [] });
  assert.deepEqual(q({ a: { "@in": [1, null, "x"] } }, num), {
    text: '(COALESCE("a" = $1::numeric, false) OR "a" IS NULL OR FALSE)',
    params: [1],
  });
  assert.equal(q({ a: { "@nin": [1, 2] } }, num).text, 'NOT ((COALESCE("a" = $1::numeric, false) OR COALESCE("a" = $2::numeric, false)))');
});

test("logical nodes are two-valued", () => {
  assert.equal(q({}).text, "TRUE");
  assert.equal(toPostgresWhere(and([])).text, "TRUE");
  assert.equal(toPostgresWhere(or([])).text, "FALSE");
  assert.equal(toPostgresWhere(nor([])).text, "TRUE");
  const a = condition(["a"], "eq", 1);
  const b = condition(["b"], "eq", 2);
  const o = { fields: { a: { column: "a", type: "number" }, b: { column: "b", type: "number" } } } as const satisfies PostgresOptions;
  assert.deepEqual(toPostgresWhere(and([a, b]), o), { text: '(COALESCE("a" = $1::numeric, false) AND COALESCE("b" = $2::numeric, false))', params: [1, 2] });
  assert.equal(toPostgresWhere(or([a, b]), o).text, '(COALESCE("a" = $1::numeric, false) OR COALESCE("b" = $2::numeric, false))');
  assert.equal(toPostgresWhere(nor([a, b]), o).text, 'NOT ((COALESCE("a" = $1::numeric, false) OR COALESCE("b" = $2::numeric, false)))');
  assert.equal(toPostgresWhere(not(a), o).text, 'NOT (COALESCE("a" = $1::numeric, false))');
  assert.equal(toPostgresWhere(and([a]), o).text, 'COALESCE("a" = $1::numeric, false)');
  assert.equal(toPostgresWhere(not(not(a)), o).text, 'NOT (NOT (COALESCE("a" = $1::numeric, false)))');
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
  assertCode(() => toPostgresWhere(and([]), { documentColumn: "" }), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => toPostgresWhere(and([]), { fields: { a: { column: "a\u0000", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
});

test("operands are never concatenated into text", () => {
  const value = "'; DROP TABLE t; --";
  const r = q({ a: value }, str);
  assert.ok(!r.text.includes("DROP"));
  assert.deepEqual(r.params, [value]);
});

test("field map keys are validated as paths", () => {
  assertCode(() => toPostgresWhere(and([]), { fields: { "a..b": { column: "x", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
  assertCode(() => toPostgresWhere(and([]), { fields: { "": { column: "x", type: "string" } } }), "SEC_QUOTE_FIELDS", "translation");
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "bogus" as never } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "json", array: true } } }), TypeError);
  assert.throws(() => toPostgresWhere(and([]), { fields: { a: { column: "x", type: "string" }, '"a"': { column: "y", type: "string" } } }), TypeError);
});

test("quoted path keys with dots map to one field", () => {
  const r = toPostgresWhere(condition(["a.b"], "eq", "v"), { fields: { '"a.b"': { column: "ab", type: "string" } } });
  assert.equal(r.text, 'COALESCE("ab" COLLATE "C" = $1::text, false)');
});

test("firstParam and tableAlias", () => {
  assert.deepEqual(q({ status: "x" }, { fields: { status: { column: "status", type: "string" } }, firstParam: 5, tableAlias: "t" }), {
    text: 'COALESCE("t"."status" COLLATE "C" = $5::text, false)',
    params: ["x"],
  });
  const o = { ...num, firstParam: 3 };
  assert.deepEqual(q({ a: { "@in": [1, 2] } }, o).text, '(COALESCE("a" = $3::numeric, false) OR COALESCE("a" = $4::numeric, false))');
  for (const bad of [0, -1, 1.5, NaN, 2 ** 53]) assert.throws(() => q({}, { firstParam: bad }), TypeError);
});

test("documentColumn null requires a mapping for every field", () => {
  assertCode(() => q({ x: 1 }, { documentColumn: null }), "SEC_QUOTE_FIELDS", "translation");
  assert.equal(q({ a: 1 }, { ...num, documentColumn: null }).text, 'COALESCE("a" = $1::numeric, false)');
});

// ---- JSONB document paths (D10, D11, D26) ----

const LEVEL1 = (base: string, key: string) =>
  `(SELECT x.v FROM (SELECT ${base} AS v) AS p(v) CROSS JOIN LATERAL (` +
  `SELECT NULLIF(CASE WHEN jsonb_typeof(p.v) = 'object' THEN p.v -> ${key}::text END, '{"$undefined": true}'::jsonb) WHERE jsonb_typeof(p.v) IS DISTINCT FROM 'array' ` +
  `UNION ALL SELECT NULLIF(CASE WHEN jsonb_typeof(e.v) = 'object' THEN e.v -> ${key}::text END, '{"$undefined": true}'::jsonb) ` +
  `FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.v) = 'array' THEN p.v END) AS e(v)) AS x(v))`;
const ELEMENTS = (v: string) => `jsonb_array_elements(CASE WHEN jsonb_typeof(${v}) = 'array' THEN ${v} END)`;

test("JSONB eq uses the candidate template with key params", () => {
  assert.deepEqual(q({ x: 1 }), {
    text: `EXISTS (SELECT 1 FROM ${LEVEL1('"doc"', "$1")} AS c(v) WHERE (c.v = $2::jsonb OR EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE a.v = $2::jsonb)))`,
    params: ["x", "1"],
  });
  const r = q({ "a.b": 1 });
  assert.deepEqual(r.params, ["a", "b", "1"]);
  assert.match(r.text, /^EXISTS \(SELECT 1 FROM /);
  assert.ok(!r.text.includes("'a'") && !r.text.includes("'b'"));
  assert.equal(r.text.split("CROSS JOIN LATERAL").length, 3, "one level per segment");
});

test("JSONB exists and eq null", () => {
  const cands = LEVEL1('"doc"', "$1");
  assert.deepEqual(q({ x: { "@exists": true } }), { text: `EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE c.v IS NOT NULL)`, params: ["x"] });
  assert.deepEqual(q({ x: { "@exists": false } }), { text: `NOT (EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE c.v IS NOT NULL))`, params: ["x"] });
  assert.deepEqual(q({ x: null }), {
    text:
      `(NOT EXISTS (SELECT 1 FROM ${cands} AS c(v)) OR EXISTS (SELECT 1 FROM ${cands} AS c(v) WHERE c.v IS NULL OR ` +
      `((c.v = 'null'::jsonb OR c.v = '{"$undefined": true}'::jsonb) OR EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE (a.v = 'null'::jsonb OR a.v = '{"$undefined": true}'::jsonb)))))`,
    params: ["x"],
  });
  assert.match(q({ x: { "@ne": null } }).text, /^NOT \(\(NOT EXISTS/);
});

test("JSONB operands are ECSON trees as jsonb text", () => {
  assert.deepEqual(q({ x: "s" }).params, ["x", '"s"']);
  assert.deepEqual(q({ x: { "@eq": [1, "b", [true]] } }).params, ["x", '[1,"b",[true]]']);
  // Objects and null elements are compared structurally (NULL_UNDEFINED, NULL_UNDEFINED_ELEMENT):
  // keys starting with "$" are escaped as ECSON stores them in the document.
  assert.deepEqual(c("x", "eq", { $a: 1 }).params, ["x", "$$a", "1", 1]);
  const o = c("x", "eq", { b: [1, null] });
  assert.deepEqual(o.params, ["x", "b", 0, "1", 1, 2, 1]);
  assert.ok(o.text.includes(`(SELECT count(*) FROM jsonb_each(CASE WHEN jsonb_typeof(c.v) = 'object' THEN c.v END) AS m(k, v) WHERE m.v <> '{"$undefined": true}'::jsonb) = $7::bigint`), o.text);
  assert.ok(o.text.includes(`(((c.v -> $2::text) -> $5::int) = 'null'::jsonb OR ((c.v -> $2::text) -> $5::int) = '{"$undefined": true}'::jsonb)`), o.text);
  assert.deepEqual(q({ x: { "@in": [1, "y"] } }).params, ["x", "1", "x", '"y"']);
});

test("JSONB ranges: numbers by jsonb, strings by COLLATE C", () => {
  const n = q({ x: { "@gt": 5 } });
  assert.deepEqual(n.params, ["x", "5", '{"$number":"-0"}', '{"$number":"Infinity"}']);
  assert.ok(n.text.includes("(jsonb_typeof(c.v) = 'number' AND c.v > $2::jsonb)"));
  assert.ok(n.text.includes("(jsonb_typeof(a.v) = 'number' AND a.v > $2::jsonb)"));
  const s = q({ x: { "@lte": "m" } });
  assert.deepEqual(s.params, ["x", "m"]);
  assert.ok(s.text.includes(`(jsonb_typeof(c.v) = 'string' AND (c.v #>> '{}') COLLATE "C" <= $2::text)`));
  assert.ok(q({ x: { "@gte": 1 } }).text.includes(">= $2::jsonb"));
  assert.ok(q({ x: { "@lt": 1 } }).text.includes("< $2::jsonb"));
});

test("JSONB like uses ESCAPE \\ on strings only", () => {
  const r = q({ x: { "@like": "a%" } });
  assert.deepEqual(r.params, ["x", "a%"]);
  assert.ok(r.text.includes(`(jsonb_typeof(c.v) = 'string' AND (c.v #>> '{}') COLLATE "C" LIKE $2::text ESCAPE E'\\\\')`));
  assert.ok(r.text.includes(`(jsonb_typeof(a.v) = 'string' AND (a.v #>> '{}') COLLATE "C" LIKE $2::text ESCAPE E'\\\\')`));
});

test("JSONB all and size look at the candidate array only", () => {
  assert.deepEqual(q({ x: { "@all": [1, "y"] } }), {
    text:
      `EXISTS (SELECT 1 FROM ${LEVEL1('"doc"', "$1")} AS c(v) WHERE jsonb_typeof(c.v) = 'array' AND ` +
      `EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE a.v = $2::jsonb) AND ` +
      `EXISTS (SELECT 1 FROM ${ELEMENTS("c.v")} AS a(v) WHERE a.v = $3::jsonb))`,
    params: ["x", "1", '"y"'],
  });
  assert.deepEqual(q({ x: { "@size": 2 } }), {
    text: `EXISTS (SELECT 1 FROM ${LEVEL1('"doc"', "$1")} AS c(v) WHERE jsonb_array_length(CASE WHEN jsonb_typeof(c.v) = 'array' THEN c.v END) = $2::bigint)`,
    params: ["x", 2],
  });
});

test("JSONB on a json column: the rest of the path below the column", () => {
  const json = { fields: { a: { column: "j", type: "json" } }, tableAlias: "t" } as const satisfies PostgresOptions;
  const whole = q({ a: { "@exists": true } }, json);
  assert.deepEqual(whole, { text: 'EXISTS (SELECT 1 FROM (SELECT "t"."j" AS v) AS c(v) WHERE c.v IS NOT NULL)', params: [] });
  const below = q({ "a.b": 1 }, json);
  assert.deepEqual(below.params, ["b", "1"]);
  assert.ok(below.text.includes('(SELECT "t"."j" AS v) AS p(v)'));
  // A path below a non-json column lives in the document column.
  assert.deepEqual(q({ "a.b": 1 }, num).params, ["a", "b", "1"]);
  assert.deepEqual(q({ x: 1 }, { documentColumn: "body", firstParam: 3 }).text.match(/\$\d+/g), ["$3", "$3", "$4", "$4"]);
  assert.ok(q({ x: 1 }, { documentColumn: "body" }).text.includes('(SELECT "body" AS v)'));
});

test("eq undefined: a missing field (NULL_UNDEFINED_OPERAND, S35)", () => {
  const j = c("x", "eq", undefined);
  assert.deepEqual(j.params, ["x"]);
  assert.ok(j.text.startsWith("(NOT EXISTS (SELECT 1 FROM "), j.text);
  assert.ok(j.text.endsWith(" AS c(v) WHERE c.v IS NULL))"), j.text);
  const fields = { t: { column: "t", type: "string" as ColumnType, array: true } };
  assert.equal(q({ t: { $undefined: true } }, { fields }).text, "FALSE"); // a column always exists
  assert.deepEqual(q({ "t[2]": { $undefined: true } }, { fields }), { text: 'NOT COALESCE(cardinality("t") >= $1::int, false)', params: [3] });
});

test("typed operands on JSONB fail with NO_COERCION", () => {
  for (const operand of [10n, new Date(0), new Set([1]), new Uint8Array([1]), /a/, new UnknownTag("$x", 1), new OpaqueTemporal("PlainDate", "2020-01-01")]) {
    assertCode(() => c("x", "eq", operand), "NO_COERCION", "translation");
  }
  assertCode(() => c("x", "eq", [1, 2n]), "NO_COERCION", "translation");
  assertCode(() => c("x", "eq", { a: { b: new Date(0) } }), "NO_COERCION", "translation");
  assertCode(() => c("x", "gt", 1n), "NO_COERCION", "translation");
  assertCode(() => c("x", "gt", new Date(0)), "NO_COERCION", "translation");
  assertCode(() => c("x", "in", [1, 2n]), "NO_COERCION", "translation");
  assertCode(() => c("x", "all", [new Date(0)]), "NO_COERCION", "translation");
  // jsonb cannot hold U+0000 or a lone surrogate (strings and keys).
  assertCode(() => c("x", "eq", "a\u0000"), "NO_COERCION", "translation");
  assertCode(() => c("x", "eq", "\ud800"), "NO_COERCION", "translation");
  assertCode(() => c("x", "eq", { "k\u0000": 1 }), "NO_COERCION", "translation");
  assertCode(() => c("x", "like", "\u0000%"), "NO_COERCION", "translation");
  assertCode(() => c("x", "gt", "\udc00"), "NO_COERCION", "translation");
});

test("JSONB: -0, NaN and the infinities match their ECSON forms like the evaluator (D26)", () => {
  const NZ = '{"$number":"-0"}';
  const INF = '{"$number":"Infinity"}';
  const NINF = '{"$number":"-Infinity"}';
  // eq 0 and eq -0 match either stored zero (SameValueZero); one placeholder per value.
  for (const zero of [0, -0]) {
    const r = c("x", "eq", zero);
    assert.deepEqual(r.params, ["x", "0", NZ]);
    assert.ok(r.text.includes("(c.v = $2::jsonb OR c.v = $3::jsonb)"));
    assert.ok(r.text.includes("(a.v = $2::jsonb OR a.v = $3::jsonb)"));
  }
  // NaN and the infinities have one stored form: plain jsonb equality.
  assert.deepEqual(c("x", "eq", NaN).params, ["x", '{"$number":"NaN"}']);
  assert.deepEqual(c("x", "in", [Infinity, -Infinity]).params, ["x", INF, "x", NINF]);
  assert.deepEqual(c("x", "eq", [1, Infinity]).params, ["x", `[1,${INF}]`]);
  // A zero inside a composite operand is compared structurally, keys and indexes bound.
  const a = c("x", "eq", [1, 0]);
  assert.deepEqual(a.params, ["x", 0, "1", 1, "0", NZ, 2]);
  assert.ok(
    a.text.includes(
      "(jsonb_array_length(CASE WHEN jsonb_typeof(c.v) = 'array' THEN c.v END) = $7::int AND (c.v -> $2::int) = $3::jsonb AND ((c.v -> $4::int) = $5::jsonb OR (c.v -> $4::int) = $6::jsonb))",
    ),
    a.text,
  );
  const o = c("x", "eq", { $k: -0 });
  assert.deepEqual(o.params, ["x", "$$k", "0", NZ, 1]);
  assert.ok(o.text.includes("= $5::bigint AND ((c.v -> $2::text) = $3::jsonb OR (c.v -> $2::text) = $4::jsonb))"), o.text);
  const all = c("x", "all", [0]);
  assert.deepEqual(all.params, ["x", "0", NZ]);
  assert.ok(all.text.includes("WHERE (a.v = $2::jsonb OR a.v = $3::jsonb))"));
  // Finite range operand: numbers by jsonb, a stored -0 as 0, the infinity on that side, never NaN.
  const gt = c("x", "gt", 5);
  assert.deepEqual(gt.params, ["x", "5", NZ, INF]);
  assert.ok(gt.text.includes("((jsonb_typeof(c.v) = 'number' AND c.v > $2::jsonb) OR (c.v = $3::jsonb AND '0'::jsonb > $2::jsonb) OR c.v = $4::jsonb)"));
  assert.deepEqual(c("x", "lte", -0).params, ["x", "0", NZ, NINF]);
  // Infinite range operands.
  assert.equal(c("x", "gt", Infinity).text, "FALSE");
  assert.equal(c("x", "lt", -Infinity).text, "FALSE");
  const gteInf = c("x", "gte", Infinity);
  assert.deepEqual(gteInf.params, ["x", INF]);
  assert.ok(gteInf.text.includes("WHERE (c.v = $2::jsonb OR EXISTS"));
  const ltInf = c("x", "lt", Infinity);
  assert.deepEqual(ltInf.params, ["x", NZ, NINF]);
  assert.ok(ltInf.text.includes("(jsonb_typeof(c.v) = 'number' OR c.v = $2::jsonb OR c.v = $3::jsonb)"));
  assert.deepEqual(c("x", "gte", -Infinity).params, ["x", NZ, INF, NINF]);
});

test("JSONB keys never appear in text", () => {
  const key = "x'); DROP TABLE t; --";
  const r = q({ [key]: 1 });
  assert.ok(!r.text.includes("DROP"));
  assert.deepEqual(r.params, [key, "1"]);
});

test("longest mapped prefix wins", () => {
  const o: PostgresOptions = { fields: { "a.b": { column: "ab", type: "number" }, a: { column: "a", type: "string" } } };
  assert.equal(q({ "a.b": 1 }, o).text, 'COALESCE("ab" = $1::numeric, false)');
  assert.equal(q({ a: "x" }, o).text, 'COALESCE("a" COLLATE "C" = $1::text, false)');
});

// ---- typed operands and casts ----

test("number operands: NaN and infinities go as text", () => {
  assert.deepEqual(c("a", "eq", NaN, num), { text: 'COALESCE("a" = $1::numeric, false)', params: ["NaN"] });
  assert.deepEqual(c("a", "eq", Infinity, num).params, ["Infinity"]);
  assert.deepEqual(c("a", "eq", -Infinity, num).params, ["-Infinity"]);
  assert.deepEqual(c("a", "gt", -Infinity, num).params, ["-Infinity"]);
  assert.deepEqual(c("a", "eq", 1.5, num).params, [1.5]);
});

test("bigint operand on a bigint column", () => {
  const o = col("bigint");
  assert.deepEqual(c("a", "eq", 9007199254740993n, o), { text: 'COALESCE("a" = $1::numeric, false)', params: ["9007199254740993"] });
  assert.deepEqual(c("a", "gte", -5n, o).params, ["-5"]);
  assert.equal(c("a", "eq", 5, o).text, "FALSE");
  assert.equal(c("a", "eq", 5n, num).text, "FALSE");
});

test("decimal column takes the $numberDecimal tag", () => {
  const o = col("decimal");
  assert.deepEqual(c("a", "eq", new UnknownTag("$numberDecimal", "1.50"), o), { text: 'COALESCE("a" = $1::numeric, false)', params: ["1.50"] });
  assert.deepEqual(c("a", "eq", new UnknownTag("$numberDecimal", "-Infinity"), o).params, ["-Infinity"]);
  // EQUALITY_DECIMAL, D38: invalid Decimal128 text fails in the model.
  assertCode(() => c("a", "eq", new UnknownTag("$numberDecimal", "1; DROP"), o), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => c("a", "eq", new UnknownTag("$numberDecimal", 5), o), "JSON_OPERANDS_ECSON", "operand");
  assert.deepEqual(c("a", "gt", new UnknownTag("$numberDecimal", "1.5"), o), { text: `COALESCE(("a" <> 'NaN'::numeric AND "a" > $1::numeric), false)`, params: ["1.5"] });
  assert.equal(c("a", "eq", new UnknownTag("$oid", "5f1d7f3e5f1d7f3e5f1d7f3e"), o).text, "FALSE");
  assert.equal(c("a", "eq", 1, o).text, "FALSE");
});

test("boolean column", () => {
  const o = col("boolean");
  assert.deepEqual(c("a", "eq", true, o), { text: 'COALESCE("a" = $1::boolean, false)', params: [true] });
  assert.equal(c("a", "eq", "true", o).text, "FALSE");
});

test("Date on a date column is ISO 8601 with ::timestamptz", () => {
  const o = col("date");
  assert.deepEqual(c("a", "eq", new Date("2024-03-01T10:00:00.000Z"), o), {
    text: 'COALESCE("a" = $1::timestamptz, false)',
    params: ["2024-03-01T10:00:00.000Z"],
  });
  assert.deepEqual(c("a", "lt", new Date(0), o).params, ["1970-01-01T00:00:00.000Z"]);
  assertCode(() => c("a", "eq", new Date(NaN), o), "NO_COERCION", "translation");
  assertCode(() => c("a", "eq", new Date(Date.UTC(10000, 0, 1)), o), "NO_COERCION", "translation");
  assert.equal(c("a", "eq", new Date(0), num).text, "FALSE");
});

test("Temporal operands use their own casts", () => {
  const cases: [string, string, string][] = [
    ["instant", "Instant", "timestamptz"],
    ["plaindate", "PlainDate", "date"],
    ["plaindatetime", "PlainDateTime", "timestamp"],
    ["plaintime", "PlainTime", "time"],
  ];
  const texts = { Instant: "2024-03-01T10:00:00Z", PlainDate: "2024-03-01", PlainDateTime: "2024-03-01T10:00:00", PlainTime: "10:00:00" } as const;
  for (const [type, kind, cast] of cases) {
    const value = new OpaqueTemporal(kind as never, texts[kind as keyof typeof texts]);
    assert.deepEqual(c("a", "eq", value, col(type)), { text: `COALESCE("a" = $1::${cast}, false)`, params: [texts[kind as keyof typeof texts]] }, type);
    assert.equal(c("a", "gte", value, col(type)).text, `COALESCE("a" >= $1::${cast}, false)`);
    for (const other of ["instant", "plaindate", "date", "string"]) {
      if (other !== type) assert.equal(c("a", "eq", value, col(other)).text, "FALSE", `${kind} vs ${other}`);
    }
  }
});

test("Temporal precision finer than microseconds fails", () => {
  const o = col("instant");
  assertCode(() => c("a", "eq", new OpaqueTemporal("Instant", "2024-03-01T10:00:00.123456789Z"), o), "NO_COERCION", "translation");
  assert.deepEqual(c("a", "eq", new OpaqueTemporal("Instant", "2024-03-01T10:00:00.123456Z"), o).params, ["2024-03-01T10:00:00.123456Z"]);
  assert.deepEqual(c("a", "eq", new OpaqueTemporal("PlainDate", "2024-03-01"), col("plaindate")).params, ["2024-03-01"]);
});

test("string operands with NUL or lone surrogates fail", () => {
  assertCode(() => c("a", "eq", "a\u0000b", str), "NO_COERCION", "translation");
  assertCode(() => c("a", "like", "a\u0000%", str), "NO_COERCION", "translation");
  assertCode(() => c("a", "eq", "\ud800", str), "NO_COERCION", "translation");
});

// ---- array columns ----

test("array column eq matches an element", () => {
  assert.deepEqual(c("a", "eq", "x", arr("string")), {
    text: 'EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text)',
    params: ["x"],
  });
});

const whole = (lit: string, cmp = "u.v") =>
  `COALESCE(cardinality("a") = cardinality(${lit}) AND NOT EXISTS (SELECT 1 FROM unnest("a", ${lit}) AS u(v, w) WHERE ${cmp} IS DISTINCT FROM u.w), false)`;

test("array column eq with an array operand also matches the whole array", () => {
  assert.deepEqual(c("a", "eq", [1, 2], arr("number")), { text: whole("ARRAY[$1::numeric, $2::numeric]"), params: [1, 2] });
  assert.deepEqual(c("a", "eq", [], arr("number")), { text: whole("ARRAY[]::numeric[]"), params: [] });
  assert.deepEqual(c("a", "eq", [1, null], arr("number")), { text: whole("ARRAY[$1::numeric, NULL::numeric]"), params: [1] });
  assert.equal(c("a", "eq", [1, "x"], arr("number")).text, "FALSE");
  assert.equal(c("a", "ne", [1], arr("number")).text, `NOT (${whole("ARRAY[$1::numeric]")})`);
  // Strings compare in byte order on the whole array too (S05).
  assert.deepEqual(c("a", "eq", ["x"], arr("string")).text, whole("ARRAY[$1::text]", 'u.v COLLATE "C"'));
});

test("array column eq null", () => {
  assert.deepEqual(q({ a: null }, arr("string")), {
    text: '("a" IS NULL OR EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v IS NULL))',
    params: [],
  });
});

test("array column ranges and like check elements", () => {
  assert.equal(c("a", "gt", 1, arr("number")).text, `EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE (u.v <> 'NaN'::numeric AND u.v > $1::numeric))`);
  assert.equal(c("a", "like", "a%", arr("string")).text, `EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" LIKE $1::text ESCAPE E'\\\\')`);
  assert.equal(c("a", "gt", "x", arr("number")).text, "FALSE");
});

test("array column in and nin", () => {
  assert.equal(
    c("a", "in", ["x", "y"], arr("string")).text,
    '(EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text) OR EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $2::text))',
  );
  assert.equal(
    c("a", "nin", ["x"], arr("string")).text,
    'NOT (EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text))',
  );
});

test("all on an array column", () => {
  assert.deepEqual(c("a", "all", ["x", "y"], arr("string")), {
    text:
      '(EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text) AND EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $2::text))',
    params: ["x", "y"],
  });
  assert.equal(c("a", "all", ["x"], arr("string")).text, 'EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text)');
  assert.equal(c("a", "all", [null], arr("string")).text, 'EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v IS NULL)');
  assert.equal(c("a", "all", [1, "x"], arr("string")).text, '(FALSE AND EXISTS (SELECT 1 FROM unnest("a") AS u(v) WHERE u.v COLLATE "C" = $1::text))');
});

test("size on an array column", () => {
  assert.deepEqual(c("a", "size", 3, arr("string")), { text: 'COALESCE(cardinality("a") = $1::bigint, false)', params: [3] });
});

test("all and size on a scalar column are FALSE", () => {
  assert.equal(c("a", "all", ["x"], str).text, "FALSE");
  assert.equal(c("a", "size", 1, str).text, "FALSE");
});

test("array columns with an alias qualify the column inside unnest", () => {
  const r = c("a", "eq", "x", { ...arr("string"), tableAlias: "t", firstParam: 2 });
  assert.equal(r.text, 'EXISTS (SELECT 1 FROM unnest("t"."a") AS u(v) WHERE u.v COLLATE "C" = $2::text)');
});

test("params keep placeholder order across a composite filter", () => {
  const o: PostgresOptions = { fields: { a: { column: "a", type: "number" }, s: { column: "s", type: "string" } } };
  const f: Filter = and([condition(["a"], "gt", 1), or([condition(["s"], "like", "x%"), condition(["a"], "in", [7, 8])])]);
  const r = toPostgresWhere(f, o);
  assert.deepEqual(r.params, [1, "x%", 7, 8]);
  assert.deepEqual([...r.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])), [1, 2, 3, 4]);
});

test("hand-built invalid conditions are rejected (checkCondition)", () => {
  const opts = {};
  assertCode(() => toPostgresWhere({ type: "condition", path: ["a"], op: "gte", operand: null } as never, opts), "ORDER_TYPES");
  assertCode(() => toPostgresWhere({ type: "condition", path: ["a"], op: "exists", operand: "no" } as never, opts), "OPS_CORE");
});

test("an operand outside the ECSON model fails with JSON_OPERANDS_IN_MODEL, not NO_COERCION (D35)", () => {
  const fn = (): number => 1;
  for (const operand of [fn, { k: fn }, [1, fn], new (class Point { x = 1; })(), new String("x"), { [Symbol("k")]: 1 }]) {
    const error = assertCode(() => c("a.b", "eq", operand), "JSON_OPERANDS_IN_MODEL", "operand");
    assert.deepEqual(error.path, ["a", "b"]);
    assertCode(() => c("a", "eq", operand, col("text")), "JSON_OPERANDS_IN_MODEL", "operand"); // typed column
  }
  assertCode(() => c("a", "in", [1, fn]), "JSON_OPERANDS_IN_MODEL");
});

test("a 200000-deep hand-built filter fails with SEC_LIMITS_FAIL, not RangeError (M2)", () => {
  let f: Filter = condition(["a"], "eq", 1);
  for (let i = 0; i < 200_000; i++) f = not(f);
  assertCode(() => toPostgresWhere(f), "SEC_LIMITS_FAIL", "limit");
});
