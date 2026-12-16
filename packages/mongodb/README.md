# @unquery/mongodb

**UnQuery** translator for MongoDB: takes the filter model (`Filter`, from `@unquery/core`) and returns a MongoDB filter document in canonical Extended JSON v2. It also writes values to store with the same type mapping, so the documents a provider stores are the ones its filters compare against.

Analogy: `@unquery/core` hands over the meeting minutes; this package rewrites them in MongoDB's language, never consulting the database. The output is just a written sheet of paper (plain JSON); whoever reads it and hands it to the database is the driver.

## Installation

```sh
npm install @unquery/core @unquery/mongodb
# or: bun add @unquery/core @unquery/mongodb
```

ESM only, requires Node 24 or later (also runs on Bun). Depends on `@unquery/core`, `@ecson/core` and `@ecson/bson`; the `mongodb` driver is not a dependency of this package.

## Usage

```ts
import { bson } from "@ecson/bson";
import { createCodec } from "@ecson/core";
import { parseJsonFilter } from "@unquery/core";
import { encodeValue, toMongoFilter } from "@unquery/mongodb";
import { BSON, MongoClient } from "mongodb";

const ecson = createCodec({ types: [bson] }); // the same codec for the parser, the evaluator and the translator
const filter = parseJsonFilter({ status: "paid", total: { "@gte": { $numberDecimal: "100" } }, owner: { $rel: { collection: "users", id: "u1" } } }, { ecson });
const mongoFilter = toMongoFilter(filter, { ecson }); // plain JSON, in canonical EJSON v2

const orders = new MongoClient(url).db("app").collection("orders");
await orders.insertOne(BSON.EJSON.deserialize(encodeValue(order, { ecson }))); // native types (REPR_NATIVE_STORAGE)
const docs = await orders.find(BSON.EJSON.deserialize(mongoFilter)).toArray();
```

The output is canonical Extended JSON v2, not the driver's "native" filter: numbers become `{ "$numberInt": "5" }`, dates become `{ "$date": { "$numberLong": "..." } }`, and so on. Always pass the result through `EJSON.deserialize` (exported as `BSON.EJSON` by the `mongodb` driver, or as `EJSON` by the `bson` package) before using it in `find`, `countDocuments`, `aggregate` or `insertOne`. Without that, MongoDB would read `{ "$numberInt": "5" }` as a plain document.

## API

```ts
function toMongoFilter(filter: Filter, options?: MongoOptions): MongoFilter;
function toMongoQuery(filter: Filter, options?: MongoOptions): MongoQuery; // { filter, collation }: the filter document and the query's collation option
function collationOption(name: string, path?: Path): MongoCollation;
function filterCollation(filter: Filter, declared?: (path: Path) => string | undefined): MongoCollation;
function encodeOperand(value: unknown, options?: MongoOptions): Ejson;
function encodeValue(value: unknown, options?: MongoOptions): Ejson;
function defaultNativeValue(context: NativeContext): Ejson | undefined;
const supportedOperators: ReadonlySet<Operator>;
const conformance: { spec: "unquery"; version: "0.3.0"; translator: "mongodb"; level: "Core"; sets: readonly ["Array", "Regex"]; operators: readonly Operator[] };

type MongoFilter = Record<string, unknown>; // plain JSON
type Ejson = null | boolean | string | Ejson[] | { [key: string]: Ejson };
interface MongoOptions {
  ecson?: Codec; // the parser's and the evaluator's codec (ParseOptions.ecson, MatchOptions.ecson)
  nativeValue?: NativeValue; // native forms of values without a BSON equivalent
  collation?: (path: Path) => string | undefined; // the declared collation of a field (the CRUD Schema's `collation`)
  maxRegexComplexity?: number; // D65: default 2 (DEFAULT_MAX_REGEX_COMPLEXITY of @unquery/core); Infinity turns it off
}
type NativeValue = (context: NativeContext) => Ejson | undefined;
interface NativeContext {
  readonly tag: string; // ECSON tag: "$rel", "$error", "$instant", an application tag...
  readonly payload: JsonValue; // the tag's value in the ECSON tree
  readonly value: unknown; // the host value
  encode(value: unknown): Ejson; // encodes a nested host value with the same options
}
```

- `toMongoFilter`: translates the filter. Fails with `UnQueryError`: `OPS_UNSUPPORTED_FAIL` (category `unsupported`) for an operator outside `supportedOperators`; `JSON_OPERANDS_IN_MODEL` or the operator rules (category `operand`) for an operand that is invalid in the codec's model; and, with category `translation`, the code of the rule MongoDB cannot meet exactly (`PATH_INDEX`, `PATH_NUMERIC_SEGMENT`, `PATH_DOT_NOTATION`, `PATH_ARRAYS`, `ELEM_MATCH`, `NULL_UNDEFINED_OPERAND`, `REGEX_UNSUPPORTED_FAIL`, `OPS_CORE`, `NO_COERCION`, `PROVIDER_EXACT_OR_FAIL`).
- `encodeOperand`: the operand encoder used by the translator, exported for those who build filters by hand.
- `encodeValue`: a value to store (a document or a member), with the operand mapping; objects keep every member in order, an `undefined` member is left out and an `undefined` element is `null` (`NULL_UNDEFINED`, `NULL_UNDEFINED_ELEMENT`); a member name that starts with `$` or holds `.` fails with `PATH_DOT_NOTATION`, because no filter path could reach it, and so does one with U+0000 (BSON cannot store it).
- Both encoders fail with `SEC_LIMITS_FAIL` (category `limit`) on a value nested deeper than 1000 levels or circular, instead of overflowing the stack. A `nativeValue` that returns `null` stores `null`; only `undefined` falls back to the default.
- `defaultNativeValue`: the default native forms (below), for a `nativeValue` that composes them.
- `conformance`: meets the Core level and the Array and Regex sets (CONFORMANCE_DECLARE).

## Mapping

- Path: segments joined by `.`. A segment of only digits fails (`PATH_NUMERIC_SEGMENT`: in MongoDB it would be an array index); an `[n]` index fails (`PATH_INDEX`: the numeric segment in MongoDB also names an object member); a segment with `.` or starting with `$` fails (`PATH_DOT_NOTATION`, `SEC_QUOTE_FIELDS`).
- `eq`: `{ p: { $eq: v } }` (an operand never sits in operator position, `SEC_BOUND_PARAMETERS`); `eq null`: `{ p: null }` (matches `null` and a missing field); `ne`: `$ne`; `in`, `nin`: `$in`, `$nin`; `gt`, `gte`, `lt`, `lte`: the operators of the same name; `exists`: `$exists`. Numeric operands and patterns take the exact forms below.
- `like`: `$regex` with a regular expression `\A...\z` and the `s` option; `%` becomes `.*`, `_` becomes `.`, `\%`, `\_` and `\\` become the literal (`LIKE_ESCAPE`), and the rest is escaped. It assumes MongoDB's PCRE2 runs in UTF mode, so `_` and `.` match one code point and not one byte. Consecutive `%` are one; with two or more `%`, each `%` but the last becomes an atomic group that takes the first place the next segment matches (D67): `%a%b%c` is `\A(?>.*?a)(?>.*?b).*c\z`, which matches the same strings as `\A.*a.*b.*c\z` without the backtracking. The plain form, on long strings, exhausts PCRE2's match limit, and MongoDB then reports no match (measured on MongoDB 7.0 and 8.3).
- `regex` (`REGEX_DIALECT`, `REGEX_PROVIDER_PASSTHROUGH`): `{ p: { $regex: { $regularExpression: { pattern, options } } } }`, with the pattern untranslated, as a value (MongoDB's PCRE2 dialect), and the flags `i`, `m`, `s` as options; `d` and `g` are ignored (`REGEX_FLAGS`); `y` (anchors the match to the start of the string, no option in MongoDB), `u`, `v` and NUL in the pattern fail with `REGEX_UNSUPPORTED_FAIL`.
- `all`: `{ p: { $all: [{ $elemMatch: { $eq: v } }, ...] } }` (only matches arrays); `size`: `$size`. Both fail on a path with more than one segment (`PATH_ARRAYS`): `$all` would match values from different candidates when crossing arrays, and `$size` on a dotted path has not been verified.
- `elemMatch`: the document form becomes `{ p: { $elemMatch: <filter> } }`, and fails (`ELEM_MATCH`) when the filter would match a document with no fields (MongoDB skips elements that are not documents); the value form becomes `{ p: { $elemMatch: { $gte: ..., $lt: ... } } }` with `eq`, ranges, `in` without `null` and `like`, each operator once, plus a branch for elements that are arrays; the rest fails (D37).
- `undefined` (`NULL_UNDEFINED`): the translator assumes the driver does not store `undefined` (option `ignoreUndefined`; the BSON type `undefined` is deprecated); `encodeValue` leaves such members out. An `undefined` operand (`NULL_UNDEFINED_OPERAND`): on a single-segment path, `eq undefined` is `{ p: { $exists: false } }`, `ne` is its `$nor`, and `in`/`nin` with `undefined` in the list join `$exists: false` to the `$in` of the rest; on a longer path it fails, because MongoDB's `$exists: false` asks that the field be missing in every element.
- Exact types (D53, NO_COERCION). MongoDB compares int32, int64, double and Decimal128 as one family, and its `$regex` also matches a stored BSON regular expression; the model compares number, `bigint` and decimal apart, and `like` and `regex` match strings only. So each comparison also restricts the stored value to the BSON types of the operand's model type: a number to `int` and `double` (how the encoders write it), a `bigint` to `long`, a decimal to `decimal`, `like` and `regex` to `string`. The restriction holds for the same value the operator compares: each array on the path is entered with `$elemMatch`, which applies every operator to one element, and a value that is no array is read after `$not: { $type: "array" }`, so `{ "@eq": { "$bigint": "5" } }` on `p` becomes
  `{ $or: [{ p: { $elemMatch: { $eq: 5n, $type: ["long"] } } }, { p: { $eq: 5n, $type: ["long"], $not: { $type: "array" } } }] }`
  (with `{ "$numberLong": "5" }` for `5n`). A path of n segments has 2^n such branches (an `$elemMatch` and a non-array branch per segment), at most six segments. `ne` and `nin` are the `$nor` of the exact `eq` and `in`, so `ne 5` matches a stored `5n`; `in` groups its values by numeric family; `all` adds the type to each `$elemMatch`; the `elemMatch` value form adds it to the element's operators (conditions of two numeric families never hold for one element, so only the branch for inner arrays remains). An array or object operand that holds numbers (`[1, 2]`, a DBRef with a numeric `$id`, a `{ $rel }` document of a provider) has no query operator for the type of a member or position of the compared value: the plain condition (still served by an index) is followed by an `$expr` that walks the path as the model does (PATH_ARRAYS, PATH_ARRAY_NESTED, PATH_ARRAY_VALUE) and checks equality and the BSON type at each numeric position. Values of other types need nothing: MongoDB compares them only with their own type.
- Refused at translation, never by reading data (`PROVIDER_EXACT_OR_FAIL`): an array or object operand holding numbers inside `elemMatch` (value or document form; `$expr` cannot appear inside `$elemMatch`, and there `$id` and `$ref` are read as literal values), and a numeric, `like` or `regex` comparison on a path of more than six segments.
- Logical: `and`, `or`, `nor` become explicit `$and`, `$or`, `$nor`; `not` becomes `{ $nor: [x] }`; `and([])` and `nor([])` become `{}`; `or([])` becomes `{ $nor: [{}] }` (MongoDB rejects `$or: []`).

## Values

- Direct: string, boolean and `null`. A 32-bit integer number is `$numberInt`; any other number is `$numberDouble` (including `Infinity`, `-Infinity`, `NaN` and `-0.0`). Arrays and objects, recursively. In a filter operand, an object with more than one key fails (`OPS_CORE`, S15), and so does a key starting with `$` or containing `.`.
- `Date`: `{ "$date": { "$numberLong": "<ms since the epoch>" } }`; an invalid `Date` fails. `bigint`: `{ "$numberLong": "<decimal>" }` if it fits in a signed 64-bit integer; otherwise it fails.
- BSON values (D51): `ObjectId`, `Decimal128`, `Binary`, `Timestamp`, `MinKey` and `MaxKey` of `@ecson/bson` (with that codec in `options.ecson`), the core decimal (`$numberDecimal` without `@ecson/bson`, D38) and the same tags read as unknown tags become their canonical Extended JSON v2 forms (`$oid` in lowercase, `$numberDecimal`, `$binary`, `$timestamp`, `$minKey`, `$maxKey`), which are also their ECSON forms. A malformed value fails. A range operand of a BSON type other than a decimal fails in the core (`ORDER_TYPES`).
- Every other value (`$rel`, `$error`, Temporal types, `Set`, `Map`, bytes, `RegExp`, symbols, application types) has no BSON equivalent: `options.nativeValue` is asked first, then `defaultNativeValue`, and the value fails with `NO_COERCION` (`TYPE_UNSUPPORTED_FAIL`, `PROVIDER_EXACT_OR_FAIL`) when neither gives a form.
- Default native forms: a `$rel` collection object with a single `id` and no `data` is a DBRef, `{ "$ref": collection, "$id": id }`, MongoDB's own convention for a reference to a document of a collection; the `id` is encoded like any value (`$oid`, `$numberLong`, string...). The other `$rel` forms fail: URIs, Link headers and link objects have no MongoDB type; an `ids` list would be an array of DBRefs, which a single DBRef would match by array traversal; and stored references never hold `data` (REF_COLLECTION_DATA). A provider that stores them in another form gives it in `nativeValue` and stores the same form with `encodeValue`.

```ts
// Example: a provider that stores URI references as strings (a REPR_DOWNGRADE for the CRUD API).
const nativeValue: NativeValue = ({ tag, payload }) => (tag === "$rel" && typeof payload === "string" ? payload : undefined);
toMongoFilter(filter, { ecson, nativeValue });
```

## Text collation

MongoDB applies one collation to a whole query, as the `collation` option beside the filter document, so this translator resolves the collation of every text condition of the filter (the one it names, else `options.collation(path)`, else `exact`) and returns the one option they share (`toMongoQuery`, D63):

- `exact` (the default): `{ locale: "simple" }`, MongoDB's binary comparison, whatever the collection's default collation. This is the only collation `toMongoFilter` accepts: a filter document alone cannot carry a collation, so any other resolved collation fails there with `COLLATION_UNSUPPORTED_FAIL`; use `toMongoQuery` and pass its `collation` to `find`, `aggregate`, `updateMany`, `deleteMany`.
- Native collations, `mongodb:<locale>` and `mongodb:<locale>/<strength>` (`COLLATION_NATIVE`): the MongoDB collation of that ICU locale (`en`, `pt`, `en_US`, `de@collation=phonebook`, as MongoDB accepts them) at that strength (1 to 5; without one, MongoDB's default, 3). Equality, order and `like` (a `$regex`) follow that collation as MongoDB implements it. `mongodb:simple` is `exact`. Example: `{ name: { "@eq": "ana", "@collate": "mongodb:en/2" } }` gives `{ filter: { name: { $eq: "ana" } }, collation: { locale: "en", strength: 2 } }`, which matches `Ana`, `ANA` and `ａｎａ`.
- Refused (`COLLATION_UNSUPPORTED_FAIL`): the named `case-insensitive` and `case-accent-insensitive`, because no MongoDB collation compares as Unicode case folding does (at strength 2, the full-width `ａ` equals `a`, and compatibility forms are equated too; checked on MongoDB 8); any other data source's name (`notion`, `postgres:...`); and two text conditions of one filter that resolve to different collations (`{ a: { "@eq": "x", "@collate": "mongodb:pt" }, b: "y" }`: `b` is `exact`), since MongoDB runs the query under one. Conditions whose operand holds no string (`n: 5`, `eq null`) take no part. Nothing is approximated: a Client that asks for `~ana` on a MongoDB Collection gets the refusal, not a strength-2 comparison.

## Known limits

- **Regular expressions (D65).** `toMongoFilter` and `toMongoQuery` refuse a `regex` operand above `maxRegexComplexity` (default 2, see the `@unquery/core` README) with `SEC_LIMITS_FAIL`, before the pattern reaches MongoDB. Under PCRE2's match limit MongoDB does not hang on a costly pattern, but it reports no match where the evaluator finds one, so a pattern the limit lets through may still disagree on long strings. A server facing untrusted clients also sets `maxTimeMS` on its queries.

- **Index use (D53).** The exact forms keep query operators, so an index on the path still serves them, but an index orders the numeric types together: a range on a field that mixes them reads the index keys of every numeric type and then drops the other types. The `$or` of the two branches of each segment is planned as two index scans.
- **Canonical BSON forms.** BSON values are written canonically (`$oid` in lowercase). Without `@ecson/bson`, the evaluator compares a `$oid` read as an unknown tag by its raw text, so an operand or document with uppercase hexadecimal compares differently in memory than in MongoDB; with the `@ecson/bson` codec both are canonical.
- **S15 (key order).** MongoDB compares documents by key order, and the model by equality of key sets. For this reason an object operand with more than one key fails instead of giving a result different from the in-memory evaluation. DBRefs are written always in the same order (`$ref`, `$id`).

## Conformance and tests

The vectors in `conformance/vectors/mongodb/` (operations `translateMongo` and `translateMongoModel`) run with `bun run test:node`, `bun run test:bun` and `bun run conformance`. The tests `test/integration.test.ts` and `test/exact-types.test.ts` (D53: mixed numeric types, stored regular expressions, arrays, nested documents and references, and a seeded sweep with negations) store documents (with extension types, through `encodeValue`) in a real MongoDB and compare each translated filter with the in-memory evaluator; they are skipped unless `UNQUERY_MONGODB_URL` is set and the `mongodb` driver can be imported, and fail instead with `UNQUERY_MONGODB_REQUIRED=1` (the CI jobs of `.github/workflows/mongodb.yml`, MongoDB 8 standalone and replica set).
