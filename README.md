# UnQuery: Universal Query String Filter

Specification and reference implementation of **UnQuery**, part of the **LingoData** family of open specifications for data interoperability.

UnQuery is a filter language that can be written in three forms (JSON, a small SQL syntax and a URL query string) and that, once read, always becomes the same filter model. This model can be evaluated in memory against documents or translated into a query for a data source (MongoDB, PostgreSQL, Notion). Analogy: the three syntaxes are three languages spoken in a meeting, the model is the single set of minutes, and each translator rewrites the minutes in the language of a data source.

## Repository structure

- `spec/`: the specification (Markdown with rules in YAML, one file per section), Apache 2.0 license (`spec/LICENSE`). It is the source of truth. Index in [`spec/README.md`](spec/README.md).
- `packages/`: the reference implementation in TypeScript (`@unquery/*`), Apache 2.0 license.
- `conformance/`: conformance vectors in JSON, language independent, each linked to a spec rule code. See [`conformance/README.md`](conformance/README.md) and [`conformance/COVERAGE.md`](conformance/COVERAGE.md).
- `docs/`: decisions (`docs/decisions.md`), problems found in the spec (`docs/spec-issues.md`), design and plan of the implementation (`docs/superpowers/`) and the session summary (`docs/changelog/`).


## Packages

The packages are published on npm (version 0.1.0, ESM, Node >= 24): `npm install @unquery/core` (or `bun add @unquery/core`), plus the translator you want.

- `@unquery/core` ([README](packages/core/README.md)): the filter model, the parsers for the three syntaxes (`parseJsonFilter`, `parseSqlFilter`, `parseQueryString`), the in-memory evaluator (`evaluate`), the security limits, the errors (`UnQueryError`) and the conformance declaration.
- `@unquery/mongodb` ([README](packages/mongodb/README.md)): translates the model into a MongoDB filter in canonical Extended JSON v2 (`toMongoFilter`).
- `@unquery/postgres` ([README](packages/postgres/README.md)): translates the model into a parameterized `WHERE` fragment, `{ text, params }` (`toPostgresWhere`), with mapped columns and JSONB paths. The tests run the real SQL on a PostgreSQL 18 compiled to WebAssembly (PGlite).
- `@unquery/notion` ([README](packages/notion/README.md)): translates the model into the `filter` object of a Notion data source query (`toNotionFilter`).

## Declared conformance

Operator sets of the spec (section 6, `06-conformance.md`):

- `@unquery/core`: **Core + Array + Regex**. The geospatial set is not supported: geospatial operators are recognized and validated by the parser, but the evaluator fails when using them.
- `@unquery/mongodb`: **Core + Array + Regex**. Core (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) plus `all`, `size`, `elemMatch` and `regex`. No geospatial. An index in a path (`items[0]`) fails (`PATH_INDEX`), and so do some forms of `@elemMatch` (D37).
- `@unquery/postgres`: **Core + Array + Regex**. Core plus `all`, `size`, `elemMatch` and `regex`, and the logical nodes `and`, `or`, `nor`, `not`. No geospatial.
- `@regex` in the translators follows the source dialect (`REGEX_DIALECT`, `REGEX_PROVIDER_PASSTHROUGH`): the pattern goes untranslated, as a bound value, to MongoDB's PCRE2 or PostgreSQL's POSIX expressions; simple patterns match the same on strings without line breaks, others may match differently from the evaluator (ECMAScript). The flags `d` and `g` are ignored; `y` anchors the match to the start of the string (`REGEX_FLAGS`), and flags with no form in the source, `y` included, fail (`REGEX_UNSUPPORTED_FAIL`).
- `undefined` inside an array, object, `$set` or `$map` of an operand makes the filter fail (`NULL_UNDEFINED_IN_OPERAND`), except as an element of the `in`/`nin` list; an `undefined` element of a document array counts as `null` (`NULL_UNDEFINED_ELEMENT`).
- `@unquery/notion`: **does not meet the Core level** (`like` is missing) and the Array set is incomplete (`size` and `elemMatch` are missing); the declaration carries `level: null` and `missing: ["like", "size", "elemMatch"]`. Core minus `like`, plus `all`. No `size`, `regex` or geospatial. The translator requires the type map of the properties.

Each translator exports this declaration in `conformance` (`level`, `sets` and, when it does not meet the level, `missing`; D23).

An operator not supported by a translator fails with `OPS_UNSUPPORTED_FAIL`; nothing is silently approximated. The report per rule and per package is in [`conformance/COVERAGE.md`](conformance/COVERAGE.md).

## Quick start

Install the dependencies and, inside the monorepo, import by package name:

```ts
import { parseQueryString, parseJsonFilter, evaluate } from "@unquery/core";

// Query string -> model -> in-memory evaluation
const { filter, controls } = parseQueryString("status=paid&total=>=100&@sort=-total", { controls: ["@sort"] });
evaluate(filter, { status: "paid", total: 150 }); // true

// JSON -> model
const f = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
```

Translators:

```ts
import { toMongoFilter } from "@unquery/mongodb";
import { toPostgresWhere } from "@unquery/postgres";
import { toNotionFilter } from "@unquery/notion";

toMongoFilter(f);
// { $and: [ { status: { $eq: "paid" } }, { total: { $gte: { $numberInt: "100" } } } ] }  (canonical EJSON v2)

const { text, params } = toPostgresWhere(f, {
  documentColumn: null,
  fields: { status: { column: "status", type: "string" }, total: { column: "total", type: "number" } },
});
// text: (COALESCE("status" COLLATE "C" = $1::text, false) AND COALESCE(("total" <> 'NaN'::numeric AND "total" >= $2::numeric), false))
// params: ["paid", 100]  (values are never concatenated into the SQL)

toNotionFilter(f, { properties: { status: "select", total: "number" } });
// { and: [ { property: "status", select: { equals: "paid" } }, { property: "total", number: { greater_than_or_equal_to: 100 } } ] }
// (or undefined when the filter matches everything)
```

Each package README has the complete examples, the options and the list of errors.

## Commands

At the repository root (Node 24 or higher; Bun 1.2.19 for `test:bun`):

- `bun install`: installs the workspace dependencies.
- `bun run verify`: build, typecheck, tests and conformance.
- `bun run link-local`: development across repositories (see below).
- `bun run test:node`: all tests with `node --test` (packages and vector runner).
- `bun run test:bun`: the same tests on Bun, one file per process (see below).
- `bun run test:temporal`: core tests on Node with `--harmony-temporal`, to exercise the branches with native `Temporal`.
- `bun run typecheck`: type checking of the whole project.
- `bun run build`: compiles each package to `dist/` (`tsc -b`).
- `bun run conformance`: runs only the conformance vectors.
- `bun run coverage`: reads the rules from `spec/sections/*.md`, counts vectors per rule and per package and rewrites `conformance/COVERAGE.md`. No rule may appear as `missing`; the exceptions are justified in `conformance/runner/not-testable.json`.

The integration tests with real MongoDB (`UNQUERY_MONGODB_URL`) and PostgreSQL (`UNQUERY_POSTGRES_URL`) servers are skipped when the variable is not set; the Notion translator has no test against the real API. Details in each package README.

## How `@ecson/core` is consumed

UnQuery operands are ECSON values (numbers, `$bigint`, `$date`, `$instant`, Temporal types and so on), read and written by `@ecson/core` (D21). It is an npm dependency (`^0.1.0`), declared in `packages/core/package.json` and in `devDependencies` of the root `package.json`.

Until the packages are on npm, and to test changes across repositories, `bun install` does not resolve the packages of the other LingoData repositories. Use `bun run link-local` (`scripts/link-local.sh`): it installs the dependencies from the registry, links the packages of the other repositories by symbolic links from neighboring copies and builds them. UnQuery needs ECSON, by default in `../ecson`; the path can be changed with the variable `ECSON_DIR` (`ESTYPE_DIR` and `UNQUERY_DIR` apply to the other repositories). `package.json` and `bun.lock` do not change, and a later `bun install` undoes the links.

To develop in the repository, the packages have the custom condition `@unquery/source`, which points to `src/` and only works inside this monorepo (`src/` does not go into the npm package).

## Versions and publishing

`bun scripts/release.ts set-version <version>` changes the version of all packages. Publishing is done by the GitHub Actions workflow `.github/workflows/release.yml` (see `docs/changelog/`).

## Bun 1.2.19

The Bun version on this machine is 1.2.19. In it, `node:test` discards results when several test files run in a single execution (a failure in the first file is not reported). That is why `bun run test:bun` runs `scripts/test-bun.ts`, which runs `bun test` once per file and fails if any of them fails (D29). If a newer Bun fixes the problem, the script can go back to a single call.

## Decisions and spec problems

- `docs/decisions.md`: implementation decisions (`D01` to `D33`), cited in the code and in the tests.
- `docs/spec-issues.md`: gaps and ambiguities in the spec (`S01` to `S33`), each with the adopted interpretation and, when the spec has already decided, the status "resolved by the spec". The spec itself was not changed.
- `docs/changelog/2026-11-13-reference-implementation.md`: summary of the implementation session, with learnings, gaps and next steps.

## Licenses

Apache 2.0. Copyright 2026 Gustavo Gondim. See [LICENSE](LICENSE).
