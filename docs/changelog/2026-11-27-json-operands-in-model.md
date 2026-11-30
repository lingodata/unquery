# Session of 2026-11-27: rule `JSON_OPERANDS_IN_MODEL`

Branch `json-operands-in-model` (from `main` `39d829c`). No push and no change to the `spec/` folder.

## Goal

Implement the new spec rule (`02-json-syntax.md`, commit `39d829c`): an operand that ECSON would serialize with loss (outside the model, such as a function) makes the filter fail on evaluation, on translation and on conversion to another representation (such as the model's JSON form), and it never becomes `null` and is never omitted. Resolves S26.

## What was done

1. `packages/core/src/operand.ts`: `assertInModel(value, path?)` checks the operand with the strict central codec (ECSON `onOutOfModel` report that stops at the first entry) and fails with `UnQueryError("JSON_OPERANDS_IN_MODEL", "operand")`, with the field path and the position inside the operand in the message. `encodeOperand(value, codec)` with a caller codec encodes once and walks the value together with the tree: types and classes registered in the codec count as model; the rest follows the central model.
2. `packages/core/src/model.ts`: `checkCondition` (called by the evaluator and by the three translators) now checks the operand against the model, after the path and the operator and before the operator rules. `condition()` still does not check (D35).
3. `packages/core/src/model-json.ts`: `toModelJson` fails with `JSON_OPERANDS_IN_MODEL` and the field path, also with a caller codec (which before followed the `JSON.stringify` policy, D34).
4. Unit tests: core (`operand`, `model-json`, `evaluate`, `json`) and translators (MongoDB, PostgreSQL with document path and typed column, Notion).
5. Conformance: operations `evaluateModel`, `toModelJson`, `translateMongoModel`, `translatePostgresModel` and `translateNotionModel` (model with operands in value description); `host` descriptions (13 names from section 4.1 of the common format) and `toJSON` in the runner; 62 vectors in `conformance/vectors/{core,mongodb,postgres,notion}/operands-in-model.json`; `conformance/README.md` and `COVERAGE.md` updated.
6. Documentation: D35 in `docs/decisions.md` (D34 points to it), S26 marked as resolved in `docs/spec-issues.md`, `packages/core/README.md`.

## Decisions

- Error code: `JSON_OPERANDS_IN_MODEL` (the `code` of `UnQueryError` is always the rule code, D09), category `operand`. A value that ECSON cannot serialize at all (circular, well-known symbol, more than 1000 levels) keeps `JSON_OPERANDS_ECSON`, because it is not a lossy serialization.
- The check stays in `checkCondition` and in `toModelJson`, not in `condition()`: the constructor does not know the codec of a parser, which can deliver extension types that are class objects. The rule asks for failure on evaluating, translating or converting.
- The evaluator and the translators do not receive a codec: they use the central model. An extension value that is a class object fails in them with `JSON_OPERANDS_IN_MODEL`; before, it did not work either (identity in the evaluator, `NO_COERCION` in the translators).
- Caller codec in `toModelJson`: a node written with a tag that is not central counts as model; a central tag is not enough (an object whose `toJSON` returns `Date`).

## Results

- `bun run typecheck`: no errors.
- `bun run test:node`: 1427 tests, 1424 pass, 0 fail, 3 skipped (optional integrations with real MongoDB and PostgreSQL). Before: 1351.
- `bun run test:bun`: 23 of 23 files; 1424 pass, 0 fail, 3 skipped.
- `bun run conformance`: 956 tests, 956 pass (before 892).
- `bun run coverage`: 42 rules; 33 covered, 0 only skipped, 0 without a vector, 5 not testable, 4 optional unsupported. `JSON_OPERANDS_IN_MODEL`: 62 cases (core 37, mongodb 8, postgres 9, notion 8).
- `bun run test:temporal`: 334 of 334.
- Manual mutation test: turning off the check in `checkCondition` makes 46 vectors fail.

## Learnings

- The common vector format already had the language for values outside the model (`host`, section 4.1); what was missing was an input form that does not go through the JSON syntax. Operations on the model solve this without changing the format.
- Walking the value and the tree side by side avoids encoding each subtree again to ask whether the caller codec recognizes it (the first version took 6.6 s on a 3000-level operand; the final one, 4 ms).

## Gaps and pending items

- The caller codec case cannot be expressed as a vector (the format does not describe codecs or application types); it stays in the unit tests.
- What the `serialize` of a caller type does with the content of the value is the responsibility of that type.
- Integration into `main` (rebase and worktree removal) is left to the coordinator.
