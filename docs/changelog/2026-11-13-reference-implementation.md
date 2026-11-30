# UnQuery reference implementation (2026-11-12 to 2026-11-13)

Summary of the session that built the UnQuery 0.1.0 reference implementation in a new repository, on the `feat/reference-implementation` branch. Details of each decision are in `docs/decisions.md` (Dnn) and of each spec gap in `docs/spec-issues.md` (Snn).

## Goal

Deliver `@unquery/core` (model, three syntaxes, in-memory evaluator, security limits), three translators (`@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion`) and conformance vectors in JSON, each vector linked to a spec rule code. The spec in `spec/` was not changed.

## Main events

1. **Plan.** The design (`docs/superpowers/specs/2026-11-12-implementation-design.md`) and the plan (`docs/superpowers/plans/2026-11-12-unquery-reference-implementation.md`) were written before the code. The plan had two phases: the first without depending on ECSON, the second with the integration.
2. **ECSON notice.** During the session the coordinator warned that `@ecson/core` was stable (commit `b10ef6b`) and that a common vector format existed. The plan was amended: operands become ECSON values (D21), the vectors adopt the common format (D22) and task 12 (vectors) was absorbed by tasks 8, 9 and 10, to avoid writing the vectors twice.
3. **Task execution order:** 1, 2, 3, 11, 4, 5, 6, 7, 8, 9, 10, 13.
   - 1: monorepo structure.
   - 2: paths, errors and conformance runner.
   - 3: model, value semantics and evaluator.
   - 11: ECSON operands and common vector format (moved earlier by the notice).
   - 4, 5, 6: JSON, SQL and query string parsers.
   - 7: security options and the core's conformance declaration.
   - 8: MongoDB translator (8a without types, 8b with typed operands, vectors and README).
   - 9: PostgreSQL translator (9a columns, 9b JSONB paths, 9c vectors and README).
   - 10: Notion translator (10a translator, 10b vectors and README).
   - 13: documentation, final coverage and this changelog.
4. **Bun 1.2.19 bug with several files.** Bun 1.2.19's `node:test` drops results when several files run in a single execution (a failure in the first file was not reported, measured with two minimal files). `test:bun` now runs `scripts/test-bun.ts`, one file per process (D29).
5. **PGlite adoption.** With no Docker or PostgreSQL server on the machine, the SQL forms of task 9a had never been executed. The coordinator approved `@electric-sql/pglite` (PostgreSQL 18 in WebAssembly) as a development dependency (D02). The first test found an invalid form (D26) and the differential test against the evaluator (123 `evaluate` vectors plus about 28 thousand cross checks) now runs on every execution of `test:node` and `test:bun`.
6. **Session interruptions.** The controller's turn was interrupted once by a dropped session, and reviewer subagents hung because of high machine load and API timeouts. The coordinator directed to continue from the last commit, redispatch the same step and only end with the final summary. The review of task 7 was done by the controller on the diff. Tasks 8, 9 and 10 were split into smaller steps at the coordinator's request.
7. **History rewrite.** The commit trailers from `f026da6` onward were fixed with `filter-branch` to the right template; because of this, the SHAs in the session log in `.superpowers/sdd/` prior to that date do not match the final history.
8. **Closing (task 13).** Vectors that were missing (`bigint`, `instant`, `plaindate`, `plaindatetime` and `plaintime` columns in PostgreSQL; `NaN` and `Infinity` in MongoDB, via `{"$number":"NaN"}`), root README, coverage regenerated without a `missing` rule and this document.

9. **Final branch review and fixes.** The final review (more capable model) found one critical defect and four important ones, all fixed and checked in a scoped review:
   - MongoDB `@all` and `@size` on a path with more than one segment now fail (`PATH_ARRAYS`): MongoDB applies `$all` as an `$and` over the values, which matched too many documents;
   - the translators now validate each condition with the core's `checkCondition` (a hand-built node with `gte null` became `$gte: null` in MongoDB, which matches missing values);
   - PostgreSQL: ranges on numeric columns do not match `NaN`, and JSONB paths treat the special numbers stored as `{"$number": ...}` (`-0`, `Infinity`, `-Infinity`, `NaN`) like the evaluator;
   - the translators declare level and sets (`CONFORMANCE_DECLARE`): MongoDB and PostgreSQL "Core + Array"; Notion without the Core level (`like` and `size` are missing);
   - numeric overflow in the SQL syntax now fails with `JSON_OPERANDS_ECSON`, and very deep hand-built filters fail with `SEC_LIMITS_FAIL` instead of overflowing the stack.
10. **Rebase onto the current spec.** The branch was rebased onto `main` `94bd894` (new section 6.3 with the `SPEC_SEMVER` rule, marked as not testable in the coverage report).

## Summary of decisions (docs/decisions.md)

- Tools and packages: D01 tests with `node:test`; D02 dependencies (ECSON, PGlite); D03 resolution between packages through the `source` condition; D04 erasable TypeScript syntax.
- Model: D05 model types; D06 JSON form of the model; D07 normalization; D08 operand validation; D09 errors and categories.
- Evaluator (oracle): D10 path resolution; D11 matching a condition; D12 equality and order; D13 `like`; D14 `regex`; D15 supported sets; D28 `Temporal.Duration` equality.
- Syntaxes: D16 JSON; D17 SQL; D18 geospatial in the parser; D19 query string; D31 JSON parser details; D32 SQL parser details.
- Security and API: D20 limits and hidden fields; D33 malformed form and public API (`TypeError`).
- ECSON: D21 decoding point; D29 consuming `@ecson/core` and Bun 1.2.19; D30 opaque Temporal and `UnknownTag`.
- Conformance: D22 common vector format; D23 conformance declaration.
- Translators: D24 common rules; D25 MongoDB; D26 PostgreSQL; D27 Notion.

## Summary of spec issues (docs/spec-issues.md)

- S01: arrays in paths (the whole array is also compared, one level of unwrapping).
- S02: several conditions on the same array apply to different elements.
- S03: object equality (key order does not matter).
- S04: numbers and numeric types (`1` and `1.0` are equal; `$bigint` is another type).
- S05: string order by Unicode code point.
- S06: ranges with non-orderable operands are an error.
- S07: `%` and `_` in `like` are always wildcards.
- S08: a mixed object in a query string value fails, without falling back to text.
- S09: empty collections (empty logical arrays and `@all: []` are an error; `{}` matches everything).
- S10: whitespace in SQL is only space and tab; keywords require a boundary.
- S11: comparisons with `NULL` in SQL.
- S12: an invalid typed literal in the query string fails.
- S13: `$undefined` as a field value is present and has its own type.
- S14: MongoDB compares numeric types as a family; the translator assumes one type per field.
- S15: MongoDB compares documents by key order; an object with more than one key fails.
- S16: Notion semantics are not documented; explicit complements and `like` not supported.
- S17: `@regex` is not supported by any translator.
- S18: `@all` and `@size` only match on fields that are arrays.
- S19: unknown `@` parameter (`known` flag, strict mode fails).
- S20: regex complexity limited by the size of `source`.
- S21: lone UTF-16 surrogates and a trailing dot in paths are rejected.
- S22: `in` with `null` in the list follows `eq null`.
- S23: empty GeoJSON, `bbox` and foreign members are rejected.
- S24: `NOT NOT` in SQL is rejected literally.
- S25: decimal equality (`$numberDecimal`) differs between PostgreSQL and the evaluator.

## Lessons learned

- SQL code that has never been executed hides errors: running the PostgreSQL translator on a real PostgreSQL in WebAssembly found an invalid form in the first test and provided an oracle for the comparison with the evaluator.
- An in-memory evaluator as a semantics oracle (D10 to D14) allows differential tests: the same `evaluate` vector serves the evaluator and the execution of the generated SQL.
- Two values of the same JSON text can have different types: the JSON syntax can express typed operands as ECSON trees (`{"$bigint":"42"}`, `{"$plaindate":"2024-01-15"}`, `{"$number":"NaN"}`); the belief that it could not delayed these vectors until task 13.
- Notion analogy: its filter only has ready-made fields, with no true or false constant; so `FALSE` becomes a contradiction on the first property and the complements are written explicitly, without negating conditions already translated.
- ECSON's common vector format served as the base and was adopted without changes; what is specific to UnQuery (operations, error categories) stayed in `conformance/README.md`.
- Failing is better than approximating: every translator fails with `OPS_UNSUPPORTED_FAIL` or `NO_COERCION` when the source does not represent the operand exactly.

## Gaps and workarounds

- No execution against a MongoDB server, a PostgreSQL server or the real Notion API: there was no mongod or Docker. The MongoDB (`UNQUERY_MONGODB_URL`) and PostgreSQL (`UNQUERY_POSTGRES_URL`) integration tests are skipped without the environment variable (these are the 3 skipped tests of `test:node`). PostgreSQL was covered by PGlite; MongoDB and Notion only by vectors and model tests.
- Notion semantics not confirmed (S16): behavior of `does_not_*` on an empty property, case sensitivity in `equals` and `contains`, and a `date` property treated as date only. The workaround is explicit complements with `is_empty` and the refusal of `like`.
- Decimals (S25): PostgreSQL compares `numeric` by value (`1.0 = 1.00`) and the evaluator compares the raw text of the tag.
- MongoDB never executed on a real server: the final review recommends running the integration test before publishing, especially nulls and missing values across arrays. Known divergence, not handled; ranges with a decimal operand are rejected.
- Types with no agreed mapping for MongoDB (Temporal, `Set`, `Map`, bytes, `undefined`, `RegExp`) fail with `NO_COERCION`; `$oid` and `$numberDecimal` pass as EJSON because `@ecson/bson` was not available.
- `@ecson/core` went from commit `b10ef6b` to `32d7af2` (frozen copy `ecson-core-32d7af2`, D29): Temporal only in canonical form (D30), `decode` rejects nodes outside JSON, `maxDepth` a finite integer, `UnknownTag` with a JSON value. It broke only tests and one vector with non-canonical text (`…00.500Z`, `[u-ca=iso8601]`); the UnQuery code that discarded `[u-ca=iso8601]` was removed. `@ecson/core` is still a frozen copy through `file:` (D29); replacing it with an npm version depends on publication.
- Bun 1.2.19 instead of the 1.3.3 requested in the project spec; `test:bun` runs one file per process.
- Geospatial set not supported (operands are only validated as GeoJSON, `GEO_GEOJSON`).

## Next steps

- Run the integration tests against a real MongoDB and PostgreSQL (set `UNQUERY_MONGODB_URL` and `UNQUERY_POSTGRES_URL`) and test the Notion translator against the real API, to confirm S16.
- Replace `@ecson/core` through `file:` with a published version when one exists, and use `@ecson/bson` to map `$oid` and `$numberDecimal` with types.
- Reevaluate `test:bun` on a newer Bun, to go back to a single call.
- Decide on decimals (S25) and on ranges with a decimal operand together with the spec.
- Decide whether the geospatial set goes into any translator.
- Bring the gaps S01 to S25 that deserve normative text to the spec.
- Publish the packages when ECSON is published.
