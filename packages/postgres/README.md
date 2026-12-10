# @unquery/postgres

UnQuery translator for PostgreSQL: takes the filter model from `@unquery/core` and returns a parameterized SQL fragment `{ text, params }` to use after `WHERE`. Analogy: `@unquery/core` hands over the minutes of a meeting; this package rewrites them as a question to the database with numbered blanks (`$1`, `$2`, ...) and a separate list with what fills each blank. No client data enters the text of the question, and the package never opens a connection to the database; the driver does that.

## Installation

```sh
npm install @unquery/core @unquery/postgres
# or: bun add @unquery/core @unquery/postgres
```

ESM only, requires Node 24 or later (also runs on Bun). `@ecson/core` comes along as a dependency. No driver is a dependency of this package: use `pg`, `postgres.js`, PGlite or whatever you prefer, as long as it accepts `$n`.

## Usage

```ts
import { parseJsonFilter } from "@unquery/core";
import { toPostgresWhere } from "@unquery/postgres";
import { Client } from "pg";

const filter = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
const { text, params } = toPostgresWhere(filter, {
  documentColumn: null,
  fields: {
    status: { column: "status", type: "string" },
    total: { column: "total", type: "number" },
  },
});
// text:   (COALESCE("status" COLLATE "C" = $1::text, false) AND COALESCE(("total" <> 'NaN'::numeric AND "total" >= $2::numeric), false))
// params: ["paid", 100]

const client = new Client();
await client.connect();
const { rows } = await client.query(`SELECT * FROM orders WHERE ${text}`, params);
```

`text` is only the boolean expression, without the word `WHERE`, so you can combine it with other conditions. To combine it with your own parameters, use `firstParam` (see below).

## Storage convention

- **Document**: by default, the whole document is the ECSON tree stored in a `jsonb` column (default `"doc"`). A path such as `address.city` becomes a navigation in that tree, with the UnQuery array rules (each level may be an object or an array of objects).
- **Typed values** (date, `bigint`, decimal, Temporal) have no single form inside `jsonb`; such an operand on a JSONB path fails with `NO_COERCION`. To query them, map the field to a typed PostgreSQL column (option `fields`).
- **Plain JSON values** (string, number, boolean, `null`, arrays and objects) work directly in `jsonb`. The operand is sent as the ECSON tree in JSON text (`$n::jsonb`), so `1.0` and `1` are equal and the key order of an object does not matter (D12).
- **`-0`, `NaN`, `Infinity` and `-Infinity`** stay in the ECSON tree as `{"$number": "-0"}` and the like. The translator recognizes them and compares them like the evaluator, at the top level, nested and per element in arrays: `eq 0` matches `0` and `-0`; `gt 5` matches `Infinity`; `lt 5` matches `-Infinity`; `NaN` is only equal to `NaN` and never falls in a range. These numbers are also valid as operands. A composite operand with a zero inside (for example `[1, 0]`) is compared position by position up to the zero, to accept both stored forms.
- An SQL `NULL` in the document column is a document with no fields: everything that looks inside it gives "absent".

## Options

`toPostgresWhere(filter, options?)`, with `options: PostgresOptions`:

- `documentColumn?: string | null`: `jsonb` column that holds the document. Default `"doc"`. With `null`, the document is turned off and every field must be in the `fields` map; a field without a mapping fails with `SEC_QUOTE_FIELDS`.
- `tableAlias?: string`: qualifies the columns as `"alias"."column"`. Use it when the query gives the table an alias.
- `firstParam?: number`: number of the first placeholder (positive integer, default `1`). With `firstParam: 3`, the fragment uses `$3`, `$4`, ..., and you can have your own `$1` and `$2` in the query. An invalid value throws `TypeError`.
- `fields?: Record<string, FieldMapping>`: map from fields to columns. The key is the path in dot notation (read with `parsePath`, so `"a.b"` or `"\"a.b\""` work as in the filter). The longest mapped prefix wins.

`FieldMapping` is `{ column: string; type: ColumnType; array?: boolean }`. `ColumnType` is one of:

- `string`, `number`, `bigint`, `decimal`, `boolean`
- `date` (the JavaScript `Date`), `instant`, `plaindate`, `plaindatetime`, `plaintime` (Temporal)
- `json`: `jsonb` column with a subdocument; the rest of the path after the mapped field is navigated as a JSONB path.

`array: true` marks a PostgreSQL array column (`text[]`, `double precision[]`, ...) and does not apply to `json`.

Identifiers (columns, alias, document column) are always quoted with `"` and any inner `"` is doubled. An empty identifier, or one with NUL or a lone UTF-16 surrogate, fails with `SEC_QUOTE_FIELDS`. JSONB path keys never appear in the SQL text: they go as parameters.

## Output contract

`{ text: string; params: unknown[] }`:

- `text` uses `$n` placeholders and no value from the filter (no operand, no `like` pattern, no JSONB path key).
- `params` carries values in native JSON forms: strings, numbers and booleans; `jsonb` operands as JSON text; cast types as canonical text (date in ISO 8601, `bigint` in decimal).
- Every registered parameter appears in the text, so PostgreSQL never sees an unused parameter.

## Two-valued logic

Every generated expression is `TRUE` or `FALSE`, never `NULL`. Columns use `COALESCE(..., false)` or `IS NULL`; JSONB paths use `EXISTS`. For this reason `NOT (x)` (for `ne`, `nin`, `not`, `nor`) is always the exact complement, without the SQL `NULL` traps (where `NOT NULL` is still `NULL` and the row disappears from both sides). Constants come out as `TRUE` and `FALSE` (for example, `exists true` on a scalar column, an operand type that does not match the column, `in []`).

## Collation

String comparisons on columns and on `jsonb` strings use `COLLATE "C"` (S05): order by Unicode code points (in UTF-8, the byte order), the same as the core evaluator, whatever the database default collation. `like` matches only `%` and `_` (no escape character: `ESCAPE ''`) and is case-sensitive.

## Casts

Each operand is sent with an explicit cast by the column type:

- `string`: `::text`
- `number`, `bigint`, `decimal`: `::numeric`
- `boolean`: `::boolean`
- `date`, `instant`: `::timestamptz`
- `plaindate`: `::date`
- `plaindatetime`: `::timestamp`
- `plaintime`: `::time`

An operand whose type differs from the column's (including array, object and an ECSON tag that is not the expected one) becomes `FALSE`, without conversion (`NO_COERCION`, spec section 1.3). These fail with `NO_COERCION`: a string with U+0000 or a lone surrogate, an invalid `Date` or one outside the years 0000 to 9999, a Temporal with a fraction smaller than a microsecond, a malformed `$numberDecimal`.

On `number` columns, the operands `NaN`, `Infinity` and `-Infinity` go as text with `::numeric`. Ranges (`gt`, `gte`, `lt`, `lte`) on a `number` column, and per element in `number[]`, exclude a stored `NaN` with `x <> 'NaN'::numeric`: PostgreSQL orders `NaN` above every number, and the evaluator never puts it in a range (D12).

## Supported operators

`supportedOperators`: the core (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) plus `all`, `size`, `elemMatch` and `regex`; and the logical nodes `and`, `or`, `nor`, `not`. The geospatial operators fail with `OPS_UNSUPPORTED_FAIL`. Decimals (`$numberDecimal` in a `decimal` column) are compared by value in equality and ranges (`EQUALITY_DECIMAL`).

Arrays: in `array: true` columns, `eq`, ranges, `like` and `regex` match per element (`unnest`), and `eq` with an array operand also compares the whole array; on JSONB paths, the UnQuery candidates and per-element comparison apply (D10, D11).

Index (`PATH_INDEX`, D36): `items[0].price` navigates the `jsonb` with `-> $n::int` only when the value is an array, and an array after the index is not unwrapped; on an array column, `tags[0]` is `("tags")[$n::int]` (position `n + 1`; past the end, absent, and `exists` checks `cardinality`).

`elemMatch` (D37): `EXISTS (SELECT 1 FROM jsonb_array_elements(...) AS m1(v) WHERE ...)` with the inner filter translated over the element; on an array column, `unnest`.

`like` (`LIKE_ESCAPE`): the pattern goes as a parameter with `ESCAPE E'\\'`; `\%`, `\_` and `\\` are literals, as in the model.

`regex` (`REGEX_DIALECT`, D39): `~` (or `~*` with the `i` flag) with the pattern as a parameter, without translation: the PostgreSQL POSIX dialect applies. The `d` and `g` flags are ignored (`REGEX_FLAGS`); `y` (anchors the match to the start of the string), `m`, `s`, `u` and `v` fail with `REGEX_UNSUPPORTED_FAIL`. On a column that is not `string`, `FALSE`.

`eq undefined` (`NULL_UNDEFINED_OPERAND`): on `jsonb`, matches when there is no value at the path or when the field is missing in at least one element (like `eq null`, without the `null` values); on a column it is `FALSE` (a column always exists); on an array column index, it is the position past the end.

`undefined` (`NULL_UNDEFINED`, `NULL_UNDEFINED_ELEMENT`): a member stored as `{"$undefined": true}` (ECSON form) is read as absent, including in object equality; an array element stored this way is read as `null` (by index, in `@elemMatch`, in `@all` and in array equality). For this reason, operands with an object, or with `null` inside an array, are compared member by member instead of with a single `jsonb` `=`.

## Exports

- `toPostgresWhere(filter, options?): PostgresQuery`: translates the filter; fails with `UnQueryError` (`OPS_UNSUPPORTED_FAIL`, `NO_COERCION`, `SEC_QUOTE_FIELDS`).
- `supportedOperators`: the set above.
- `quoteIdentifier(name): string`: the identifier quoter used internally, exported for those who build SQL by hand.
- `conformance`: declaration `{ spec: "unquery", version: "0.1.0", translator: "postgres", level: "Core", sets: ["Array", "Regex"], operators }` (D23): meets the Core level and the Array and Regex sets.
- Types `ColumnType`, `FieldMapping`, `PostgresOptions` and `PostgresQuery`.

## Known limits (D26)

- **S25 (decimals).** The spec does not define the equality of `$numberDecimal`. The translator uses PostgreSQL `numeric` (`1.0 = 1.00`), while the core evaluator compares the raw text; the two may disagree on a `decimal` column.
- **SQL `NULL` in the document or `json` column** is equivalent to an absent field.
- `decimal` columns ordered with `gt` and the like are rejected (S25); in `in` with many values on a JSONB path, the candidates subquery is repeated per value (correct, but verbose).

## How the tests verify real execution

- `test/translate.test.ts`: exact shapes of `text` and `params` per case.
- `test/pglite.test.ts`: runs the SQL on a real PostgreSQL, PGlite (PostgreSQL in WebAssembly, a development dependency, D02), and compares each row with the core evaluator (the oracle, D13): the `core/evaluate` vectors (one document per case), a Cartesian product of filters by documents (thousands of comparisons) and mapped columns of all types, with `NULL`s and arrays. Besides agreeing with the evaluator, the result must always be boolean, never `NULL`.
- `test/integration.test.ts` (optional): repeats the same checks on a real PostgreSQL server. It runs only with `UNQUERY_POSTGRES_URL` set and the `pg` driver installed; otherwise it shows up as a skipped test ("PostgreSQL not available (set UNQUERY_POSTGRES_URL)"). It uses temporary tables.
- Conformance vectors in `conformance/vectors/postgres/translate.json` (operation `translatePostgres`, format in `conformance/README.md`).
