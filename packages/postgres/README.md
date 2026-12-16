# @unquery/postgres

UnQuery translator for PostgreSQL: takes the filter model from `@unquery/core` and returns a parameterized SQL fragment `{ text, params }` to use after `WHERE`, over a table whose fields live in typed columns. Analogy: `@unquery/core` hands over the minutes of a meeting; this package rewrites them as a question to the database with numbered blanks (`$1`, `$2`, ...) and a separate list with what fills each blank. No client data enters the text of the question, and the package never opens a connection; the driver does that.

It is the translator of the PostgreSQL provider of the CRUD API, which owns the connection, the tables and the storage conventions (D54).

## Installation

```sh
npm install @unquery/core @unquery/postgres
# or: bun add @unquery/core @unquery/postgres
```

ESM only, Node 24 or later (also runs on Bun). `@ecson/core` comes along as a dependency. No driver is a dependency: use `pg`, PGlite or any driver that accepts `$n` placeholders. Every parameter is a string, a boolean or an integer, so no driver type mapping is involved. Tested on PostgreSQL 18.

## Usage

```ts
import { parseJsonFilter } from "@unquery/core";
import { toPostgresWhere } from "@unquery/postgres";
import pg from "pg";

const filter = parseJsonFilter({ status: "paid", total: { "@gte": 100 }, "_meta.version": { "@exists": true } });
const { text, params } = toPostgresWhere(filter, {
  fields: {
    status: { column: "status", type: "string", nullAs: "missing" },
    total: { column: "total", type: "number", nullAs: "missing" },
    "_meta.version": { column: ["_meta", "version"], type: "number", nullAs: "missing" },
  },
});
// text:   (COALESCE("status" COLLATE "C" = $1::text, false)
//          AND COALESCE(("total" <> 'NaN'::float8 AND "total" >= $2::float8), false)
//          AND ("_meta")."version" IS NOT NULL)
// params: ["paid", "100"]

const client = new pg.Client();
await client.connect();
const { rows } = await client.query(`SELECT * FROM orders WHERE ${text}`, params);
```

`text` is only the boolean expression, without the word `WHERE`, so it combines with other conditions; `firstParam` shifts the placeholders past your own.

## API

`toPostgresWhere(filter, options?)` returns `{ text, params }`. Also exported: `supportedOperators`, `quoteIdentifier`, `conformance` and the types `PostgresOptions`, `PostgresQuery`, `FieldMapping`, `ColumnType`, `NativeValue`, `NativeContext`.

`PostgresOptions`:

- `fields?: Record<string, FieldMapping>`: where each field lives. The key is a field path in dot notation (read with `parsePath`, so `"a.b"` and `"\"a.b\""` work as in the filter, without indexes). A path resolves through its longest mapped prefix.
- `unmapped?: "fail" | "missing"`: a path no mapping covers. `"fail"` (default) fails with `PROVIDER_EXACT_OR_FAIL`; `"missing"` reads the field as missing in every row, so the condition becomes `TRUE` or `FALSE` at translation time (evaluated with the evaluator: `eq null` is `TRUE`, `exists` is `FALSE`).
- `tableAlias?: string`: qualifies the columns as `"alias"."column"`.
- `firstParam?: number`: number of the first placeholder (positive integer, default 1).
- `ecson?: Codec`: the codec the operands were decoded with, the one given to the parser and to the evaluator (`ParseOptions.ecson`, `MatchOptions.ecson`). A value of the caller's extension types compares as its ECSON tree, as in the evaluator (a `Decimal128` of `@ecson/bson` is a decimal). Default: the `@ecson/core` codec.
- `nativeValue?: (context) => JsonValue | undefined`: the stored form of a typed value inside `json` columns, for example a reference: `({ tag, payload }) => tag === "$rel" ? { $rel: payload } : undefined`. The context has `tag`, `payload` (the ECSON tree's value), `value` (the host value) and `encode(nested)` (the stored form of a nested value, or `undefined`). Returning `undefined` means the caller never stores such a value there.
- `escapeName?: (name) => string`: the stored name of a member inside `json` columns, applied to path segments and to operand member names. Default: ECSON's escape, one more `$` before a name that starts with `$` (`$a` is stored as `$$a`).
- `collation?: (path) => string | undefined`: the declared collation of a field (the CRUD Schema's `collation` keyword), for the conditions that name none; see "Text collation".
- `maxRegexComplexity?: number`: the largest complexity of a `regex` operand (D65), checked before the pattern is bound; default 2 (`DEFAULT_MAX_REGEX_COMPLEXITY` of `@unquery/core`, whose README defines the measure), `Infinity` turns it off. Above it, `SEC_LIMITS_FAIL`.

`FieldMapping`:

- `column: string | string[]`: the column, or a composite field expression: `["_meta", "version"]` is `("_meta")."version"`, a member of a composite type column.
- `type: ColumnType`: the one model type every value of the column has: `string`, `number`, `bigint`, `decimal`, `boolean`, `bytes`, `date` (a JavaScript `Date`), `instant`, `plaindate`, `plaindatetime`, `plaintime` (Temporal) or `json` (a subtree of the document as `jsonb`; the rest of the path is navigated inside it).
- `array?: boolean`: a one-dimensional PostgreSQL array of `type` (not with `json`); a `NULL` element is a `null` element.
- `nullAs?: "null" | "missing"`: what SQL `NULL` in the column is. `"null"` (default) is the value `null`, so the field always exists (`exists` is `TRUE`, `exists false` is `FALSE`, as in 0.1). `"missing"` is a missing field: `exists` is `IS NOT NULL`, `exists false` and `eq undefined` are `IS NULL`, `eq null` is `IS NULL`, and `ne v` matches the `NULL` rows. In a `json` column with `"missing"`, SQL `NULL` is missing and JSON `null` is `null`; with `"null"`, SQL `NULL` reads as JSON `null`.
- `sqlType?: "uuid"`: a `string` column whose SQL type is `uuid` (or `uuid[]`), which PostgreSQL cannot collate; it compares as its text (`col::text`), the lowercase canonical form, so store only strings in that form.

The SQL types each `type` may have, and the cast of its operands:

| `type` | column | operand |
|---|---|---|
| `string` | `text`, `varchar` (deterministic collation), `uuid` with `sqlType` | `$n::text`, compared `COLLATE "C"` |
| `number` | `float8`, `float4`, `int4`, `int2` | `$n::float8`, the shortest JavaScript text (`-0`, `NaN`, `Infinity` by name) |
| `bigint` | `int8` | `$n::int8` |
| `decimal` | `numeric`, `numeric(p,s)` | `$n::numeric` |
| `boolean` | `boolean` | `$n::boolean` |
| `bytes` | `bytea` | `decode($n::text, 'hex')` |
| `date`, `instant` | `timestamptz`, `timestamptz(p)` | `$n::timestamptz`, ISO text with `+00` and the era |
| `plaindatetime` | `timestamp`, `timestamp(p)` | `$n::timestamp` |
| `plaindate` | `date` | `$n::date` |
| `plaintime` | `time`, `time(p)` | `$n::time` |
| `json` | `jsonb` | `$n::jsonb`, the stored form |

## Exactness by construction

A column holds exactly one model type, so every query selects exactly the rows the evaluator would match on the values the rows represent (D56), and what has no exact form fails while translating, from the filter and the options alone, never from stored data (`PROVIDER_EXACT_OR_FAIL`):

- An operand of another model type than the column's matches nothing (`FALSE`) and its complement everything (`TRUE`): `5` on a `bigint` column, `"5"` on a `number` column, a `Date` on an `instant` column. Never a refusal, never a cast.
- Numbers compare as `float8`, exactly, whatever the column's number type (`int4 = float8` compares in `float8`; a `float4` holding `Math.fround(0.1)` equals only that number). `-0` equals `0` and `NaN` equals `NaN`, as in PostgreSQL; ranges exclude `NaN`, which PostgreSQL orders above every number.
- Decimals compare by value (`1.0` equals `1.00`); ranges exclude `NaN`.
- Strings compare in code point order whatever the database collation (`COLLATE "C"`, UTF-8 byte order) under the default `exact` collation; `like` is `COLLATE "C" LIKE ... ESCAPE '\'` (`LIKE_ESCAPE`); `like` and `regex` apply to `string` columns only (`FALSE` on others). Other collations: see "Text collation".
- `regex` passes the pattern unchanged, in PostgreSQL's dialect (POSIX ARE, `REGEX_DIALECT`): flag `i` is `~*`, `d` and `g` are ignored, `m`, `s`, `u`, `v` and `y` fail with `REGEX_UNSUPPORTED_FAIL`, as does a pattern with U+0000.
- Values of the column's type that the column cannot hold match nothing, and ranges over them compare with an exact bound: a `bigint` outside int64 (`lt 2n ** 63n` is every non-`NULL` row), a date before 4714-11-24 BC (PostgreSQL's lowest), a Temporal value finer than microseconds (`gt 12:00:00.0000001` is `> 12:00:00`), a string with U+0000 or a lone surrogate (`gt "a\0b"` is `>= "a\u0001"`). A Temporal value with a calendar annotation never equals a stored (ISO) value.
- `bytes` equal only `Uint8Array` values (the evaluator compares bytes of the same class).
- Every expression is two-valued: `COALESCE(..., false)`, `IS NULL`, `EXISTS`. `ne`, `nin`, `not` and `nor` are `NOT` of the exact positive form (`NULL_NE`).

## Text collation

Every string comparison runs under the collation of its condition (the one it names, else `options.collation(path)`, else `exact`), applied per comparison, on `string` columns, array columns and strings inside `json` columns (D62):

- `exact` (the default): `COLLATE "C"` on the stored text, the operand bound as it is, as before collations existed: `"name" COLLATE "C" = $1::text`.
- `case-insensitive`: both sides become `casefold(normalize(x, NFC) COLLATE "und-x-icu") COLLATE "C"`: NFC, then the full case folding of ICU (`casefold`, PostgreSQL 18), compared by code point. Checked against the evaluator's `foldCase` on every code point (PGlite, PostgreSQL 18.7, ICU with Unicode 16): the only differences are letters that Unicode 17 added, which the database's ICU does not know yet.
- `case-accent-insensitive`: the folded text in NFD, every nonspacing mark removed with `regexp_replace(..., $n, '', 'g')`, where `$n` is a bound bracket expression of the `Mn` ranges (`packages/postgres/src/marks.ts`, generated from the runtime's Unicode data by `bun run marks`), then NFC, compared under `"C"`.
- Native collations, `postgres:<name>` (`COLLATION_NATIVE`): `COLLATE "<name>"` on the stored text (`postgres:und-x-icu`, `postgres:en-US-x-icu`, `postgres:C`), with the equality, order and `LIKE` of that PostgreSQL collation; a nondeterministic one needs PostgreSQL 18 for `LIKE`. The name is quoted as an identifier; the collation must exist in the database.
- Refused (`COLLATION_UNSUPPORTED_FAIL`): any other name (`notion`, `mongodb:pt`), and, under a named collation, an array or object operand holding strings on a `json` path (jsonb equality cannot compare transformed texts member by member; a string operand, a range and `like` are fine, and array columns compare element by element).

`like` transforms the pattern with the same expression, so `%`, `_` and the escapes stay and the literal characters fold: `stra%` matches `Straße` under `case-insensitive`. A non-string operand on a string column still matches nothing, whatever the collation. Requirements: PostgreSQL 18 (`casefold`) built with ICU (the `und-x-icu` collation; the official images have it). The test `collation.test.ts` fixes the SQL shapes, and `pglite.test.ts` runs 417 collated filters over a corpus of 60 strings (case, folding, marks, ligatures, Cherokee, Hangul, patterns) in a text column and a json column, each compared with the evaluator.

## `json` columns: the storage contract

Inside a `json` column, the translator relies on what the caller stores (D55). The caller must keep this invariant for every value written into a `json` column:

- only plain JSON values: strings without U+0000 or lone surrogates, finite numbers other than `-0` written as JavaScript writes them (`JSON.stringify`), booleans, `null`, arrays and objects;
- no member holding `undefined` (left out) and no `undefined` element (written as `null`);
- member names starting with `$` escaped as `escapeName` says (default: `$a` stored as `$$a`), so an unescaped `$` name only comes from a native form;
- typed values only in the form `nativeValue` gives (for example references as `{ "$rel": payload }`); every other typed value (`bigint`, decimal, date, Temporal, bytes, `Set`, `Map`, ...) is never stored there.

Under it, plain `jsonb` equality is the model's equality (numbers by value, objects regardless of key order, no equality across types), so:

- an operand with a stored form compares as `$n::jsonb` (`-0` written as `0`); a typed operand without a native form, `NaN`, the infinities, or a string a `jsonb` cannot hold, match nothing (`FALSE`, complement `TRUE`, no error);
- a number range meets only `jsonb_typeof = 'number'` values, a string range only strings (`COLLATE "C"`); an infinite operand lies above or below every stored number; a range over another type matches nothing, and over a type with a native form fails with `PROVIDER_EXACT_OR_FAIL` (no order on native forms);
- paths walk the tree with the UnQuery array rules (each level an object or an array of objects, indexes, `elemMatch`).

## Paths

- The longest mapped prefix wins: an exact typed column is a column predicate; an index on an array column is its element (`a[0]` is `("a")[1]`, a position past the end is missing); a field below a scalar is missing; a `json` column is the base of the rest of the path.
- A path above a mapped field (`_meta` when `_meta.version` is mapped) fails with `PROVIDER_EXACT_OR_FAIL`: no single column holds its value.
- A path no mapping covers fails (`unmapped: "fail"`) or is missing (`unmapped: "missing"`).
- Identifiers are quoted (`"` doubled); JSON member names, indexes, patterns and operands are always parameters (`SEC_QUOTE_FIELDS`, `SEC_BOUND_PARAMETERS`).

## Known limits

- Array columns are one-dimensional; `size` counts `cardinality`.
- `regex` follows PostgreSQL's dialect and the column's collation for case folding (`~*`); simple ASCII patterns agree with ECMAScript, others may not (`REGEX_DIALECT`).
- The limits of `@unquery/core` look at the filter only; a server facing untrusted clients also sets `statement_timeout` on the queries it runs.
- A `time` column may hold `24:00:00`, which no Temporal value is; the caller does not store it.
- `json` columns are exact only under the storage contract above; a value written by another tool outside it (for example `1.0000000000000001`, which is the double `1` but a different `numeric`) may compare differently.
- The geospatial set is not supported (`OPS_UNSUPPORTED_FAIL`).

## Conformance and tests

`conformance` declares **Core + Array + Regex** (`REGEX_PROVIDER_PASSTHROUGH` in PostgreSQL's dialect). Tests: `translate.test.ts` (exact `{ text, params }` shapes), `pglite.test.ts` (the `evaluate.json` vectors and a cross product of filters and documents in `json` columns on PGlite, PostgreSQL 18), `exact-types.test.ts` (every column kind with `nullAs: "missing"`, listed filters and a seeded sweep, each negated, compared with the evaluator, none refused; on PGlite and, with `UNQUERY_POSTGRES_URL`, on a real server), `integration.test.ts` (the differential suite on a real server). `UNQUERY_POSTGRES_REQUIRED=1` turns the absence of the server into a failure (CI, `.github/workflows/postgres.yml`, `postgres:18`).

```sh
docker run -d --name unquery-test-postgres -p 25433:5432 -e POSTGRES_PASSWORD=unquery postgres:18
UNQUERY_POSTGRES_URL=postgresql://postgres:unquery@localhost:25433/postgres \
  node --conditions=@unquery/source --test packages/postgres/test/integration.test.ts packages/postgres/test/exact-types.test.ts
```

## License

Apache 2.0.
