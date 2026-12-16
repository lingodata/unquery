# @unquery/core

Core of the **UnQuery** reference implementation: the filter model, the parsers for the three syntaxes (JSON, SQL and query string), the in-memory evaluator, the security limits and the conformance declaration. It knows no data source. Translators that receive the model and produce the query of a data source will come with the providers of the CRUD API (their last state is the git tag `translators-0.1.2` of this repository).

Analogy: the core is the simultaneous interpreter who understands the three input languages and reduces them to a single set of minutes (the model). Whoever acts on the filter (the evaluator, and later each data source provider) reads the minutes, never the original text.

## Installation

```sh
npm install @unquery/core
# or: bun add @unquery/core
```

ESM only, requires Node 24 or later (also runs on Bun). The package brings `@ecson/core` as a dependency, to read and write typed operands. The type declarations use `URLSearchParams`: in TypeScript, include `"dom"` in `lib` or `@types/node` (most projects already have one of the two).

## Usage

```ts
import { parseJsonFilter, parseSqlFilter, parseQueryString, evaluate, toModelJson } from "@unquery/core";

const a = parseJsonFilter({ status: "paid", total: { "@gte": 100 } });
const b = parseSqlFilter("status = 'paid' AND total >= 100");
const { filter: c, controls } = parseQueryString("status=paid&total=>=100&@sort=-total", { controls: ["@sort"] });

evaluate(a, { status: "paid", total: 150 }); // true
toModelJson(b); // JSON form of the model (D06)
```

## API

- Model: `condition`, `and`, `or`, `nor`, `not`, the types `Filter`, `Condition`, `Logical` and `Not`, `CORE_OPERATORS`, `OPERATOR_SETS`, `assertSupported(filter, supportedOperators, name)` (fails with `OPS_UNSUPPORTED_FAIL`) and `forEachCondition`.
- Paths: `parsePath` and `formatPath` (dot notation from section 1.2 of the spec).
- Parsing: `parseJsonFilter(text or object, options?)`, `parseSqlFilter(text, options?)` and `parseQueryString(text or URLSearchParams, options?)`. The last one returns `{ filter, controls }`, where `controls` lists the parameters that start with `@` (`known` tells whether they are known; the `strict` option turns unknown ones into an error).
- Validation: `checkCondition(condition)` revalidates a hand-built condition, including whether the operand is in the ECSON model (`JSON_OPERANDS_IN_MODEL`); the evaluator calls it on every condition, and a provider should do the same.
- Evaluation: `evaluate(filter, document, options?)`, `createMatcher(filter, options?)` (`options.ecson`: the codec for extension types, see "Extension types in the evaluator"; `options.maxRegexComplexity`, D65), `candidates`, `evaluatorOperators`, `typeOf`, `valuesEqual`, `compareValues` and `MISSING`.
- Security: `checkLimits(filter, limits)`, `assertReadable(filter, canRead)`, `regexComplexity(source)`, `assertRegexComplexity(filter, max?)`, `DEFAULT_MAX_REGEX_COMPLEXITY` and `assertBuiltinDepth(filter)` (iteratively checks the built-in ceiling of 256 levels, D20; `createMatcher`, `evaluate` and `toModelJson` call it before walking the filter, so a hand-built filter with 200,000 levels fails with `SEC_LIMITS_FAIL` instead of overflowing the stack); the same options apply to the parsers (see below).
- Model in JSON: `toModelJson(filter, codec?)` and `fromModelJson(json, codec?)`. Condition: `{ path: ["a", "b"], op: "gt", operand: <ECSON tree> }`; logical nodes: `{ and: [...] }`, `{ or: [...] }`, `{ nor: [...] }` and `{ not: {...} }`. `fromModelJson` rebuilds the filter through the constructors, so an invalid model fails like a parsed input. `toModelJson` fails with `JSON_OPERANDS_IN_MODEL` if an operand is outside the ECSON model, also with a caller's `codec` (the types and classes registered in it count as part of the model).
- Collations (section 1.3.2 of the spec, see "Text collation" below): `NAMED_COLLATIONS`, `DEFAULT_COLLATION`, `isNamedCollation`, `collationKey(name)` (the key transform of a named collation, `undefined` for any other name), `foldCase`, `stripMarks`, `COLLATION_OPERATORS`, `withCollation(filter, name)` and `unsupportedCollation(name, implementation, path?)` (the `COLLATION_UNSUPPORTED_FAIL` error a provider throws).
- Declaration: `conformance`.

## Errors

There are two families, on purpose:

- `UnQueryError` for client input: syntax, operand, unsupported operator, limit exceeded, forbidden field. It carries `code` (the code of the violated spec rule, for example `JSON_FILTER`, `SQL_REJECT`, `SEC_LIMITS_FAIL`), `category` (`syntax`, `operand`, `unsupported`, `limit`, `access` or `translation`) and, when there is one, `path`.
- `TypeError` for programming errors: a malformed hand-built model node (for example `and` receiving something that is not an array, or a node of unknown type) and a model JSON with the wrong form in `fromModelJson`. Invalid content in a well-formed node (path, operator, operand) remains an `UnQueryError`.

## Limits and hidden fields (D20)

Options accepted by the three parsers (and by `checkLimits` and `assertReadable` directly):

- `limits.maxDepth`: depth of the final model. The root counts 1 and each `and`, `or`, `nor` or `not` adds 1; the definition is the same in the three syntaxes (`a = 1` is 1, `a = 1 AND b = 2` is 2, `((a = 1))` is 1).
- `limits.maxConditions`: total conditions in the final filter (in the query string, of the filter combined from all keys).
- `limits.maxListLength`: items in an `in` or `nin` list.
- `limits.maxRegexLength`: length of the text of a `regex` regular expression.
- `limits.maxRegexComplexity`: complexity of a `regex` regular expression (D65), **on by default with 2** (`DEFAULT_MAX_REGEX_COMPLEXITY`); `Infinity` turns it off. `regexComplexity(source)` measures it without running the pattern: each quantifier that repeats a variable number of times (`*`, `+`, `{2,}`, `{1,5}`) counts 1, a sequence adds up, an alternation counts its largest branch, and `?` or a fixed count (`{3}`) adds nothing. A repeated group that holds an alternation or a variable quantifier (`(a+)+`, `(a|aa)+`, `(.*a){30}`), a backreference (`\1`, `\k<n>`) and a recursion (`(?R)`) are unbounded (`Infinity`), refused under any finite limit. So `^\d+(\.\d+)?$` is 2 and passes; `.*.*.*x` is 3 and fails; an email pattern like `^[\w.+-]+@[\w-]+\.[\w.]+$` is 3 and fails unless the limit is raised to 3. Three variable quantifiers in a row already take seconds on a string of a few hundred characters in a backtracking engine. The default applies also without `limits`, in the parsers, `fromModelJson`, `createMatcher` and `evaluate` (`MatchOptions.maxRegexComplexity`), and in the translators of `@unquery/mongodb` and `@unquery/postgres` (their `maxRegexComplexity` option), so a hand-built filter is checked before a pattern is compiled or sent to a database.
- `limits.maxLikeLength`: length of a `like` pattern (D66), counted like `maxRegexLength` (UTF-16 code units). Off by default.
- `canRead(path)`: returns `true` for the fields the client may read; any other result forbids the field (fails closed) and the parser fails with `SEC_HIDDEN_FIELDS`. The path is the condition's full path (inside `@elemMatch`, the array path followed by the relative one), and array indexes arrive as numbers: `items[0].secret` is `["items", 0, "secret"]`. A list of hidden fields by name must skip the numbers, or a hidden `items.secret` stays readable as `items[0].secret`:

```ts
const hidden = [["salary"], ["items", "secret"]];
const canRead = (path: Path): boolean => {
  const names = path.filter((segment) => typeof segment !== "number"); // drop the array indexes
  return !hidden.some((h) => h.length <= names.length && h.every((segment, i) => segment === names[i]));
};
parseJsonFilter({ "items[0].secret": 1 }, { canRead }); // fails with SEC_HIDDEN_FIELDS
```

An exceeded limit fails with `SEC_LIMITS_FAIL`; the filter is never truncated or simplified. Independently of `limits`, there is a built-in ceiling of 256 nesting levels during parsing, which protects the stack against hostile input. A limit that is not a non-negative integer throws `TypeError` (`maxRegexComplexity` also accepts `Infinity`). `checkLimits` checks only the keys it is given; the default of `maxRegexComplexity` comes from the parsers and the consumers. These limits look at the filter only: a server facing untrusted clients also sets a time limit on the queries it sends to a data source.

## Text collation

Every comparison of strings (`eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `like`) runs under a **collation**, the rule that says when two strings are equal and which comes first (spec section 1.3.2). This package knows the three named collations and honours them exactly in the evaluator; it offers no native collation.

- `exact` (the default): the same code points, ordered by code point. `{ name: "ana" }` matches `"ana"` only, not `"Ana"`, `"aná"` or `"ana "`.
- `case-insensitive`: NFC normalization, then Unicode full case folding (`foldCase`): `"Straße"` equals `"STRASSE"`, `"ς"` equals `"Σ"`, `"İstanbul"` does not equal `"istanbul"` (`İ` folds to `i` plus a combining dot), nothing is trimmed, accents stay. Order is by the code points of the folded strings, so `"Zé"` comes after `"ana"` (under `exact` it comes before: `Z` is U+005A).
- `case-accent-insensitive`: `case-insensitive`, then every nonspacing mark removed (`stripMarks`: NFD, strip `Mn`, NFC): `"Ângela"` equals `"angela"`, `"Coração"` matches `"%cao"`; `"ø"` and `"ł"` are letters of their own, not `o` and `l` with marks.

How a condition gets its collation (`COLLATION_RESOLVE`): the one it names, else the one declared for its field, else `exact`.

```ts
parseJsonFilter({ name: { "@eq": "ana", "@collate": "case-insensitive" } }); // JSON syntax
parseSqlFilter("name COLLATE 'case-insensitive' = 'ana'"); // SQL syntax
parseQueryString("name=~ana"); // query string: the ~ shortcut, the same condition
parseQueryString("name={\"@eq\":\"ana\",\"@collate\":\"case-accent-insensitive\"}"); // or the long forms
condition(["name"], "eq", "ana", undefined, "case-insensitive"); // the model: Condition.collation
// The declared collation of a field (the CRUD Schema's `collation` keyword), asked by path:
evaluate(parseJsonFilter({ name: "ANA" }), { name: "ana" }, { collation: (path) => (path[0] === "name" ? "case-insensitive" : undefined) }); // true
```

`like` under a collation transforms the literal characters of the pattern too, so `stra%` matches `"Straße"` under `case-insensitive`, and `_` matches one character of the folded text (`stra_e` does not match `"Straße"`: the folded text is `strasse`). A collation changes nothing for values that are not strings. A collation on `exists`, `size`, `all`, `elemMatch` or `regex`, or an empty name, fails with `COLLATION_OPERATORS`; `@collate` alone, or not a string, fails with `JSON_COLLATE`; `~` before a value that already names a collation fails with `QS_COLLATE_SHORTCUT` (a literal `~` is written as a quoted JSON string, `?name="~x"`).

The evaluator fails with `COLLATION_UNSUPPORTED_FAIL` (category `unsupported`) on any other name: a native collation such as `notion` or `mongodb:pt/2` belongs to a provider, which documents it and refuses what it cannot honour (`@unquery/mongodb`, `@unquery/postgres`). Inside an `@elemMatch` operand, where paths are relative to the element, only the collation a condition names applies (the `collation` resolver is not asked). `foldCase` is the full folding of CaseFolding.txt (statuses C and F), built on the runtime's case mappings; the Unicode version is the runtime's (Node 24: Unicode 17; PostgreSQL 18 with ICU: Unicode 16), so a letter added to Unicode after the older version may fold differently in the two.

## Typed operands (ECSON)

The operands of filters in JSON syntax and of the JSON values in the query string are read as ECSON trees: `{"$date": "2024-01-01T00:00:00.000Z"}` becomes `Date`, `{"$bigint": "10"}` becomes `bigint`, and so on; `{"$$price": 1}` is the object `{ "$price": 1 }`. In SQL syntax, the `TIMESTAMP '...'` and `DATE '...'` literals go through the same decoding point. The `ecson` option takes a codec from `@ecson/core` for extension types. Without native `Temporal` in the environment (Node 24 and Bun), the Temporal types arrive as `OpaqueTemporal`, text validated only by the syntax of the type (D29, D30). A tree that is not JSON, or a JSON number that overflows to infinity (`1e999`), fails with `JSON_OPERANDS_ECSON`.

An operand that ECSON would only serialize with loss (function, instance of an untagged class, wrapped primitive such as `new String("x")`, object with a symbol key, at any depth) makes the filter fail with `JSON_OPERANDS_IN_MODEL` (category `operand`) when it is evaluated (`evaluate`, `createMatcher`) or converted (`toModelJson`). It never becomes `null` and is never omitted: `{ a: fn }` does not become `{}`, and a function does not become `null`, which in `eq` would match missing fields. `condition()` does not check this when building the condition (D35). A value that ECSON cannot serialize at all (circular reference, well-known symbol such as `Symbol.iterator`) fails with `JSON_OPERANDS_ECSON`.

### Extension types in the evaluator (D47, D49)

`@ecson/core` has the References (`$rel`, `Rel`) and Error (`$error`) type sets on by default. Without a codec, `{"$rel": "..."}` becomes a `Rel` and `{"$error": {...}}` an `Error` of the class named by `name`, and both are in the model:

```ts
import { Rel } from "@ecson/core";
import { evaluate, parseJsonFilter } from "@unquery/core";

const filter = parseJsonFilter({ owner: { $rel: "https://example.test/users/1" }, failure: { $error: { name: "TypeError", message: "bad input" } } });
evaluate(filter, { owner: new Rel("https://example.test/users/1"), failure: new TypeError("bad input") }); // true
```

With a codec for other extension types (`@ecson/bson`, application types), give the same codec to the parser and to the evaluator:

```ts
import { createCodec, Rel } from "@ecson/core";
import { bson, Decimal128 } from "@ecson/bson";
import { createMatcher, parseJsonFilter } from "@unquery/core";

const ecson = createCodec({ types: [bson] }); // References and Error stay on
const filter = parseJsonFilter({ owner: { $rel: "https://example.test/users/1" }, price: { "@gt": { $numberDecimal: "9.99" } } }, { ecson });
const matches = createMatcher(filter, { ecson });

matches({ owner: new Rel("https://example.test/users/1"), price: new Decimal128("10.5") }); // true
```

A value of an extension type known to the codec (without a codec, of the References and Error sets), in the operand or in the document, at any depth, compares as its ECSON tree read with the core type set only: by tag and content (`EQUALITY_VALUES`), so a `Rel` equals the same `$rel` kept as an unknown tag, and an `Error` equals another of the same class, message, cause and properties; a `Decimal128` is a decimal, compared and ordered by numeric value (`EQUALITY_DECIMAL`, `ORDER_TYPES`). Other extension types have no order: as a range operand they fail with `ORDER_TYPES`, and as a field value they never match a range. `condition(path, op, operand, ecson?)`, `elementCondition` and `checkCondition(c, ecson?)` take the codec too. A value that the codec does not know still fails with `JSON_OPERANDS_IN_MODEL`. With a codec that turns the sets off (`createCodec({ typeSets: { references: false, error: false } })`), `$rel` and `$error` are unknown tags and a `Rel` or an `Error` is outside the model, as in 0.1.x.

## Conformance

`conformance` declares what this package fulfills (D23):

```ts
{ spec: "unquery", version: "0.3.0", level: "Core", sets: ["Array", "Regex"] }
```

Version 0.3.0 of the spec: the text collations of section 1.3.2 (the three named collations in the evaluator; native collations are a provider's) and the limits of section 5.2. Level **Core** plus the operator sets **Array** (`@all`, `@size`, `@elemMatch`) and **Regex** (`@regex`, interpreted as ECMAScript, `REGEX_DIALECT`; the `d` and `g` flags are ignored and `y` anchors the match to the start of the string, `REGEX_FLAGS`). The **Geospatial** set is not supported: the operands of `@geoWithin`, `@geoIntersects` and `@near` are validated as GeoJSON (`GEO_GEOJSON`; an empty geometry fails with `GEO_GEOJSON_EMPTY`), but the evaluator fails with `OPS_UNSUPPORTED_FAIL` when evaluating them, and `assertSupported` does the same for any consumer with its own list of operators.

The conformance vectors are in `conformance/vectors/core/`, and the coverage table by rule in `conformance/COVERAGE.md`. Run `npm run test:node` at the root to execute them together with the unit tests.
