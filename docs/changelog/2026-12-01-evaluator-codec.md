# 2026-12-01: evaluator codec (D47, S34)

## Context

The CRUD reference library (`lingodata/crud`, `docs/decisions.md` D82) gives its memory provider a server codec with ECSON extension types. UnQuery's `createMatcher` took no codec, so a Search Query operand of an extension type (a `Rel` from `@ecson/references`, a `Decimal128` from `@ecson/bson`) was refused with `JSON_OPERANDS_IN_MODEL` instead of compared. The parsers already took one (`ParseOptions.ecson`). Spec issue S34 (`Decimal128` as an operand) was the same gap.

## What changed

- `createMatcher(filter, { ecson })` and `evaluate(filter, doc, { ecson })` (`MatchOptions`, same option name as the parsers). `condition`, `elementCondition` and `checkCondition` take an optional codec; `parseJsonFilter` and `fromModelJson` pass theirs.
- Comparison rule: a value of the caller's extension types, in the operand or in the document, at any depth, compares as its ECSON tree read without the codec (`extensionView` in `packages/core/src/operand.ts`). The tree decoded by the core codec is an `UnknownTag` (same tag and same content, D30) or, for `$numberDecimal`, a decimal (D38). A `Rel` therefore equals the same `$rel` kept as an unknown tag, and a `Decimal128` compares and orders by numeric value, also against a core `$numberDecimal`.
- Order: only `$numberDecimal` is orderable among extension types. A `Rel`, `ObjectId` or application type as a range operand fails with `ORDER_TYPES`; as a field value it never matches a range.
- Model: with the codec, the operand is checked in the caller's model, so a function or a class the codec does not know still fails with `JSON_OPERANDS_IN_MODEL`. Without the codec nothing changes.
- Bug found on the way: with the `@ecson/bson` codec, `parseJsonFilter` failed with `ORDER_TYPES` on `{"@gt": {"$numberDecimal": ...}}`, because `condition()` checked the order of a `Decimal128` without knowing the codec. Fixed by passing the parser's codec to the constructor.
- Conformance runner: supports `typeSets` `bson` and `references` (common format, section 1) with the descriptions of ECSON's vector files (`bson.decimal128`, `bson.objectId`, `rel`). 23 new cases in `conformance/vectors/core/extension-types.json`. Until now D35 said a codec could not be expressed by a vector; `typeSets` covers the official sets.
- `@ecson/bson` and `@ecson/references` (`^0.1.1`) as root `devDependencies`; `@unquery/core` still depends only on `@ecson/core`.
- Version 0.1.2 for `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion` (only `version`; not published in this session).

## Results

- `bun run verify`: build, typecheck, `test:node` 2018 pass, 0 fail, 3 skipped (the same as before); `test:bun` 25 of 25 files; conformance 1518 pass.

## Gaps and next steps

- The translators (MongoDB, PostgreSQL, Notion) take no codec yet: an extension value that is a class object keeps failing explicitly with `JSON_OPERANDS_IN_MODEL`. The same view would let MongoDB and PostgreSQL translate a `Decimal128` as the core decimal they already handle (S14, D38).
- `TYPE_UNSUPPORTED_FAIL` did not need changes: the evaluator compares every type of section 1.3.1, and unknown tags keep the comparison of D30.
- The view caches the read value per object for the life of a matcher; a mutable application class changed between two calls of the same matcher would be read with its old content.
- CRUD can drop the D82 limit once 0.1.2 is published: pass `server.codec` as `ecson` to `createMatcher`.
