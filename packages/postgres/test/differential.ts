// Differential tests shared by the PGlite run (pglite.test.ts) and the optional real-server run
// (integration.test.ts): the translator's SQL runs on a real PostgreSQL and must agree with the
// in-memory evaluator (the oracle, D13) on every row, and never yield NULL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { encode, OpaqueTemporal, UnknownTag } from "@ecson/core";
import { condition, elementCondition, evaluate, nor, not, or, and, parseJsonFilter, typeOf, UnQueryError } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { fromDescription } from "../../../conformance/runner/describe.ts";
import { repoRoot, type VectorFile } from "../../../conformance/runner/vectors.ts";
import { toPostgresWhere } from "../src/index.ts";
import type { PostgresOptions } from "../src/index.ts";

/** What the differential tests need from a database: a single connection (temporary tables). */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

export function registerDifferentialTests(db: Db, label: string): void {

  interface Row {
    id: number;
    m: unknown;
  }

  // Documents the jsonb column can hold as their ECSON tree and the evaluator sees as the same JSON
  // (-0, NaN and the infinities included: stored as {"$number": ...}, D26).
  function isPlainJson(value: unknown): boolean {
    switch (typeOf(value)) {
      case "null":
      case "boolean":
      case "undefined": // NULL_UNDEFINED: stored as {"$undefined": true}, read as missing
        return true;
      case "string":
        return !(value as string).includes("\u0000") && (value as string).isWellFormed();
      case "number":
        return true;
      case "array":
        return (value as unknown[]).every(isPlainJson);
      case "object":
        return Object.entries(value as Record<string, unknown>).every(([k, v]) => isPlainJson(k) && isPlainJson(v));
      default:
        return false;
    }
  }

  const tree = (doc: unknown): string => JSON.stringify(encode(doc));

  /** Runs `filter` over the rows of `table` and returns `m` per row id. */
  async function run(table: string, filter: Filter, options?: PostgresOptions, alias = table): Promise<Map<number, unknown>> {
    const { text, params } = toPostgresWhere(filter, options);
    const result = await db.query<Row>(`SELECT id, (${text}) AS m FROM ${table} AS ${alias} ORDER BY id`, params);
    return new Map(result.rows.map((r) => [r.id, r.m]));
  }

  // ---- differential test over conformance/vectors/core/evaluate.json ----

  const vectors = JSON.parse(readFileSync(join(repoRoot, "conformance/vectors/core/evaluate.json"), "utf8")) as VectorFile;

  interface Prepared {
    name: string;
    filter: Filter;
    doc: unknown;
    expect: boolean;
  }

  const prepared: Prepared[] = [];
  const skipped: Record<string, string[]> = { error: [], parse: [], doc: [], translate: [], model: [] };
  for (const c of vectors.cases) {
    if (c.op !== "evaluate") {
      skipped.model!.push(c.name); // evaluateModel: the filter is a model description (checked by the cross product instead)
      continue;
    }
    if (c.error !== undefined) {
      skipped.error!.push(c.name);
      continue;
    }
    const input = c.input as { filter: string | Record<string, JsonValue>; doc: unknown };
    let filter: Filter;
    try {
      filter = parseJsonFilter(input.filter);
    } catch {
      skipped.parse!.push(c.name);
      continue;
    }
    const doc = fromDescription(input.doc);
    if (!isPlainJson(doc)) {
      skipped.doc!.push(c.name);
      continue;
    }
    try {
      toPostgresWhere(filter);
    } catch (error) {
      if (!(error instanceof UnQueryError)) throw error;
      skipped.translate!.push(`${c.name} (${error.code})`);
      continue;
    }
    prepared.push({ name: c.name, filter, doc, expect: c.expect as boolean });
  }

  test("core/evaluate vectors: each case on its own document", async () => {
    await db.exec("CREATE TEMP TABLE t (id int PRIMARY KEY, doc jsonb)");
    const failures: string[] = [];
    for (const p of prepared) {
      assert.equal(evaluate(p.filter, p.doc), p.expect, `${p.name}: the evaluator disagrees with the vector`);
      await db.query("DELETE FROM t");
      await db.query("INSERT INTO t (id, doc) VALUES (1, $1::jsonb)", [tree(p.doc)]);
      const m = (await run("t", p.filter)).get(1);
      if (typeof m !== "boolean") failures.push(`${p.name}: PostgreSQL returned ${String(m)} instead of a boolean`);
      else if (m !== p.expect) failures.push(`${p.name}: PostgreSQL ${String(m)}, evaluator ${String(p.expect)}`);
    }
    const ran = prepared.length;
    const skippedCount = Object.values(skipped).reduce((n, list) => n + list.length, 0);
    console.log(`core/evaluate on ${label}: ${ran} ran, ${skippedCount} skipped ${JSON.stringify(skipped)}`);
    assert.deepEqual(failures, []);
    assert.ok(ran >= 120, `expected most vector cases to run, ran ${ran}`);
  });

  // Extra documents for the cross product: edge cases of D10/D11 not all present in the vectors.
  const extraDocs: unknown[] = [
    {},
    null,
    [],
    [{ a: 1 }, { a: [2, 3] }, 4, [{ a: 5 }]],
    { a: null },
    { a: [] },
    { a: [null] },
    { a: [[null]] },
    { a: 1 },
    { a: 1.0 },
    { a: [1] },
    { a: [[1]] },
    { a: "1" },
    { a: true },
    { a: { b: 1 } },
    { a: { b: [1, 2] } },
    { a: [{ b: 1 }, { b: null }, { c: 1 }, 7, [{ b: 9 }]] },
    { a: [{ b: [] }, {}] },
    { a: { b: { c: [{ d: "x" }, { d: ["y", "z"] }] } } },
    { a: { $b: 1, "$$c": 2 } },
    { a: { y: 2, x: 1 } },
    { a: "\u{10000}" },
    { a: "￿" },
    { a: "é" },
    { a: "a_c%" },
    { a: ["abc", "xyz"] },
    { a: 1e21 },
    { a: -5e-324 },
    { a: [1, 2, 3] },
    { a: [3, 2, 1] },
    { "1": { "0": "k" }, a: [{ "0": "k" }] },
    { "a.b": 1, a: { b: 2 } },
    // I3: numbers ECSON stores as {"$number": ...}, top-level, nested and inside arrays.
    { a: 0 },
    { a: -0 },
    { a: NaN },
    { a: Infinity },
    { a: -Infinity },
    { a: [0, -0] },
    { a: [-0] },
    { a: [1, 0] },
    { a: [1, -0] },
    { a: [NaN, 1] },
    { a: [Infinity, -Infinity, 5] },
    { a: [[-0], [1, Infinity]] },
    { a: { b: -0 } },
    { a: { b: 0 } },
    { a: { b: [NaN, -Infinity] } },
    { a: { b: [1, -0] } },
    { a: [{ b: Infinity }, { b: 0 }, { b: -0 }] },
    { a: { $number: "-0" } },
    { a: { $number: -0 } },
    // NULL_UNDEFINED: undefined members and elements.
    { a: undefined },
    { a: [undefined, 1] },
    { a: [{ b: undefined }, { b: 1 }] },
    { a: { b: undefined } },
    // PATH_INDEX, ELEM_MATCH, LIKE_ESCAPE.
    { a: [[1, 2], [3]] },
    { a: [{ b: [{ c: 1 }, { c: 2 }] }, { b: 5 }] },
    { a: [{ b: 5, c: 1 }, { b: 15, c: 2 }] },
    { a: [{ b: 5 }, { b: 25 }] },
    { a: "50%" },
    { a: "a\\b" },
    { a: ["50%", "x_y"] },
  ];

  // I3: operands with -0, NaN and the infinities (JSON syntax cannot write them directly).
  const specialFilters: Filter[] = ["a", "a.b"].flatMap((f) => {
    const p = f.split(".");
    return [
      ...[0, -0, NaN, Infinity, -Infinity, 5].map((v) => condition(p, "eq", v)),
      condition(p, "ne", 0),
      condition(p, "ne", NaN),
      condition(p, "in", [0, NaN]),
      condition(p, "nin", [Infinity, null]),
      ...[[0, -0], [1, 0], [-0], [1, -0], [NaN, 1], [Infinity, -Infinity, 5], [[-0], [1, Infinity]]].map((v) => condition(p, "eq", v)),
      condition(p, "eq", { b: 0 }),
      condition(p, "eq", { b: -0 }),
      condition(p, "eq", { b: [1, 0] }),
      condition(p, "eq", { $number: "-0" }),
      condition(p, "eq", { $number: 0 }),
      ...(["gt", "gte", "lt", "lte"] as const).flatMap((op) => [0, -0, 5, -5, 1e-300, Infinity, -Infinity].map((v) => condition(p, op, v))),
      condition(p, "all", [0]),
      condition(p, "all", [-0, 1]),
      condition(p, "all", [NaN, 1]),
      condition(p, "all", [-Infinity]),
      condition(p, "all", [[-0]]),
      not(condition(p, "gt", 0)),
    ];
  });

  const extraFilters: Record<string, JsonValue>[] = [
    { a: null },
    { a: { "@ne": null } },
    { "a.b": null },
    { "a.b": { "@ne": null } },
    { "a.b": { "@exists": true } },
    { "a.b": { "@exists": false } },
    { "a.b.c": null },
    { a: 1 },
    { a: [1] },
    { a: { "@eq": { x: 1, y: 2 } } },
    { a: { "@eq": { $b: 1, "$$c": 2 } } },
    { "a.b": 1 },
    { "a.b": [1, 2] },
    { "a.b": 9 },
    { "a.b.c.d": "y" },
    { "a.b.c.d": ["y", "z"] },
    { a: { "@in": [null, 2] } },
    { a: { "@nin": [1, "1"] } },
    { a: { "@gt": 0 } },
    { a: { "@lte": 1 } },
    { a: { "@gte": "￿" } },
    { a: { "@gt": "￿" } },
    { a: { "@lt": "f" } },
    { a: { "@gt": "" } },
    { a: { "@like": "a\\_%" } },
    { a: { "@like": "a_c%" } },
    { a: { "@like": "_" } },
    { a: { "@like": "%" } },
    { a: { "@like": "x%" } },
    { a: { "@all": [1, 2] } },
    { a: { "@all": [null] } },
    { a: { "@all": [[1]] } },
    { a: { "@size": 0 } },
    { a: { "@size": 3 } },
    { "a.b": { "@size": 2 } },
    { "1.0": "k" },
    { "a.0": "k" },
    { '"a.b"': 1 },
    { "a.b": { "@gt": 1 }, a: { "@exists": true } },
    { "@or": [{ a: null }, { "a.b": 1 }] },
    { "@nor": [{ a: 1 }, { "a.b": { "@exists": true } }] },
    { "@not": { a: { "@gte": 1 } } },
    {},
    // PATH_INDEX
    { "a[0]": 1 },
    { "a[0]": null },
    { "a[1]": { "@exists": false } },
    { "a[1]": { "@exists": true } },
    { "a[0].b": 5 },
    { "a[0].b": null },
    { "a[0].b[1].c": 2 },
    { "a[0][1]": 2 },
    { "a[0]": [1, 2] },
    { "a.b[0]": { "@gt": 0 } },
    { "a[0]": { "@ne": 1 } },
    // ELEM_MATCH
    { a: { "@elemMatch": { b: { "@gt": 10, "@lt": 20 } } } },
    { a: { "@elemMatch": { "@gte": 1, "@lt": 2 } } },
    { a: { "@elemMatch": { "@eq": null } } },
    { a: { "@elemMatch": { b: null } } },
    { a: { "@elemMatch": { "@or": [{ b: 5 }, { c: 2 }], b: { "@exists": true } } } },
    { a: { "@elemMatch": { b: { "@exists": false } } } },
    { a: { "@elemMatch": { "@not": { "@eq": 1 } } } },
    { a: { "@elemMatch": { "b.c": 2 } } },
    { a: { "@elemMatch": { b: { "@elemMatch": { c: 1 } } } } },
    { a: { "@elemMatch": {} } },
    { "a.b": { "@elemMatch": { c: { "@gte": 2 } } } },
    { "@not": { a: { "@elemMatch": { "@eq": 1 } } } },
    // LIKE_ESCAPE
    { a: { "@like": "50\\%" } },
    { a: { "@like": "%\\%" } },
    { a: { "@like": "x\\_y" } },
    { a: { "@like": "a\\\\b" } },
    // REGEX_DIALECT: patterns that mean the same in ECMAScript and POSIX ARE
    { a: { "@regex": "^a" } },
    { a: { "@regex": "c$" } },
    { a: { "@regex": "[xy]" } },
    { a: { "@regex": "^5+0" } },
  ];

  test("cross product: every translatable filter on every plain document", async () => {
    const docs = [...vectors.cases.filter((c) => c.error === undefined).map((c) => fromDescription((c.input as { doc: unknown }).doc)), ...extraDocs].filter(isPlainJson);
    const filters: Filter[] = [];
    for (const c of vectors.cases) {
      if (c.error !== undefined || c.op !== "evaluate") continue;
      filters.push(parseJsonFilter((c.input as { filter: string | Record<string, JsonValue> }).filter));
    }
    // JSON_EMPTY_LISTS: empty lists are model-only (the JSON syntax rejects them).
    const emptyLists = [condition(["a", "b"], "in", []), condition(["a", "b"], "nin", [])];
    filters.push(...extraFilters.map((f) => parseJsonFilter(f)), ...specialFilters, ...emptyLists);
    await db.exec("CREATE TEMP TABLE x (id int PRIMARY KEY, body jsonb)");
    for (const [i, doc] of docs.entries()) await db.query("INSERT INTO x (id, body) VALUES ($1, $2::jsonb)", [i, tree(doc)]);
    // Alias, custom document column and a placeholder offset, as a caller embedding the clause would use.
    const options: PostgresOptions = { documentColumn: "body", tableAlias: "r", firstParam: 1 };
    const failures: string[] = [];
    let checks = 0;
    for (const filter of filters) {
      let rows: Map<number, unknown>;
      try {
        rows = await run("x", filter, options, '"r"');
      } catch (error) {
        if (error instanceof UnQueryError) continue;
        throw error;
      }
      for (const [i, doc] of docs.entries()) {
        checks++;
        const m = rows.get(i); // a NULL would differ from the evaluator's boolean
        const expected = evaluate(filter, doc);
        if (m !== expected) failures.push(`${tree(filter)} on ${tree(doc)}: PostgreSQL ${String(m)}, evaluator ${expected}`);
      }
    }
    console.log(`cross product on ${label}: ${filters.length} filters x ${docs.length} documents, ${checks} checks`);
    assert.deepEqual(failures.slice(0, 20), []);
  });

  test("a json column holds the value of its field", async () => {
    await db.exec("CREATE TEMP TABLE j (id int PRIMARY KEY, data jsonb)");
    const values: unknown[] = [null, 1, [1, 2], { b: 1 }, [{ b: 1 }, { b: [2] }], "s"];
    // Row 0 is SQL NULL: the field is absent (MISSING).
    await db.query("INSERT INTO j (id, data) VALUES (0, NULL)");
    for (const [i, v] of values.entries()) await db.query("INSERT INTO j (id, data) VALUES ($1, $2::jsonb)", [i + 1, tree(v)]);
    const docs = [{}, ...values.map((v) => ({ f: v }))];
    const options: PostgresOptions = { documentColumn: null, fields: { f: { column: "data", type: "json" } } };
    const failures: string[] = [];
    for (const json of [{ f: null }, { f: { "@exists": true } }, { f: 1 }, { f: [1, 2] }, { "f.b": 1 }, { "f.b": 2 }, { "f.b": null }, { f: { "@size": 2 } }, { f: { "@gt": 0 } }, { "f[0]": 1 }, { "f[1].b": 2 }, { "f[1].b[0]": 2 }, { f: { "@elemMatch": { b: 1 } } }, { f: { "@elemMatch": { "@gt": 1 } } }] as Record<string, JsonValue>[]) {
      const filter = parseJsonFilter(json);
      const rows = await run("j", filter, options);
      for (const [i, doc] of docs.entries()) {
        if (rows.get(i) !== evaluate(filter, doc)) failures.push(`${JSON.stringify(json)} row ${i}: ${String(rows.get(i))}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  test("operand ECSON trees and key parameters survive the driver", async () => {
    // A plain key starting with "$" is stored escaped and matched by the escaped operand.
    await db.exec("CREATE TEMP TABLE k (id int PRIMARY KEY, doc jsonb)");
    await db.query("INSERT INTO k VALUES (1, $1::jsonb)", [tree({ "x'); DROP TABLE k; --": { $ref: "y" } })]);
    const r = await run("k", condition(["x'); DROP TABLE k; --"], "eq", { $ref: "y" }));
    assert.equal(r.get(1), true);
    assert.equal((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM k")).rows[0]?.n, 1);
  });

  test("jsonb equality is numeric and ignores key order (D12), also for text written by other tools", async () => {
    await db.exec("CREATE TEMP TABLE w (id int PRIMARY KEY, doc jsonb)");
    await db.query(`INSERT INTO w VALUES (1, '{"a": 1.0, "o": {"y": 2, "x": 1.00}, "s": "\\u00e9"}'::jsonb)`);
    for (const [json, expected] of [
      [{ a: 1 }, true],
      [{ a: { "@gte": 1 } }, true],
      [{ a: { "@lt": 1 } }, false],
      [{ o: { "@eq": { x: 1, y: 2 } } }, true],
      [{ o: { "@eq": { x: 1 } } }, false],
      [{ s: "é" }, true],
    ] as [Record<string, JsonValue>, boolean][]) {
      assert.equal((await run("w", parseJsonFilter(json))).get(1), expected, JSON.stringify(json));
    }
  });

  // ---- mapped columns (D26): real execution of the column shapes ----

  const columnOptions: PostgresOptions = {
    documentColumn: null,
    fields: {
      s: { column: "s", type: "string" },
      n: { column: "n", type: "number" },
      b: { column: "b", type: "boolean" },
      d: { column: "d", type: "date" },
      bi: { column: "bi", type: "bigint" },
      pd: { column: "pd", type: "plaindate" },
      sa: { column: "sa", type: "string", array: true },
      na: { column: "na", type: "number", array: true },
      dec: { column: "dec", type: "decimal" },
      ins: { column: "ins", type: "instant" },
      pdt: { column: "pdt", type: "plaindatetime" },
      pt: { column: "pt", type: "plaintime" },
    },
  };

  interface ColumnRow {
    s: string | null;
    n: number | null;
    b: boolean | null;
    d: string | null;
    bi: bigint | null;
    pd: string | null;
    sa: (string | null)[] | null;
    na: (number | null)[] | null;
    dec?: string;
    ins?: string;
    pdt?: string;
    pt?: string;
  }

  const columnRows: ColumnRow[] = [
    { s: "ana", n: 1, b: true, d: "2024-01-01T00:00:00.000Z", bi: 10n, pd: "2024-01-01", sa: ["a", "b"], na: [1, 2], dec: "1.5", ins: "2024-01-01T00:00:00Z", pdt: "2024-01-01T10:00:00", pt: "10:00:00" },
    { s: "Bia", n: 2.5, b: false, d: "2024-06-01T12:00:00.500Z", bi: 9007199254740993n, pd: "2023-12-31", sa: ["b", null], na: [], dec: "-0.25", ins: "2024-01-01T00:00:00.000001Z", pdt: "2024-01-01T10:00:00.5", pt: "23:59:59.999999" },
    { s: null, n: null, b: null, d: null, bi: null, pd: null, sa: null, na: null },
    { s: "", n: -3, b: null, d: "1999-12-31T23:59:59.999Z", bi: -1n, pd: null, sa: [], na: [null] },
    { s: "\u{1F600}", n: 0, b: true, d: "2024-01-01T00:00:00.000Z", bi: 0n, pd: "2024-01-01", sa: ["é", "\u{1F600}", "a_c"], na: [2, 1] },
    { s: "a_c", n: 1e-7, b: false, d: null, bi: 10n, pd: "0001-01-01", sa: [null], na: [1, 2, 3] },
    // I2: NaN sorts above every number in PostgreSQL but is never in a range for the evaluator.
    { s: "nan", n: NaN, b: null, d: null, bi: null, pd: null, sa: null, na: [NaN, 1] },
    { s: "inf", n: Infinity, b: null, d: null, bi: null, pd: null, sa: null, na: [Infinity, -Infinity, -0] },
    { s: "-inf", n: -Infinity, b: null, d: null, bi: null, pd: null, sa: null, na: [NaN] },
    { s: "-0", n: -0, b: null, d: null, bi: null, pd: null, sa: null, na: [-0, null] },
  ];

  // The evaluator's view of a row: SQL NULL is null (a column always exists), dates are Date and
  // Temporal values are opaque, as ECSON decodes them.
  function hostRow(r: ColumnRow): Record<string, unknown> {
    return {
      ...r,
      d: r.d === null ? null : new Date(r.d),
      pd: r.pd === null ? null : new OpaqueTemporal("PlainDate", r.pd),
      dec: r.dec === undefined ? null : new UnknownTag("$numberDecimal", r.dec),
      ins: r.ins === undefined ? null : new OpaqueTemporal("Instant", r.ins),
      pdt: r.pdt === undefined ? null : new OpaqueTemporal("PlainDateTime", r.pdt),
      pt: r.pt === undefined ? null : new OpaqueTemporal("PlainTime", r.pt),
    };
  }

  const D = (iso: string) => new Date(iso);
  const PD = (text: string) => new OpaqueTemporal("PlainDate", text);

  const columnFilters: Filter[] = [
    ...(["s", "n", "b", "d", "bi", "pd", "sa", "na", "dec", "ins", "pdt", "pt"] as const).flatMap((f) => [
      condition([f], "eq", null),
      condition([f], "ne", null),
      condition([f], "exists", true),
      condition([f], "exists", false),
    ]),
    condition(["s"], "eq", "ana"),
    condition(["s"], "eq", "ANA"),
    condition(["s"], "eq", ""),
    condition(["s"], "eq", 1),
    condition(["s"], "ne", "ana"),
    condition(["s"], "in", ["ana", null]),
    condition(["s"], "nin", ["ana", "Bia"]),
    condition(["s"], "gt", "Z"),
    condition(["s"], "gte", "￿"),
    condition(["s"], "lt", "b"),
    condition(["s"], "lte", ""),
    condition(["s"], "like", "a%"),
    condition(["s"], "like", "_"),
    condition(["s"], "like", "a\\_c"),
    condition(["s"], "like", "a_c"),
    condition(["s"], "like", "%"),
    condition(["s"], "all", ["ana"]),
    condition(["s"], "size", 0),
    condition(["n"], "eq", 1),
    condition(["n"], "eq", 1e-7),
    condition(["n"], "eq", "1"),
    condition(["n"], "ne", 1),
    condition(["n"], "gt", 0),
    condition(["n"], "gte", 0),
    condition(["n"], "lt", 1),
    condition(["n"], "lte", -3),
    condition(["n"], "in", [1, 2.5, null]),
    condition(["n"], "nin", [0, -3]),
    condition(["n"], "like", "1%"),
    condition(["n"], "eq", NaN),
    condition(["n"], "eq", Infinity),
    condition(["n"], "eq", -Infinity),
    condition(["n"], "eq", 0),
    condition(["n"], "eq", -0),
    condition(["n"], "ne", NaN),
    condition(["n"], "gt", -Infinity),
    condition(["n"], "gte", -Infinity),
    condition(["n"], "lt", Infinity),
    condition(["n"], "lte", Infinity),
    condition(["n"], "gte", Infinity),
    condition(["n"], "lte", 0),
    condition(["n"], "gt", -0),
    condition(["n"], "in", [NaN, 1]),
    condition(["n"], "nin", [NaN, Infinity]),
    condition(["b"], "eq", true),
    condition(["b"], "eq", false),
    condition(["b"], "ne", true),
    condition(["b"], "eq", 1),
    condition(["d"], "eq", D("2024-01-01T00:00:00Z")),
    condition(["d"], "ne", D("2024-01-01T00:00:00Z")),
    condition(["d"], "gt", D("2024-01-01T00:00:00Z")),
    condition(["d"], "lte", D("2024-06-01T12:00:00.500Z")),
    condition(["d"], "lt", D("2000-01-01T00:00:00Z")),
    condition(["d"], "eq", "2024-01-01T00:00:00.000Z"),
    condition(["bi"], "eq", 10n),
    condition(["bi"], "eq", 9007199254740993n),
    condition(["bi"], "eq", 9007199254740992n),
    condition(["bi"], "eq", 10),
    condition(["bi"], "gt", 9007199254740992n),
    condition(["bi"], "lt", 0n),
    condition(["pd"], "eq", PD("2024-01-01")),
    condition(["pd"], "gte", PD("2024-01-01")),
    condition(["pd"], "lt", PD("2000-01-01")),
    // EQUALITY_DECIMAL: by value, in equality and in ranges.
    condition(["dec"], "eq", new UnknownTag("$numberDecimal", "1.5")),
    condition(["dec"], "eq", new UnknownTag("$numberDecimal", "1.500")),
    condition(["dec"], "eq", new UnknownTag("$numberDecimal", "-0.25")),
    condition(["dec"], "gt", new UnknownTag("$numberDecimal", "0")),
    condition(["dec"], "lte", new UnknownTag("$numberDecimal", "-2.5E-1")),
    condition(["dec"], "lt", new UnknownTag("$numberDecimal", "Infinity")),
    condition(["dec"], "gte", new UnknownTag("$numberDecimal", "-inf")),
    // PATH_INDEX on array columns (1-based in PostgreSQL; past the end is missing).
    condition(["sa", 0], "eq", "a"),
    condition(["sa", 1], "eq", null),
    condition(["sa", 1], "exists", true),
    condition(["sa", 1], "exists", false),
    condition(["sa", 1], "ne", "b"),
    condition(["na", 0], "gt", 1),
    condition(["na", 2], "in", [3, null]),
    condition(["s", 0], "eq", "ana"),
    // ELEM_MATCH on array columns.
    condition(["na"], "elemMatch", and([elementCondition([], "gt", 1), elementCondition([], "lt", 3)])),
    condition(["sa"], "elemMatch", elementCondition([], "eq", null)),
    condition(["sa"], "elemMatch", not(elementCondition([], "like", "a%"))),
    condition(["sa"], "elemMatch", elementCondition(["x"], "eq", null)),
    condition(["sa"], "elemMatch", elementCondition(["x"], "eq", 1)),
    condition(["s"], "elemMatch", elementCondition([], "eq", "ana")),
    // LIKE_ESCAPE, REGEX_DIALECT
    condition(["s"], "like", "a\\_c"),
    condition(["sa"], "like", "a\\_%"),
    condition(["s"], "regex", "^a"),
    condition(["s"], "regex", /^b/i),
    condition(["sa"], "regex", "c$"),
    condition(["n"], "regex", "1"),
    condition(["dec"], "eq", 1.5),
    condition(["ins"], "eq", new OpaqueTemporal("Instant", "2024-01-01T00:00:00Z")),
    condition(["ins"], "gt", new OpaqueTemporal("Instant", "2024-01-01T00:00:00Z")),
    condition(["ins"], "eq", D("2024-01-01T00:00:00Z")),
    condition(["pdt"], "gte", new OpaqueTemporal("PlainDateTime", "2024-01-01T10:00:00.25")),
    condition(["pdt"], "eq", new OpaqueTemporal("PlainDateTime", "2024-01-01T10:00:00.5")),
    condition(["pt"], "lt", new OpaqueTemporal("PlainTime", "12:00:00")),
    condition(["pt"], "eq", new OpaqueTemporal("PlainTime", "23:59:59.999999")),
    condition(["sa"], "eq", "b"),
    condition(["sa"], "eq", ["a", "b"]),
    condition(["sa"], "eq", ["b", "a"]),
    condition(["sa"], "eq", []),
    condition(["sa"], "eq", ["b", null]),
    condition(["sa"], "ne", "b"),
    condition(["sa"], "in", ["a", "é"]),
    condition(["sa"], "nin", ["a", null]),
    condition(["sa"], "gt", "b"),
    condition(["sa"], "lte", "a"),
    condition(["sa"], "like", "a%"),
    condition(["sa"], "like", "_"),
    condition(["sa"], "all", ["a", "b"]),
    condition(["sa"], "all", [null]),
    condition(["sa"], "all", ["b", 1]),
    condition(["sa"], "size", 0),
    condition(["sa"], "size", 2),
    condition(["sa"], "eq", 1),
    condition(["na"], "eq", 1),
    condition(["na"], "eq", [1, 2]),
    condition(["na"], "eq", [2, 1]),
    condition(["na"], "eq", [null]),
    condition(["na"], "gt", 2),
    condition(["na"], "lt", 1),
    condition(["na"], "all", [1, 2]),
    condition(["na"], "size", 3),
    condition(["na"], "in", [3, null]),
    condition(["na"], "eq", NaN),
    condition(["na"], "eq", 0),
    condition(["na"], "eq", [NaN, 1]),
    condition(["na"], "gt", 1),
    condition(["na"], "gte", 1),
    condition(["na"], "lte", Infinity),
    condition(["na"], "gt", -Infinity),
    condition(["na"], "lt", 0),
    condition(["na"], "all", [NaN]),
    condition(["na"], "nin", [NaN]),
    and([condition(["s"], "eq", "ana"), condition(["n"], "eq", 1)]),
    or([condition(["s"], "eq", null), condition(["n"], "gt", 1)]),
    nor([condition(["b"], "eq", true), condition(["b"], "eq", null)]),
    not(condition(["sa"], "eq", "b")),
    and([]),
    or([]),
  ];

  test("mapped columns: every predicate shape returns the evaluator's boolean", async () => {
    await db.exec(
      "CREATE TEMP TABLE cols (id int PRIMARY KEY, s text, n double precision, b boolean, d timestamptz, bi bigint, pd date, sa text[], na double precision[], dec numeric, ins timestamptz, pdt timestamp, pt time)",
    );
    for (const [i, r] of columnRows.entries()) {
      await db.query("INSERT INTO cols VALUES ($1, $2, $3, $4, $5::timestamptz, $6::bigint, $7::date, $8::text[], $9::double precision[], $10::numeric, $11::timestamptz, $12::timestamp, $13::time)", [
        i,
        r.s,
        r.n,
        r.b,
        r.d,
        r.bi === null ? null : String(r.bi),
        r.pd,
        r.sa,
        r.na,
        r.dec ?? null,
        r.ins ?? null,
        r.pdt ?? null,
        r.pt ?? null,
      ]);
    }
    const failures: string[] = [];
    for (const filter of columnFilters) {
      const rows = await run("cols", filter, columnOptions);
      for (const [i, r] of columnRows.entries()) {
        const m = rows.get(i);
        const expected = evaluate(filter, hostRow(r));
        if (m !== expected) failures.push(`${toPostgresWhere(filter, columnOptions).text} row ${i}: PostgreSQL ${String(m)}, evaluator ${expected}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  test("mapped columns with a table alias and a placeholder offset", async () => {
    const options: PostgresOptions = { ...columnOptions, tableAlias: "c" };
    const filter = and([condition(["s"], "like", "%a%"), condition(["na"], "all", [1])]);
    const { text, params } = toPostgresWhere(filter, { ...options, firstParam: 2 });
    const result = await db.query<Row>(`SELECT id, (${text}) AS m FROM cols AS c WHERE id >= $1 ORDER BY id`, [0, ...params]);
    assert.deepEqual(
      result.rows.map((r) => r.m),
      columnRows.map((r) => evaluate(filter, hostRow(r))),
    );
  });

}
