// Text collations in the MongoDB translator (D63): one collation option per query, native names only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { condition, parseJsonFilter, parseSqlFilter } from "@unquery/core";
import type { JsonValue } from "@unquery/core";
import { assertCode } from "../../core/test/helpers.ts";
import { collationOption, filterCollation, toMongoFilter, toMongoQuery } from "@unquery/mongodb";

const q = (filter: Record<string, JsonValue>) => toMongoQuery(parseJsonFilter(filter));

test("exact and absent collations give the simple collation, the filter as before", () => {
  assert.deepEqual(q({ a: "x" }).collation, { locale: "simple" });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "exact" } }).collation, { locale: "simple" });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "mongodb:simple" } }).collation, { locale: "simple" });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "exact" } }).filter, toMongoFilter(parseJsonFilter({ a: "x" })));
});

test("a native collation becomes the query option, shared by every text condition", () => {
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "mongodb:pt" } }).collation, { locale: "pt" });
  assert.deepEqual(q({ a: { "@gt": "x", "@collate": "mongodb:en_US/2" } }).collation, { locale: "en_US", strength: 2 });
  assert.deepEqual(q({ a: { "@like": "x%", "@collate": "mongodb:de@collation=phonebook/1" } }).collation, { locale: "de@collation=phonebook", strength: 1 });
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "mongodb:pt/2" }, b: { "@in": ["y"], "@collate": "mongodb:pt/2" }, n: 5 }).collation, { locale: "pt", strength: 2 });
  // Conditions that compare no strings do not take part, nor does a condition inside an elemMatch operand without one.
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "mongodb:pt" }, t: { "@size": 2 }, e: { "@exists": true } }).collation, { locale: "pt" });
  assert.deepEqual(collationOption("mongodb:fr/3"), { locale: "fr", strength: 3 });
  assertCode(() => collationOption("mongodb:fr/6"), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => collationOption("mongodb:"), "COLLATION_UNSUPPORTED_FAIL");
});

test("two different collations in one filter fail: MongoDB runs a query under one", () => {
  assertCode(() => q({ a: { "@eq": "x", "@collate": "mongodb:pt" }, b: { "@eq": "y", "@collate": "mongodb:en" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "mongodb:pt" }, b: "y" }), "COLLATION_UNSUPPORTED_FAIL"); // `b` is exact
  assertCode(() => q({ a: { "@eq": "x", "@collate": "mongodb:pt" }, b: { "@eq": "y", "@collate": "mongodb:pt/2" } }), "COLLATION_UNSUPPORTED_FAIL");
  assert.deepEqual(q({ a: { "@eq": "x", "@collate": "mongodb:pt" }, b: { "@eq": "y", "@collate": "mongodb:pt" } }).collation, { locale: "pt" });
});

test("the named collations and unknown names fail", () => {
  assertCode(() => q({ a: { "@eq": "x", "@collate": "case-insensitive" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "case-accent-insensitive" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "notion" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => q({ a: { "@eq": "x", "@collate": "postgres:und-x-icu" } }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => toMongoQuery(parseSqlFilter("a COLLATE 'case-insensitive' = 'x'")), "COLLATION_UNSUPPORTED_FAIL");
});

test("toMongoFilter alone refuses any collation but exact: the document cannot carry it", () => {
  assertCode(() => toMongoFilter(parseJsonFilter({ a: { "@eq": "x", "@collate": "mongodb:pt" } })), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => toMongoFilter(condition(["a"], "eq", "x", undefined, "case-insensitive")), "COLLATION_UNSUPPORTED_FAIL");
  assert.deepEqual(toMongoFilter(parseJsonFilter({ a: { "@eq": "x", "@collate": "mongodb:simple" } })), toMongoFilter(parseJsonFilter({ a: "x" })));
});

test("the declared collation of a field applies when the condition names none", () => {
  const collation = (path: readonly (string | number)[]): string | undefined => (path[0] === "a" ? "mongodb:pt/2" : undefined);
  assert.deepEqual(toMongoQuery(parseJsonFilter({ a: "x" }), { collation }).collation, { locale: "pt", strength: 2 });
  assert.deepEqual(toMongoQuery(parseJsonFilter({ a: { "@eq": "x", "@collate": "exact" } }), { collation }).collation, { locale: "simple" });
  assertCode(() => toMongoQuery(parseJsonFilter({ a: "x", b: "y" }), { collation }), "COLLATION_UNSUPPORTED_FAIL");
  assertCode(() => toMongoFilter(parseJsonFilter({ a: "x" }), { collation }), "COLLATION_UNSUPPORTED_FAIL");
  // Not asked inside an elemMatch operand (relative paths).
  assert.deepEqual(filterCollation(parseJsonFilter({ a: { "@elemMatch": { "@eq": "x" } } }), () => "mongodb:pt"), { locale: "simple" });
  assert.deepEqual(filterCollation(parseJsonFilter({ a: { "@elemMatch": { "@eq": "x", "@collate": "mongodb:pt" } } }), undefined), { locale: "pt" });
});
