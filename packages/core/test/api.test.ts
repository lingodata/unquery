import assert from "node:assert/strict";
import { test } from "node:test";
import * as core from "@unquery/core";

test("conformance declaration (D23)", () => {
  assert.deepEqual(core.conformance, { spec: "unquery", version: "0.3.0", level: "Core", sets: ["Array", "Regex"] });
  assert.ok(Object.isFrozen(core.conformance));
});

test("public API surface (runtime values)", () => {
  assert.deepEqual(
    Object.keys(core).sort(),
    [
      "UnQueryError", "parsePath", "formatPath", "and", "or", "nor", "not", "condition", "CORE_OPERATORS", "OPERATOR_SETS",
      "assertSupported", "checkCondition", "forEachCondition", "typeOf", "valuesEqual", "compareValues", "MISSING", "candidates", "evaluate",
      "createMatcher", "evaluatorOperators", "parseJsonFilter", "parseSqlFilter", "parseQueryString", "checkLimits",
      "assertReadable", "assertBuiltinDepth", "toModelJson", "fromModelJson", "conformance", "elementCondition", "likeTokens", "LIKE_ANY",
      "LIKE_ONE", "parseDecimal", "compareDecimals", "withCollation", "collationKey", "COLLATION_OPERATORS", "DEFAULT_COLLATION", "foldCase",
      "isNamedCollation", "NAMED_COLLATIONS", "stripMarks", "unsupportedCollation", "assertRegexComplexity", "regexComplexity",
      "DEFAULT_MAX_REGEX_COMPLEXITY",
    ].sort(),
  );
});
