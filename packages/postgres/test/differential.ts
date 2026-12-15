// Differential tests shared by the PGlite run (pglite.test.ts) and the optional real-server run
// (integration.test.ts): the translator's SQL runs on a real PostgreSQL and must agree with the in-memory
// evaluator (the oracle, D13) on every row, and never yield NULL. Documents live in json columns, one per
// top-level field (D55: the document column of 0.1 is gone), stored under the caller's invariant: plain JSON,
// no -0, NaN or infinities, member names starting with "$" escaped (a document outside it is skipped).
// Typed columns are covered by exact-types.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { condition, elementCondition, evaluate, nor, not, or, and, parseJsonFilter, toModelJson, typeOf, UnQueryError } from "@unquery/core";
import type { Filter, JsonValue, Path } from "@unquery/core";
import { fromDescription } from "../../../conformance/runner/describe.ts";
import { repoRoot, type VectorFile } from "../../../conformance/runner/vectors.ts";
import { toPostgresWhere } from "../src/index.ts";
import type { FieldMapping, PostgresOptions } from "../src/index.ts";

/** What the differential tests need from a database: a single connection (temporary tables). */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

// The stored form of a document under the storage invariant (D55), or undefined when it has none: plain JSON,
// `undefined` members left out and `undefined` elements null (NULL_UNDEFINED, NULL_UNDEFINED_ELEMENT), names
// starting with "$" escaped with one more "$".
export function storedForm(value: unknown): JsonValue | undefined {
  switch (typeOf(value)) {
    case "null":
    case "boolean":
      return value as JsonValue;
    case "string":
      return (value as string).includes("\u0000") || !(value as string).isWellFormed() ? undefined : (value as string);
    case "number":
      return Number.isFinite(value) && !Object.is(value, -0) ? (value as number) : undefined;
    case "array": {
      const items = (value as unknown[]).map((v) => (v === undefined ? null : storedForm(v)));
      return items.includes(undefined) ? undefined : (items as JsonValue[]);
    }
    case "object": {
      const out: Record<string, JsonValue> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === undefined) continue;
        const form = storedForm(v);
        if (form === undefined || k.includes("\u0000") || !k.isWellFormed()) return undefined;
        Object.defineProperty(out, k.startsWith("$") ? `$${k}` : k, { value: form, enumerable: true, writable: true, configurable: true });
      }
      return out;
    }
    default:
      return undefined;
  }
}

// A document the fields can hold: an object (a document root that is an array would be walked element by
// element by the evaluator, PATH_ARRAYS; mapped columns describe the members of one object) with a stored form.
const storable = (doc: unknown): boolean => typeOf(doc) === "object" && storedForm(doc) !== undefined;

// Top-level field names a filter's conditions reach (elemMatch operands are relative to the element).
function topNames(filter: Filter, into: Set<string>): Set<string> {
  if (filter.type === "condition") {
    const first = (filter.path as Path)[0];
    if (typeof first === "string") into.add(first);
  } else if (filter.type === "not") topNames(filter.filter, into);
  else for (const f of filter.filters) topNames(f, into);
  return into;
}

export function registerDifferentialTests(db: Db, label: string): void {
  interface Row {
    id: number;
    m: unknown;
  }

  /**
   * Runs `filter` over the documents of `table` (columns id, doc), each top-level field of the filter mapped to a
   * json column `doc -> name` of a derived table, with nullAs "missing" (an absent key is SQL NULL). Returns `m`
   * per row id.
   */
  async function run(table: string, filter: Filter, extra: PostgresOptions = {}): Promise<Map<number, unknown>> {
    const names = [...topNames(filter, new Set())];
    const fields: Record<string, FieldMapping> = {};
    const columns = names.map((name, i) => {
      fields[JSON.stringify(name)] = { column: `f${i}`, type: "json", nullAs: "missing" };
      return `doc -> $${i + 1}::text AS "f${i}"`;
    });
    const { text, params } = toPostgresWhere(filter, { fields, ...extra, firstParam: names.length + 1 });
    const alias = extra.tableAlias ?? "r";
    const sql = `SELECT id, (${text}) AS m FROM (SELECT ${["id", ...columns].join(", ")} FROM ${table}) AS "${alias.replaceAll('"', '""')}" ORDER BY id`;
    const result = await db.query<Row>(sql, [...names, ...params]);
    return new Map(result.rows.map((r) => [r.id, r.m]));
  }

  const tree = (value: unknown): string => JSON.stringify(storedForm(value));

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
    if (!storable(doc)) {
      skipped.doc!.push(c.name);
      continue;
    }
    try {
      toPostgresWhere(filter, { unmapped: "missing", fields: Object.fromEntries([...topNames(filter, new Set())].map((n) => [JSON.stringify(n), { column: "x", type: "json" }])) });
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

  test("cross product: every translatable filter on every stored document", async () => {
    const docs = [...vectors.cases.filter((c) => c.error === undefined).map((c) => fromDescription((c.input as { doc: unknown }).doc)), ...extraDocs].filter(
      storable,
    );
    const filters: Filter[] = [];
    for (const c of vectors.cases) {
      if (c.error !== undefined || c.op !== "evaluate") continue;
      filters.push(parseJsonFilter((c.input as { filter: string | Record<string, JsonValue> }).filter));
    }
    // JSON_EMPTY_LISTS: empty lists are model-only (the JSON syntax rejects them).
    const emptyLists = [condition(["a", "b"], "in", []), condition(["a", "b"], "nin", [])];
    filters.push(...extraFilters.map((f) => parseJsonFilter(f)), ...specialFilters, ...emptyLists);
    await db.exec("CREATE TEMP TABLE x (id int PRIMARY KEY, doc jsonb)");
    for (const [i, doc] of docs.entries()) await db.query("INSERT INTO x (id, doc) VALUES ($1, $2::jsonb)", [i, tree(doc)]);
    // An alias, as a caller embedding the clause would use.
    const options: PostgresOptions = { tableAlias: "r" };
    const failures: string[] = [];
    let checks = 0;
    let refused = 0;
    for (const filter of filters) {
      let rows: Map<number, unknown>;
      try {
        rows = await run("x", filter, options);
      } catch (error) {
        if (!(error instanceof UnQueryError)) throw error;
        refused++;
        continue;
      }
      for (const [i, doc] of docs.entries()) {
        checks++;
        const m = rows.get(i); // a NULL would differ from the evaluator's boolean
        const expected = evaluate(filter, doc);
        if (m !== expected) failures.push(`${JSON.stringify(filter)} on ${tree(doc)}: PostgreSQL ${String(m)}, evaluator ${expected}`);
      }
    }
    console.log(`cross product on ${label}: ${filters.length} filters (${refused} refused) x ${docs.length} documents, ${checks} checks`);
    assert.deepEqual(failures.slice(0, 20), []);
  });

  // ---- COLLATION_NAMED (D62): a corpus of strings the named collations tell apart or equate, in a text column and
  // in a json column, every filter compared with the evaluator.
  test("named collations select the rows the evaluator selects, in text and json columns", async () => {
    const corpus = [
      "Ana", "ana", "ANA", "Ana ", " Ana", "Aná", "aná", "ANÁ", "Äna", "ana\u0301", "A\u0308na", "Straße", "STRASSE", "strasse",
      "\u1E9Erasse", "İstanbul", "istanbul", "Istanbul", "ıstanbul", "i\u0307stanbul", "ﬁle", "FILE", "file", "Ωmega", "\u2126mega", "ωmega",
      "Σ", "ς", "σ", "ϑ", "θ", "K", "\u212A", "k", "Ängström", "angstrom", "ÅNGSTRÖM", "ø", "o", "ł", "l", "ắ", "a", "\uAB70", "\u13A0",
      "Coração", "coracao", "CORAÇÃO", "50%", "50_", "a\\b", "", "z", "Zé", "ágata", "ágata ", "\u{10000}", "\u{1F600}", "한", "한글",
    ];
    await db.exec("CREATE TEMP TABLE coll (id int PRIMARY KEY, s text, doc jsonb)");
    for (const [i, s] of corpus.entries()) await db.query("INSERT INTO coll (id, s, doc) VALUES ($1, $2, $3::jsonb)", [i, s, JSON.stringify({ s })]);
    const operands = ["ana", "Ana ", "aná", "ANÁ", "strasse", "ẞrasse", "istanbul", "İstanbul", "file", "ωmega", "σ", "k", "angstrom", "o", "a", "\u13A0", "coracao", "50%", "zé", "", "Z"];
    const ops = ["eq", "ne", "gt", "gte", "lt", "lte"] as const;
    const patterns = ["ana%", "%NA", "_na", "stra_e", "stra__e", "%ÇÃO", "50\\%", "%", "_", "a\\\\b", "I%"];
    const filters: Filter[] = [];
    for (const collation of ["exact", "case-insensitive", "case-accent-insensitive"]) {
      for (const v of operands) for (const op of ops) filters.push(condition(["s"], op, v, undefined, collation));
      for (const v of patterns) filters.push(condition(["s"], "like", v, undefined, collation));
      filters.push(condition(["s"], "in", ["ana", "ÁNA", "zé"], undefined, collation));
      filters.push(condition(["s"], "nin", ["ana", "ÁNA", "zé"], undefined, collation));
    }
    const docs = corpus.map((s) => ({ s }));
    const failures: string[] = [];
    let ran = 0;
    for (const filter of filters) {
      const expected = new Map(docs.map((doc, i) => [i, evaluate(filter, doc)]));
      const column = toPostgresWhere(filter, { fields: { s: { column: "s", type: "string", nullAs: "missing" } } });
      const columnRows = await db.query<{ id: number; m: boolean }>(`SELECT id, (${column.text}) AS m FROM coll ORDER BY id`, column.params);
      const json = await run("coll", filter);
      for (const [i, want] of expected) {
        const got = columnRows.rows[i]?.m;
        if (got !== want) failures.push(`${JSON.stringify(toModelJson(filter))} on ${JSON.stringify(corpus[i])}: text column ${String(got)}, evaluator ${String(want)}`);
        if (json.get(i) !== want) failures.push(`${JSON.stringify(toModelJson(filter))} on ${JSON.stringify(corpus[i])}: json column ${String(json.get(i))}, evaluator ${String(want)}`);
      }
      ran++;
    }
    console.log(`collations on ${label}: ${ran} filters over ${corpus.length} strings`);
    assert.deepEqual(failures.slice(0, 20), []);
    assert.equal(failures.length, 0);
  });

  test("a json column holds the value of its field; nullAs says what SQL NULL is", async () => {
    await db.exec("CREATE TEMP TABLE j (id int PRIMARY KEY, data jsonb)");
    const values: unknown[] = [null, 1, [1, 2], { b: 1 }, [{ b: 1 }, { b: [2] }], "s"];
    // Row 0 is SQL NULL.
    await db.query("INSERT INTO j (id, data) VALUES (0, NULL)");
    for (const [i, v] of values.entries()) await db.query("INSERT INTO j (id, data) VALUES ($1, $2::jsonb)", [i + 1, tree(v)]);
    const failures: string[] = [];
    for (const nullAs of ["missing", "null"] as const) {
      const docs = [nullAs === "missing" ? {} : { f: null }, ...values.map((v) => ({ f: v }))];
      const options: PostgresOptions = { fields: { f: { column: "data", type: "json", nullAs } } };
      for (const json of [{ f: null }, { f: { "@exists": true } }, { f: { "@exists": false } }, { f: 1 }, { f: [1, 2] }, { "f.b": 1 }, { "f.b": 2 }, { "f.b": null }, { f: { "@size": 2 } }, { f: { "@gt": 0 } }, { "f[0]": 1 }, { "f[1].b": 2 }, { "f[1].b[0]": 2 }, { f: { "@elemMatch": { b: 1 } } }, { f: { "@elemMatch": { "@gt": 1 } } }] as Record<string, JsonValue>[]) {
        const filter = parseJsonFilter(json);
        const { text, params } = toPostgresWhere(filter, options);
        const rows = new Map((await db.query<Row>(`SELECT id, (${text}) AS m FROM j ORDER BY id`, params)).rows.map((r) => [r.id, r.m]));
        for (const [i, doc] of docs.entries()) {
          if (rows.get(i) !== evaluate(filter, doc)) failures.push(`${nullAs} ${JSON.stringify(json)} row ${i}: ${String(rows.get(i))}`);
        }
      }
    }
    assert.deepEqual(failures, []);
  });

  test("operands and key parameters survive the driver", async () => {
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
}
