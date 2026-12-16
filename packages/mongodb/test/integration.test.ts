// Optional integration test: runs the translator's output against a real MongoDB (D40).
// Skipped unless UNQUERY_MONGODB_URL is set and the `mongodb` driver (a root development dependency) can
// be imported; with UNQUERY_MONGODB_REQUIRED=1 (CI) it fails instead of skipping.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Binary, bson, Decimal128, ObjectId, Timestamp } from "@ecson/bson";
import { createCodec, Rel } from "@ecson/core";
import { condition, evaluate, parseJsonFilter } from "@unquery/core";
import type { Filter, JsonValue } from "@unquery/core";
import { encodeValue, toMongoFilter, toMongoQuery } from "@unquery/mongodb";

const SKIP_MESSAGE = "MongoDB not available (set UNQUERY_MONGODB_URL)";
const url = process.env.UNQUERY_MONGODB_URL;
const required = process.env.UNQUERY_MONGODB_REQUIRED === "1";
// D51: the parser, the evaluator and the translator share the codec, as a provider does.
const ecson = createCodec({ types: [bson] });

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

// D51: extension types stored in their native forms (encodeValue): Decimal128, ObjectId, Binary,
// Timestamp, Date, and $rel collection objects as DBRefs, alone and in arrays.
const A = "507f1f77bcf86cd799439011";
const B = "507f1f77bcf86cd799439012";
const typed: Record<string, unknown>[] = [
  { n: 20, oid: new ObjectId(A), price: new Decimal128("10.50"), bin: new Binary(new Uint8Array([1, 2, 3])), ts: new Timestamp({ t: 5, i: 1 }), at: new Date(1000), author: new Rel({ collection: "users", id: "u1" }) },
  { n: 21, oid: new ObjectId(B), price: new Decimal128("2.5"), bin: new Binary(new Uint8Array([1, 2, 4])), author: new Rel({ collection: "users", id: "u2" }), refs: [new Rel({ collection: "users", id: "u1" }), new Rel({ collection: "users", id: "u3" })] },
  { n: 22, price: new Decimal128("10.5"), author: new Rel({ collection: "users", id: new ObjectId(B) }), refs: [] },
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
  // An array operand holding numbers inside elemMatch has no exact form (D53); with strings it has.
  { m: { "@elemMatch": { "@eq": ["abd"] } } },
  { m: { "@elemMatch": { "@eq": ["abc"] } } },
  { m: [[1, 2]] },
  { m: { "@ne": [1, 2] } },
  { m: { "@elemMatch": { "@like": "ab%" } } },
  { items: { "@elemMatch": { price: { "@gt": 10, "@lt": 20 } } } },
  { items: { "@elemMatch": { price: 15, qty: { "@exists": true } } } },
  { items: { "@elemMatch": { "@or": [{ price: 25 }, { qty: 2 }], price: { "@exists": true } } } },
  { "@not": { items: { "@elemMatch": { price: { "@gte": 15 } } } } },
  // LIKE_ESCAPE
  { name: { "@like": "50\\%" } },
  { name: { "@like": "5\\_%" } },
  { name: { "@like": "x\\\\y" } },
  // D67: two or more % become atomic groups
  { name: { "@like": "%a%a%" } },
  { name: { "@like": "a%a%a" } },
  { name: { "@like": "%n%_%" } },
  { name: { "@like": "%%a" } },
  { name: { "@like": "%5%\\%%" } },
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
  // D51: extension types (EQUALITY_DECIMAL by value; S14: MongoDB compares numbers as one family)
  { price: { $numberDecimal: "10.5" } },
  { price: { "@gt": { $numberDecimal: "3" } } },
  { price: { "@lte": { $numberDecimal: "2.50" } } },
  { price: { "@in": [{ $numberDecimal: "2.5" }, { $numberDecimal: "99" }] } },
  { oid: { $oid: A } },
  { oid: { "@ne": { $oid: A } } },
  { bin: { $binary: { base64: "AQID", subType: "00" } } },
  { ts: { $timestamp: { t: 5, i: 1 } } },
  { at: { "@gte": { $date: "1970-01-01T00:00:01Z" } } },
  { author: { $rel: { collection: "users", id: "u1" } } },
  { author: { $rel: { collection: "users", id: { $oid: B } } } },
  { author: { "@ne": { $rel: { collection: "users", id: "u1" } } } },
  { refs: { $rel: { collection: "users", id: "u1" } } },
  { refs: { "@nin": [{ $rel: { collection: "users", id: "u3" } }] } },
  { refs: { "@elemMatch": { "@eq": { $rel: { collection: "users", id: "u3" } } } } },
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
    await collection.insertMany(typed.map((doc) => EJSON.deserialize(encodeValue(doc, { ecson }))));
    const all = [...docs, ...typed] as Record<string, unknown>[];
    try {
      for (const filter of [...filters.map((f) => parseJsonFilter(f, { ecson })), ...modelFilters]) {
        const input = filter;
        const found = await collection.find(EJSON.deserialize(toMongoFilter(filter, { ecson }))).toArray();
        const actual = found.map((d: { n: number }) => d.n).sort((x: number, y: number) => x - y);
        const expected = all.filter((doc) => evaluate(filter, doc, { ecson })).map((doc) => doc.n as number).sort((x, y) => x - y);
        assert.deepEqual(actual, expected, JSON.stringify(input));
      }
      // D63, COLLATION_NATIVE: a native collation is a query option. `mongodb:en/2` (ICU, strength 2) equates case
      // differences, which `exact` tells apart; it also equates full-width letters, which Unicode case folding
      // does not, the reason the named `case-insensitive` is refused (D63).
      // A collection of their own: the documents above include an exact "ana".
      const texts = client.db("unquery_test").collection(`collation_${process.pid}_${Date.now()}`);
      try {
        await texts.insertMany([{ n: 30, name: "Ana" }, { n: 31, name: "ANA" }, { n: 32, name: "ａｎａ" }, { n: 33, name: "aná" }]);
        const native = toMongoQuery(parseJsonFilter({ name: { "@eq": "ana", "@collate": "mongodb:en/2" } }, { ecson }), { ecson });
        const found = await texts.find(EJSON.deserialize(native.filter), { collation: native.collation }).toArray();
        assert.deepEqual(found.map((d: { n: number }) => d.n).sort(), [30, 31, 32]);
        const exact = toMongoQuery(parseJsonFilter({ name: "ana" }, { ecson }), { ecson });
        assert.deepEqual((await texts.find(EJSON.deserialize(exact.filter), { collation: exact.collation }).toArray()).map((d: { n: number }) => d.n), []);
        assert.deepEqual(exact.collation, { locale: "simple" });
      } finally {
        await texts.drop();
      }
      // D67: like patterns with many % on long strings. The plain `\A.*S1.*S2...\z` hits PCRE2's match limit
      // on such documents, and MongoDB then reports no match (measured on MongoDB 8.3: 24 of 60 patterns below
      // returned fewer documents than the evaluator; 7.0 also differs); the atomic form must select exactly what the evaluator does.
      const long = client.db("unquery_test").collection(`like_${process.pid}_${Date.now()}`);
      try {
        let seed = 3;
        const random = (n: number): number => {
          seed = (seed * 1103515245 + 12345) % 2 ** 31;
          return seed % n;
        };
        const texts: Record<string, unknown>[] = [];
        for (let i = 0; i < 40; i++) {
          const length = 500 + random(2000);
          texts.push({ i, s: Array.from({ length }, () => (random(10) < 8 ? "a" : "b")).join("") });
        }
        await long.insertMany(texts.map((doc) => ({ ...doc })));
        for (let k = 0; k < 60; k++) {
          const segments = [""];
          for (let j = 4 + random(6); j > 0; j--) segments.push(["a", "b", "ab", "ba", "_b", "b_a", "bb"][random(7)]!);
          segments.push(["", "b", "ab"][random(3)]!);
          const filter = parseJsonFilter({ s: { "@like": segments.join("%") } }, { ecson });
          const found = await long.find(EJSON.deserialize(toMongoFilter(filter, { ecson })), { maxTimeMS: 20_000 }).toArray();
          const actual = found.map((d: { i: number }) => d.i).sort((x: number, y: number) => x - y);
          const expected = texts.filter((doc) => evaluate(filter, doc, { ecson })).map((doc) => doc.i as number);
          assert.deepEqual(actual, expected, segments.join("%"));
        }
      } finally {
        await long.drop();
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
} else if (required) {
  test(name, () => assert.fail(`${SKIP_MESSAGE}; UNQUERY_MONGODB_REQUIRED=1 requires it`));
} else if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
  // bun's node:test compatibility ignores the `skip` option, so it gets an explicit skipped test.
  test.skip(`${name} (${SKIP_MESSAGE})`, () => {});
} else {
  test(name, { skip: SKIP_MESSAGE }, () => {});
}
