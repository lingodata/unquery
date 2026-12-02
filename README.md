# UnQuery: Universal Query String Filter

Specification and reference implementation of **UnQuery**, part of the **LingoData** family of open specifications for data interoperability.

UnQuery is a filter language that can be written in three forms (JSON, a small SQL syntax and a URL query string) and that, once read, always becomes the same filter model. This model can be evaluated in memory against documents. Analogy: the three syntaxes are three languages spoken in a meeting and the model is the single set of minutes; whoever acts on the filter reads the minutes, never the original speech.

Translators for data sources (a MongoDB filter, a PostgreSQL `WHERE`, a Notion query) will come with the providers of the CRUD API. Their last state in this repository is the git tag [`translators-0.1.2`](https://github.com/lingodata/unquery/tree/translators-0.1.2) (D48).

## Repository structure

- `spec/`: the specification (Markdown with rules in YAML, one file per section), Apache 2.0 license (`spec/LICENSE`). It is the source of truth. Index in [`spec/README.md`](spec/README.md).
- `packages/`: the reference implementation in TypeScript (`@unquery/*`), Apache 2.0 license.
- `conformance/`: conformance vectors in JSON, language independent, each linked to a spec rule code. See [`conformance/README.md`](conformance/README.md) and [`conformance/COVERAGE.md`](conformance/COVERAGE.md).
- `docs/`: decisions (`docs/decisions.md`), problems found in the spec (`docs/spec-issues.md`), design and plan of the implementation (`docs/superpowers/`) and the session summary (`docs/changelog/`).


## Packages

The package is published on npm (ESM, Node >= 24): `npm install @unquery/core` (or `bun add @unquery/core`).

- `@unquery/core` ([README](packages/core/README.md)): the filter model, the parsers for the three syntaxes (`parseJsonFilter`, `parseSqlFilter`, `parseQueryString`), the in-memory evaluator (`evaluate`), the security limits, the errors (`UnQueryError`) and the conformance declaration.

## Declared conformance

Operator sets of the spec (section 6, `06-conformance.md`):

- `@unquery/core`: **Core + Array + Regex**. The geospatial set is not supported: geospatial operators are recognized and validated by the parser, but the evaluator fails when using them.
- `@regex` is interpreted as ECMAScript (`REGEX_DIALECT`). The flags `d` and `g` are ignored; `y` anchors the match to the start of the string (`REGEX_FLAGS`).
- `undefined` inside an array, object, `$set` or `$map` of an operand makes the filter fail (`NULL_UNDEFINED_IN_OPERAND`), except as an element of the `in`/`nin` list; an `undefined` element of a document array counts as `null` (`NULL_UNDEFINED_ELEMENT`).

The declaration is exported as `conformance` (`level`, `sets`; D23). An unsupported operator fails with `OPS_UNSUPPORTED_FAIL`; nothing is silently approximated. The rules that only a data source provider can meet (such as `REGEX_PROVIDER_PASSTHROUGH` and `SEC_BOUND_PARAMETERS`) appear in the report as having no provider in this repository. The report per rule is in [`conformance/COVERAGE.md`](conformance/COVERAGE.md).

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

The [package README](packages/core/README.md) has the complete examples, the options and the list of errors.

## Commands

At the repository root (Node 24 or higher; Bun 1.2.19 for `test:bun`):

- `bun install`: installs the workspace dependencies.
- `bun run verify`: build, typecheck, tests and conformance.
- `bun run link-local`: development across repositories (see below).
- `bun run test:node`: all tests with `node --test` (package and vector runner).
- `bun run test:bun`: the same tests on Bun, one file per process (see below).
- `bun run test:temporal`: core tests on Node with `--harmony-temporal`, to exercise the branches with native `Temporal`.
- `bun run typecheck`: type checking of the whole project.
- `bun run build`: compiles each package to `dist/` (`tsc -b`).
- `bun run conformance`: runs only the conformance vectors.
- `bun run coverage`: reads the rules from `spec/sections/*.md`, counts vectors per rule and rewrites `conformance/COVERAGE.md`. No rule may appear as `missing`; the exceptions are justified in `conformance/runner/not-testable.json`.

## How `@ecson/core` is consumed

UnQuery operands are ECSON values (numbers, `$bigint`, `$date`, `$instant`, Temporal types and so on), read and written by `@ecson/core` (D21). It is an npm dependency (`^0.2.0`), declared in `packages/core/package.json` and in `devDependencies` of the root `package.json`. Since ECSON 0.2.0 its default codec also has the References (`$rel`) and Error (`$error`) type sets, so UnQuery reads `$rel` as a `Rel` and `$error` as an `Error` without a codec (D49); `@ecson/bson` (`^0.2.0`) is a development dependency of the tests and the conformance runner.

Until the packages are on npm, and to test changes across repositories, `bun install` does not resolve the packages of the other LingoData repositories. Use `bun run link-local` (`scripts/link-local.sh`): it installs the dependencies from the registry, links the packages of the other repositories by symbolic links from neighboring copies and builds them. UnQuery needs ECSON, by default in `../ecson`; the path can be changed with the variable `ECSON_DIR` (`ESTYPE_DIR` and `UNQUERY_DIR` apply to the other repositories). `package.json` and `bun.lock` do not change, and a later `bun install` undoes the links.

To develop in the repository, the packages have the custom condition `@unquery/source`, which points to `src/` and only works inside this monorepo (`src/` does not go into the npm package).

## Versions and publishing

`bun scripts/release.ts set-version <version>` changes the version of all packages. Publishing is done by the GitHub Actions workflow `.github/workflows/release.yml` (see `docs/changelog/`).

## Bun 1.2.19

The Bun version on this machine is 1.2.19. In it, `node:test` discards results when several test files run in a single execution (a failure in the first file is not reported). That is why `bun run test:bun` runs `scripts/test-bun.ts`, which runs `bun test` once per file and fails if any of them fails (D29). If a newer Bun fixes the problem, the script can go back to a single call.

## Decisions and spec problems

- `docs/decisions.md`: implementation decisions (`D01` to `D48`), cited in the code and in the tests.
- `docs/spec-issues.md`: gaps and ambiguities in the spec (`S01` to `S38`), each with the adopted interpretation and, when the spec has already decided, the status "resolved by the spec". The spec itself was not changed.
- `docs/changelog/2026-11-13-reference-implementation.md`: summary of the implementation session, with learnings, gaps and next steps.

## Licenses

Apache 2.0. Copyright 2026 Gustavo Gondim. See [LICENSE](LICENSE).
