// D47: the evaluator with the caller's codec (`MatchOptions.ecson`): values of extension types compare as
// their ECSON trees read with the core type set only (an unknown tag; `$numberDecimal` is a decimal,
// D38). D49: without a codec, the default one of `@ecson/core` (References and Error) applies.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCodec, decode, defineType, Rel, UnknownTag } from "@ecson/core";
import { bson, Decimal128, ObjectId } from "@ecson/bson";
import {
  checkCondition,
  condition,
  createMatcher,
  elementCondition,
  evaluate,
  fromModelJson,
  parseJsonFilter,
  parsePath,
  toModelJson,
  type Filter,
  type JsonValue,
  type Operator,
} from "@unquery/core";
import { assertCode } from "./helpers.ts";

const codec = createCodec({ types: [bson] }); // References and Error are on by default
// The core type set only: `$rel` and `$error` stay unknown tags.
const off = createCodec({ typeSets: { references: false, error: false } });
const ecson = { ecson: codec };
const C = (path: string, op: Operator, v: unknown) => condition(parsePath(path), op, v, codec);
const matches = (filter: Filter, doc: unknown): boolean => evaluate(filter, doc, ecson);
const parsed = (json: Record<string, JsonValue>): Filter => parseJsonFilter(json, ecson);

const alice = "https://example.test/users/alice";
const bob = "https://example.test/users/bob";

test("eq and ne compare a Rel by its serialized form", () => {
  const filter = C("owner", "eq", new Rel(alice));
  assert.equal(matches(filter, { owner: new Rel(alice) }), true);
  assert.equal(matches(filter, { owner: new Rel(bob) }), false);
  assert.equal(matches(filter, { owner: alice }), false); // NO_COERCION: a string is not a Rel
  assert.equal(matches(filter, {}), false);
  assert.equal(matches(C("owner", "ne", new Rel(alice)), { owner: new Rel(bob) }), true);
  assert.equal(matches(C("owner", "ne", new Rel(alice)), { owner: new Rel(alice) }), false);
});

test("a Rel equals the same $rel read without the codec (an unknown tag)", () => {
  const filter = C("owner", "eq", new Rel(alice));
  assert.equal(matches(filter, { owner: off.decode({ $rel: alice }) }), true);
  assert.equal(matches(filter, { owner: off.decode({ $rel: bob }) }), false);
});

test("the parser's codec and the matcher's codec work together", () => {
  const filter = parsed({ owner: { $rel: alice } });
  assert.ok((filter as { operand: unknown }).operand instanceof Rel);
  assert.equal(matches(filter, { owner: new Rel(alice) }), true);
  assert.equal(matches(parsed({ owner: { "@in": [{ $rel: bob }, { $rel: alice }] } }), { owner: new Rel(alice) }), true);
  assert.equal(matches(parsed({ owner: { "@nin": [{ $rel: bob }] } }), { owner: new Rel(alice) }), true);
  assert.equal(matches(parsed({ owner: { "@nin": [{ $rel: alice }] } }), { owner: new Rel(alice) }), false);
});

test("extension values at any depth of the operand and of the document", () => {
  // PATH_ARRAYS: an array of Rels matches by an element.
  assert.equal(matches(C("tags", "eq", new Rel(alice)), { tags: [new Rel(bob), new Rel(alice)] }), true);
  // Whole-array and object equality, with Rels inside.
  assert.equal(matches(C("tags", "eq", [new Rel(bob), new Rel(alice)]), { tags: [new Rel(bob), new Rel(alice)] }), true);
  assert.equal(matches(C("meta", "eq", { by: new Rel(alice), n: 1 }), { meta: { n: 1, by: new Rel(alice) } }), true);
  assert.equal(matches(C("meta", "eq", { by: new Rel(alice), n: 1 }), { meta: { n: 1, by: new Rel(bob) } }), false);
  assert.equal(matches(C("set", "eq", new Set([new Rel(alice), new Rel(bob)])), { set: new Set([new Rel(bob), new Rel(alice)]) }), true);
  assert.equal(matches(C("tags", "all", [new Rel(alice)]), { tags: [new Rel(bob), new Rel(alice)] }), true);
});

test("elemMatch carries the codec to its conditions", () => {
  const inner = elementCondition(parsePath("price"), "gt", new Decimal128("1.5"), codec);
  const filter = C("items", "elemMatch", inner);
  assert.equal(matches(filter, { items: [{ price: new Decimal128("1") }, { price: new Decimal128("2") }] }), true);
  assert.equal(matches(filter, { items: [{ price: new Decimal128("1.5") }] }), false);
  assert.equal(matches(parsed({ items: { "@elemMatch": { owner: { $rel: alice } } } }), { items: [{ owner: new Rel(alice) }] }), true);
});

test("Decimal128 compares by numeric value, in equality and order (EQUALITY_DECIMAL)", () => {
  assert.equal(matches(C("p", "eq", new Decimal128("1.0")), { p: new Decimal128("1.00") }), true);
  assert.equal(matches(C("p", "eq", new Decimal128("1.0")), { p: decode({ $numberDecimal: "1" }) }), true);
  assert.equal(matches(C("p", "eq", new Decimal128("1.0")), { p: 1 }), false); // NO_COERCION
  assert.equal(matches(C("p", "eq", new Decimal128("NaN")), { p: new Decimal128("NaN") }), true);
  const gt = parsed({ p: { "@gt": { $numberDecimal: "1.0" } } });
  assert.equal(matches(gt, { p: new Decimal128("1.5") }), true);
  assert.equal(matches(gt, { p: new Decimal128("1.00") }), false);
  assert.equal(matches(gt, { p: decode({ $numberDecimal: "2" }) }), true);
  assert.equal(matches(gt, { p: 2 }), false);
  assert.equal(matches(gt, { p: new Decimal128("NaN") }), false); // ORDER_UNORDERABLE
  assert.equal(matches(C("p", "lte", new Decimal128("-Infinity")), { p: new Decimal128("-Infinity") }), true);
});

test("a range operand of an extension type without order fails with ORDER_TYPES", () => {
  assertCode(() => C("owner", "gt", new Rel(alice)), "ORDER_TYPES", "operand");
  assertCode(() => parsed({ id: { "@lt": { $oid: "507f1f77bcf86cd799439011" } } }), "ORDER_TYPES", "operand");
  assertCode(() => C("p", "gte", new Decimal128("NaN")), "ORDER_TYPES", "operand");
  // Hand-built, as the evaluator re-validates it.
  const hand: Filter = { type: "condition", path: ["owner"], op: "gt", operand: new Rel(alice) };
  assertCode(() => createMatcher(hand, ecson), "ORDER_TYPES", "operand");
  // A document value without order never matches a range.
  assert.equal(matches(C("id", "gt", "a"), { id: new ObjectId("507f1f77bcf86cd799439011") }), false);
});

test("ObjectId compares by its bytes in any case of hex", () => {
  const filter = C("id", "eq", new ObjectId("507f1f77bcf86cd799439011"));
  assert.equal(matches(filter, { id: new ObjectId("507F1F77BCF86CD799439011") }), true);
  assert.equal(matches(filter, { id: new ObjectId("507f1f77bcf86cd799439012") }), false);
});

test("without a codec, Rel and Error are in the default model and compare by their ECSON trees (D49)", () => {
  const filter = parseJsonFilter({ owner: { $rel: alice } });
  assert.ok((filter as { operand: unknown }).operand instanceof Rel);
  assert.equal(evaluate(filter, { owner: new Rel(alice) }), true);
  assert.equal(evaluate(filter, { owner: new Rel(bob) }), false);
  assert.equal(evaluate(filter, { owner: off.decode({ $rel: alice }) }), true); // the same tree kept as an unknown tag
  assert.equal(evaluate(filter, { owner: alice }), false); // NO_COERCION
  const failed = parseJsonFilter({ e: { $error: { name: "TypeError", message: "x" } } });
  assert.ok((failed as { operand: unknown }).operand instanceof TypeError);
  assert.equal(evaluate(failed, { e: new TypeError("x") }), true);
  assert.equal(evaluate(failed, { e: new Error("x") }), false);
  assert.equal(evaluate(failed, { e: new TypeError("y") }), false);
  assert.equal(evaluate(condition(["e"], "in", [new Error("x")]), { e: new Error("x") }), true);
  assert.deepEqual(toModelJson(condition(["e"], "eq", new Error("x"))), { path: ["e"], op: "eq", operand: { $error: { name: "Error", message: "x" } } });
  assertCode(() => parseJsonFilter({ owner: { "@gt": { $rel: alice } } }), "ORDER_TYPES", "operand");
  assertCode(() => condition(["e"], "lt", new Error("x")), "ORDER_TYPES", "operand");
  // The core parser reads $numberDecimal as an unknown tag, which is a decimal (D38); the operator
  // rules without the codec do not know a Decimal128.
  assertCode(() => condition(["p"], "gt", new Decimal128("1")), "ORDER_TYPES", "operand");
});

test("with References and Error turned off, Rel and Error stay outside the model (D35, D49)", () => {
  const filter = parseJsonFilter({ owner: { $rel: alice } }, { ecson: off });
  assert.ok((filter as { operand: unknown }).operand instanceof UnknownTag);
  assert.equal(evaluate(filter, { owner: off.decode({ $rel: alice }) }, { ecson: off }), true);
  // A document value of a class the codec does not know compares by identity.
  assert.equal(evaluate(filter, { owner: new Rel(alice) }, { ecson: off }), false);
  for (const value of [new Rel(alice), new Error("x")]) {
    const c = condition(["owner"], "eq", value, off);
    assertCode(() => createMatcher(c, { ecson: off }), "JSON_OPERANDS_IN_MODEL", "operand");
    assertCode(() => toModelJson(c, off), "JSON_OPERANDS_IN_MODEL", "operand");
  }
});

test("with the codec, a value its codec does not know still fails (JSON_OPERANDS_IN_MODEL)", () => {
  class Point {
    x = 1;
  }
  assertCode(() => createMatcher(C("p", "eq", new Point()), ecson), "JSON_OPERANDS_IN_MODEL", "operand");
  assertCode(() => createMatcher(C("p", "in", [new Rel(alice), () => 1]), ecson), "JSON_OPERANDS_IN_MODEL", "operand");
  // As a document value, a class object the codec does not know compares by identity, as before.
  const point = new Point();
  assert.equal(matches(C("p", "eq", new Rel(alice)), { p: point }), false);
});

test("application types and registered classes compare by tag and content", () => {
  class Money {
    readonly cents: number;
    constructor(cents: number) {
      this.cents = cents;
    }
  }
  class Tagless {
    readonly v: number;
    constructor(v: number) {
      this.v = v;
    }
    toJSON(): number {
      return this.v;
    }
    static fromJSON(v: number): Tagless {
      return new Tagless(v);
    }
  }
  const money = defineType<Money>({
    tag: "$acme.money",
    is: (v): v is Money => v instanceof Money,
    serialize: (m) => m.cents,
    deserialize: (form) => new Money(form as number),
  });
  const app = createCodec({ types: [money], classes: { "acme.Tagless": Tagless } });
  const opts = { ecson: app };
  const c = (op: Operator, v: unknown) => condition(["m"], op, v, app);
  assert.equal(evaluate(c("eq", new Money(5)), { m: new Money(5) }, opts), true);
  assert.equal(evaluate(c("eq", new Money(5)), { m: new Money(6) }, opts), false);
  assert.equal(evaluate(c("eq", new Tagless(3)), { m: new Tagless(3) }, opts), true);
  assert.equal(evaluate(c("eq", new Tagless(3)), { m: new Money(3) }, opts), false);
  assertCode(() => c("gt", new Money(5)), "ORDER_TYPES", "operand");
});

test("checkCondition and fromModelJson take the codec", () => {
  const hand: Filter = { type: "condition", path: ["p"], op: "gt", operand: new Decimal128("1") };
  assertCode(() => checkCondition(hand), "JSON_OPERANDS_IN_MODEL", "operand");
  checkCondition(hand, codec);
  const json = toModelJson(C("owner", "eq", new Rel(alice)), codec);
  assert.equal(matches(fromModelJson(json, codec), { owner: new Rel(alice) }), true);
  assert.equal(matches(fromModelJson(toModelJson(hand, codec), codec), { p: new Decimal128("1.1") }), true);
});
