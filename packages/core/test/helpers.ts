import assert from "node:assert/strict";
import { UnQueryError } from "@unquery/core";

/** Asserts that `fn` throws an UnQueryError with the given code (and category, when given). */
export function assertCode(fn: () => unknown, code: string, category?: string): UnQueryError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof UnQueryError, `expected UnQueryError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (category !== undefined) assert.equal(error.category, category);
    return error;
  }
  assert.fail(`expected UnQueryError ${code}, but nothing was thrown`);
}
