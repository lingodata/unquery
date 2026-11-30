# UnQuery Reference Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `@unquery/core` (model, JSON/SQL/query-string parsers, in-memory evaluator) and the `@unquery/mongodb`, `@unquery/postgres` and `@unquery/notion` translators, with language-neutral conformance vectors and a coverage report.

**Architecture:** Bun-workspaces monorepo under `packages/`. Every syntax parses into one abstract model (`Filter`); the evaluator is the oracle; translators consume the model only. Operands go through one seam (`packages/core/src/operand.ts`) that is JSON-only in phase 1 and delegates to `@ecson/core` in phase 2. Vectors live in `conformance/` as JSON; a `node:test` runner executes them and a script reports rule coverage.

**Tech Stack:** TypeScript 5.9+ (erasable syntax only), `node:test` + `node:assert/strict` in tests, Node 24, Bun ≥ 1.3.3, Deno (library compatibility). No runtime dependencies in phase 1.

**Spec:** `spec/sections/*.md` (normative, never edited) and `docs/superpowers/specs/2026-11-12-implementation-design.md` (design). Builder rulings: `docs/decisions.md` (`Dnn`), spec problems: `docs/spec-issues.md` (`Snn`). Executors read the decisions file; the plan cites it instead of repeating it.

## Global Constraints

- Spec in `spec/` is the source of truth and MUST NOT be edited; ambiguities go to `docs/spec-issues.md`, and code that implements an interpretation carries a comment with the rule code and the `Snn`/`Dnn` code.
- Library code: only standard APIs, no `node:*` imports, runs on Node 24, Bun ≥ 1.3.3 and Deno. Tests may import `node:test`, `node:assert/strict`, `node:fs`, `node:path`.
- Erasable TypeScript only (no `enum`, `namespace`, parameter properties); relative imports carry the `.ts` extension (D03, D04).
- Package names `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion`; version `0.0.0`; MIT `LICENSE` per package (copyright "Gustavo Gondim"); `"private": false` is fine but nothing is published.
- No push, nothing created on GitHub or npm, never call the real Notion API.
- Errors are `UnQueryError` with `code` = violated rule code and a `category` (D09).
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test commands (root): `npm run test:node` and `npm run test:bun` must both pass at the end of every task; `npm run typecheck` must pass.
- Docs (README, decisions, spec-issues) in Portuguese; code, identifiers and code comments in English.

## Review Focus

1. Query string decoding edge cases: `+` is a space, `%2B` is `+`, `%40q` is `@q`, a key without `=` is `eq(key, "")`; `?a=1+2` is the string `"1 2"` (not JSON, not SQL). Pinned in Task 6.
2. Prototype-named fields: `__proto__`, `constructor`, `toString` as field names in filters and documents must be treated as ordinary own properties (never the prototype chain). Pinned in Tasks 3 and 4.
3. Unicode: string ordering by code point (`"\u{1F600}" > "￿"` is true, unlike UTF-16 `<`), `_` in `like` matches one emoji, non-ASCII in SQL strings and quoted segments, lone surrogates rejected. Pinned in Tasks 3 and 5.
4. Hostile depth: 10 000 nested parentheses in SQL or nested `@and` in JSON must throw `UnQueryError` (`SEC_LIMITS_FAIL`, built-in depth cap 256 when no `limits.maxDepth` is given, D20), never a `RangeError`. Pinned in Tasks 4, 5 and 7.
5. SQL injection through identifiers in the Postgres translator: field names and JSONB keys with `"`, `'`, `;` and `--` never reach the text unescaped; JSONB keys are always parameters; `firstParam: 5` numbers from `$5`. Pinned in Task 9.

---

## Amendments after the ECSON notice (2026-11-12, coordinator)

`@ecson/core` is stable (lingodata/ecson commit `b10ef6b`), consumed as `"@ecson/core": "file:/Users/ggondim/repos/lingodata/.worktrees/ecson-core-32d7af2/packages/core"` (frozen, prebuilt copy). The common vector format is `/Users/ggondim/repos/lingodata/.worktrees/ecson-core-32d7af2/conformance/README.md`. Execution order becomes 1, 2, 3, **11**, 4, 5, 6, 7, 8, 9, 10, 13; Task 12 is folded into Tasks 8, 9 and 10. Rules for every task from here on:

- Vectors follow the common format: files `conformance/vectors/<target>/*.json` with `{ "format": 1, "spec": "unquery", "specVersion": "0.1.0", "title", "cases" }`; cases `{ name, rule, op, input, expect | error: { rule, category }, options?, requires?, note? }`. `error.rule` is compared with `UnQueryError.code`; UnQuery categories are those of D09.
- UnQuery operations (`op`): `parsePath`, `parseJson`, `parseSql`, `parseQueryString`, `evaluate`, `translateMongo`, `translatePostgres`, `translateNotion`. JSON filters, SQL texts and query strings are the input as written (typed operands as ECSON trees, since that is the syntax under test). Expected models use the D06 shape with `operand` written in the host value description language of the common format (section 4); `evaluate` documents are host value descriptions; translator outputs are plain JSON.
- There is no `ecson` capability any more: typed cases run. Capability `temporal-native` follows the common format.
- `bun install` replaces `npm install`; `test:bun` runs the local Bun (1.2.19, coordinator: stay compatible with it).

## Phase 1: no dependency on ECSON

### Task 1: Monorepo scaffold

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `tsconfig.json`, `.gitignore`
- Create: `packages/core/{package.json,LICENSE,tsconfig.json,tsconfig.build.json,src/index.ts,test/smoke.test.ts}`
- Create: `packages/mongodb/{package.json,LICENSE,tsconfig.json,tsconfig.build.json,src/index.ts,test/smoke.test.ts}`
- Create: `packages/postgres/...`, `packages/notion/...` (same shape, `src/index.ts` with `export {}` placeholder)

**Interfaces:**
- Produces: root scripts `test:node` = `node --conditions=source --test "packages/*/test/**/*.test.ts" "conformance/runner/**/*.test.ts"`, `test:bun` = `npx -y bun@1.3.3 test --conditions=source packages conformance/runner`, `typecheck` = `tsc -p tsconfig.json --noEmit`, `build` = `tsc -b packages/*/tsconfig.build.json`, `conformance` = `node --conditions=source --test "conformance/runner/**/*.test.ts"`, `coverage` = `node --conditions=source conformance/runner/coverage.ts`.
- Produces: each package `exports` = `{ ".": { "types": "./dist/index.d.ts", "source": "./src/index.ts", "default": "./dist/index.js" } }`, `"type": "module"`, `"files": ["dist", "LICENSE"]`; translators depend on `"@unquery/core": "0.0.0"` (workspace).
- Produces: `tsconfig.base.json` with `strict`, `target`/`lib` `ES2024`, `module`/`moduleResolution` `NodeNext`, `allowImportingTsExtensions`, `rewriteRelativeImportExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `customConditions: ["source"]`.

- [ ] **Step 1: Write the smoke tests** — `packages/core/test/smoke.test.ts` asserts `import * as core from "@unquery/core"` resolves (`assert.equal(typeof core, "object")`); `packages/mongodb/test/smoke.test.ts` imports both `@unquery/core` and `@unquery/mongodb` and asserts the same. This proves cross-package resolution through the `source` condition.
- [ ] **Step 2: Run `npm install` then `npm run test:node`** — Expected: PASS (2 tests). Workspace symlinks resolve to `packages/*` (outside `node_modules`), so Node strips types. If it does not, stop and report BLOCKED with the error.
- [ ] **Step 3: Run `npm run test:bun` and `deno test --allow-read packages/core/test/smoke.test.ts`** — Expected: PASS in Bun; Deno result recorded in the report (Deno is required for library use, not for the test suite).
- [ ] **Step 4: Run `npm run typecheck` and `npm run build`** — Expected: no errors; `packages/core/dist/index.js` and `index.d.ts` exist. `dist/` is git-ignored.
- [ ] **Step 5: Commit** — `chore: monorepo scaffold with core and translator packages`.

### Task 2: Errors, field paths and conformance infrastructure

**Files:**
- Create: `packages/core/src/errors.ts`, `packages/core/src/path.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/path.test.ts`
- Create: `conformance/README.md`, `conformance/vectors/core/parse-path.json`
- Create: `conformance/runner/vectors.ts`, `conformance/runner/operations.ts`, `conformance/runner/run.test.ts`, `conformance/runner/coverage.ts`, `conformance/runner/not-testable.json`

**Interfaces:**
- Produces: `type ErrorCategory = "syntax" | "operand" | "unsupported" | "limit" | "access" | "translation"`; `class UnQueryError extends Error { readonly code: string; readonly category: ErrorCategory; readonly path: readonly string[] | undefined }` with constructor `(code, category, message, path?)`; `name = "UnQueryError"`.
- Produces: `parsePath(text: string): string[]` (grammar of spec 1.2; `PATH_DOT_NOTATION` / `PATH_RESERVED_START`, category `syntax`); `formatPath(path: readonly string[]): string` (plain when the segment is a valid plain segment, quoted with `""` doubling otherwise); `validateSegment(segment: string): void`.
- Produces (runner): vector file shape `{ description, target, operation, cases: Case[] }` with `Case = { name, rule: string | string[], input, options?, expected? , error?: { code, category }, requires?: string[] }`; `operations.ts` exports `const operations: Record<string, (input, options) => unknown>` keyed by `"<target>/<operation>"`; `run.test.ts` creates one `test()` per case, skips (with the reason in the test name) when an operation is not registered yet or a `requires` capability is missing (capabilities: `"ecson"`, false in phase 1).
- Produces (coverage): `coverage.ts` reads every ```` ```yaml rule ```` block in `spec/sections/*.md` (extract `code:` and `requirement:` with a regex; no YAML dependency), counts cases per rule per target, prints a Markdown table and writes `conformance/COVERAGE.md`. Status per rule: `covered`, `missing`, `not testable` (from `not-testable.json`, each with a justification), `optional, unsupported` (rules of unsupported optional sets and unsupported `MAY` rules, listed in `not-testable.json` under `unsupported`). Exit code 0 always (it is a report).

- [ ] **Step 1: Write failing unit tests** in `path.test.ts`:

```ts
test("plain segments", () => assert.deepEqual(parsePath("address.city"), ["address", "city"]));
test("spaces are plain", () => assert.deepEqual(parsePath("Customer name"), ["Customer name"]));
test("quoted segment keeps dot", () => assert.deepEqual(parsePath('order."Total.value"'), ["order", "Total.value"]));
test("doubled quote", () => assert.deepEqual(parsePath('"a""b"'), ['a"b']));
test("empty segment rejected", () => assertCode(() => parsePath("a..b"), "PATH_DOT_NOTATION"));
test("control character rejected", () => assertCode(() => parsePath("a\u0001"), "PATH_DOT_NOTATION"));
test("unterminated quote rejected", () => assertCode(() => parsePath('"abc'), "PATH_DOT_NOTATION"));
test("$ start rejected after unquoting", () => assertCode(() => parsePath('a."$b"'), "PATH_RESERVED_START"));
test("@ start rejected", () => assertCode(() => parsePath("@x"), "PATH_RESERVED_START"));
test("formatPath round trip", () => assert.equal(formatPath(["order", "Total.value", 'a"b']), 'order."Total.value"."a""b"'));
```
(`assertCode(fn, code)` is a test helper in `packages/core/test/helpers.ts` asserting `UnQueryError` with that `code`.)
- [ ] **Step 2: Run `npm run test:node`** — Expected: FAIL (`parsePath` not exported).
- [ ] **Step 3: Implement `errors.ts` and `path.ts`**, export from `index.ts`.
- [ ] **Step 4: Write the runner, `conformance/README.md` (format above, in Portuguese, saying it is provisional until the common format from the ECSON builder lands, D22) and `conformance/vectors/core/parse-path.json`** with at least the ten cases above plus: a segment with `/` and unicode (`"preço.R$"` → `["preço", "R$"]`), and a key that is only digits (`"items.0"` → `["items", "0"]`, rule `PATH_DOT_NOTATION`). Register `core/parse-path` in `operations.ts`.
- [ ] **Step 5: Run `npm run test:node` and `npm run coverage`** — Expected: PASS; `COVERAGE.md` lists `PATH_DOT_NOTATION` and `PATH_RESERVED_START` as covered and every other rule as `missing` or `not testable`.
- [ ] **Step 6: Commit** — `feat(core): field paths, errors and conformance runner`.

### Task 3: Model, value semantics and evaluator

**Files:**
- Create: `packages/core/src/model.ts`, `packages/core/src/values.ts`, `packages/core/src/evaluate.ts`
- Test: `packages/core/test/model.test.ts`, `packages/core/test/values.test.ts`, `packages/core/test/evaluate.test.ts`

**Interfaces:**
- Consumes: `UnQueryError`, `validateSegment` (Task 2).
- Produces (`model.ts`): types of D05; `type Operator = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "nin" | "exists" | "like" | "all" | "size" | "regex" | "geoWithin" | "geoIntersects" | "near"`; `CORE_OPERATORS: ReadonlySet<Operator>` (the ten core ones); `OPERATOR_SETS: Readonly<Record<"Array" | "Regex" | "Geospatial", readonly Operator[]>>`; builders `condition(path, op, operand): Condition` (validates path segments and operand per D08), `and(filters)`, `or(filters)`, `nor(filters)`, `not(filter)`; `forEachCondition(filter, fn: (c: Condition) => void): void`; `assertSupported(filter, supported: ReadonlySet<Operator>, implementation: string): void` (`OPS_UNSUPPORTED_FAIL`, category `unsupported`, message names the operator and the implementation).
- Produces (`values.ts`): `type ValueType = "missing" | "null" | "undefined" | "boolean" | "number" | "string" | "bigint" | "date" | "regexp" | "array" | "object" | "set" | "map" | "bytes" | "instant" | "zoneddatetime" | "plaindatetime" | "plaindate" | "plaintime" | "plainyearmonth" | "plainmonthday" | "duration" | "other"`; `typeOf(value: unknown): ValueType` (Temporal detected through `globalThis.Temporal` when present; phase 2 extends it for ECSON opaque values); `valuesEqual(a: unknown, b: unknown): boolean` and `compareValues(a: unknown, b: unknown): number | undefined` per D12; `isOrderable(value: unknown): boolean`.
- Produces (`evaluate.ts`): `const MISSING: unique symbol`; `candidates(doc: unknown, path: readonly string[]): unknown[]` (D10); `evaluatorOperators: ReadonlySet<Operator>` (core + Array + Regex); `createMatcher(filter: Filter): (doc: unknown) => boolean` (calls `assertSupported` once, precompiles `like`/`regex`); `evaluate(filter: Filter, doc: unknown): boolean`.

- [ ] **Step 1: Write failing tests** (`values.test.ts`, `model.test.ts`):

```ts
test("1 equals 1.0 and NaN equals NaN", () => { assert.ok(valuesEqual(1, 1.0)); assert.ok(valuesEqual(NaN, NaN)); assert.ok(valuesEqual(-0, 0)); });
test("bigint never equals number", () => assert.equal(valuesEqual(1n, 1), false));
test("object equality ignores key order", () => assert.ok(valuesEqual({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })));
test("array equality keeps order", () => assert.equal(valuesEqual([1, 2], [2, 1]), false));
test("strings order by code point", () => assert.equal(compareValues("\u{1F600}", "￿"), 1));
test("different types are not comparable", () => assert.equal(compareValues(1, "1"), undefined));
test("booleans are not orderable", () => assert.equal(isOrderable(true), false));
test("range operand must be orderable", () => assertCode(() => condition(["a"], "gt", null), "NO_COERCION"));
test("exists operand must be boolean", () => assertCode(() => condition(["a"], "exists", 1), "OPS_CORE"));
test("all operand must be a non-empty array", () => assertCode(() => condition(["a"], "all", []), "OPS_SETS"));
test("regex operand must compile", () => assertCode(() => condition(["a"], "regex", "("), "OPS_SETS"));
test("near requires maxDistance", () => assertCode(() => condition(["a"], "near", { point: { type: "Point", coordinates: [0, 0] } }), "GEO_GEOJSON"));
test("unsupported operator fails", () => assertCode(() => assertSupported(condition(["a"], "near", nearOperand), evaluatorOperators, "evaluator"), "OPS_UNSUPPORTED_FAIL"));
```
- [ ] **Step 2: Write failing evaluator tests** (`evaluate.test.ts`), one per line of D10/D11, using builders directly:

```ts
const C = (path: string, op: Operator, v: unknown) => condition(parsePath(path), op, v);
test("candidates through array of objects", () => assert.deepEqual(candidates({ a: [{ b: 1 }, {}, 5, [ { b: 2 } ]] }, ["a", "b"]), [1, MISSING, MISSING, MISSING]));
test("candidates through empty array", () => assert.deepEqual(candidates({ a: [] }, ["a", "b"]), []));
test("PATH_ARRAYS element match", () => assert.ok(evaluate(C("items.price", "gt", 100), { items: [{ price: 50 }, { price: 150 }] })));
test("eq compares whole array too", () => assert.ok(evaluate(C("tags", "eq", ["a", "b"]), { tags: ["a", "b"] })));
test("eq null on a: null, missing, array with null", () => { for (const doc of [{ a: null }, {}, { a: [null, 1] }]) assert.ok(evaluate(C("a", "eq", null), doc)); assert.equal(evaluate(C("a", "eq", null), { a: [1] }), false); });
test("eq null on a.b: element without b, empty array", () => { for (const doc of [{ a: [{ b: 1 }, {}] }, { a: [] }, { a: 5 }]) assert.ok(evaluate(C("a.b", "eq", null), doc)); assert.equal(evaluate(C("a.b", "eq", null), { a: [{ b: 1 }] }), false); });
test("exists false only when missing", () => { assert.equal(evaluate(C("a", "exists", false), { a: null }), false); assert.ok(evaluate(C("a", "exists", false), {})); });
test("ne is the exact complement of eq", () => { for (const doc of docs) assert.equal(evaluate(C("a", "ne", 1), doc), !evaluate(C("a", "eq", 1), doc)); });
test("nin is the exact complement of in", ...);
test("range never matches null or missing", () => { assert.equal(evaluate(C("a", "lt", 5), { a: null }), false); assert.equal(evaluate(C("a", "lt", 5), {}), false); });
test("NO_COERCION: string does not match number", () => assert.equal(evaluate(C("zip", "eq", "12345"), { zip: 12345 }), false));
test("like: % any sequence incl. newline, _ one code point, case-sensitive", () => { assert.ok(evaluate(C("s", "like", "a%z"), { s: "a\nz" })); assert.ok(evaluate(C("s", "like", "_"), { s: "\u{1F600}" })); assert.equal(evaluate(C("s", "like", "A%"), { s: "abc" }), false); });
test("like does not match non-strings", () => assert.equal(evaluate(C("s", "like", "1"), { s: 1 }), false));
test("regex string operand has no flags; RegExp keeps flags; g is stateless", ...);
test("all needs an array and every value", () => { assert.ok(evaluate(C("t", "all", ["a", "b"]), { t: ["b", "x", "a"] })); assert.equal(evaluate(C("t", "all", ["a"]), { t: "a" }), false); });
test("size counts the candidate array only", () => { assert.ok(evaluate(C("t", "size", 2), { t: [[1, 2, 3], 4] })); assert.equal(evaluate(C("t", "size", 3), { t: [[1, 2, 3], 4] }), false); });
test("not and nor are complements", ...);
test("and([]) matches everything", () => assert.ok(evaluate(and([]), {})));
test("prototype names are ordinary fields", () => { assert.equal(evaluate(C("constructor", "exists", true), {}), false); assert.ok(evaluate(C("__proto__", "eq", 1), JSON.parse('{"__proto__": 1}'))); });
test("geo operator fails in evaluator", () => assertCode(() => evaluate(C("loc", "geoIntersects", point), { loc: point }), "OPS_UNSUPPORTED_FAIL"));
```
(Replace the `...` bodies with the obvious assertion for the named rule; `docs` is a shared fixture list covering present, null, missing, arrays with and without the value.)
- [ ] **Step 3: Run `npm run test:node`** — Expected: FAIL (modules missing).
- [ ] **Step 4: Implement `model.ts`, `values.ts`, `evaluate.ts`** per D05, D08, D10 to D15. Code comments cite the rule and decision codes (for example `// NULL_EQ, D11, S01`).
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`, `npm run typecheck`** — Expected: PASS.
- [ ] **Step 6: Commit** — `feat(core): filter model, value semantics and in-memory evaluator`.

### Task 4: Operand seam and JSON syntax parser

**Files:**
- Create: `packages/core/src/json.ts`, `packages/core/src/options.ts` (`operand.ts` already exists from Task 11)
- Test: `packages/core/test/json.test.ts`
- Create: `conformance/vectors/core/parse-json.json`, `conformance/vectors/core/evaluate.json`; Modify: `conformance/runner/operations.ts`

**Interfaces:**
- Consumes: Task 2 and Task 3 exports.
- Produces (`operand.ts`, D21): `decodeOperand(tree: unknown): unknown`, `encodeOperand(value: unknown): unknown`.
- Produces (`options.ts`): `interface Limits { maxDepth?: number; maxConditions?: number; maxListLength?: number; maxRegexLength?: number }`; `interface ParseOptions { limits?: Limits; canRead?: (path: readonly string[]) => boolean }`; `finalizeFilter(filter: Filter, options: ParseOptions | undefined): Filter` (Task 7 fills in limits and access checks; in this task it only enforces the built-in depth cap of 256 with `SEC_LIMITS_FAIL`, D20).
- Produces (`json.ts`): `type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }`; `parseJsonFilter(input: string | Record<string, JsonValue>, options?: ParseOptions): Filter`; `parseFieldValue(path: readonly string[], value: JsonValue): Filter` (shared with Task 6). Text input goes through `JSON.parse`; invalid JSON text is `JSON_FILTER` / `syntax`. Depth is checked during the descent (not after) so hostile nesting fails before recursion gets deep.
- Produces (runner): `core/parse-json` → `toModelJson(parseJsonFilter(input, options))` (implement a minimal `toModelJson` here in `packages/core/src/model-json.ts` per D06; Task 7 adds `fromModelJson`); `core/evaluate` → `input.documents.map(d => evaluate(parseJsonFilter(input.filter), d))`.

- [ ] **Step 1: Write failing tests** (`json.test.ts`), with expected models written through `toModelJson`:

```ts
test("implicit eq", () => assert.deepEqual(m({ status: "paid" }), { path: ["status"], op: "eq", operand: "paid" }));
test("several keys combine with and", () => assert.deepEqual(m({ a: 1, b: 2 }), { and: [cond("a", "eq", 1), cond("b", "eq", 2)] }));
test("operator object with two operators", () => assert.deepEqual(m({ total: { "@gte": 100, "@lt": 1000 } }), { and: [cond("total", "gte", 100), cond("total", "lt", 1000)] }));
test("field-level @not", () => assert.deepEqual(m({ a: { "@not": { "@gt": 5 } } }), { not: cond("a", "gt", 5) }));
test("top-level @or/@nor/@not", ...);
test("quoted segment key", () => assert.deepEqual(m({ '"Total.value"': { "@gt": 10 } }), cond(["Total.value"], "gt", 10)));
test("object operand is eq", () => assert.deepEqual(m({ shipping: { carrier: "acme" } }), cond("shipping", "eq", { carrier: "acme" })));
test("explicit @eq with @-keyed object", () => assert.deepEqual(m({ shipping: { "@eq": { "@id": 1 } } }), cond("shipping", "eq", { "@id": 1 })));
test("empty operator object is eq {}", () => assert.deepEqual(m({ a: {} }), cond("a", "eq", {})));
test("{} matches everything", () => assert.deepEqual(m({}), { and: [] }));
test("mixed object rejected", () => assertCode(() => p({ a: { "@gt": 1, b: 2 } }), "JSON_OPERATOR_OBJECT"));
test("unknown field operator", () => assertCode(() => p({ a: { "@foo": 1 } }), "OPS_UNSUPPORTED_FAIL"));
test("unknown top-level @ key", () => assertCode(() => p({ "@eq": 1 }), "JSON_FILTER"));
test("empty @or rejected", () => assertCode(() => p({ "@or": [] }), "JSON_FILTER"));
test("non-object filter rejected", () => assertCode(() => p("[1]"), "JSON_FILTER"));
test("typed operand needs ECSON in phase 1", () => assertCode(() => p({ d: { "$date": "2024-01-01T00:00:00.000Z" } }), "JSON_OPERANDS_ECSON"));
test("__proto__ key is a field", () => assert.deepEqual(m('{"__proto__": 1}'), cond(["__proto__"], "eq", 1)));
test("10 000 nested @and fails with SEC_LIMITS_FAIL", () => assertCode(() => p(nestedAnd(10_000)), "SEC_LIMITS_FAIL"));
```
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement** `operand.ts` (phase 1, D21), `options.ts`, `model-json.ts` (`toModelJson`), `json.ts` (D07, D16, D18).
- [ ] **Step 4: Write vectors** `parse-json.json` (every test above plus the spec example of section 2.1, with rules `JSON_FILTER`, `JSON_OPERATOR_OBJECT`, `JSON_IMPLICIT_EQ`, `JSON_OPERANDS_ECSON` (the typed case marked `"requires": ["ecson"]` with the expected decoded model, plus one phase-1-independent case: an escaped key `{"$$price": 10}` operand, also `requires: ["ecson"]`), `PATH_DOT_NOTATION`, `PATH_RESERVED_START`, `OPS_UNSUPPORTED_FAIL`, `GEO_GEOJSON`) and `evaluate.json` (one or more cases for each of `PATH_ARRAYS`, `NULL_EQ`, `NULL_EXISTS`, `NULL_NE`, `NULL_RANGE`, `NO_COERCION`, `OPS_CORE` (each core operator), `OPS_SETS` (`@all`, `@size`, `@regex`), `OPS_UNSUPPORTED_FAIL` (a geo operator)). Register both operations.
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`, `npm run coverage`** — Expected: PASS; the listed rules show as covered.
- [ ] **Step 6: Commit** — `feat(core): JSON syntax parser and evaluation vectors`.

### Task 5: SQL syntax parser

**Files:**
- Create: `packages/core/src/sql.ts`
- Test: `packages/core/test/sql.test.ts`
- Create: `conformance/vectors/core/parse-sql.json`; Modify: `conformance/runner/operations.ts`

**Interfaces:**
- Consumes: builders (Task 3), `decodeOperand`, `ParseOptions`, `finalizeFilter` (Task 4).
- Produces: `parseSqlFilter(text: string, options?: ParseOptions): Filter` (rule `filter`); `parseSqlTail(path: readonly string[], text: string): Filter` (rule `tail`, used by Task 6). Both throw `UnQueryError("SQL_REJECT", "syntax", …)` on mismatch. Typed literals build `{ "$date": s }` / `{ "$plaindate": s }` and pass them to `decodeOperand` (so in phase 1 they fail with `JSON_OPERANDS_ECSON`; vectors for them carry `requires: ["ecson"]`). Mapping per spec table 3.2 and D17.

- [ ] **Step 1: Write failing tests** (`sql.test.ts`):

```ts
test("spec example", () => assert.deepEqual(m("status IN ('paid', 'shipped') AND total >= 100"), { and: [cond("status", "in", ["paid", "shipped"]), cond("total", "gte", 100)] }));
test("precedence: AND binds tighter than OR, NOT tighter than AND", () => assert.deepEqual(m("a = 1 OR NOT b = 2 AND c = 3"), { or: [cond("a", "eq", 1), { and: [{ not: cond("b", "eq", 2) }, cond("c", "eq", 3)] }] }));
test("keywords are case-insensitive", () => assert.deepEqual(m("a is not null"), cond("a", "ne", null)));
test("!= and <> are ne", ...);
test("BETWEEN and NOT BETWEEN", () => assert.deepEqual(m("a NOT BETWEEN 1 AND 2"), { not: { and: [cond("a", "gte", 1), cond("a", "lte", 2)] } }));
test("NOT LIKE", () => assert.deepEqual(m("s NOT LIKE 'a%'"), { not: cond("s", "like", "a%") }));
test("doubled quote in string", () => assert.deepEqual(m("s = 'O''Brien'"), cond("s", "eq", "O'Brien")));
test("quoted segments", () => assert.deepEqual(m('"Customer name" = \'Ana\' AND order."Total.value" > 1'), ...));
test("keyword segment must be quoted", () => { assertCode(() => p("in = 1"), "SQL_REJECT"); assert.deepEqual(m('"in" = 1'), cond("in", "eq", 1)); });
test("digits and dashes are a plain segment", () => assert.deepEqual(m("a-1.2b = 1"), cond(["a-1", "2b"], "eq", 1)));
test("numbers", () => assert.deepEqual(m("a = -1.5e3"), cond("a", "eq", -1500)));
test("TRUE FALSE NULL literals", ...);
test("non-ASCII in strings", () => assert.deepEqual(m("s = 'ação \u{1F600}'"), cond("s", "eq", "ação \u{1F600}")));
test("rejects subqueries, functions, comments, statements", () => { for (const t of ["a IN (SELECT 1)", "lower(a) = 'x'", "a = 1 -- x", "a = 1; DROP TABLE t", "a = 1 /* x */"]) assertCode(() => p(t), "SQL_REJECT"); });
test("rejects newline whitespace", () => assertCode(() => p("a = 1\nAND b = 2"), "SQL_REJECT"));
test("rejects keyword without boundary", () => assertCode(() => p("a = 1ORb = 2"), "SQL_REJECT"));
test("rejects double-quoted string literal", () => assertCode(() => p('a = "x"'), "SQL_REJECT"));
test("rejects infinite number", () => assertCode(() => p("a = 1e999"), "SQL_REJECT"));
test("rejects control char in string", () => assertCode(() => p("a = 'x\u0007'"), "SQL_REJECT"));
test("range with NULL fails", () => assertCode(() => p("a > NULL"), "NO_COERCION"));
test("tail parser", () => assert.deepEqual(toModelJson(parseSqlTail(["age"], "BETWEEN 18 AND 30")), { and: [cond("age", "gte", 18), cond("age", "lte", 30)] }));
test("10 000 nested parentheses fail with SEC_LIMITS_FAIL", () => assertCode(() => p("(".repeat(10_000) + "a = 1" + ")".repeat(10_000)), "SEC_LIMITS_FAIL"));
```
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement `sql.ts`** — scannerless recursive descent over the string by index, one function per grammar rule, keyword matcher with the boundary rule of D17, depth counter for `(` and `NOT` checked against the cap.
- [ ] **Step 4: Write `parse-sql.json`** covering `SQL_PARSE` (each row of table 3.2), `SQL_REJECT` (each rejection above), `SQL_TYPED_LITERALS` (`requires: ["ecson"]`), `PATH_DOT_NOTATION` (quoted segments), `PATH_RESERVED_START` (`"$a" = 1`); register `core/parse-sql`.
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`** — Expected: PASS.
- [ ] **Step 6: Commit** — `feat(core): SQL syntax parser`.

### Task 6: Query string mapping

**Files:**
- Create: `packages/core/src/query-string.ts`
- Test: `packages/core/test/query-string.test.ts`
- Create: `conformance/vectors/core/parse-query-string.json`; Modify: `conformance/runner/operations.ts`

**Interfaces:**
- Consumes: `parsePath`, `parseJsonFilter`, `parseFieldValue` (Task 4), `parseSqlFilter`, `parseSqlTail` (Task 5), builders.
- Produces: `interface QueryStringOptions extends ParseOptions { controls?: readonly string[]; ignore?: readonly string[]; strict?: boolean }`; `interface ControlParameter { name: string; value: string; known: boolean }`; `interface QueryStringResult { filter: Filter; controls: ControlParameter[] }`; `parseQueryString(input: string | URLSearchParams, options?: QueryStringOptions): QueryStringResult` (D19).
- Produces (runner): `core/parse-query-string` → `{ filter: toModelJson(r.filter), controls: r.controls }`.

- [ ] **Step 1: Write failing tests** — one per row of the spec table in 4.3 (all twelve rows, exact expected models), plus:

```ts
test("repeated keys and @q combine with and", () => assert.deepEqual(m("age=>18&age=<30&@q=status = 'paid'"), { and: [cond("age", "gt", 18), cond("age", "lt", 30), cond("status", "eq", "paid")] }));
test("@q JSON filter", () => assert.deepEqual(m('@q={"@or":[{"status":"paid"},{"total":{"@gt":100}}]}'), { or: [...] }));
test("@q that parses as neither fails", () => assertCode(() => p("@q=hello"), "QS_Q_FILTER"));
test("%40sort equals @sort and + is a space", () => assert.deepEqual(parseQueryString("%40sort=-createdAt&name=Ana+Maria", { controls: ["@sort"] }).controls, [{ name: "@sort", value: "-createdAt", known: true }]));
test("a=1+2 is the string '1 2'", () => assert.deepEqual(m("a=1+2"), cond("a", "eq", "1 2")));
test("%2B decodes to +", () => assert.deepEqual(m("a=%2B1"), cond("a", "eq", "+1")));  // "+1" is neither JSON nor a SQL tail
test("empty value is empty string", () => assert.deepEqual(m("nickname="), cond("nickname", "eq", "")));
test("key without = is empty string", () => assert.deepEqual(m("nickname"), cond("nickname", "eq", "")));
test("unknown control reported, not a condition", () => assert.deepEqual(parseQueryString("@srot=x&a=1"), { filter: cond(...), controls: [{ name: "@srot", value: "x", known: false }] }));
test("strict mode fails on unknown control", () => assertCode(() => parseQueryString("@srot=x", { strict: true }), "QS_CONTROL_UNKNOWN"));
test("ignored keys are neither conditions nor errors", () => assert.deepEqual(m("utm_source=x&a=1", { ignore: ["utm_source"] }), cond("a", "eq", 1)));
test("invalid key fails", () => { assertCode(() => p("a..b=1"), "QS_KEY_PATH"); assertCode(() => p("=1"), "QS_KEY_PATH"); });
test("mixed JSON object fails, never falls back to string", () => assertCode(() => p('a={"@gt":1,"b":2}'), "JSON_OPERATOR_OBJECT"));
test("unknown operator in JSON value fails", () => assertCode(() => p('a={"@foo":1}'), "OPS_UNSUPPORTED_FAIL"));
test("no conditions is and([])", () => assert.deepEqual(m("@sort=x", { controls: ["@sort"] }), { and: [] }));
test("leading ? accepted", ...);
```
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement `query-string.ts`.**
- [ ] **Step 4: Write `parse-query-string.json`** covering `QS_DECODE`, `QS_CONTROL_PREFIX`, `QS_CONTROL_UNKNOWN`, `QS_KEY_PATH`, `QS_IGNORE_LIST`, `QS_VALUE_ORDER` (all table rows), `QS_COMBINE_AND`, `QS_Q_FILTER`; register the operation.
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`** — Expected: PASS.
- [ ] **Step 6: Commit** — `feat(core): query string mapping`.

### Task 7: Security options, model JSON round trip, public API and conformance declaration

**Files:**
- Create: `packages/core/src/security.ts`; Modify: `packages/core/src/options.ts`, `packages/core/src/model-json.ts`, `packages/core/src/index.ts`
- Create: `packages/core/README.md` (Portuguese: install from the workspace, API, conformance declaration "Core + Array + Regex", geospatial not supported, phase-1 ECSON limitation until Task 11)
- Test: `packages/core/test/security.test.ts`, `packages/core/test/model-json.test.ts`, `packages/core/test/api.test.ts`
- Create: `conformance/vectors/core/security.json`; Modify: `conformance/runner/operations.ts`, `conformance/runner/not-testable.json`

**Interfaces:**
- Produces: `checkLimits(filter: Filter, limits: Limits): void`; `assertReadable(filter: Filter, canRead: (path: readonly string[]) => boolean): void`; `finalizeFilter` now applies both (D20); `fromModelJson(json: unknown): Filter` (validates shape, rebuilds through the builders, so invalid models fail like parsed input); `conformance` export per D23; `index.ts` exports exactly: `UnQueryError`, `ErrorCategory`, `parsePath`, `formatPath`, the model types and builders, `CORE_OPERATORS`, `OPERATOR_SETS`, `assertSupported`, `forEachCondition`, `typeOf`, `valuesEqual`, `compareValues`, `MISSING`, `candidates`, `evaluate`, `createMatcher`, `evaluatorOperators`, `parseJsonFilter`, `parseSqlFilter`, `parseQueryString`, `checkLimits`, `assertReadable`, `toModelJson`, `fromModelJson`, `conformance`, and the option/result types.
- Produces (runner): vectors in `security.json` use `core/parse-json` and `core/parse-sql` with `options: { limits: {...} }` or `options: { hiddenFields: ["salary"] }`; the runner translates `hiddenFields` into `canRead`.

- [ ] **Step 1: Write failing tests**:

```ts
test("maxDepth", () => assertCode(() => parseJsonFilter({ "@and": [{ "@or": [{ a: 1 }] }] }, { limits: { maxDepth: 2 } }), "SEC_LIMITS_FAIL"));
test("maxConditions", ...);
test("maxListLength applies to in and nin", ...);
test("maxRegexLength", ...);
test("limits never truncate: within limit parses unchanged", ...);
test("hidden field rejected in nested filters", () => assertCode(() => parseSqlFilter("a = 1 OR salary > 10", { canRead: p => p[0] !== "salary" }), "SEC_HIDDEN_FIELDS"));
test("fromModelJson(toModelJson(f)) round trip", () => { for (const f of fixtures) assert.deepEqual(toModelJson(fromModelJson(toModelJson(f))), toModelJson(f)); });
test("fromModelJson validates", () => assertCode(() => fromModelJson({ path: ["a"], op: "exists", operand: 1 }), "OPS_CORE"));
test("conformance declaration", () => assert.deepEqual(conformance, { spec: "unquery", version: "0.1.0", level: "Core", sets: ["Array", "Regex"] }));
test("public API surface", () => assert.deepEqual(Object.keys(core).sort(), [/* the exact list above, runtime values only */].sort()));
```
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Write `security.json`** (`SEC_LIMITS`, `SEC_LIMITS_FAIL`, `SEC_HIDDEN_FIELDS`) and complete `not-testable.json` for core: `CONFORMANCE_DECLARE` (declaration checked by unit test, not observable through vectors), `MEDIA_TYPES` (protocol labeling), `MODEL_TRANSLATE` and `SQL_NO_PASSTHROUGH` (structural: every API goes through the model; translators accept no text), and `unsupported` for `GEO_FIELD`, `GEO_OPERATORS`, `GEO_NEAR_NO_SORT`, `GEO_DISTANCE`. `SEC_BOUND_PARAMETERS` and `SEC_QUOTE_FIELDS` stay `missing` until Task 9.
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`, `npm run typecheck`, `npm run build`, `npm run coverage`** — Expected: PASS; only `SEC_BOUND_PARAMETERS` and `SEC_QUOTE_FIELDS` remain `missing` among core rules.
- [ ] **Step 6: Commit** — `feat(core): security options, model JSON and conformance declaration`.

### Task 8: MongoDB translator

**Files:**
- Create: `packages/mongodb/src/{index.ts,translate.ts,ejson.ts}`, `packages/mongodb/README.md`
- Test: `packages/mongodb/test/translate.test.ts`
- Create: `conformance/vectors/mongodb/translate.json`; Modify: `conformance/runner/operations.ts`

**Interfaces:**
- Consumes: `Filter`, `assertSupported`, `UnQueryError`, `typeOf` from `@unquery/core`.
- Produces: `type MongoFilter = Record<string, unknown>` (canonical Extended JSON v2, plain JSON); `toMongoFilter(filter: Filter): MongoFilter`; `supportedOperators: ReadonlySet<Operator>` = core + `all` + `size`; `conformance = { spec: "unquery", version: "0.1.0", translator: "mongodb", operators: [...supportedOperators] }`; `encodeOperand(value: unknown): unknown` in `ejson.ts` (D25; phase 2 extends it for typed values).
- Produces (runner): `mongodb/translate` → `toMongoFilter(parseJsonFilter(input.filter))`.

- [ ] **Step 1: Write failing tests** — one per bullet of D25:

```ts
test("eq number as $numberInt", () => assert.deepEqual(t({ a: 5 }), { a: { $eq: { $numberInt: "5" } } }));
test("non-int32 numbers as $numberDouble", () => { assert.deepEqual(t({ a: 1.5 }), { a: { $eq: { $numberDouble: "1.5" } } }); assert.deepEqual(t({ a: 2 ** 40 }), { a: { $eq: { $numberDouble: "1099511627776" } } }); });
test("eq null is native", () => assert.deepEqual(t({ a: null }), { a: null }));
test("ne, in, nin, ranges, exists", ...);
test("like becomes an anchored dotall regex", () => assert.deepEqual(t({ s: { "@like": "a.b%_" } }), { s: { $regex: { $regularExpression: { pattern: "\\Aa\\.b.*.\\z", options: "s" } } } }));
test("all uses $elemMatch per value", () => assert.deepEqual(t({ t: { "@all": ["x", "y"] } }), { t: { $all: [{ $elemMatch: { $eq: "x" } }, { $elemMatch: { $eq: "y" } }] } }));
test("not becomes $nor", () => assert.deepEqual(t({ "@not": { a: 1 } }), { $nor: [{ a: { $eq: { $numberInt: "1" } } }] }));
test("and/or/nor explicit; {} for and([])", ...);
test("dotted path joins segments", () => assert.deepEqual(t({ "address.city": "Recife" }), { "address.city": { $eq: "Recife" } }));
test("segment with a dot fails", () => assertCode(() => t({ '"Total.value"': 1 }), "PATH_DOT_NOTATION"));
test("numeric segment fails", () => assertCode(() => t({ "items.0": 1 }), "PATH_ARRAYS"));
test("multi-key object operand fails (key order)", () => assertCode(() => t({ s: { a: 1, b: 2 } }), "OPS_CORE"));
test("operand key starting with $ fails", ...);
test("regex and geo unsupported", () => { assertCode(() => t({ s: { "@regex": "a" } }), "OPS_UNSUPPORTED_FAIL"); });
```
(Error categories: `translation` for path and operand failures, `unsupported` for operators.)
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement** `ejson.ts`, `translate.ts`, `index.ts`; README (Portuguese) with operator list, EJSON consumption (`EJSON.deserialize` of the official driver), S14 and S15 limits.
- [ ] **Step 4: Write `translate.json`** (all tests above as vectors, rules `OPS_CORE`, `NULL_EQ`, `NULL_NE`, `NULL_EXISTS`, `NULL_RANGE`, `PATH_ARRAYS`, `OPS_SETS`, `OPS_UNSUPPORTED_FAIL`) and add an optional integration test `packages/mongodb/test/integration.test.ts` that is skipped with the message "MongoDB not available (set UNQUERY_MONGODB_URL)" unless `UNQUERY_MONGODB_URL` is set (the driver is not a dependency; the test only runs if `mongodb` can be imported dynamically).
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`** — Expected: PASS (integration skipped).
- [ ] **Step 6: Commit** — `feat(mongodb): MongoDB filter translator`.

### Task 9: PostgreSQL translator

**Files:**
- Create: `packages/postgres/src/{index.ts,translate.ts,sql-builder.ts,jsonb.ts,columns.ts}`, `packages/postgres/README.md`
- Test: `packages/postgres/test/translate.test.ts`
- Create: `conformance/vectors/postgres/translate.json`; Modify: `conformance/runner/operations.ts`, `conformance/runner/not-testable.json` (nothing to add; this task covers `SEC_BOUND_PARAMETERS` and `SEC_QUOTE_FIELDS`)

**Interfaces:**
- Consumes: core exports.
- Produces: `type ColumnType = "string" | "number" | "bigint" | "decimal" | "boolean" | "date" | "instant" | "plaindate" | "plaindatetime" | "plaintime" | "json"`; `interface FieldMapping { column: string; type: ColumnType; array?: boolean }`; `interface PostgresOptions { documentColumn?: string | null; tableAlias?: string; firstParam?: number; fields?: Readonly<Record<string, FieldMapping>> }` (map keys are field paths in dot notation, parsed with `parsePath`); `interface PostgresQuery { text: string; params: unknown[] }`; `toPostgresWhere(filter: Filter, options?: PostgresOptions): PostgresQuery`; `supportedOperators` = core + `all` + `size`; `conformance` per D23; `quoteIdentifier(name: string): string`.
- JSONB candidate template (D26), with `B` the base expression and `$k` the key parameter of each segment, built level by level:

```sql
-- level 0
(SELECT B AS v)
-- next level from P
(SELECT x.v FROM P AS p(v) CROSS JOIN LATERAL (
   SELECT CASE WHEN jsonb_typeof(p.v) = 'object' THEN p.v -> $k::text END
   WHERE jsonb_typeof(p.v) IS DISTINCT FROM 'array'
   UNION ALL
   SELECT CASE WHEN jsonb_typeof(e.v) = 'object' THEN e.v -> $k::text END
   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.v) = 'array' THEN p.v END) AS e(v)
 ) AS x(v))
```
  The last segment is not unwrapped (leaf arrays are handled by the predicate). A condition is `EXISTS (SELECT 1 FROM <cands> AS c(v) WHERE <match(c.v)>)`; `match(v)` for element-wise operators is `P(v) OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v) = 'array' THEN v END) AS a(v) WHERE P(a.v))`. `eq null` is `(NOT EXISTS (SELECT 1 FROM <cands> AS c(v) WHERE c.v IS NOT NULL) OR EXISTS (SELECT 1 FROM <cands> AS c(v) WHERE c.v IS NULL OR <match with P(x) = x = 'null'::jsonb>))`. `exists true` is `EXISTS (SELECT 1 FROM <cands> AS c(v) WHERE c.v IS NOT NULL)`.

- [ ] **Step 1: Write failing tests**, asserting exact `text` and `params` for one small case per shape, and structural properties for the rest:

```ts
test("spec 5.1 example on a column", () => assert.deepEqual(q({ status: "paid" }, { fields: { status: { column: "status", type: "string" } } }), { text: 'COALESCE("status" COLLATE "C" = $1::text, false)', params: ["paid"] }));
test("eq null on a column", () => assert.deepEqual(q({ a: null }, colA), { text: '"a" IS NULL', params: [] }));
test("ne on a column is NOT of eq", () => assert.deepEqual(q({ a: { "@ne": 1 } }, numA).text, 'NOT (COALESCE("a" = $1::numeric, false))'));
test("type mismatch on a column is FALSE", () => assert.equal(q({ a: "x" }, numA).text, "FALSE"));
test("exists on a column", () => { assert.equal(q({ a: { "@exists": true } }, numA).text, "TRUE"); assert.equal(q({ a: { "@exists": false } }, numA).text, "FALSE"); });
test("array column eq element and whole array", ...);
test("JSONB eq uses the candidate template with key params", () => { const r = q({ "a.b": 1 }); assert.deepEqual(r.params, ["a", "b", "1"]); assert.match(r.text, /^EXISTS \(SELECT 1 FROM /); assert.ok(!r.text.includes("'a'")); });
test("JSONB string range uses COLLATE C", ...);
test("JSONB like uses ESCAPE ''", ...);
test("typed operand on JSONB fails", () => { /* phase 2 adds Date; in phase 1 assert a bigint operand built with condition() fails */ });
test("not / nor / and([])", () => { assert.equal(q({}).text, "TRUE"); assert.match(q({ "@nor": [{ a: 1 }, { b: 2 }] }).text, /^NOT \(\(.* OR .*\)\)$/); });
test("firstParam and alias", () => assert.deepEqual(q({ status: "x" }, { ...colStatus, tableAlias: "t", firstParam: 5 }), { text: 'COALESCE("t"."status" COLLATE "C" = $5::text, false)', params: ["x"] }));
test("identifier injection is quoted", () => assert.equal(quoteIdentifier('a"; DROP TABLE t; --'), '"a""; DROP TABLE t; --"'));
test("JSONB keys never appear in text", () => { const r = q({ "x'); DROP TABLE t; --": 1 }); assert.ok(!r.text.includes("DROP")); });
test("documentColumn null requires a mapping", () => assertCode(() => q({ a: 1 }, { documentColumn: null }), "SEC_QUOTE_FIELDS"));
test("regex and geo unsupported", ...);
```
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement** `sql-builder.ts` (parameter list with `firstParam`, identifier quoting), `jsonb.ts` (candidate template and predicates), `columns.ts` (column predicates, type check, casts), `translate.ts` (dispatch, `in` → `or` of `eq`, `nin` → `not`, logical nodes, constants). README (Portuguese) with options, field map, the ECSON-tree storage convention for JSONB, and examples.
- [ ] **Step 4: Write `translate.json`** (rules `SEC_BOUND_PARAMETERS`, `SEC_QUOTE_FIELDS`, `NULL_EQ`, `NULL_EXISTS`, `NULL_NE`, `NULL_RANGE`, `NO_COERCION`, `PATH_ARRAYS`, `OPS_CORE`, `OPS_SETS`, `OPS_UNSUPPORTED_FAIL`) and an optional integration test `packages/postgres/test/integration.test.ts`, skipped with "PostgreSQL not available (set UNQUERY_POSTGRES_URL)" unless the variable is set and `pg` can be imported dynamically; when it runs, it loads the `core/evaluate` vector documents into a temporary table and checks that every vector filter returns exactly the rows the evaluator returns.
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`, `npm run coverage`** — Expected: PASS; no core rule is `missing`.
- [ ] **Step 6: Commit** — `feat(postgres): PostgreSQL WHERE translator with bound parameters`.

### Task 10: Notion translator

**Files:**
- Create: `packages/notion/src/{index.ts,translate.ts,properties.ts,normalize.ts}`, `packages/notion/README.md`
- Test: `packages/notion/test/translate.test.ts`
- Create: `conformance/vectors/notion/translate.json`; Modify: `conformance/runner/operations.ts`

**Interfaces:**
- Consumes: core exports.
- Produces: `type NotionPropertyType = "title" | "rich_text" | "number" | "checkbox" | "select" | "multi_select" | "status" | "date" | "url" | "email" | "phone_number" | "created_time" | "last_edited_time"`; `interface NotionOptions { properties: Readonly<Record<string, NotionPropertyType>> }`; `type NotionFilter = Record<string, unknown>`; `toNotionFilter(filter: Filter, options: NotionOptions): NotionFilter | undefined`; `supportedOperators` = core minus `like`, plus `all` (`like` fails, S16 and design 6.2); `conformance` per D23; `NOTION_VERSION = "2026-03-11"`.
- Pipeline (D27): (1) `assertSupported`; (2) push `not`/`nor` to the leaves (`normalize.ts`), producing a tree of `and`/`or` over signed leaves; (3) map each leaf to a Notion condition, `TRUE` or `FALSE`; (4) fold constants; (5) flatten same-type compounds; (6) fail when compound depth > 2; (7) `TRUE` → `undefined`, `FALSE` → contradiction on the same property.
- Leaf mapping (positive form; the negated form is the exact complement, adding `is_empty` where the property can be empty):

| Property types | `eq v` | `eq null` | `gt`/`gte`/`lt`/`lte` | `in` | `all` | `exists` |
|---|---|---|---|---|---|---|
| `title`, `rich_text`, `url`, `email`, `phone_number` | `equals` (string; `""` fails) | `is_empty` | fail | `or` of `eq` | fail | `TRUE`/`FALSE` |
| `number` | `equals` (number) | `is_empty` | `greater_than`, `greater_than_or_equal_to`, `less_than`, `less_than_or_equal_to` | `or` of `eq` | fail | `TRUE`/`FALSE` |
| `checkbox` | `equals` (boolean) | `FALSE` | fail | `or` of `eq` | fail | `TRUE`/`FALSE` |
| `select`, `status` | `equals` (string) | `is_empty` | fail | `or` of `eq` | fail | `TRUE`/`FALSE` |
| `multi_select` | `contains` (string) | `is_empty` | fail | `or` of `contains` | `and` of `contains` | `TRUE`/`FALSE` |
| `date` | `equals` (phase 2 dates) | `is_empty` | `after`, `on_or_after`, `before`, `on_or_before` | `or` of `eq` | fail | `TRUE`/`FALSE` |
| `created_time`, `last_edited_time` | `equals` (timestamp filter, phase 2) | `FALSE` | as `date` | `or` of `eq` | fail | `TRUE`/`FALSE` |

  Complements: `equals v` → `or(does_not_equal v, is_empty)` (`checkbox`: `equals !v`; timestamps: `or(before v, after v)`); `contains v` → `or(does_not_contain v, is_empty)`; `greater_than v` → `or(less_than_or_equal_to v, is_empty)` (and symmetric); `is_empty` ↔ `is_not_empty`. Operand of the wrong type for the property: `FALSE` (its complement is `TRUE`). Operand array or object on any property: fail.

- [ ] **Step 1: Write failing tests**:

```ts
const props = { Name: "title", Price: "number", Done: "checkbox", Tags: "multi_select", Stage: "status", "Total.value": "number" } as const;
test("title eq", () => assert.deepEqual(n({ Name: "Ana" }), { property: "Name", title: { equals: "Ana" } }));
test("ne adds is_empty", () => assert.deepEqual(n({ Name: { "@ne": "Ana" } }), { or: [{ property: "Name", title: { does_not_equal: "Ana" } }, { property: "Name", title: { is_empty: true } }] }));
test("eq null is is_empty", ...);
test("number range and its complement", () => assert.deepEqual(n({ "@not": { Price: { "@gt": 10 } } }), { or: [{ property: "Price", number: { less_than_or_equal_to: 10 } }, { property: "Price", number: { is_empty: true } }] }));
test("checkbox never empty", () => assert.deepEqual(n({ Done: { "@ne": true } }), { property: "Done", checkbox: { equals: false } }));
test("multi_select all and in", ...);
test("De Morgan over and", ...);
test("exists true matches everything", () => assert.equal(n({ Name: { "@exists": true } }), undefined));
test("exists false is a contradiction", () => assert.deepEqual(n({ Name: { "@exists": false } }), { and: [{ property: "Name", title: { is_empty: true } }, { property: "Name", title: { is_not_empty: true } }] }));
test("type mismatch folds to FALSE inside or", () => assert.deepEqual(n({ "@or": [{ Price: "x" }, { Name: "Ana" }] }), { property: "Name", title: { equals: "Ana" } }));
test("quoted property name with dot", () => assert.deepEqual(n({ '"Total.value"': 1 }), { property: "Total.value", number: { equals: 1 } }));
test("nested path fails", () => assertCode(() => n({ "Name.first": "a" }), "PATH_DOT_NOTATION"));
test("unmapped property fails", ...);
test("empty string on text fails", ...);
test("like fails", () => assertCode(() => n({ Name: { "@like": "A%" } }), "OPS_UNSUPPORTED_FAIL"));
test("depth above two fails", () => assertCode(() => n({ "@or": [{ "@and": [{ "@or": [{ Name: "a" }, { Price: 1 }] }, { Price: 2 }] }, { Price: 3 }] }), "SEC_LIMITS_FAIL"));
test("same-type compounds are flattened", ...);
```
(Path and unmapped-property errors use category `translation`; the depth error uses category `translation` with code `SEC_LIMITS_FAIL`, since a source limit is never truncated.)
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement**; README (Portuguese) with the property map, the operator table above, S16 caveats and the `Notion-Beta: status-group-filters-2026-10-06` recommendation.
- [ ] **Step 4: Write `translate.json`** (rules `NULL_EQ`, `NULL_EXISTS`, `NULL_NE`, `NULL_RANGE`, `NO_COERCION`, `OPS_CORE`, `OPS_SETS`, `OPS_UNSUPPORTED_FAIL`, `PATH_DOT_NOTATION`).
- [ ] **Step 5: Run `npm run test:node`, `npm run test:bun`, `npm run coverage`** — Expected: PASS.
- [ ] **Step 6: Commit** — `feat(notion): Notion filter translator`.

---

## Phase 2: ECSON integration (starts only after the coordinator's notice)

If Task 10 is done and no notice has arrived, the controller ends the turn with "AGUARDANDO ECSON" and the list of what is ready. When the notice arrives (commit, consumption mode, vector format), the controller first appends exact steps to Tasks 11 to 13 from the real `@ecson/core` API (ruling recorded in the ledger), then executes them.

### Task 11: `@ecson/core` in `@unquery/core` and the common vector format (runs right after Task 3)

**Files:**
- Modify: root `package.json` (scripts: `test:bun` = `bun test --conditions=source packages conformance/runner`; keep `test:node`), delete `package-lock.json`, add `bun.lock` (`bun install`)
- Modify: `packages/core/package.json` (dependency `"@ecson/core": "file:/Users/ggondim/repos/lingodata/.worktrees/ecson-core-32d7af2/packages/core"`)
- Create: `packages/core/src/operand.ts` (Task 4 consumes it instead of creating it)
- Modify: `packages/core/src/values.ts`, `packages/core/src/evaluate.ts` (only if `typeOf` dispatch needs it), `packages/core/src/index.ts`
- Create: `packages/core/src/temporal-order.ts` (ordering of opaque Temporal strings)
- Test: `packages/core/test/operand.test.ts`, `packages/core/test/temporal-order.test.ts`, additions to `packages/core/test/values.test.ts` and `evaluate.test.ts`
- Modify: `conformance/runner/*` (common format), move `conformance/core/parse-path.json` to `conformance/vectors/core/parse-path.json` in the common format; Create: `conformance/runner/describe.ts` (host value description language → host value, and structural comparison of host values per section 3 of the common format)
- Modify: `conformance/README.md` (Portuguese: points to the common format, lists the UnQuery `op` values, their `input`/`expect` encodings and the UnQuery error categories), `docs/decisions.md` (D22 rewritten: common format adopted; new D29: ECSON consumption and Bun 1.2.19; new D30: opaque Temporal ordering and `UnknownTag`)

**Interfaces:**
- Produces: `decodeOperand(tree: unknown, codec?: Codec): unknown` (ECSON `decode`; an `EcsonError` becomes `UnQueryError("JSON_OPERANDS_ECSON", "operand", …)` with the ECSON code in the message); `encodeOperand(value: unknown, codec?: Codec): unknown` (ECSON `encode`). Task 4 adds `ecson?: Codec` to `ParseOptions` (a codec from `createCodec`, for extension types; default: the top-level functions) and passes it to `decodeOperand`.
- Produces: `ValueType` gains `"unknown-tag"`; `typeOf` maps `OpaqueTemporal` by `kind` to the existing Temporal types and `UnknownTag` to `"unknown-tag"`; `valuesEqual`: opaque Temporal equal when same kind and same string (the ECSON-validated strings are the default `toString()` forms, so string equality matches `equals`), mixed native/opaque compared through `toString()`; `UnknownTag` equal when same tag and structurally equal raw JSON (objects without key order). `compareValues` orders opaque `Instant`, `PlainDateTime`, `PlainDate`, `PlainTime`, `PlainYearMonth` by parsed numeric fields (signed expanded years, fractional seconds to nanoseconds); values with a bracketed annotation (calendar, `[u-ca=…]`) are not orderable.
- Produces (runner): loads `conformance/vectors/**/*.json`, validates the common format, dispatches on `op`, compares `error.rule` with `UnQueryError.code` and `error.category` with `category`; `describe.ts` exports `fromDescription(d: unknown): unknown` (Temporal and unknown tags built through `@ecson/core` `decode`) and `hostEquals(a: unknown, b: unknown): boolean`; coverage reads the new location.

- [ ] **Step 1: Write failing tests**:

```ts
test("typed operand decodes", () => assert.ok(decodeOperand({ $date: "2024-01-15T00:00:00.000Z" }) instanceof Date));
test("escaped key restored", () => assert.deepEqual(decodeOperand({ $$price: 10 }), { $price: 10 }));
test("invalid ECSON fails", () => assertCode(() => decodeOperand({ $bigint: "01" }), "JSON_OPERANDS_ECSON"));
test("encode round trip", () => assert.deepEqual(encodeOperand(10n), { $bigint: "10" }));
test("opaque Instant with fraction orders after the whole second", () => assert.equal(compareValues(dec({ $instant: "2024-01-15T00:00:00.5Z" }), dec({ $instant: "2024-01-15T00:00:00Z" })), 1));
test("expanded years order", () => assert.equal(compareValues(dec({ $plaindate: "+010000-01-01" }), dec({ $plaindate: "9999-12-31" })), 1));
test("calendar-annotated values are not orderable", () => assert.equal(isOrderable(dec({ $plaindate: "2024-01-15[u-ca=hebrew]" })), false));
test("PlainDate is not equal to PlainDateTime", () => assert.equal(valuesEqual(dec({ $plaindate: "2024-01-15" }), dec({ $plaindatetime: "2024-01-15T00:00:00" })), false));
test("UnknownTag equality ignores key order", ...);
test("evaluator compares ECSON dates and bigints", () => { assert.ok(evaluate(C("d", "gt", dec({ $date: "2024-01-01T00:00:00.000Z" })), { d: dec({ $date: "2024-06-01T00:00:00.000Z" }) })); assert.equal(evaluate(C("n", "eq", 1n), { n: 1 }), false); });
```
(`dec` is `@ecson/core` `decode`. If the calendar-annotated string is rejected by ECSON validation, replace that test with the closest accepted annotated form and say so in the report.)
- [ ] **Step 2: Run tests** — Expected: FAIL.
- [ ] **Step 3: Implement** the dependency (`bun install`), `operand.ts`, `values.ts`, `temporal-order.ts`.
- [ ] **Step 4: Migrate the runner and `parse-path` vectors to the common format; write `describe.ts`** with unit tests for every description kind of the common format section 4 that UnQuery uses (plain values, `object` both forms, `undefined`, `number` specials, `bigint`, `date` incl. `null`, `regexp`, `set`, `map`, `bytes`, `temporal`, `unknown`).
- [ ] **Step 5: Run `bun run test:node`, `bun run test:bun`, `bun run typecheck`, `bun run coverage`** — Expected: PASS; coverage unchanged (2 rules covered).
- [ ] **Step 6: Commit** — `feat(core): ECSON operands and common conformance vector format`.

### Task 12: Typed operands in the translators (folded into Tasks 8, 9 and 10)

**Files:** `packages/mongodb/src/ejson.ts` (`Date` → `{ "$date": { "$numberLong": "<ms>" } }`, `bigint` → `$numberLong` within int64 else fail, `$numberDecimal` and `$oid` from `@ecson/bson`, Temporal fails), `packages/postgres/src/columns.ts` (casts of D26 with canonical text params; typed operand on JSONB fails), `packages/notion/src/properties.ts` (`$date` → ISO 8601 UTC, `$plaindate` → `YYYY-MM-DD`, timestamp filters), vectors and tests for each.

**Acceptance:** each typed mapping of design 6.3 has a vector per translator, or an explicit failure vector where the translator does not support it.

### Task 13: Documentation, final coverage and hand-off

**Files:** root `README.md` (Portuguese: packages, conformance per package, commands, ECSON consumption), `conformance/COVERAGE.md` (regenerated), `docs/changelog/2026-11-12-implementacao-de-referencia.md` (session summary: events, decisions, learnings, gaps, next steps), `CHANGELOG.md` (link to the summary).

**Acceptance:** `npm run test:node`, `npm run test:bun`, `npm run typecheck`, `npm run build`, `npm run coverage` pass; the coverage report has no `missing` rule; the branch is rebased on `main` and left unmerged.
