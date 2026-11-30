// Optional integration test: runs the translator's output against a real MongoDB.
// Skipped unless UNQUERY_MONGODB_URL is set and the `mongodb` driver (not a dependency) can be imported.
import assert from "node:assert/strict";
import { test } from "node:test";
import { condition, evaluate, parseJsonFilter } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { toMongoFilter } from "@unquery/mongodb";

const SKIP_MESSAGE = "MongoDB not available (set UNQUERY_MONGODB_URL)";
const url = process.env.UNQUERY_MONGODB_URL;

// The specifier is a variable so the type checker and bundlers do not require the driver.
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
const available = driver !== undefined;

const docs: Record<string, JsonValue>[] = [
  { n: 1, name: "ana", tags: ["a", "b"], address: { city: "Recife" }, items: [{ price: 50 }, { price: 150 }], score: 7.5 },
  { n: 2, name: "bia", tags: ["b"], address: { city: "Olinda" }, items: [{ price: 10 }], score: null },
  { n: 3, name: "caio", tags: [], address: { city: "Recife" }, items: [] },
  { n: 4, name: "ana maria", tags: ["a", "b", "c"], items: [{ price: 200 }], score: 1 },
  // ELEM_MATCH, PATH_ARRAY_VALUE: elements that are arrays, objects and scalars.
  { n: 5, name: "50%", m: [[1, 2]], items: [{ price: 5 }, { price: 25 }], text: "Ab\ncd" },
  { n: 6, name: "5_0", m: [[0, 5]], items: [{ price: 5 }, { price: 15 }], text: "ab" },
  { n: 7, name: "x\\y", m: [1, 2], items: [[{ price: 15 }]], text: ["xy", "cd"] },
  { n: 8, m: [[[1]], "abc", ["abd"]], items: [7, { price: 15, qty: 2 }] },
  // NULL_UNDEFINED_ELEMENT: the driver writes an undefined array element as BSON null.
  { n: 9, u: [1, undefined as unknown as JsonValue], items: [{ price: 5 }, { price: 6 }] },
];

const filters: Record<string, JsonValue>[] = [
  { name: "ana" },
  { name: { "@ne": "ana" } },
  { score: null },
  { score: { "@ne": null } },
  { score: { "@gt": 1 } },
  { "address.city": "Recife" },
  { "items.price": { "@gt": 100 } },
  { name: { "@like": "ana%" } },
  { tags: { "@all": ["a", "b"] } },
  { tags: { "@size": 2 } },
  { "@not": { n: { "@in": [1, 2] } } },
  { "@or": [{ n: 1 }, { "address.city": "Olinda" }] },
  { n: { "@nin": [1, 3] } },
  { score: { "@exists": false } },
  // ELEM_MATCH (D37), value and document forms
  { m: { "@elemMatch": { "@eq": 1 } } },
  { m: { "@elemMatch": { "@gte": 1, "@lt": 2 } } },
  { m: { "@elemMatch": { "@gt": 4 } } },
  { m: { "@elemMatch": { "@in": [5, 7] } } },
  { m: { "@elemMatch": { "@eq": [1] } } },
  { m: { "@elemMatch": { "@eq": [1, 2] } } },
  { m: { "@elemMatch": { "@like": "ab%" } } },
  { items: { "@elemMatch": { price: { "@gt": 10, "@lt": 20 } } } },
  { items: { "@elemMatch": { price: 15, qty: { "@exists": true } } } },
  { items: { "@elemMatch": { "@or": [{ price: 25 }, { qty: 2 }], price: { "@exists": true } } } },
  { "@not": { items: { "@elemMatch": { price: { "@gte": 15 } } } } },
  // LIKE_ESCAPE
  { name: { "@like": "50\\%" } },
  { name: { "@like": "5\\_%" } },
  { name: { "@like": "x\\\\y" } },
  // REGEX_DIALECT (patterns that read the same in ECMAScript and PCRE)
  { text: { "@regex": "^ab" } },
  { text: { "@regex": "d$" } },
  // NULL_UNDEFINED_ELEMENT
  { u: [1, null] },
  { u: null },
  { u: { "@all": [null] } },
  { u: { "@elemMatch": { "@eq": null } } },
  { u: { "@ne": null } },
  // NULL_UNDEFINED_OPERAND (S35): one-segment paths
  { score: { $undefined: true } },
  { score: { "@ne": { $undefined: true } } },
  { score: { "@in": [{ $undefined: true }, 1] } },
  { score: { "@nin": [{ $undefined: true }, null] } },
  // PATH_ARRAY_COMPLEMENTS
  { "items.price": { "@nin": [5] } },
  { "items.price": { "@ne": 6 } },
  { "@nor": [{ "items.price": 5 }] },
];

// REGEX_DIALECT flags, which the JSON syntax only carries as ECSON $regexp.
const modelFilters: Filter[] = [
  condition(["text"], "regex", /^ab/i),
  condition(["text"], "regex", /^cd/m),
  condition(["text"], "regex", /b.c/s),
  condition(["text"], "regex", /b.c/),
  condition(["text"], "regex", /b/dg), // REGEX_FLAGS: d and g are ignored
];

const name = "translated filters select the same documents as the evaluator";

async function run(): Promise<void> {
  const { MongoClient } = driver;
  const EJSON = driver.BSON?.EJSON ?? driver.EJSON;
  const client = new MongoClient(url);
  await client.connect();
  try {
    const collection = client.db("unquery_test").collection(`translate_${process.pid}_${Date.now()}`);
    await collection.insertMany(docs.map((doc) => ({ ...doc })));
    try {
      for (const filter of [...filters.map((f) => parseJsonFilter(f)), ...modelFilters]) {
        const input = filter;
        const found = await collection.find(EJSON.deserialize(toMongoFilter(filter))).toArray();
        const actual = found.map((d: { n: number }) => d.n).sort();
        const expected = docs.filter((doc) => evaluate(filter, doc)).map((doc) => doc.n).sort();
        assert.deepEqual(actual, expected, JSON.stringify(input));
      }
    } finally {
      await collection.drop();
    }
  } finally {
    await client.close();
  }
}

if (available) {
  test(name, run);
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  // bun's node:test compatibility ignores the `skip` option, so it gets an explicit skipped test.
  test.skip(`${name} (${SKIP_MESSAGE})`, () => {});
} else {
  test(name, { skip: SKIP_MESSAGE }, () => {});
}
