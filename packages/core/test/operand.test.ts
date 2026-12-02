import assert from "node:assert/strict";
import { test } from "node:test";
import { createCodec, defineType, Rel, UnknownTag } from "@ecson/core";
import { UnQueryError } from "@unquery/core";
import { assertInModel, decodeOperand, encodeOperand, extensionView } from "../src/operand.ts";
import { assertCode } from "./helpers.ts";

test("typed operand decodes", () => assert.ok(decodeOperand({ $date: "2024-01-15T00:00:00.000Z" }) instanceof Date));
test("bigint operand decodes", () => assert.equal(decodeOperand({ $bigint: "10" }), 10n));
test("escaped key restored", () => assert.deepEqual(decodeOperand({ $$price: 10 }), { $price: 10 }));
test("plain JSON passes through", () => assert.deepEqual(decodeOperand({ a: [1, "x", null, true] }), { a: [1, "x", null, true] }));
test("unknown tag is preserved", () => {
  const value = decodeOperand({ $foo: { a: 1 } }) as { tag: string; value: unknown };
  assert.equal(value.tag, "$foo");
  assert.deepEqual(value.value, { a: 1 });
});
test("invalid ECSON fails", () => {
  const error = assertCode(() => decodeOperand({ $bigint: "01" }), "JSON_OPERANDS_ECSON", "operand");
  assert.match(error.message, /TYPEDEF_VALIDATE/);
});
test("failure path is carried", () => {
  const error = assertCode(() => decodeOperand({ a: [{ $bigint: "01" }] }), "JSON_OPERANDS_ECSON");
  assert.deepEqual(error.path?.slice(0, 2), ["a", "0"]);
});
test("encode round trip", () => {
  assert.deepEqual(encodeOperand(10n), { $bigint: "10" });
  assert.deepEqual(decodeOperand(encodeOperand(new Date(0))), new Date(0));
  assert.deepEqual(encodeOperand({ $price: 1 }), { $$price: 1 });
});
// JSON_OPERANDS_IN_MODEL (D35): never replaced by null or omitted, at any depth.
class Point {
  x = 1;
}
class WithToJSON {
  toJSON(): unknown {
    return new Date(0);
  }
}
const outside: ReadonlyArray<readonly [string, unknown]> = [
  ["function", () => 1],
  ["function with toJSON", Object.assign(() => 1, { toJSON: () => "x" })],
  ["class constructor", class Shape {}],
  ["class instance", new Point()],
  ["class with toJSON", new WithToJSON()],
  ["promise", Promise.resolve(1)],
  ["boxed string", new String("x")],
  ["boxed number", new Number(2)],
  ["symbol key", { a: 1, [Symbol("k")]: 2 }],
  ["function in an object", { a: () => 1 }],
  ["function in an array", [1, () => 1]],
  ["function deep inside", { a: [{ b: { c: () => 1 } }] }],
  ["function in a set", new Set([() => 1])],
  ["function as a map key", new Map([[() => 1, 1]])],
  ["class instance in a map value", new Map([["k", new Point()]])],
];
test("encode of a value outside the model fails with JSON_OPERANDS_IN_MODEL", () => {
  for (const [name, value] of outside) {
    const error = assertCode(() => encodeOperand(value), "JSON_OPERANDS_IN_MODEL", "operand");
    assert.match(error.message, /outside the ECSON model/, name);
    assertCode(() => assertInModel(value), "JSON_OPERANDS_IN_MODEL", "operand");
  }
});
test("the error names the member and carries the field path", () => {
  const error = assertCode(() => assertInModel({ a: [0, () => 1] }, ["f", "g"]), "JSON_OPERANDS_IN_MODEL");
  assert.deepEqual(error.path, ["f", "g"]);
  assert.match(error.message, /operand member a\.1 .*\(a function\)/);
  assert.match(assertCode(() => assertInModel(() => 1), "JSON_OPERANDS_IN_MODEL").message, /^the operand /);
});
test("values in the model pass", () => {
  for (const value of [
    null,
    undefined,
    NaN,
    -0,
    Infinity,
    10n,
    "x",
    Symbol("local"),
    Symbol.for("app.key"),
    new Date(NaN),
    /a/g,
    new Uint8Array([1]),
    new Set([1, { a: undefined }]),
    new Map<unknown, unknown>([[1, [2n]]]),
    Object.assign(Object.create(null), { a: 1 }),
    decodeOperand({ $foo: { a: 1 } }),
    { a: [1, { b: null }] },
  ]) {
    assert.doesNotThrow(() => assertInModel(value), String(typeof value));
    assert.doesNotThrow(() => encodeOperand(value));
  }
});
// D49: the References and Error sets of `@ecson/core` are on by default; turned off, the old behavior.
const off = createCodec({ typeSets: { references: false, error: false } });
const uri = "https://example.test/users/alice";
test("Rel and Error are in the default model", () => {
  assert.ok(decodeOperand({ $rel: uri }) instanceof Rel);
  assert.ok(decodeOperand({ $error: { name: "RangeError", message: "x" } }) instanceof RangeError);
  assert.deepEqual(encodeOperand(new Rel(uri)), { $rel: uri });
  assert.deepEqual(encodeOperand({ e: new Error("x") }), { e: { $error: { name: "Error", message: "x" } } });
  assert.doesNotThrow(() => assertInModel([new Rel(uri), new Error("x", { cause: 1 })]));
  assertCode(() => assertInModel(new Error("x", { cause: () => 1 })), "JSON_OPERANDS_IN_MODEL", "operand");
});
test("with References and Error turned off, Rel and Error are outside the model", () => {
  assert.ok(decodeOperand({ $rel: uri }, off) instanceof UnknownTag);
  assert.ok(decodeOperand({ $error: { name: "Error", message: "x" } }, off) instanceof UnknownTag);
  for (const value of [new Rel(uri), new Error("x"), { a: [new Error("x")] }]) {
    assertCode(() => encodeOperand(value, off), "JSON_OPERANDS_IN_MODEL", "operand");
    assertCode(() => assertInModel(value, ["f"], off), "JSON_OPERANDS_IN_MODEL", "operand");
  }
});
test("the extension view reads Rel and Error as their trees with the core type set only", () => {
  const view = extensionView();
  const rel = view(new Rel(uri));
  assert.ok(rel instanceof UnknownTag);
  assert.deepEqual([rel.tag, rel.value], ["$rel", uri]);
  const error = view(new TypeError("x"));
  assert.ok(error instanceof UnknownTag);
  assert.deepEqual([error.tag, error.value], ["$error", { name: "TypeError", message: "x" }]);
  // Turned off, a Rel is a class object the codec does not know: it stays as is (compared by identity).
  const value = new Rel(uri);
  assert.equal(extensionView(off)(value), value);
});
test("a value ECSON cannot serialize at all fails with JSON_OPERANDS_ECSON", () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.match(assertCode(() => assertInModel(circular, ["c"]), "JSON_OPERANDS_ECSON", "operand").message, /CIRCULAR_FAIL|circular/);
  assertCode(() => assertInModel(Symbol.iterator), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => encodeOperand(circular), "JSON_OPERANDS_ECSON", "operand");
});
test("a codec passed by the caller does not bring back the JSON.stringify policy", () => {
  const lenient = createCodec();
  assertCode(() => encodeOperand({ a: () => 1, b: 1 }, lenient), "JSON_OPERANDS_IN_MODEL", "operand");
  assertCode(() => encodeOperand([() => 1], lenient), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => encodeOperand(new WithToJSON(), lenient), "JSON_OPERANDS_IN_MODEL"); // a core tag from toJSON does not count
  assertCode(() => encodeOperand(new Map([["k", new Point()]]), lenient), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => encodeOperand(new Set([{ [Symbol("k")]: 1 }]), lenient), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => encodeOperand(new String("x"), lenient), "JSON_OPERANDS_IN_MODEL");
  assert.deepEqual(encodeOperand({ b: 1n }, lenient), { b: { $bigint: "1" } });
});
test("with a caller's codec, cycles and deep values still fail in ECSON, without RangeError", () => {
  const lenient = createCodec();
  const circular: unknown[] = [];
  circular.push(circular);
  assertCode(() => encodeOperand(circular, lenient), "JSON_OPERANDS_ECSON", "operand");
  let deep: unknown = 1;
  for (let i = 0; i < 3000; i++) deep = [deep];
  assertCode(() => encodeOperand(deep, lenient), "JSON_OPERANDS_ECSON", "operand");
});
test("types and classes of the caller's codec are part of the model", () => {
  class Money {
    readonly cents: number;
    constructor(cents: number) {
      this.cents = cents;
    }
    format = (): string => `${this.cents}`; // serialized by the type, not by ECSON
  }
  const money = defineType<Money>({
    tag: "$acme.money",
    is: (v) => v instanceof Money,
    serialize: (m) => m.cents,
    deserialize: (form, ctx) => (typeof form === "number" ? new Money(form) : ctx.malformed("number expected")),
  });
  class Tagless {
    readonly v: number;
    constructor(v: number) {
      this.v = v;
    }
    toJSON(): unknown {
      return this.v;
    }
    static fromJSON(v: number): Tagless {
      return new Tagless(v);
    }
  }
  const codec = createCodec({ types: [money], classes: { "acme.Tagless": Tagless } });
  assert.deepEqual(encodeOperand(new Money(5), codec), { "$acme.money": 5 });
  assert.deepEqual(encodeOperand([new Money(5), { m: new Money(6) }], codec), [{ "$acme.money": 5 }, { m: { "$acme.money": 6 } }]);
  assert.deepEqual(encodeOperand(new Map([["k", new Money(7)]]), codec), { $map: [["k", { "$acme.money": 7 }]] });
  assert.deepEqual(encodeOperand(new Tagless(3), codec), { $class: { ctor: "acme.Tagless", value: 3 } });
  assertCode(() => encodeOperand(new Money(5)), "JSON_OPERANDS_IN_MODEL"); // not in the core model
  assertCode(() => encodeOperand([new Money(5), () => 1], codec), "JSON_OPERANDS_IN_MODEL");
  assertCode(() => encodeOperand(new Point(), codec), "JSON_OPERANDS_IN_MODEL");
});
test("decode of a non JSON host value fails", () => {
  assertCode(() => decodeOperand(new Date(0)), "JSON_OPERANDS_ECSON", "operand");
  assertCode(() => decodeOperand(undefined), "JSON_OPERANDS_ECSON", "operand");
});
test("only ECSON errors are converted", () => {
  const codec = { decode: () => { throw new RangeError("boom"); } } as never;
  assert.throws(() => decodeOperand({}, codec), RangeError);
  assert.ok(!(new RangeError("x") instanceof UnQueryError));
});
test("a custom codec supplies extension types", () => {
  const money = defineType<{ cents: number }>({
    tag: "$acme.money",
    is: (v) => typeof v === "object" && v !== null && "cents" in v,
    serialize: (m) => m.cents,
    deserialize: (form, ctx) => (typeof form === "number" ? { cents: form } : ctx.malformed("number expected")),
  });
  const codec = createCodec({ types: [money] });
  assert.deepEqual(decodeOperand({ "$acme.money": 150 }, codec), { cents: 150 });
  assert.deepEqual(encodeOperand({ cents: 150 }, codec), { "$acme.money": 150 });
  assertCode(() => decodeOperand({ "$acme.money": "x" }, codec), "JSON_OPERANDS_ECSON");
});
