// D56, D57: exactness by construction on PostgreSQL. A table with one column of every kind (typed scalars with
// NULLs, number columns of float8, float4, int2 and int4 types, int8, numeric, text, uuid, boolean, bytea,
// timestamptz(3), timestamptz, date, timestamp, time, arrays with NULL elements, a jsonb tree, a composite
// type), each mapped with nullAs "missing"; every filter must select exactly what the evaluator selects on the
// host values the rows represent, and none may be refused. Runs on PGlite (PostgreSQL 18, default collation
// "C") always, and on a real server when UNQUERY_POSTGRES_URL is set (its default collation is usually
// en_US.utf8, which catches a missing COLLATE "C"); UNQUERY_POSTGRES_REQUIRED=1 makes its absence a failure.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { encode, OpaqueTemporal, Rel, UnknownTag } from "@ecson/core";
import { and, condition, elementCondition, evaluate, nor, not, or, UnQueryError } from "@unquery/core";
import type { Filter, Operator, Path } from "@unquery/core";
import { toPostgresWhere, type FieldMapping, type NativeValue, type PostgresOptions } from "../src/index.ts";
import type { Db } from "./differential.ts";

const SKIP_MESSAGE = "PostgreSQL not available (set UNQUERY_POSTGRES_URL)";
const url = process.env.UNQUERY_POSTGRES_URL;
const required = process.env.UNQUERY_POSTGRES_REQUIRED === "1";

const D = (text: string) => new UnknownTag("$numberDecimal", text);
const T = (kind: string, text: string) => new OpaqueTemporal(kind as never, text);
const users = (id: string) => new Rel({ collection: "users", id });
const UUID = "0b8f2c1e-3c3a-4f43-9f7e-2a0b6f1c9d11";
const UUID2 = "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f";

// The caller's storage of references inside json columns (as the CRUD provider, D234).
const nativeValue: NativeValue = ({ tag, payload }) => (tag === "$rel" ? { $rel: payload } : undefined);

// Columns: SQL type, mapping and how a host value is written as the column's text input.
interface Column {
  readonly sql: string;
  readonly mapping: FieldMapping;
}
const m = (type: FieldMapping["type"], extra: Partial<FieldMapping> = {}): FieldMapping => ({ column: "", type, nullAs: "missing", ...extra });
const COLUMNS: Readonly<Record<string, Column>> = {
  n: { sql: "float8", mapping: m("number") },
  n4: { sql: "int4", mapping: m("number") },
  n2: { sql: "int2", mapping: m("number") },
  nf: { sql: "float4", mapping: m("number") },
  big: { sql: "int8", mapping: m("bigint") },
  dec: { sql: "numeric", mapping: m("decimal") },
  s: { sql: "text", mapping: m("string") },
  u: { sql: "uuid", mapping: m("string", { sqlType: "uuid" }) },
  b: { sql: "boolean", mapping: m("boolean") },
  by: { sql: "bytea", mapping: m("bytes") },
  d: { sql: "timestamptz(3)", mapping: m("date") },
  ins: { sql: "timestamptz", mapping: m("instant") },
  pd: { sql: "date", mapping: m("plaindate") },
  pdt: { sql: "timestamp", mapping: m("plaindatetime") },
  pt: { sql: "time", mapping: m("plaintime") },
  sa: { sql: "text[]", mapping: m("string", { array: true }) },
  na: { sql: "float8[]", mapping: m("number", { array: true }) },
  ia: { sql: "int4[]", mapping: m("number", { array: true }) },
  ba: { sql: "int8[]", mapping: m("bigint", { array: true }) },
  j: { sql: "jsonb", mapping: m("json") },
};
const fields: Record<string, FieldMapping> = Object.fromEntries(Object.entries(COLUMNS).map(([name, c]) => [name, { ...c.mapping, column: name }]));
fields["meta.version"] = { column: ["meta", "version"], type: "number", nullAs: "missing" };
fields["meta.hash"] = { column: ["meta", "hash"], type: "string", nullAs: "missing" };
const options: PostgresOptions = { fields, nativeValue, unmapped: "missing", tableAlias: "r" };

// Rows as host values (what a reader of the table gets): a missing member is SQL NULL. `meta` is the composite
// column (meta.version, meta.hash); a composite with every member NULL is written as NULL.
type Row = Record<string, unknown>;
const ROWS: Row[] = [
  { n: 5, n4: 5, n2: 5, nf: 5, big: 5n, dec: D("5"), s: "5", u: UUID, b: true, by: new Uint8Array([1, 2]), d: new Date(5), ins: T("Instant", "1970-01-01T00:00:00.005Z"), pd: T("PlainDate", "2024-01-15"), pdt: T("PlainDateTime", "2024-01-15T12:30:00"), pt: T("PlainTime", "12:30:00"), sa: ["a", "b"], na: [5, 7], ia: [5, 7], ba: [5n, 7n], j: 5, meta: { version: 1, hash: "x" } },
  { n: 5.5, n4: -1, n2: 0, nf: 0.5, big: 2n ** 62n, dec: D("5.50"), s: "x", u: UUID2, b: false, by: new Uint8Array([]), d: new Date("2024-06-01T12:00:00.500Z"), ins: T("Instant", "2024-06-01T12:00:00.123456Z"), pd: T("PlainDate", "-004713-11-24"), pdt: T("PlainDateTime", "-000001-01-01T00:00:00.000001"), pt: T("PlainTime", "23:59:59.999999"), sa: ["b", null], na: [5.5, null], ia: [null], ba: [null, 5n], j: { k: 1, a: { b: 5 } }, meta: { hash: "y" } },
  { n: -0, n4: 0, nf: Math.fround(0.1), big: -5n, dec: D("-0"), s: "", b: true, d: new Date(0), pd: T("PlainDate", "+010000-01-01"), pt: T("PlainTime", "00:00:00"), sa: [], na: [-0, 0], ia: [], ba: [], j: [1, 2], meta: { version: -0 } },
  { n: NaN, dec: D("NaN"), s: "xy", sa: ["xy"], na: [NaN], j: { k: "a" } },
  { n: Infinity, dec: D("Infinity"), s: "Zé", sa: ["Ágata", "Zé"], na: [Infinity, -Infinity], j: { k: [1, "b"], $x: 1 } },
  { n: -Infinity, dec: D("-Infinity"), s: "Ágata", j: [{ k: 2 }, { k: 0 }, 3] },
  { n: 0.1, nf: 0.25, s: "a_c%", sa: ["a_c%", "a\\c"], j: "x5" },
  { n: 1e-300, s: "😀", sa: [null, null], j: null },
  { n: 2 ** 53, s: "￿", j: { r: users("a") } },
  { s: "a\u0001", j: [users("a"), users("b")] },
  { s: "a", n4: 7, j: true },
  { big: -(2n ** 63n), dec: D("1E+6144"), j: { k: null } },
  { big: 2n ** 63n - 1n, dec: D("1E-6176"), j: [] },
  {},
];

// Text input of a value for its column (all bound as text and cast, so no driver type mapping applies).
function sqlText(name: string, value: unknown): string | null {
  if (value === undefined) return null;
  const column = COLUMNS[name] as Column;
  const scalar = (v: unknown): string => {
    if (v instanceof UnknownTag) return v.value as string;
    if (v instanceof OpaqueTemporal) {
      const text = v.value.replace("T", " ").replace("Z", "+00");
      if (v.kind === "PlainTime") return text;
      const year = /^([+-][0-9]{6}|[0-9]{4})/.exec(text)?.[1] as string;
      const n = Number(year);
      return n > 0 ? `${String(n).padStart(4, "0")}${text.slice(year.length)}` : `${String(1 - n).padStart(4, "0")}${text.slice(year.length)} BC`;
    }
    if (v instanceof Date) return v.toISOString();
    if (v instanceof Uint8Array) return `\\x${Array.from(v, (x) => x.toString(16).padStart(2, "0")).join("")}`;
    if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
    return String(v);
  };
  if (column.mapping.type === "json") return JSON.stringify(stored(value));
  if (column.mapping.array === true) {
    return `{${(value as unknown[]).map((v) => (v === null ? "NULL" : `"${scalar(v).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`)).join(",")}}`;
  }
  return scalar(value);
}

// The stored form inside the json column (the storage invariant, D55): escaped names, references by nativeValue.
function stored(value: unknown): unknown {
  if (value instanceof Rel) return encode(value); // { "$rel": payload }
  if (Array.isArray(value)) return value.map(stored);
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.startsWith("$") ? `$${k}` : k, stored(v)]));
  return value;
}

const c = (path: string, op: Operator, operand: unknown): Filter => condition(path.split(".").flatMap(parseSegment), op, operand);
const e = (op: Operator, operand: unknown): Filter => elementCondition([], op, operand);
const ep = (path: string, op: Operator, operand: unknown): Filter => elementCondition(path.split("."), op, operand);
function parseSegment(segment: string): Path {
  const m = /^([^[]+)((?:\[[0-9]+\])*)$/.exec(segment) as RegExpExecArray;
  return [m[1] as string, ...[...(m[2] as string).matchAll(/\[([0-9]+)\]/g)].map((x) => Number(x[1]))];
}

const lowest = new Date(Date.UTC(-4713, 10, 24));
const filters: Filter[] = [
  // Numbers over float8, int4, int2, float4 and arrays: exact float8 comparisons, NaN outside ranges, -0 = 0.
  ...["n", "n4", "n2", "nf", "na", "ia"].flatMap((f) => [
    c(f, "eq", 5),
    c(f, "eq", 0),
    c(f, "eq", -0),
    c(f, "eq", 5n),
    c(f, "eq", D("5")),
    c(f, "gt", 0),
    c(f, "lte", 5),
    c(f, "lt", Infinity),
    c(f, "gte", -Infinity),
    c(f, "eq", Math.fround(0.1)),
    c(f, "eq", 0.1),
    c(f, "in", [5, 5n, "5"]),
    c(f, "nin", [5, null]),
    c(f, "exists", true),
    c(f, "eq", null),
  ]),
  c("n", "eq", NaN),
  c("n", "eq", Infinity),
  c("n", "gt", 1e300),
  c("na", "eq", [5, 7]),
  c("na", "eq", [-0, 0]),
  c("ia", "eq", [5, 7]),
  c("ia", "eq", [null]),
  c("na", "all", [5, 7]),
  c("na", "size", 2),
  c("na", "elemMatch", and([e("gt", 5), e("lt", 7)])),
  c("na[1]", "eq", null),
  c("na[1]", "exists", false),
  c("na[0]", "gt", 5),
  // bigint: int8 only; outside int64 folds.
  c("big", "eq", 5n),
  c("big", "eq", 5),
  c("big", "gt", 2n ** 63n),
  c("big", "lt", 2n ** 63n),
  c("big", "gte", -(2n ** 63n) - 1n),
  c("big", "lte", -(2n ** 63n)),
  c("ba", "eq", 5n),
  c("ba", "eq", [null, 5n]),
  c("ba", "all", [7n, 5n]),
  // Decimals by value; NaN outside ranges.
  c("dec", "eq", D("5.00")),
  c("dec", "eq", D("0")),
  c("dec", "eq", D("NaN")),
  c("dec", "gt", D("5")),
  c("dec", "lt", D("Infinity")),
  c("dec", "gte", D("1E-6176")),
  c("dec", "eq", 5),
  // Strings in code point order whatever the collation; like and regex on strings only.
  c("s", "eq", "x"),
  c("s", "gt", "Zé"),
  c("s", "lt", "a"),
  c("s", "gte", "Ágata"),
  c("s", "gt", "￿"),
  c("s", "like", "a\\_c\\%"),
  c("s", "like", "x%"),
  c("s", "like", "_"),
  c("s", "regex", "^x"),
  c("s", "regex", /^X/i),
  c("s", "eq", "a\u0000"),
  c("s", "gt", "a\u0000"),
  c("s", "lte", "a\u0000z"),
  c("s", "lt", "\ud800"),
  c("s", "eq", 5),
  c("n", "like", "5"),
  c("sa", "eq", "a"),
  c("sa", "eq", ["a", "b"]),
  c("sa", "eq", ["b", null]),
  c("sa", "eq", null),
  c("sa", "all", ["a", "b"]),
  c("sa", "size", 2),
  c("sa", "elemMatch", e("gte", "b")),
  c("sa[0]", "eq", "a"),
  c("sa[1]", "exists", true),
  c("sa", "like", "%b"),
  c("sa", "gt", "Zé"),
  // uuid as text.
  c("u", "eq", UUID),
  c("u", "eq", UUID.toUpperCase()),
  c("u", "gt", "5"),
  c("u", "like", "0b%"),
  // Booleans and bytes.
  c("b", "eq", true),
  c("b", "ne", false),
  c("b", "eq", 1),
  c("by", "eq", new Uint8Array([1, 2])),
  c("by", "eq", new Uint8Array([])),
  c("by", "eq", new Int8Array([1, 2])),
  c("by", "ne", new Uint8Array([1, 2])),
  // Dates and Temporal values.
  c("d", "eq", new Date(5)),
  c("d", "gt", new Date(0)),
  c("d", "gte", lowest),
  c("d", "gt", new Date(lowest.getTime() - 1)),
  c("d", "eq", T("Instant", "1970-01-01T00:00:00.005Z")),
  c("ins", "eq", T("Instant", "1970-01-01T00:00:00.005Z")),
  c("ins", "gt", T("Instant", "2024-06-01T12:00:00.1234561Z")),
  c("ins", "lte", T("Instant", "2024-06-01T12:00:00.1234569Z")),
  c("ins", "eq", new Date(5)),
  c("pd", "eq", T("PlainDate", "2024-01-15")),
  c("pd", "gt", T("PlainDate", "-005000-01-01")),
  c("pd", "lt", T("PlainDate", "0001-01-01")),
  c("pd", "gte", T("PlainDate", "+010000-01-01")),
  c("pd", "eq", T("PlainDate", "2024-01-15[u-ca=hebrew]")),
  c("pdt", "lt", T("PlainDateTime", "0000-01-01T00:00:00")),
  c("pdt", "gt", T("PlainDateTime", "-000001-01-01T00:00:00.0000001")),
  c("pt", "gte", T("PlainTime", "23:59:59.9999991")),
  c("pt", "lt", T("PlainTime", "12:30:00.0000001")),
  // json: plain JSON under the storage invariant; typed operands match nothing.
  c("j", "eq", 5),
  c("j", "eq", 5n),
  c("j", "eq", D("5")),
  c("j", "gt", 3),
  c("j", "lt", Infinity),
  c("j", "gte", "x"),
  c("j", "eq", NaN),
  c("j", "eq", { k: 1, a: { b: 5 } }),
  c("j", "eq", { a: { b: 5 }, k: 1 }),
  c("j", "eq", { k: 1 }),
  c("j", "eq", [1, 2]),
  c("j", "eq", [1]),
  c("j", "eq", null),
  c("j", "exists", true),
  c("j", "eq", { k: "a" }),
  c("j", "eq", { $x: 1, k: [1, "b"] }),
  c("j.k", "eq", 1),
  c("j.k", "gt", 0),
  c("j.k", "eq", null),
  c("j.k", "exists", false),
  c("j.k", "eq", "b"),
  c("j.a.b", "eq", 5),
  c("j.a.b", "eq", 5n),
  c("j", "elemMatch", ep("k", "gt", 1)),
  c("j", "elemMatch", e("eq", 3)),
  c("j", "size", 2),
  c("j", "all", [1]),
  c("j", "like", "x%"),
  c("j", "regex", "5$"),
  c("j[0]", "eq", 1),
  c("j[1].k", "eq", 0),
  c("j.r", "eq", users("a")),
  c("j", "eq", [users("a"), users("b")]),
  c("j", "eq", users("b")),
  c("j", "ne", users("b")),
  c("j", "gt", 5n),
  // The composite type's members.
  c("meta.version", "eq", 1),
  c("meta.version", "eq", 0),
  c("meta.version", "exists", true),
  c("meta.hash", "eq", "y"),
  c("meta.version", "eq", null),
  c("meta.hash", "gt", "x"),
  // Unmapped fields are missing; logical combinations.
  c("zz", "eq", null),
  c("zz.k", "exists", true),
  or([c("n", "eq", 5), c("s", "eq", "x")]),
  and([c("n", "gte", 0), c("s", "lt", "x")]),
  nor([c("b", "eq", true), c("j", "exists", true)]),
  not(c("sa", "eq", "a")),
];

// A seeded sweep over more conditions, each also negated (PATH_ARRAY_COMPLEMENTS).
function sweep(count: number): Filter[] {
  let seed = 56;
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)] as T;
  const paths = [...Object.keys(COLUMNS), "meta.version", "meta.hash", "sa[0]", "na[1]", "ba[0]", "j.k", "j.a.b", "j[0]", "j[1].k", "j.r", "zz"];
  const values: unknown[] = [
    5, 0, -0, 0.5, 5.5, 7, -1, NaN, Infinity, -Infinity, Math.fround(0.1), 2 ** 53, 5n, 7n, -5n, 2n ** 63n, D("5"), D("5.5"), D("NaN"), D("-0"), "5", "x", "xy", "", "a", "Zé", "Ágata", "a\u0000", "😀", "￿",
    true, false, null, new Uint8Array([1, 2]), new Date(5), new Date(0), lowest, T("Instant", "1970-01-01T00:00:00.005Z"), T("PlainDate", "2024-01-15"), T("PlainDateTime", "2024-01-15T12:30:00"),
    T("PlainTime", "12:30:00"), T("PlainTime", "12:30:00.0000001"), [5, 7], ["a", "b"], [null], [], { k: 1 }, [1, 2], users("a"), UUID,
  ];
  const ops: Operator[] = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin", "exists", "like", "all", "size"];
  const out: Filter[] = [];
  while (out.length < count) {
    const path = pick(paths);
    const op = pick(ops);
    let operand: unknown;
    if (op === "in" || op === "nin" || op === "all") operand = [pick(values), pick(values)];
    else if (op === "exists") operand = random() < 0.5;
    else if (op === "like") operand = pick(["x%", "_", "%5", "a\\_c\\%", "Z%", ""]);
    else if (op === "size") operand = pick([0, 1, 2]);
    else operand = pick(values);
    let filter: Filter;
    try {
      filter = c(path, op, operand);
    } catch {
      continue; // not a valid condition (a range over a boolean, ...)
    }
    out.push(filter, not(filter));
  }
  return out;
}

async function check(db: Db): Promise<{ filters: number; refused: number; selective: number }> {
  const columns = Object.entries(COLUMNS).map(([name, column]) => `"${name}" ${column.sql}`);
  await db.exec("DROP TABLE IF EXISTS pg_temp.exact; DROP TYPE IF EXISTS pg_temp.exact_meta");
  await db.exec("CREATE TYPE pg_temp.exact_meta AS (version float8, hash text)");
  await db.exec(`CREATE TEMP TABLE exact (id int PRIMARY KEY, ${columns.join(", ")}, meta pg_temp.exact_meta)`);
  const names = Object.keys(COLUMNS);
  const placeholders = names.map((name, i) => `$${i + 2}::text::${(COLUMNS[name] as Column).sql}`);
  const k = names.length + 2;
  const insert = `INSERT INTO exact VALUES ($1, ${placeholders.join(", ")}, CASE WHEN $${k}::boolean THEN ROW($${k + 1}::text::float8, $${k + 2}::text)::pg_temp.exact_meta END)`;
  for (const [id, row] of ROWS.entries()) {
    const meta = row.meta as { version?: number; hash?: string } | undefined;
    const version = meta?.version === undefined ? null : Object.is(meta.version, -0) ? "-0" : String(meta.version);
    await db.query(insert, [id, ...names.map((name) => sqlText(name, row[name])), meta !== undefined, version, meta?.hash ?? null]);
  }
  // A reader sees: SQL NULL as a missing member (nullAs "missing"), so ROWS are the host values.
  let refused = 0;
  let selective = 0;
  const all = [...filters, ...sweep(400)];
  const failures: string[] = [];
  for (const filter of all) {
    let query: { text: string; params: unknown[] };
    try {
      query = toPostgresWhere(filter, options);
    } catch (error) {
      assert.ok(error instanceof UnQueryError && error.category === "translation", String(error));
      refused++;
      failures.push(`refused: ${JSON.stringify(filter, (_, v) => (typeof v === "bigint" ? `${v}n` : v))} (${(error as UnQueryError).code})`);
      continue;
    }
    const result = await db.query<{ id: number; m: unknown }>(`SELECT id, (${query.text}) AS m FROM exact AS r ORDER BY id`, query.params);
    const actual = result.rows.filter((r) => r.m === true).map((r) => r.id);
    assert.ok(result.rows.every((r) => typeof r.m === "boolean"), `NULL result: ${query.text}`);
    const expected = ROWS.flatMap((row, id) => (evaluate(filter, row) ? [id] : []));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${query.text} ${JSON.stringify(query.params)}: PostgreSQL ${JSON.stringify(actual)}, evaluator ${JSON.stringify(expected)}`);
    if (filters.includes(filter) && expected.length > 0 && expected.length < ROWS.length) selective++;
  }
  assert.deepEqual(failures.slice(0, 10), []);
  return { filters: all.length, refused, selective };
}

const name = "typed columns select exactly what the evaluator selects (D56)";

async function run(db: Db, label: string): Promise<void> {
  const { filters: count, refused, selective } = await check(db);
  console.log(`exact types on ${label}: ${filters.length} listed + ${count - filters.length} swept filters, ${refused} refused, ${selective} listed selective`);
  assert.equal(refused, 0, "every filter has an exact form");
  assert.ok(selective > filters.length * 0.75, `${selective} of ${filters.length} listed filters are selective`);
}

const lite = await PGlite.create();
after(() => lite.close());
test(`${name} on PGlite`, () => run(lite, "PGlite"));

async function loadDriver(): Promise<any | undefined> {
  if (url === undefined || url === "") return undefined;
  const specifier = "pg";
  try {
    const module = await import(specifier);
    return module.default ?? module;
  } catch {
    return undefined;
  }
}

const driver = await loadDriver();
if (driver !== undefined) {
  test(`${name} on a PostgreSQL server`, async () => {
    const client = new driver.Client({ connectionString: url });
    await client.connect();
    try {
      await run({ query: (sql, params) => client.query(sql, params), exec: (sql) => client.query(sql) }, "PostgreSQL server");
    } finally {
      await client.end();
    }
  });
} else if (required) {
  test(`${name} on a PostgreSQL server`, () => assert.fail(`${SKIP_MESSAGE}; UNQUERY_POSTGRES_REQUIRED=1 requires it`));
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  // Bun's node:test compatibility ignores the `skip` option, so it gets an explicit skipped test.
  test.skip(`${name} on a PostgreSQL server (${SKIP_MESSAGE})`, () => {});
} else {
  test(`${name} on a PostgreSQL server`, { skip: SKIP_MESSAGE }, () => {});
}
