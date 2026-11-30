# UnQuery: reference implementation (design)

Design written on 2026-11-12 by the coordinator (the agent of the LingoData spec review session), based on decisions by the author, Gustavo Gondim. Intended for the agent that will plan and build the packages in this repository.

## 1. Intent and rationale

UnQuery is a universal filter language: an **abstract filter model** (conditions and logical combinations over the fields of a document) with two syntaxes, JSON (inspired by MongoDB, with `@` operators) and a restricted SQL with a closed ABNF grammar, plus a mapping to query strings. Providers translate the model to each data source, and the user's text is never passed through to the source. It is the search language of the CRUD API and is useful on its own. The spec has been reviewed and lives in `spec/` (version `0.1.0`, status draft). It now needs a reference implementation in TypeScript and translators for the three sources of the family's first release: MongoDB, PostgreSQL and Notion.

## 2. Goals, non-goals and anti-goals

### Goals

1. Package `@unquery/core`:
   - abstract filter model and validation (spec section 1), with field paths in dot notation and quoted segments, `null` and absence semantics in two-valued logic, without type conversion;
   - parser for the JSON syntax (section 2), with operands read as ECSON;
   - parser for the SQL syntax (section 3), from the ABNF grammar, with typed literals (`TIMESTAMP`, `DATE`), always converted to the model;
   - query string mapping (section 4): `@` keys as control parameters, `@q`, combination by AND, WHATWG decoding, list of ignored keys;
   - security (section 5): optional limits that fail (never truncate), rejection of fields the client cannot read (hook for the caller);
   - an unsupported operator fails (`OPS_UNSUPPORTED_FAIL`); optional sets (Array, Regex, Geospatial) are complete or absent;
   - an **in-memory evaluator** of the model (applies a filter to JavaScript objects), which serves as the oracle for the vectors and for testing the translators.
2. Translator packages, one per source, working from the model (not from the text):
   - `@unquery/mongodb`: MongoDB filter document;
   - `@unquery/postgres`: `WHERE` clause with **bound parameters** and quoted identifiers (columns and JSONB paths), never concatenated values;
   - `@unquery/notion`: `filter` object of the Notion API (data sources, current API version; check the official documentation).
   Each translator follows the `null`/absence translation table of the spec (section 1.3) and fails with a clear error for what the source cannot express, instead of approximating.
3. Conformance vectors and coverage report (common constraints). For the translators, their own vectors (filter, expected source output).

### Non-goals

- Running queries: the translators produce the query; connection and execution belong to the CRUD providers.
- Sorting, projection, pagination (these belong to the CRUD API, not to UnQuery).
- Publishing to npm.

### Anti-goals

- Do not pass user text through to the data source, and do not build SQL by concatenating values.
- Do not reproduce the old code (`unquery-js`), which follows the unversioned draft (`$` operators, `@q` with precedence over the other keys, `$expr`/`$mod`/`$type`).

## 3. Decisions already made (by the author, in the reviews)

- Operators with `@`; `$` is kept for ECSON types. Core: `@eq`, `@ne`, `@gt`, `@gte`, `@lt`, `@lte`, `@in`, `@nin`, `@exists`, `@like`, `@and`, `@or`, `@not`, `@nor`; optional sets Array (`@all`, `@size`), Regex (`@regex`) and Geospatial (`@geoWithin`, `@geoIntersects`, `@near`, GeoJSON, meters, no ordering).
- Values in the query string: parse attempt (JSON, then SQL tail, then text); quotes recommended for text that looks like a number, boolean or `null`.
- `@eq null` matches null or absent; `@exists false` only absent; `@ne`/`@nin` are the exact complement; ranges match neither null nor absent.
- `@q` combines by AND with the other keys; repeated keys are also combined by AND.
- Package names: `@unquery/*` (author's decision on 2026-11-12); translators in the UnQuery repository itself.

## 4. Dependency on ECSON

Operands are read as ECSON (`JSON_OPERANDS_ECSON`). `@ecson/core` is being built in parallel, by another agent, in `~/repos/lingodata/ecson`. Start with what does not depend on it (model, SQL grammar, query string, evaluator with JSON values) and integrate `@ecson/core` when the coordinator says the API is stable. Until it is published to npm, consume it locally (for example, `bun link` or a `file:` dependency on `~/repos/lingodata/ecson/packages/core`) and document how. If you need something from ECSON that the ECSON spec does not define, record it in `docs/spec-issues.md`.

## 5. What is left to the builder

- API shape, structure of the model in TypeScript, library or own parser for the ABNF.
- Exact format of the conformance vectors, compatible with the ECSON one (the two builders must converge; the coordinator helps).
- Integration tests of the translators against real MongoDB and PostgreSQL (for example, with containers): optional, skipped with a message when the service is not available. **Never** call the real Notion API (there are no credentials for it); test the Notion translator only through the shape of the generated object.

## Common constraints (ECSON and UnQuery)

- **The spec is the source of truth.** The `spec/` folder of this repository (Markdown + YAML, rules in ` ```yaml rule ` blocks with `code`, `requirement`, `text`) defines the behavior. Do not change the spec: if you find an ambiguity, contradiction or gap, record it in `docs/spec-issues.md` (file, rule code, problem, proposal) and proceed with the most conservative interpretation, marked in the code with the rule code.
- **Old code only as inspiration.** The previous repository (`~/repos/scaleblocks/<repo>/packages/`) was made before the spec review and diverges from it; the author considers it confusing and incomplete. You may read it for ideas; do not copy structure or names out of inertia.
- **Runtime-independent TypeScript:** standard APIs only (no `node:*` in library code), working on Node 24, Bun (1.3.3 or newer) and Deno; Bun as a development tool. Tests running at least on Node and Bun. No unnecessary dependencies; each dependency justified in `docs/decisions.md`.
- **Packages:** monorepo with workspaces in `packages/`, MIT license per package (the spec remains Apache 2.0). Nothing is published to npm now: the `@ecson` and `@unquery` scopes still need to be created by the author on npm. Versions `0.0.0` until the first publication.
- **Conformance as the central piece.** A `conformance/` folder at the root with **JSON vectors**, language independent, one or more per testable rule: each case has a name, the rule code (`rule`), the input and the expected output or expected error. A TypeScript runner runs the vectors against the implementation; a coverage report lists the spec rules (read from `spec/sections/*.md`) without a vector. `MAY` rules may have no vector if the implementation does not support them, but this shows up in the report. Unit tests complement the vectors, without replacing them.
- **Conformance declaration:** the implementation declares, in the README and in an export, the conformance level it reaches, as the spec requires.
- **Workflow:** superpowers (`writing-plans` and then `subagent-driven-development`, `test-driven-development`, `using-git-worktrees`). Worktrees at the absolute path `~/repos/lingodata/.worktrees/`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. **Do not push**, do not create anything on GitHub or npm; the coordinator integrates and publishes.
- **Working with the coordinator:** go from the plan straight to execution. Stop to ask only when the answer would change what gets built and is not in this document. When done, leave everything on a non-integrated branch and deliver a summary: what works, commands, conformance level reached, coverage report of the vectors, `docs/spec-issues.md` and open items.

## References

- Spec: `spec/sections/` (00 to 07). Review records: `~/repos/scaleblocks/archive/_research/2026-11-04-ressurreicao-crud-spec/08-revisao-unquery.md` and `19-itens-menores.md` (geospatial).
- MongoDB query operators: https://www.mongodb.com/docs/manual/reference/operator/query/ ; PostgreSQL (operators, JSONB): https://www.postgresql.org/docs/current/functions-json.html ; Notion filter: https://developers.notion.com/reference/filter-data-source-entries ; RFC 5234 (ABNF); RFC 3986; WHATWG URL (application/x-www-form-urlencoded); RFC 7946 (GeoJSON).

## 6. Answers to the builder's check (coordinator's calls)

The builder's check (superpowers) raised the questions below; the coordinator answered based on the principles of the family. The builder may push back.

1. **Field types and location in the translators.** The translator infers nothing: it receives from the caller (the CRUD provider) an optional **field map**. This does not violate the principle "the spec does not depend on the source's schema": UnQuery remains schemaless; only the provider, which knows the source, injects the map.
   - Postgres: schemaless by default, with the document in a JSONB column (configurable name); the map may say that a field is its own column (and of what type, including array). `@exists` follows the table in section 1.3 depending on whether the field is a column or a JSONB path.
   - Notion: the property type map is **required** (the provider reads it from the data source). Covered types: `title`, `rich_text`, `number`, `checkbox`, `select`, `multi_select`, `status`, `date`, `url`, `email`, `phone_number`, `created_time`, `last_edited_time`. Other types and nested paths fail with a clear error.
   - MongoDB: does not need the map.
2. **Conformance per package.** `@unquery/core` (parsers and evaluator) declares Core and the sets it implements completely (Array and Regex are expected, because the evaluator runs in JavaScript; Geospatial is at the builder's discretion). Each translator declares the **list of operators it supports** and fails with "unsupported operator" for the rest (`OPS_UNSUPPORTED_FAIL`). **Never approximate**: if the source has no exact equivalent (e.g. `@like` in Notion, whose `contains`/`starts_with` are case-insensitive; ECMAScript regex in POSIX or PCRE), fail and record it in `docs/spec-issues.md`. `@not` and `@nor` are translated by De Morgan only when the result preserves the spec's two-valued logic (in Postgres, use constructs that do not let `NULL` become "unknown", such as `IS DISTINCT FROM` or `COALESCE`); cases not covered by the table in section 1.3 become explicit vectors.
3. **Output with typed operands.**
   - MongoDB: the translator emits the filter in **canonical MongoDB Extended JSON v2** (plain JSON); the provider deserializes it with the driver's `EJSON`. This keeps the vectors in JSON and the package free of the driver dependency.
   - Postgres: `{ text, params }`, with explicit casts in the text (e.g. `$1::timestamptz` for `$date`, `::date` for `$plaindate`, `::numeric` for `$bigint` and `$numberDecimal`); in the vectors, the `params` appear in ECSON.
   - Notion: values in the form the API expects (dates in ISO 8601).
   ECSON types to map: the core ones used as operands (date, bigint, number, the date and time Temporal types, regexp for the Regex set) and `$oid`/`$numberDecimal` from the BSON set in the MongoDB translator; the rest fail.
4. **Query string.** The parser returns the filter **and**, separately, all the `@` parameters found (name and raw value). It receives from the caller the list of known controls (e.g. `@sort`, `@limit` of the CRUD) and the list of ignored keys (e.g. `utm_source`). What to do with an unknown `@` is left to the caller, as the spec says (`QS_CONTROL_UNKNOWN`); an optional strict mode fails.
5. **Points where the spec is silent.** The oracle evaluator follows the most conservative interpretation and each case goes to `docs/spec-issues.md`:
   - several conditions on the same array path each apply to any element, possibly different elements (this is what "arrays match any element" says per condition, as in MongoDB without `$elemMatch`);
   - equality of plain objects does not depend on key order;
   - `1` and `1.0` are the same JSON number; `$bigint` and a JSON number are different types and are not equal (`NO_COERCION`).
6. **Paths that MongoDB cannot express** (a segment with a literal dot, such as `"Total.value"` at a single level, and numeric segments ambiguous with an array index): the translator fails with a clear error.
7. **Postgres contract:** `{ text, params }`, with configurable initial placeholder index, optional table alias and configurable JSONB column name.

Inaccuracies noted, also for `docs/spec-issues.md`: escaping of `%` and `_` in `@like` (the spec does not define it; until it does, `%` and `_` are always wildcards) and mixed `@`/non-`@` objects in the query string (conservative position: fail, never fall back to literal text).
