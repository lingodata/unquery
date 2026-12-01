import assert from "node:assert/strict";
import { inspect } from "node:util";
import { test } from "node:test";
import { UnQueryError } from "@unquery/core";
import { fromDescription, hostEquals } from "./describe.ts";
import { codecFor, operations } from "./operations.ts";
import { loadVectorFiles, skipReason } from "./vectors.ts";

for (const vectors of loadVectorFiles()) {
  const codec = codecFor(vectors.typeSets);
  for (const c of vectors.cases) {
    const reason = skipReason(vectors, c, operations);
    const name = `${vectors.file}: ${c.name}`;
    const operation = operations[c.op];
    if (reason !== undefined || operation === undefined) {
      test(`${name} (skipped: ${reason})`, { skip: reason }, () => {});
      continue;
    }
    test(name, () => {
      let actual: unknown;
      try {
        actual = operation.run(c.input, c.options, codec);
      } catch (error) {
        assert.ok(c.error !== undefined, `unexpected failure: ${String(error)}`);
        assert.ok(error instanceof UnQueryError, `expected UnQueryError, got ${String(error)}`);
        // error.rule is the UnQueryError code (common format, "Errors"); the category is optional.
        assert.equal(error.code, c.error.rule);
        if (c.error.category !== undefined) assert.equal(error.category, c.error.category);
        return;
      }
      assert.ok(c.error === undefined, `expected error ${c.error?.rule}, got ${inspect(actual)}`);
      const expected = (operation.expected ?? fromDescription)(c.expect);
      assert.ok(hostEquals(actual, expected), `expected ${inspect(expected, { depth: 8 })}\n   got ${inspect(actual, { depth: 8 })}`);
    });
  }
}
