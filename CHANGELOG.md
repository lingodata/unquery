# Changelog

## 2026-11-13

- Reference implementation of UnQuery 0.1.0: `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres` and `@unquery/notion`, with conformance vectors and a coverage report. Session summary, decisions, spec issues, gaps and next steps in [`docs/changelog/2026-11-13-reference-implementation.md`](docs/changelog/2026-11-13-reference-implementation.md).

## 2026-11-27

- Dependency `@ecson/core` switched to commit `c94d306` (values outside the model now follow `JSON.stringify` in ECSON; UnQuery still fails with `JSON_OPERANDS_ECSON` in the default codec). Summary in [`docs/changelog/2026-11-27-ecson-c94d306.md`](docs/changelog/2026-11-27-ecson-c94d306.md).
- Spec rule `JSON_OPERANDS_IN_MODEL` (S26 resolved): an operand outside the ECSON model makes the filter fail on evaluation, in the translators and in `toModelJson` (also with a caller codec), with the code `JSON_OPERANDS_IN_MODEL`; it never becomes `null` and is never omitted. 62 new vectors. Summary in [`docs/changelog/2026-11-27-json-operands-in-model.md`](docs/changelog/2026-11-27-json-operands-in-model.md).
- 2026-11-27: gaps S01 to S05, S07 and S25 decided by the author: index in paths (`items[0].price`), array rules, `@elemMatch` in the Array set, equality and order (Unicode code point, decimals by value), `\` escape in `@like`
- 2026-11-27: gaps S06, S08 to S13, S18, S22 and S24 decided: orderable types, empty lists fail, query string value does not fall back to text, line break and chained NOT in SQL, = NULL, `undefined` as absent, `in` with null, Array set only on arrays
- 2026-11-27: last UnQuery gaps: `@regex` passed to the source dialect, GeoJSON per RFC 7946 (bbox and extra members ignored), valid Unicode characters in the grammar, MongoDB and Notion notes for providers, regex complexity measures
- 2026-11-27: implementation interpretations taken to the spec: index uses the element as is (PATH_ARRAYS), complements on an empty array follow NULL_NE (PATH_ARRAY_EMPTY), `undefined` as operand and element (NULL_UNDEFINED_OPERAND), order of `$zoneddatetime` and `$duration` and non-orderable values (ORDER_TEMPORAL), `@elemMatch` forms (ELEM_MATCH_FORMS), flags `d`, `g` and `y` ignored (REGEX_DIALECT)
- New spec rules from the three rounds of 2026-11-27 (S01 to S18 and S20 to S25 resolved): index in paths, `@elemMatch`, `LIKE_ESCAPE`, decimals by value, `ORDER_TYPES`, `undefined` as absent, `JSON_EMPTY_LISTS`, chained `NOT` and CR/LF in SQL, `@regex` in the source dialect (MongoDB and PostgreSQL now declare Regex) and GeoJSON with `bbox`. 433 new vectors, coverage with no rule missing, checked on real MongoDB 8 and PostgreSQL 17. Summary in [`docs/changelog/2026-11-27-rules-s01-s25.md`](docs/changelog/2026-11-27-rules-s01-s25.md).

## 2026-11-30

- Spec review (report of 2026-11-27, part C): 7 errors fixed (Rationale of 4.3, complements on arrays, `PATH_ARRAY_EMPTY`, brackets and RFC 3986, names from U+0020, regex `y` flag, names with index in SQL), rules that accumulated split obligations, and doubts resolved by a rule or a recorded decision (`$number`, `$zoneddatetime`, `@size`, unsupported type). 20 new rules (62 to 82), no old code renamed.
- Author decisions on the review (83 rules): `undefined` inside an operand makes the filter fail, except in the `in`/`nin` list (`NULL_UNDEFINED_IN_OPERAND`); `eq undefined` does not match `[undefined]`
- 2026-11-30: specs reviewed and approved by the author (`reviewed: 2026-11-30` in all sections)
- Libs in the review of 2026-11-30: the `y` flag anchors the regex to the start of the string in the evaluator and fails on MongoDB and PostgreSQL (`REGEX_FLAGS`, `REGEX_UNSUPPORTED_FAIL`); `undefined` inside an operand fails (`NULL_UNDEFINED_IN_OPERAND`); `eq undefined` does not match `[undefined]`; an `undefined` element of the document is `null` on PostgreSQL too (`NULL_UNDEFINED_ELEMENT`); CR/LF after `TIMESTAMP`/`DATE`; codes `SQL_TYPED_LITERAL_INVALID`, `ELEM_MATCH_OPERAND`, `GEO_GEOJSON_EMPTY`. 72 new vectors, coverage with no testable rule without a vector, integration checked on MongoDB 8 and PostgreSQL 17. Gaps S35 to S38. Summary in [`docs/changelog/2026-11-30-review.md`](docs/changelog/2026-11-30-review.md).
- 2026-11-30: implementation gaps S35 to S38: `eq undefined` follows PATH_ARRAYS, `undefined` in operand `$set`/`$map` fails, missing `undefined` member in object equality, empty coordinates and short lines/rings
- S35 to S38 resolved by the spec: `eq undefined` follows the array rule like `eq null` (evaluator; PostgreSQL now translates; MongoDB translates a one-segment path as `$exists: false` and fails on longer ones) and `undefined` inside operand `$set`/`$map` fails. 21 new vectors, integration checked on MongoDB 8 and PostgreSQL 17. Summary in [`docs/changelog/2026-11-30-s35-s38.md`](docs/changelog/2026-11-30-s35-s38.md).
- 2026-11-30: code and specs under Apache 2.0 (before, code was MIT), copyright 2026 Gustavo Gondim
- 2026-11-30: family name as LingoData
- [First npm publication preparation](docs/changelog/2026-11-30-npm.md): version 0.1.0, metadata, `@ecson/core` from npm, `@unquery/source` condition, negative zero vector, `bun run link-local`, `release.yml` workflow (token or trusted publishing)
- 2026-11-30: [translation to English](docs/changelog/2026-11-30-english.md): READMEs, CHANGELOG, session summaries, decisions, spec issues, plans and design notes translated from Portuguese; files with Portuguese names renamed.
- 2026-11-30: [published manifests without the source condition](docs/changelog/2026-11-30-publish-exports.md): 0.1.1 of all packages; `exports` in the tarball without `@unquery/source`, tarball check for files outside the package, `release.yml` with trusted publishing only

## 2026-12-01

- Evaluator codec (D47, S34 resolved in the evaluator): `createMatcher(filter, { ecson })` and `evaluate(filter, doc, { ecson })` compare values of ECSON extension types (`Rel`, `Decimal128`, `ObjectId`, application types) as their ECSON trees read without the codec; `Decimal128` is ordered by numeric value. The JSON parser with the `@ecson/bson` codec no longer refuses a `Decimal128` range operand. The conformance runner supports `typeSets` `bson` and `references`; 23 new vectors. Version 0.1.2 of all packages. Summary in [`docs/changelog/2026-12-01-evaluator-codec.md`](docs/changelog/2026-12-01-evaluator-codec.md).
- [Translators removed](docs/changelog/2026-12-01-remove-translators.md) (D48): `@unquery/mongodb`, `@unquery/postgres` and `@unquery/notion` leave the repository and return with the CRUD API providers; last state in the tag `translators-0.1.2`. Rules only a provider can meet appear in `COVERAGE.md` as "provider rule, no provider in this repository" (6 rules); `core` coverage unchanged.
- 2026-12-01: `@unquery/core` 0.1.3: README without the removed translators, no code changes.

## 2026-12-02

- [ECSON 0.2.0](docs/changelog/2026-12-02-ecson-0.2.0.md) (D49): `@unquery/core` 0.2.0 on `@ecson/core` `^0.2.0`, whose default codec has the References and Error type sets. Without a codec, `$rel` is a `Rel` and `$error` an `Error`, both in the model and compared as their ECSON trees read with the core type set only; with the sets turned off, the 0.1.x behavior holds. `@ecson/references` removed. The conformance runner gives each file a codec with exactly its `typeSets`; 24 new vectors. `scripts/release.ts` packs workspace dependencies at the checkout version.

## 2026-12-08

- [MongoDB translator back](docs/changelog/2026-12-08-mongodb.md) (D50 to D52): `@unquery/mongodb` 0.2.0 restored from `translators-0.1.2` on `@unquery/core` 0.2.0 and ECSON 0.2.0, for the MongoDB provider of the CRUD API. The translator takes the parser's codec (`{ ecson }`, S34): BSON values of `@ecson/bson` become their canonical Extended JSON v2 forms, a `$rel` collection object with one `id` becomes a DBRef, and a `nativeValue` hook gives the provider's form for other types; `encodeValue` writes documents to store with the same mapping. The six provider rules have vectors again (182 MongoDB vectors). Integration checked on MongoDB 8.3; CI job with `mongo:8`, filtered by path. `scripts/release.ts` refuses the unpublished 0.1.0 to 0.1.2 of the translators. Not published (first publication of a new npm package needs a token).

## 2026-12-09

- [Exact types in the MongoDB translator](docs/changelog/2026-12-09-mongodb-exact-types.md) (D53, S14 resolved): `@unquery/mongodb` 0.3.0 restricts every numeric, `like` and `regex` comparison to the operand's BSON types for the same value it compares (`$elemMatch` per array, `$not: { $type: "array" }` otherwise; `$expr` for array and object operands holding numbers), so one query is exact whatever the stored types; forms without an exact query fail at translation (`PROVIDER_EXACT_OR_FAIL`). Checked on MongoDB 8, standalone and replica set.

## 2026-12-10

- [PostgreSQL translator back](docs/changelog/2026-12-10-postgres.md) (D54 to D58, S39 open): `@unquery/postgres` 0.2.0 restored from `translators-0.1.2` on `@unquery/core` 0.2.0 and ECSON 0.2.0, for the PostgreSQL provider of the CRUD API. Fields map to typed columns only (the `jsonb` document column is gone): `nullAs: "missing"` reads SQL `NULL` as a missing field, `column` may name a composite type member (`("_meta")."version"`), `bytes` and `uuid` columns, `unmapped`, and the `ecson`, `nativeValue` and `escapeName` options. Exact by construction: each column holds one model type, so an operand of another type matches nothing; numbers bind as `float8`, strings compare `COLLATE "C"`, values a column cannot hold fold at translation time; `json` columns rely on the caller's storage contract. Exact-types test over every column kind on PGlite (PostgreSQL 18) and `postgres:18`; CI job `postgres.yml`, path-filtered. Not published.

## 2026-12-13

- [Spec versions and S39](docs/changelog/2026-12-13-spec-versions.md) (D59, D60): UnQuery 0.1.1, the SQL cells of the note "For providers" under `NO_COERCION` depend on the storage convention (S39 resolved, its reference to the CRUD PostgreSQL provider corrected); a "Changes" section (8) records each version by rule code, and new rules carry `since`.

## 2026-12-15

- [Text collations](docs/changelog/2026-12-15-collation.md) (D61 to D63): UnQuery 0.2.0, section 1.3.2: the named collations `exact` (default), `case-insensitive` and `case-accent-insensitive`, native collations named by providers, `@collate` in JSON, `COLLATE 'name'` in SQL and the `~` query string shortcut (`COLLATION_*`, `JSON_COLLATE`, `SQL_COLLATE`, `QS_COLLATE_SHORTCUT`); `@unquery/core` 0.3.0 evaluates the named collations exactly, `@unquery/postgres` 0.3.0 honours them with `casefold` and the `Mn` ranges and native `postgres:<name>` collations, `@unquery/mongodb` 0.4.0 returns the query's `collation` option (`toMongoQuery`) for native `mongodb:<locale>[/<strength>]` collations and refuses the named ones. Not published.

## 2026-12-16

- Security audit fixes that change no contract (D64): `like` with a literal run of hundreds of thousands of code points no longer throws `RangeError` in the evaluator; the core README documents that `canRead` receives array indexes as numbers, and the conformance runner's `hiddenFields` skip them; workflows pin actions by commit SHA and tools at exact versions, the release requires a matching `bun.lock` when every dependency is on npm, grants `id-token: write` to the publish job only and refuses commits that are not on `main`. No package version changes.
- [Security audit fixes, contract](docs/changelog/2026-12-16-security-contract.md) (D65 to D67): UnQuery 0.3.0, `SEC_LIMITS` also names `like` length, consecutive quantifiers and backreferences; `@unquery/core` 0.4.0 limits regex complexity by default (`maxRegexComplexity`, 2) and adds `maxLikeLength`; `@unquery/mongodb` 0.5.0 translates `like` with atomic groups (fixes silent false negatives on long strings) and checks the regex limit, as does `@unquery/postgres` 0.4.0.
- On ECSON 0.3.0: `@ecson/core` and `@ecson/bson` `^0.3.0` in `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres` and the workspace (ECSON 0.3.0 limits `$bigint` digits and registered symbols by default). The package versions of D65 to D67 stay.
