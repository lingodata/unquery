# Conformance vectors

The vectors follow the LingoData family's **common format** for conformance vectors, defined in ECSON's `conformance/README.md` (format version `1`; ECSON defines it, UnQuery adopts it; D22). This document only lists what is specific to UnQuery. Sections below cite those of the common format: files and cases (1 and 2), operations (3), host value description language (4) and capabilities (5).

## Files

In `conformance/vectors/<target>/*.json`, with `<target>` equal to `core`, `mongodb`, `postgres` or `notion` (column of the coverage report). Each file:

```json
{
  "format": 1,
  "spec": "unquery",
  "specVersion": "0.1.0",
  "title": "free text",
  "cases": [ ]
}
```

Case: `{ name, rule, op, input, expect | error: { rule, category? }, options?, requires?, note? }`. `error.rule` is compared with the `code` of the `UnQueryError` and `error.category`, when present, with the `category` (D09). The message is never compared.

## UnQuery error categories

`syntax`, `operand`, `unsupported`, `limit`, `access`, `translation` (D09). They replace the ECSON categories in section 2 of the common format.

## Operations (`op`)

Inputs that are the syntax under test (JSON text, SQL text, query string, typed operands as ECSON trees) appear as written. Host values (documents, expected operands) use the value description language of section 4 of the common format. The JSON syntax (section 2 of the spec) is the interchange form of filters in the vectors: every operation that receives a filter receives it in JSON syntax (text or tree), including the translator vectors. The JSON form of the model (D06) appears only as the `expect` of the parsing operations (`parseJson`, `parseSql`, `parseQueryString`), with `operand` written as a value description.

- `parsePath` (available): `input` is the path text; `expect` is an array of strings (value description).
- `parseJson` (available): `input` is the JSON filter (text or tree); `expect` is the model (D06) with `operand` as a value description (an object becomes `{ "type": "object", "value": { ... } }`).
- `parseSql` (available): `input` is the SQL text; `expect` is the model.
- `parseQueryString` (available): `input` is the query string; `expect` is `{ filter, controls }` with the filter in the model format.

The three parsing operations (and `evaluate`, which parses the filter before evaluating) accept in `options`: `limits` (`{ maxDepth, maxConditions, maxListLength, maxRegexLength }`, D20; exceeding them gives `SEC_LIMITS_FAIL`) and `hiddenFields` (list of dotted paths; the runner turns it into `canRead`, which forbids each listed field and everything below it, and a forbidden field gives `SEC_HIDDEN_FIELDS`). `parseQueryString` also accepts `controls`, `ignore` and `strict` (D19).
- `evaluate` (available): `input` is `{ "filter": <filter in JSON syntax>, "doc": <value description> }`, one document per case; `expect` is `true` or `false`, or `error` when the filter cannot be evaluated (for example, a geospatial operator).
- `translateMongo`, `translatePostgres`, `translateNotion`: `input` is the filter in JSON syntax plus the translator options in `options`; `expect` is the translator output as plain JSON. In `translateNotion`, `options` is `{ properties }` and `expect: null` represents the translator's `undefined` result (the filter matches all pages); the `null` is not a Notion filter.

- `evaluateModel`, `toModelJson`, `translateMongoModel`, `translatePostgresModel`, `translateNotionModel` (available; `JSON_OPERANDS_IN_MODEL`, D35): the filter comes as the model (D06), with each `operand` written as a value description, because an operand outside ECSON's model (the `host` and `toJSON` descriptions, below) does not fit in the JSON syntax. The runner builds the filter with `condition()`, which does not check the model; the operation under test is the one that must fail. `evaluateModel` receives `{ filter, doc }` like `evaluate`; `toModelJson` has the JSON form of the model as `expect` (plain JSON, operands as ECSON trees); the three translation operations receive the same `options` and have the same `expect` as the `translate*` operations.

Operations not yet registered in `conformance/runner/operations.ts` cause the case to be skipped, with the reason in the test name.

## Supported value descriptions

Those of section 4 of the common format, except `symbol`, `ref` and `class` (no UnQuery vector needs them; an unknown description is a runner error, not a skipped case). `{ "type": "host", "name": ... }` (section 4.1, all names: `function`, `function-with-tojson`, `class-constructor`, `class-instance`, `error`, `weakmap`, `weakset`, `dataview`, `boxed-string`, `boxed-number`, `boxed-boolean`, `symbol-key-object`, `promise`) and `{ "type": "toJSON", "value": <d> }` build the same values as ECSON's TypeScript runner; they appear only in the `input` of the `*Model` operations.

## Capabilities (`requires`) and `typeSets`

`temporal-native`, `float16array` and `buffer`, as in section 5 of the common format; the runner detects them in the environment. There is no `ecson` capability: cases with typed operands always run (without native `Temporal`, ECSON delivers `OpaqueTemporal`, D30). `typeSets` (D47): the runner supports `bson` and `references`; for a file that declares them, it builds an ECSON codec with those sets and gives it to the parsers (`ecson`), to `condition()` and to the evaluator (`MatchOptions.ecson`). The value descriptions of those sets are the ones of ECSON's vector files (`{ "type": "bson.decimal128", "value": "9.99" }`, `{ "type": "bson.objectId", "hex": "..." }`, `{ "type": "rel", "value": <JSON> }`), compared by class and serialized form. A file that declares another set is skipped entirely.

## Running

- `bun run conformance` runs the vectors with `node --test`; `bun run test:node` and `bun run test:bun` also include them.
- `bun run coverage` reads the `yaml rule` blocks of `spec/sections/*.md`, counts cases per rule and per target, prints the table and writes `conformance/COVERAGE.md`.
- Rules without a vector go into `conformance/runner/not-testable.json`, with a justification: `notTestable` for what cannot be tested by vector and `unsupported` for rules of unsupported optional sets or of an unsupported `MAY`.
- The runner (`conformance/runner/`): `vectors.ts` loads and validates the format; `describe.ts` converts descriptions into values (`fromDescription`) and compares values (`hostEquals`, section 3 of the common format, extended for `OpaqueTemporal` and `UnknownTag`); `operations.ts` registers the operations.
