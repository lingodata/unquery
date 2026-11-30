import assert from "node:assert/strict";
import { test } from "node:test";
import * as core from "@unquery/core";

test("@unquery/core resolves", () => {
  assert.equal(typeof core, "object");
});
