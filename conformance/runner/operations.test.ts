import assert from "node:assert/strict";
import { test } from "node:test";
import { UnQueryError } from "@unquery/core";
import { operations } from "./operations.ts";

// Runs an operation and returns the code of the UnQueryError it throws, or undefined when it does not throw.
function errorCode(op: string, input: unknown, options: unknown): string | undefined {
  try {
    operations[op]!.run(input, options);
  } catch (error) {
    assert.ok(error instanceof UnQueryError, `expected UnQueryError, got ${String(error)}`);
    return error.code;
  }
  return undefined;
}

// `canRead` receives the full path with array indexes as numbers (`items[0].secret` is ["items", 0, "secret"]), so
// the runner's hiddenFields compare a field without an index against the path without its indexes.
test("hiddenFields: an index in the filter's path does not reach a hidden field below an array", () => {
  const hidden = { hiddenFields: ["items.secret"] };
  for (const [op, input] of [
    ["parseJson", { "items[0].secret": 1 }],
    ["parseJson", { "items[0].secret.x": 1 }],
    ["parseJson", { "items.secret": 1 }],
    ["parseJson", { items: { "@elemMatch": { secret: 1 } } }],
    ["parseSql", "items[0].secret = 1"],
    ["parseQueryString", "items[0].secret=1"],
  ] as const) {
    assert.equal(errorCode(op, input, hidden), "SEC_HIDDEN_FIELDS", JSON.stringify(input));
  }
  assert.equal(errorCode("parseJson", { "a[2].items[0].secret": 1 }, hidden), undefined); // a.items.secret is another field
  assert.equal(errorCode("parseJson", { "items[0].name": 1 }, hidden), undefined);
  assert.equal(errorCode("parseJson", { items: { "@size": 1 } }, hidden), undefined);
});

test("hiddenFields: a hidden field with an index hides that element only", () => {
  const hidden = { hiddenFields: ["items[0].secret"] };
  assert.equal(errorCode("parseJson", { "items[0].secret": 1 }, hidden), "SEC_HIDDEN_FIELDS");
  assert.equal(errorCode("parseJson", { "items[1].secret": 1 }, hidden), undefined);
});
