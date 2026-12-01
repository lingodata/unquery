import assert from "node:assert/strict";
import { test } from "node:test";
import { skipReason, validate, type VectorFile } from "./vectors.ts";

const base = (cases: unknown[], extra: object = {}): VectorFile =>
  ({ format: 1, spec: "unquery", specVersion: "0.1.0", title: "t", cases, ...extra }) as VectorFile;
const ok = { name: "a", rule: "R", op: "parsePath", input: "x", expect: ["x"] };

test("a valid file passes", () => validate("f", base([ok, { name: "b", rule: ["R", "S"], op: "parsePath", input: "", error: { rule: "R" } }])));
test("format must be 1", () => assert.throws(() => validate("f", base([ok], { format: 2 })), /format/));
test("exactly one of expect and error", () => {
  assert.throws(() => validate("f", base([{ name: "a", rule: "R", op: "o", input: 1 }])), /exactly one/);
  assert.throws(() => validate("f", base([{ ...ok, error: { rule: "R" } }])), /exactly one/);
});
test("expect may be null or false", () => validate("f", base([{ ...ok, expect: null }, { ...ok, name: "c", expect: false }])));
test("input is required", () => assert.throws(() => validate("f", base([{ name: "a", rule: "R", op: "o", expect: 1 }])), /input/));
test("names are unique", () => assert.throws(() => validate("f", base([ok, ok])), /duplicate/));
test("error category is an UnQuery category", () => {
  assert.throws(() => validate("f", base([{ name: "a", rule: "R", op: "o", input: 1, error: { rule: "R", category: "malformed" } }])), /invalid error/);
  assert.throws(() => validate("f", base([{ name: "a", rule: "R", op: "o", input: 1, error: { code: "R" } }])), /invalid error/);
});
test("skip reasons", () => {
  const registered = { parsePath: {} };
  assert.equal(skipReason(base([]), ok as never, registered), undefined);
  assert.match(skipReason(base([]), { ...ok, op: "nope" } as never, registered) as string, /not registered/);
  assert.match(skipReason(base([]), { ...ok, requires: ["unknown-capability"] } as never, registered) as string, /requires/);
  assert.match(skipReason(base([], { typeSets: ["bson", "error"] }), ok as never, registered) as string, /type set error$/);
});
