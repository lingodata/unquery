// D53: exactness by construction against a real MongoDB. Documents mix the BSON numeric types (int, double,
// long, decimal), strings and stored regular expressions in scalars, arrays, nested arrays, documents and
// DBRefs; every filter must select exactly what the evaluator selects, with no prior read of the data.
// Skipped unless UNQUERY_MONGODB_URL is set (as integration.test.ts); UNQUERY_MONGODB_REQUIRED=1 fails instead.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bson, Decimal128 } from "@ecson/bson";
import { createCodec, decode, Rel, type JsonValue } from "@ecson/core";
import { and, condition, elementCondition, evaluate, not, or, UnQueryError } from "@unquery/core";
import type { Filter, Operator } from "@unquery/core";
import { encodeValue, toMongoFilter, type Ejson, type MongoOptions, type NativeValue } from "@unquery/mongodb";

const SKIP_MESSAGE = "MongoDB not available (set UNQUERY_MONGODB_URL)";
const url = process.env.UNQUERY_MONGODB_URL;
const required = process.env.UNQUERY_MONGODB_REQUIRED === "1";
const ecson = createCodec({ types: [bson] });

// Stored BSON regular expressions (the model reads them as RegExp values, which like and regex never match),
// and references with several ids as `{ $rel }` documents, whose payload holds numbers (as the CRUD provider).
const nativeValue: NativeValue = (context): Ejson | undefined => {
  if (context.tag === "$regexp") {
    const value = context.value as RegExp;
    return { $regularExpression: { pattern: value.source, options: value.flags } };
  }
  if (context.tag === "$rel" && typeof context.payload === "object" && context.payload !== null && "ids" in context.payload) {
    const payload = context.payload as { collection: string; ids: JsonValue[] };
    return { $rel: { collection: payload.collection, ids: payload.ids.map((id) => context.encode(decode(id))) } };
  }
  return undefined;
};
const options: MongoOptions = { ecson, nativeValue };

async function loadDriver(): Promise<any | undefined> {
  if (url === undefined || url === "") return undefined;
  const specifier = "mongodb";
  try {
    return await import(specifier);
  } catch {
    return undefined;
  }
}

const driver = await loadDriver();
const D = (s: string) => new Decimal128(s);
const users = (id: unknown) => new Rel({ collection: "users", id: id as string });

// Values of every type MongoDB would compare with a number or a pattern.
const scalars: unknown[] = [5, 5n, D("5"), 5.5, D("5.5"), 7, 7n, D("7.0"), -1, 0, 2 ** 40, 2n ** 40n, "5", "x", "xy", null, true, /x/, new Date(5)];
const numbers: unknown[] = [5, 5n, D("5"), 5.5, 7, 7n, D("7"), -1, 0, 2 ** 40, 2n ** 40n];

const docs: Record<string, unknown>[] = [
  // Scalars and arrays mixing types: one condition must hold for one element, not for two.
  { n: 1, f: 5 },
  { n: 2, f: 5n },
  { n: 3, f: D("5") },
  { n: 4, f: [5, 7n] },
  { n: 5, f: [5n, 7] },
  { n: 6, f: [[5n]] },
  { n: 7, f: [D("5.0"), "x"] },
  { n: 8, f: /x/ },
  { n: 9, f: ["xy", /x/] },
  { n: 10, f: [] },
  { n: 11 },
  { n: 12, f: null },
  { n: 13, f: [[5], 5n] },
  { n: 14, f: [5, [7n, 5]] },
  { n: 15, f: [5.5, D("7"), 6n] },
  { n: 16, f: [-1, 2n ** 40n, D("0")] },
  { n: 17, f: [0n, 2 ** 40, D("-1"), D("5.5")] },
  // Paths through arrays of documents and nested documents.
  { n: 20, a: [{ b: 5 }, { b: 7n }] },
  { n: 21, a: [{ b: 5n }] },
  { n: 22, a: { b: [5, 7n] } },
  { n: 23, a: [{ b: [5n, 7] }, 5n, [{ b: 5n }]] },
  { n: 24, a: [{ b: D("5") }, { b: "5" }] },
  { n: 25, a: { b: { c: [5n, { d: 5 }] } } },
  { n: 26, a: [{ b: { c: 5 } }, { b: { c: [7n] } }] },
  { n: 27, a: [{ b: 5.5 }, { b: D("7") }, { b: -1n }, { b: { c: [D("5"), 0] } }] },
  { n: 28, a: { b: [{ c: [2 ** 40, 7] }, { c: D("-1") }, { c: 6n }] } },
  { n: 29, a: [{ b: [0, 2n ** 40n, -1, 7n] }, { b: { c: 5.5 } }] },
  // References: a DBRef's `$id` (D51) and `{ $rel }` payloads, alone and in arrays.
  { n: 30, r: users(5) },
  { n: 31, r: users(5n) },
  { n: 32, r: [users(5), users(7n)] },
  { n: 33, r: [users(5n)] },
  { n: 34, r: users(D("5")) },
  { n: 35, r: new Rel({ collection: "users", ids: [5, 7n] }) },
  { n: 36, r: [new Rel({ collection: "users", ids: [5n, 7n] })] },
  { n: 37, r: users("5") },
  // Whole arrays and objects holding numbers.
  { n: 40, w: [5, 7] },
  { n: 41, w: [5n, 7] },
  { n: 42, w: [[5, 7], [5n, 7n]] },
  { n: 43, w: { k: 5 } },
  { n: 44, w: [{ k: 5n }, { k: 5 }] },
  { n: 45, w: [D("5"), 7] },
  // Composite document `_id` (CRUD keys inside `_id`).
  { n: 50, _id: { a: 5, b: "x" } },
  { n: 51, _id: { a: 5n, b: "z" } }, // MongoDB's `_id` index compares numbers across types (CRUD D205)
  { n: 52, _id: { a: D("5"), b: "y" } },
];

const c = (path: string, op: Operator, operand: unknown): Filter => condition(path.split("."), op, operand, ecson);
const e = (op: Operator, operand: unknown): Filter => elementCondition([], op, operand, ecson);

const filters: Filter[] = [
  // eq, ne and ranges of each numeric type, on scalars and arrays (S104's examples).
  ...numbers.flatMap((v) => [c("f", "eq", v), c("f", "ne", v), c("a.b", "eq", v), c("a.b", "ne", v), c("a.b.c", "eq", v)]),
  ...([5, 5n, D("5"), 6, 6n, D("6")] as unknown[]).flatMap((v) => (["gt", "gte", "lt", "lte"] as Operator[]).flatMap((op) => [c("f", op, v), c("a.b", op, v), c("a.b.c", op, v)])),
  c("f", "in", [5, 7n]),
  c("f", "in", [5n, D("7"), "x", null]),
  c("f", "nin", [5, 7n]),
  c("f", "nin", [D("5")]),
  c("a.b", "in", [5n, 7]),
  c("a.b", "nin", [5n, "5"]),
  c("f", "all", [5, 7n]),
  c("f", "all", [5n]),
  c("f", "all", [5]),
  // like and regex match strings only, never a stored regular expression.
  c("f", "like", "x%"),
  c("f", "regex", /x/),
  c("f", "regex", /^x$/),
  not(c("f", "like", "x")),
  c("a.b", "like", "5"),
  // elemMatch, value and document forms.
  c("f", "elemMatch", e("eq", 5n)),
  c("f", "elemMatch", e("eq", 5)),
  c("f", "elemMatch", and([e("gte", 5), e("lt", 7)])),
  c("f", "elemMatch", and([e("gte", 5n), e("lt", 8n)])),
  c("f", "elemMatch", and([e("gte", 5), e("lt", 8n)])),
  c("f", "elemMatch", e("in", [5n, 7, D("5"), "x"])),
  c("f", "elemMatch", and([e("in", [5n, 7]), e("gt", 4)])),
  c("f", "elemMatch", e("like", "x%")),
  c("a", "elemMatch", c("b", "eq", 5n)),
  c("a", "elemMatch", c("b", "eq", 5)),
  c("a", "elemMatch", and([c("b", "gte", 5), c("b", "lte", 5)])),
  c("a", "elemMatch", c("b.c", "eq", 5)),
  not(c("a", "elemMatch", c("b", "eq", 5n))),
  // References.
  ...[users(5), users(5n), users(D("5")), users(7n), users("5")].flatMap((ref) => [c("r", "eq", ref), c("r", "ne", ref), c("r", "in", [ref, users("u9")]), c("r", "nin", [ref])]),
  c("r", "eq", new Rel({ collection: "users", ids: [5, 7n] })),
  c("r", "eq", new Rel({ collection: "users", ids: [5n, 7n] })),
  c("r", "ne", new Rel({ collection: "users", ids: [5n, 7n] })),
  c("r", "all", [users(5)]),
  c("r", "all", [users(5n), users(7n)]),
  // Whole arrays and objects.
  c("w", "eq", [5, 7]),
  c("w", "eq", [5n, 7]),
  c("w", "ne", [5, 7]),
  c("w", "eq", { k: 5 }),
  c("w", "eq", { k: 5n }),
  c("w", "in", [[5n, 7n], { k: 5 }]),
  c("w", "nin", [[5n, 7n]]),
  c("w", "all", [[5, 7]]),
  c("w", "all", [{ k: 5n }, { k: 5 }]),
  c("r", "eq", [users(5n)]),
  c("r", "eq", [users(5), users(7n)]),
  c("r", "eq", [users(5), users(7)]),
  c("a.b", "eq", [5n, 7]),
  c("a.b", "eq", [5, 7]),
  c("a.b", "ne", [5n, 7]),
  c("a.b.c", "eq", [5n, { d: 5 }]),
  c("a.b.c", "eq", [5n, { d: 5n }]),
  c("a.b", "in", [{ c: 5 }, [5n, 7], "x"]),
  // Composite `_id`.
  c("_id.a", "eq", 5),
  c("_id.a", "eq", 5n),
  c("_id.a", "gte", D("5")),
  c("_id", "eq", { a: 5n }),
  // null and missing are not numbers.
  c("f", "eq", null),
  c("f", "ne", null),
  c("f", "in", [null, 5n]),
  c("f", "nin", [null, 5]),
  // Logical combinations.
  or([c("f", "eq", 5), c("a.b", "eq", 5n)]),
  and([c("f", "gte", 5), c("f", "lt", 6n)]),
];

// A seeded sweep over more conditions, each also negated (PATH_ARRAY_COMPLEMENTS).
function sweep(count: number): Filter[] {
  let seed = 104;
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)] as T;
  const orderable = scalars.filter((v) => typeof v === "number" || typeof v === "bigint" || typeof v === "string" || v instanceof Decimal128 || v instanceof Date);
  const comparable = scalars.filter((v) => v !== null && !(v instanceof RegExp));
  const out: Filter[] = [];
  while (out.length < count) {
    const path = pick(["f", "a.b", "a.b.c", "w", "_id.a"]);
    const op = pick<Operator>(["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin"]);
    let filter: Filter;
    if (op === "in" || op === "nin") filter = c(path, op, [pick(comparable), pick(comparable), pick(numbers)]);
    else if (op === "eq" || op === "ne") filter = c(path, op, pick(comparable));
    else filter = c(path, op, pick(orderable));
    out.push(filter, not(filter));
  }
  return out;
}

const name = "typed filters select exactly what the evaluator selects, with mixed numeric types (D53)";

async function run(): Promise<void> {
  const { MongoClient } = driver;
  const EJSON = driver.BSON?.EJSON ?? driver.EJSON;
  const client = new MongoClient(url);
  await client.connect();
  try {
    const collection = client.db("unquery_test").collection(`exact_${process.pid}_${Date.now()}`);
    await collection.insertMany(docs.map((doc) => EJSON.deserialize(encodeValue(doc, options), { relaxed: false })));
    try {
      let refused = 0;
      let selective = 0; // listed filters that select some documents but not all, so they discriminate
      const all = [...filters, ...sweep(400)];
      for (const filter of all) {
        let mongo: unknown;
        try {
          mongo = EJSON.deserialize(toMongoFilter(filter, options), { relaxed: false });
        } catch (error) {
          // Refusals are static (no data is read) and only where no exact form exists.
          assert.ok(error instanceof UnQueryError && error.category === "translation", String(error));
          refused++;
          continue;
        }
        const found = await collection.find(mongo).toArray();
        const actual = found.map((d: { n: number }) => d.n).sort((x: number, y: number) => x - y);
        const expected = docs.filter((doc) => evaluate(filter, doc, { ecson })).map((doc) => doc.n as number).sort((x, y) => x - y);
        assert.deepEqual(actual, expected, JSON.stringify(mongo));
        if (filters.includes(filter) && expected.length > 0 && expected.length < docs.length) selective++;
      }
      assert.equal(refused, 0, "every filter of this test has an exact form");
      assert.ok(selective > filters.length * 0.9, `${selective} of ${filters.length} listed filters are selective`);
    } finally {
      await collection.drop();
    }
  } finally {
    await client.close();
  }
}

if (driver !== undefined) {
  test(name, run);
} else if (required) {
  test(name, () => assert.fail(`${SKIP_MESSAGE}; UNQUERY_MONGODB_REQUIRED=1 requires it`));
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  test.skip(`${name} (${SKIP_MESSAGE})`, () => {});
} else {
  test(name, { skip: SKIP_MESSAGE }, () => {});
}
