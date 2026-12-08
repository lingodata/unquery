# @unquery/mongodb

**UnQuery** translator for MongoDB: takes the filter model (`Filter`, from `@unquery/core`) and returns a MongoDB filter document in canonical Extended JSON v2.

Analogy: `@unquery/core` hands over the meeting minutes; this package rewrites them in MongoDB's language, never consulting the database. The output is just a written sheet of paper (plain JSON); whoever reads it and hands it to the database is the driver.

## Installation

```sh
npm install @unquery/core @unquery/mongodb
# or: bun add @unquery/core @unquery/mongodb
```

ESM only, requires Node 24 or later (also runs on Bun). The `mongodb` driver is not a dependency of this package.

## Usage

```ts
import { parseJsonFilter } from "@unquery/core";
import { toMongoFilter } from "@unquery/mongodb";
import { BSON, MongoClient } from "mongodb";

const filter = parseJsonFilter({ status: "paid", total: { "@gte": 100 }, name: { "@like": "ana%" } });
const mongoFilter = toMongoFilter(filter); // plain JSON, in canonical EJSON v2

const client = new MongoClient(url);
const docs = await client.db("app").collection("orders").find(BSON.EJSON.deserialize(mongoFilter)).toArray();
```

The output is canonical Extended JSON v2, not the driver's "native" filter: numbers become `{ "$numberInt": "5" }`, dates become `{ "$date": { "$numberLong": "..." } }`, and so on. Always pass the result through `EJSON.deserialize` (exported as `BSON.EJSON` by the `mongodb` driver, or as `EJSON` by the `bson` package) before using it in `find`, `countDocuments` or `aggregate`. Without that, MongoDB would read `{ "$numberInt": "5" }` as a plain document.

## API

- `toMongoFilter(filter): MongoFilter`: translates the filter. `MongoFilter` is `Record<string, unknown>` (plain JSON). Fails with `UnQueryError`: `OPS_UNSUPPORTED_FAIL` (category `unsupported`) for an unsupported operator, and `PATH_ARRAYS`, `PATH_DOT_NOTATION`, `OPS_CORE` or `NO_COERCION` (category `translation`) for a path or operand that MongoDB cannot represent exactly.
- `supportedOperators`: the accepted set of operators: the core (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists`, `like`) plus `all` and `size`. `regex` and the geospatial operators are not supported.
- `conformance`: declaration `{ spec: "unquery", version: "0.1.0", translator: "mongodb", level: "Core", sets: ["Array", "Regex"], operators }` (D23): meets the Core level and the Array and Regex sets.
- `encodeOperand(value)`: the operand encoder for EJSON v2 used internally, exported for those who build filters by hand.

## Mapping

- Path: segments joined by `.`. A segment of only digits fails (`PATH_NUMERIC_SEGMENT`: in MongoDB it would be an array index); an `[n]` index fails (`PATH_INDEX`: the numeric segment in MongoDB also names an object member); a segment with `.` or starting with `$` fails (`PATH_DOT_NOTATION`).
- `elemMatch`: the document form becomes `{ p: { $elemMatch: <filter> } }`, and fails (`ELEM_MATCH`) when the filter would match a document with no fields (MongoDB skips elements that are not documents); the value form becomes `{ p: { $elemMatch: { $gte: ..., $lt: ... } } }` with `eq`, ranges, `in` without `null` and `like`, each operator once; the rest fails (D37).
- `regex` (`REGEX_DIALECT`, `REGEX_PROVIDER_PASSTHROUGH`): `{ p: { $regex: { $regularExpression: { pattern, options } } } }`, with the pattern untranslated (MongoDB's PCRE2 dialect) and the flags `i`, `m`, `s` as options; `d` and `g` are ignored (`REGEX_FLAGS`); `y` (anchors the match to the start of the string, no option in MongoDB), `u`, `v` and NUL in the pattern fail with `REGEX_UNSUPPORTED_FAIL`.
- `undefined` (`NULL_UNDEFINED`): the translator assumes the driver does not store `undefined` (option `ignoreUndefined`; the BSON type `undefined` is deprecated). A field stored as BSON `undefined`, or `null` in place of `undefined`, would be present for `$exists`. An `undefined` array element is written by the driver as `null`, which is what `NULL_UNDEFINED_ELEMENT` asks for (checked on MongoDB 8).
- `undefined` operand (`NULL_UNDEFINED_OPERAND`): on a single-segment path, `eq undefined` is `{ p: { $exists: false } }`, `ne` is its `$nor`, and `in`/`nin` with `undefined` in the list join `$exists: false` to the `$in` of the rest. On a path with more than one segment it fails (`NULL_UNDEFINED_OPERAND`, category `translation`): the model matches when the field is missing in at least one element, and MongoDB's `$exists: false` asks that it be missing in all.
- `eq`: `{ p: { $eq: v } }`; `eq null`: `{ p: null }` (matches `null` and a missing field); `ne`: `$ne`; `in`, `nin`: `$in`, `$nin`; `gt`, `gte`, `lt`, `lte`: the operators of the same name; `exists`: `$exists`.
- `like`: regular expression `\A...\z` with the `s` option; `%` becomes `.*`, `_` becomes `.`, `\%`, `\_` and `\\` become the literal (`LIKE_ESCAPE`), and the rest is escaped. It assumes MongoDB's PCRE2 runs in UTF mode, so `_` and `.` match one code point and not one byte. If the MongoDB installation is not in UTF mode, `like` with characters outside ASCII may behave differently from the in-memory evaluation.
- `all`: `{ p: { $all: [{ $elemMatch: { $eq: v } }, ...] } }` (only matches arrays); `size`: `$size`.
- Logical: `and`, `or`, `nor` become explicit `$and`, `$or`, `$nor`; `not` becomes `{ $nor: [x] }`; `and([])` and `nor([])` become `{}`; `or([])` becomes `{ $nor: [{}] }` (MongoDB rejects `$or: []`).

- `all` and `size` on a path with more than one segment fail (`PATH_ARRAYS`): `$all` would match values from different candidates when crossing arrays, and `$size` on a dotted path has not been verified (D25).

## Operands

- Direct: string, boolean and `null`. 32-bit integer number: `$numberInt`; any other number: `$numberDouble` (including `Infinity`, `-Infinity`, `NaN` and `-0.0`). Arrays and objects, recursively.
- `Date`: `{ "$date": { "$numberLong": "<ms since the epoch>" } }`. An invalid `Date` fails (`NO_COERCION`).
- `bigint`: `{ "$numberLong": "<decimal>" }` if it fits in a signed 64-bit integer; otherwise it fails (`NO_COERCION`).
- Unknown ECSON tags (as `UnknownTag`, while UnQuery does not use `@ecson/bson`): `$oid` with 24 hexadecimal characters becomes `{ "$oid": "<lowercase>" }` and `$numberDecimal` with a string value becomes `{ "$numberDecimal": value }`. Any other tag, or a malformed value, fails (`NO_COERCION`).
- No storage mapping, and therefore they fail with `NO_COERCION`: Temporal types (native or `OpaqueTemporal`), `Set`, `Map`, bytes, `RegExp` and symbols (and `undefined` outside the cases above).
- An object with more than one key, at any level, fails (`OPS_CORE`, S15). An object key starting with `$` or containing `.` fails (`OPS_CORE`).

## Known limits

- **S14 (numeric types).** MongoDB compares int32, int64, double and Decimal128 as a single family, so `5` matches `5.0` and `NumberLong(5)`. The translator emits native comparisons and assumes each field stores a single ECSON numeric type; a field that mixes number and `$bigint` or `$numberDecimal` may match across types.
- **S15 (key order).** MongoDB compares documents by key order, and the model by equality of key sets. For this reason an object operand with more than one key fails instead of giving a result different from the in-memory evaluation.

## Conformance and tests

The vectors in `conformance/vectors/mongodb/translate.json` (operation `translateMongo`) run with `npm run test:node` and `npm run test:bun`. The test `test/integration.test.ts` compares the output with a real MongoDB and with the in-memory evaluator; it is skipped (`MongoDB not available (set UNQUERY_MONGODB_URL)`) unless `UNQUERY_MONGODB_URL` is set and the `mongodb` driver can be imported.
