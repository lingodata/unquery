# Exact types in the MongoDB translator (`@unquery/mongodb` 0.3.0)

Session 2026-12-09, request from the coordinator ("Lingo Data specs backlog"), on behalf of the author. Branch `feat/mongodb-exact-types`, worktree `~/repos/lingodata/.worktrees/unquery-exact`, from `main` (`5c3a7b8`). Nothing was pushed or published: the coordinator integrates and publishes. Companion change in the CRUD repository (`@crud-api/mongodb` 0.2.0, its D224 onward), which drops its guard query and relies on this translation.

## Context

MongoDB compares int32, int64, double and Decimal128 as one numeric family (`5` matches `5n` and a decimal `5.0`) and its `$regex` also matches a stored BSON regular expression. UnQuery's `NO_COERCION` and `PROVIDER_EXACT_OR_FAIL` require exact matches: number, `bigint` and decimal are distinct types, and `like` and `regex` match strings only. Until now the translator assumed one numeric type per field (S14), and the CRUD provider ran a guard query over the data before each read, failing when stored data mixed types (CRUD D208, S104). The author rejected the guard: a refusal must never depend on stored data. S104 proposed to emit the type guards in the translation itself.

Analogy: before, a librarian looked through the whole shelf for books in other languages before answering a question, and refused if any was there. Now the question itself says "only books in Portuguese", so the answer is right whatever the shelf holds.

## Decisions

1. D53: every comparison with a number, `bigint` or decimal operand, and every `like` and `regex`, also restricts the stored value to the operand's BSON types (`int`/`double`, `long`, `decimal`, `string`).
2. The restriction holds for the same value the operator compares. MongoDB applies each operator of a condition to the candidates on its own, so `{ f: { $eq: 5n, $type: "long" } }` matches `f: [5, 7n]` (checked). Each array on the path is entered with `$elemMatch` (one element for every operator), and a value that is no array is read after `$not: { $type: "array" }`: two branches per segment, 2^n leaves for n segments, at most six segments.
3. `ne` and `nin` are the `$nor` of the exact `eq` and `in`; `in` groups its values by numeric family; `all` and the `elemMatch` value form carry the types inside their own `$elemMatch`.
4. Array and object operands holding numbers (whole arrays, objects, DBRefs with numeric `$id`, `{ $rel }` documents of a provider) keep the plain condition for the index and add an `$expr` that walks the path as the model does and checks `$type` at each numeric position after equality.
5. Refused statically (`PROVIDER_EXACT_OR_FAIL`), never by reading data: such operands inside `elemMatch` (no `$expr` inside `$elemMatch`, and there `$id` is read as a literal), and typed comparisons on paths of more than six segments.
6. Query operators only for scalars, so indexes still apply; numeric ranges over mixed fields read the keys of every numeric type before `$type` drops the others.
7. `@unquery/mongodb` 0.3.0 alone; `@unquery/core` stays 0.2.0.

## What changed

- `packages/mongodb/src/translate.ts`: type families, `typedAt`, `$expr` path walk for structured operands, `eq`/`ne`/`in`/`nin`/ranges/`like`/`regex`/`all`/`elemMatch` rewritten on them, a context that knows when a condition is inside `elemMatch`. `src/ejson.ts`: comment of S14.
- Tests: `test/exact-types.test.ts` (new, real MongoDB), `test/forms.ts` (expected forms for unit tests), unit tests and `integration.test.ts` adjusted, refusals tested.
- Vectors: 73 expectations of `vectors/mongodb` change shape (none switches between success and failure), 16 new cases (`D53: ...`).
- CI: `.github/workflows/mongodb.yml` runs the new test on Node and Bun, and gains a single-node replica set job.
- Docs: `packages/mongodb/README.md` (mapping, refusals, index use), D53 in `docs/decisions.md`, S14 resolved in `docs/spec-issues.md`, this file and `CHANGELOG.md`.

## Results

- `bun run verify` passes: `test:node` 1609 tests (1608 pass, 1 skip, with `UNQUERY_MONGODB_URL` set), `test:bun` 24 of 24 files, conformance 1176 of 1176.
- MongoDB 8.3 (Docker), standalone and single-node replica set, Node and Bun: `exact-types.test.ts` compares 207 listed filters and a seeded sweep of 400 (200 conditions and their negations) over 40 documents with the evaluator: all equal, none refused; 190 of the listed filters select some documents but not all. The translator of 0.2.0 differs from the evaluator on 400 of these 607 filters. `integration.test.ts` passes on both deployments.
- `explain` with indexes on `f`, `a.b`, `s` and `w`: index scans for `eq`, ranges, `in`, `like`, dotted paths and whole-array equality.

## Gaps and next steps

- The forms are larger than before (an `$or` per segment); a provider that knows a field is never an array could ask for a shorter form, if the author wants such a hint later.
- Symbols and BSON `undefined` still compare as strings and `null` in MongoDB; no encoder writes them and the CRUD provider refuses to read them.
- After publication of 0.3.0, the CRUD repository fixes its lock to it.
