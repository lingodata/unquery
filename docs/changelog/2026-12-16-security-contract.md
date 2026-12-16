# Security audit fixes, contract (UnQuery 0.3.0)

Session 2026-12-16, on behalf of the author's coordinator (items A, B and C of the triage of the security audit of 2026-12-15, approved by the author on 2026-12-16). Branch `fix/security-contract`, not pushed.

## What changed

1. **Spec 0.3.0**, section 5.2: `SEC_LIMITS` (MAY) also names the length of `like` patterns, consecutive quantifiers and backreferences; the rationale explains polynomial patterns, `like` and query time limits. Section 8.1 records the change.
2. **`@unquery/core` 0.4.0** (D65, D66): `Limits.maxRegexComplexity`, on by default with 2, measured by `regexComplexity` and checked by the parsers, `fromModelJson`, `createMatcher` and `evaluate` (`MatchOptions.maxRegexComplexity`); `Limits.maxLikeLength`, off by default. New exports `regexComplexity`, `assertRegexComplexity`, `DEFAULT_MAX_REGEX_COMPLEXITY`.
3. **`@unquery/mongodb` 0.5.0** (D65, D67): the regex limit in `toMongoFilter`/`toMongoQuery` (`MongoOptions.maxRegexComplexity`); `like` with two or more `%` uses atomic groups, which fixes silent false negatives of MongoDB on long strings.
4. **`@unquery/postgres` 0.4.0** (D65): the regex limit in `toPostgresWhere` (`PostgresOptions.maxRegexComplexity`).
5. **Vectors**: every file declares spec 0.3.0; 15 core security cases, 4 MongoDB, 2 PostgreSQL. The runner passes `limits.maxRegexComplexity` to the evaluator and the MongoDB translator.
6. READMEs of the three packages, the conformance README, S20 in `docs/spec-issues.md`.

## Decisions taken alone

- The complexity measure and the default of 2 (D65), with the email false positive accepted; `Infinity` as the off switch.
- `maxLikeLength` off by default and counted in UTF-16 code units, as `maxRegexLength`.
- No new SHOULD rule in the spec for a default limit: the author approved the default for the library, not a spec rule.
- The default also applies to consumers (evaluator, translators), not only to the parsers, so hand-built filters are checked.

## Verification

- Build, typecheck, `test:node`, `test:bun` and the conformance runner pass.
- MongoDB 7.0 and 8.3, PostgreSQL 18 integration (`UNQUERY_MONGODB_URL`, `UNQUERY_POSTGRES_URL`) pass; the new MongoDB `like` test fails on the plain pattern on both MongoDB versions.

## Open

- The CRUD specification cites UnQuery's limits; it must cite spec 0.3.0 and the new default.
