import assert from "node:assert/strict";
import { test } from "node:test";
import * as core from "@unquery/core";
import * as mongodb from "@unquery/mongodb";

test("@unquery/core and @unquery/mongodb resolve", () => {
  assert.equal(typeof core, "object");
  assert.equal(typeof mongodb, "object");
});
