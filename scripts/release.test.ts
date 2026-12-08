import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deniedVersion } from "./release.ts";

const UNPUBLISHED = ["@unquery/mongodb", "@unquery/postgres", "@unquery/notion"];

describe("release deny list", () => {
  for (const name of UNPUBLISHED) {
    test(`${name} refuses 0.1.0 to 0.1.2`, () => {
      for (const version of ["0.1.0", "0.1.1", "0.1.2"]) {
        const reason = deniedVersion(name, version);
        assert.ok(reason !== undefined, `${version} must be denied`);
        assert.match(reason, /npm never allows/);
      }
    });

    test(`${name} allows versions outside that range`, () => {
      for (const version of ["0.0.1", "0.1.3", "0.2.0", "1.0.0"]) {
        assert.equal(deniedVersion(name, version), undefined, version);
      }
    });
  }

  test("@unquery/core was never unpublished", () => {
    assert.equal(deniedVersion("@unquery/core", "0.1.0"), undefined);
  });
});
