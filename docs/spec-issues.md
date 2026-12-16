# Problems found in the spec

Ambiguities, contradictions and gaps in the spec (`spec/`, version 0.1.0) found during the reference implementation. The spec was not changed. In each case, the implementation follows the most conservative interpretation, marked in the code with the rule code and the `Snn` code.

Format: file, rule, problem, adopted interpretation, proposal.

## S01 Arrays in paths

- **File and rule:** `01-query-model.md`, `PATH_ARRAYS`, `NULL_EQ`, `NULL_EXISTS`.
- **Problem:** the rule says when a condition matches ("if at least one element matches"), but does not say: (a) whether `eq` with an array operand also compares the whole array; (b) how many array levels are unwrapped; (c) whether a numeric segment is an index; (d) how `eq null` and `exists` behave when an element does not have the field or the array is empty.
- **Interpretation:** D10 and D11 in `docs/decisions.md`: the whole array is also compared (as in MongoDB); one level of unwrapping; a numeric segment is a field name; an element without the field counts as absent for `eq null`; a path that goes through an empty array has no candidates, so `exists false` and `eq null` match.
- **Proposal:** add to section 1.2 the definition of candidates (D10) and a table of examples.
- **Status:** resolved by the spec on 2026-11-27 (`01-query-model.md`, section 1.2: grammar with index `[n]` and rules `PATH_INDEX`, `PATH_NUMERIC_SEGMENT`, `PATH_ARRAYS` rewritten, `PATH_ARRAY_VALUE`, `PATH_ARRAY_EMPTY`). The spec adopted the interpretation of D10 and D11 and added the index, which is new: `parsePath`, the SQL parser and the model (path with numbers, D36) accept it; the evaluator selects the element; PostgreSQL translates it (`-> n` in JSONB, `"c"[n+1]` in an array column); MongoDB and Notion fail with `PATH_INDEX`. See S27 and S28.

## S02 Several conditions on the same array

- **File and rule:** `01-query-model.md`, `PATH_ARRAYS`.
- **Problem:** in `{ "items.price": { "@gt": 10, "@lt": 20 } }`, it is not said whether two conditions must match the same element.
- **Interpretation:** each condition holds for any element, and they may be different elements (as in MongoDB without `$elemMatch`; coordinator decision).
- **Proposal:** say this in section 1.2 and, if desired, create an element operator in a future version.
- **Status:** resolved by the spec on 2026-11-27 (`PATH_ARRAY_CONDITIONS`: each condition holds on its own; to require the same element there is `@elemMatch`, section 1.5.2, implemented in the evaluator, in MongoDB and in PostgreSQL, D37).

## S03 Object equality

- **File and rule:** `01-query-model.md`, `OPS_CORE` (`eq`).
- **Problem:** it does not say whether the order of keys matters in object equality.
- **Interpretation:** it does not matter (coordinator decision).
- **Proposal:** define the equality of ECSON values by type (objects unordered, arrays ordered).
- **Status:** resolved by the spec on 2026-11-27 (`EQUALITY_VALUES`: objects without key order, arrays in order). No change in behavior.

## S04 Numbers and numeric types

- **File and rule:** `01-query-model.md`, `NO_COERCION`.
- **Problem:** it does not say whether `1` and `1.0` are equal or whether `$bigint` and a JSON number are the same type.
- **Interpretation:** `1` and `1.0` are the same number; `$bigint` and number are different types and are never equal to each other nor ordered against each other (coordinator decision). `NaN` equals `NaN` and `-0` equals `0` (SameValueZero).
- **Proposal:** add to `NO_COERCION` the list of comparison types.
- **Status:** resolved by the spec on 2026-11-27 (`EQUALITY_VALUES`: numbers by value, different types never equal). No change in behavior.

## S05 String order

- **File and rule:** `01-query-model.md`, `OPS_CORE` (`gt`, `gte`, `lt`, `lte`).
- **Problem:** string order is not defined; sources have different collations.
- **Interpretation:** Unicode code point order (same as binary UTF-8 comparison in MongoDB and collation `"C"` in PostgreSQL).
- **Proposal:** fix code point order.
- **Status:** resolved by the spec on 2026-11-27 (`ORDER_STRINGS`: code point order, `"C"` in PostgreSQL, binary in MongoDB). No change in behavior.

## S06 Ranges with non-orderable operands

- **File and rule:** `01-query-model.md`, `NO_COERCION`, `NULL_RANGE`.
- **Problem:** it does not say what to do with `gt true`, `gt null`, `gt [1]` or `gt { }`.
- **Interpretation:** error (D12). Only number, string, `bigint`, date and some Temporal types are orderable.
- **Proposal:** list the orderable types.
- **Status:** resolved by the spec on 2026-11-27 (`ORDER_TYPES`: list of orderable types; `null`, booleans, arrays and objects fail). The error code changed from `NO_COERCION` to `ORDER_TYPES` (category `operand`); `$numberDecimal`, `$zoneddatetime` and `$duration` became orderable (D38, S29).

## S07 Escape in `like`

- **File and rule:** `01-query-model.md`, `OPS_CORE` (`like`); `03-sql-syntax.md`.
- **Problem:** there is no way to search for a literal `%` or `_`.
- **Interpretation:** `%` and `_` are always wildcards (coordinator decision).
- **Proposal:** define an escape (for example `\`) or an `ESCAPE` clause in the grammar.
- **Status:** resolved by the spec on 2026-11-27 (`LIKE_ESCAPE`: `\` before `%`, `_` or `\` is literal; any other case makes the filter fail). The constructor validates the pattern (`LIKE_ESCAPE`, category `operand`); the evaluator matches by tokens; PostgreSQL uses `ESCAPE E'\\'`; MongoDB escapes the literal in the regex; Notion still has no `like` (`contains` has no exact documented semantics, S16).

## S08 Mixed objects in query string values

- **File and rule:** `04-query-string.md`, `QS_VALUE_ORDER`; `02-json-syntax.md`, `JSON_OPERATOR_OBJECT`.
- **Problem:** a valid JSON value that is a mixed object (`{"@gt": 1, "x": 2}`) "parses successfully" as JSON, but is rejected by the JSON syntax; it is not said whether it falls to the SQL tail or to text.
- **Interpretation:** it fails; it never falls to literal text (coordinator decision). The same holds for an unknown operator and invalid ECSON inside valid JSON.
- **Proposal:** say that form (1) applies as soon as the text is JSON, and later errors fail.
- **Status:** resolved by the spec on 2026-11-27 (`QS_VALUE_COMMITTED`: a value that parses as JSON or as an SQL tail never falls to the next form). No change in behavior; vectors cite the rule.

## S09 Empty collections

- **File and rule:** `02-json-syntax.md`, `JSON_FILTER`, `JSON_OPERATOR_OBJECT`; `01-query-model.md` (`@all`).
- **Problem:** it does not define `@and: []`, `@or: []`, `@nor: []`, `{ "f": {} }` or `@all: []`.
- **Interpretation:** empty logical arrays are an error (as in MongoDB); `{ "f": {} }` is `eq` with an empty object (the "any other value" form); `@all: []` is an error (MongoDB matches nothing, the literal reading would match every array). The filter `{}` matches everything.
- **Proposal:** define explicitly.
- **Status:** resolved by the spec on 2026-11-27 (`JSON_EMPTY_LISTS`: `@and`, `@or`, `@nor`, `@in`, `@nin` and `@all` with an empty array fail; `{}` matches everything). Changes: the error code became `JSON_EMPTY_LISTS` (before, `JSON_FILTER` and `OPS_SETS`) and `@in: []`/`@nin: []` now fail in the JSON syntax (and in the query string). In the model, `in []` and `nin []` are still valid (the model is not the JSON syntax).

## S10 Whitespace in the SQL syntax

- **File and rule:** `03-sql-syntax.md`, `SQL_PARSE`, `SQL_REJECT`.
- **Problem:** "WSP" in RFC 5234 is only space and tab; line breaks in a `@q` typed over several lines would be rejected. The grammar also does not say whether keywords need separation (`a=1ORb=2`).
- **Interpretation:** only space and tab; keywords need a boundary (D17).
- **Proposal:** define the allowed whitespace (perhaps include CR and LF) and the boundary of keywords.
- **Status:** resolved by the spec on 2026-11-27 (section 3.1: whitespace includes CR and LF; keywords need a boundary). Change: CR and LF are now accepted between tokens.

## S11 Comparisons with `NULL` in the SQL syntax

- **File and rule:** `03-sql-syntax.md`, table 3.2.
- **Problem:** `literal` includes `NULL`, so `f = NULL` and `f > NULL` are grammatical, but the table only maps `IS NULL`.
- **Interpretation:** `= NULL` is `eq null`, `!=`/`<>` `NULL` is `ne null`; a range with `NULL` is an error (S06).
- **Proposal:** map or forbid in the grammar.
- **Status:** resolved by the spec on 2026-11-27 (table 3.2: `= NULL` is `eq null`, `!=`/`<>` `NULL` is `ne null`, a range with `NULL` is invalid by `ORDER_TYPES`). Only the range error code changed (S06).

## S12 Invalid typed literal in the query string

- **File and rule:** `04-query-string.md`, `QS_VALUE_ORDER`; `03-sql-syntax.md`, `SQL_TYPED_LITERALS`.
- **Problem:** `?d=>= TIMESTAMP 'ontem'` matches the grammar, but the value is not RFC 3339.
- **Interpretation:** it fails (it does not fall to a literal string).
- **Proposal:** say that validating the literal is part of the parse.
- **Status:** resolved by the spec on 2026-11-27 (`SQL_TYPED_LITERALS`: an invalid value makes the filter fail; `QS_VALUE_COMMITTED`). No change in behavior.

## S13 No rule for the `$undefined` type and other ECSON types as a field value

- **File and rule:** `01-query-model.md`, `NULL_EQ`, `NULL_EXISTS`.
- **Problem:** is a field with the value `undefined` (ECSON `$undefined`) present or absent?
- **Interpretation:** present, with its own type (it is not equal to `null`).
- **Proposal:** say it in section 1.3.
- **Status:** resolved by the spec on 2026-11-27 (`NULL_UNDEFINED`: an `undefined` field is absent). Change: the evaluator treats `undefined` as absent (before, present with its own type); PostgreSQL reads `{"$undefined": true}` stored in `jsonb` as absent (`NULLIF`); in MongoDB the assumption holds that the driver omits `undefined` (D39). See S30.

## S14 MongoDB compares different numeric types

- **File and rule:** `01-query-model.md`, `NO_COERCION`, note "For providers".
- **Problem:** MongoDB compares int32, int64, double and Decimal128 as a single family; a field that mixes an ECSON number and `$bigint` or `$numberDecimal` would match across types.
- **Interpretation:** the translator emits native comparisons and documents the assumption that each field stores a single ECSON numeric type. A guard with `$type` is not exact on arrays (the type and the value can come from different elements).
- **Proposal:** the note "For providers" can cite this difference.
- **Status:** resolved by the spec on 2026-11-27 (note "For providers" in section 1.3 cites the numeric family of MongoDB and says to document the assumption or check the type). No change: the translator documents the assumption.
- **Deferred:** 2026-12-01 (D48): only the MongoDB translator was concerned; it left the repository and returns with the CRUD API providers.
- **Reopened:** 2026-12-08 (D50): the MongoDB translator is back; the assumption is documented again in its README. It also covers `Decimal128` from `@ecson/bson` and the core decimal, which MongoDB compares with the other numbers (D51).
- **Resolved:** 2026-12-09 (D53), no spec change: the translator no longer assumes anything about the stored types. Every numeric comparison (and every `like` and `regex`, which MongoDB's `$regex` would also match against a stored regular expression) restricts the stored value to the operand's BSON types for the same value it compares (`$elemMatch` per array on the path, `$not: { $type: "array" }` otherwise), and array or object operands holding numbers add an `$expr` with the types at each position. The guard with `$type` that the Interpretation above calls not exact on arrays is exact in this form. What cannot be made exact in one query (such operands inside `elemMatch`, typed comparisons on paths of more than six segments) fails at translation (`PROVIDER_EXACT_OR_FAIL`), never by looking at data.

## S15 MongoDB compares documents by key order

- **File and rule:** S03 and the note "For providers".
- **Problem:** `{ p: { $eq: { a: 1, b: 2 } } }` does not match `{ b: 2, a: 1 }` in MongoDB.
- **Interpretation:** an operand with an object of more than one key fails in the MongoDB translator.
- **Proposal:** cite in the note "For providers".
- **Status:** resolved by the spec on 2026-11-27 (note "For providers": whoever does not compare objects without key order fails with an object of more than one key). No change.
- **Deferred:** 2026-12-01 (D48): only the MongoDB translator was concerned; it left the repository and returns with the CRUD API providers.
- **Reopened:** 2026-12-08 (D50): the MongoDB translator is back and keeps failing on an object operand with more than one key. Stored values written by `encodeValue` keep every member in order, and the default DBRef is always `$ref` then `$id` (D51).

## S16 Undocumented Notion semantics

- **File and rule:** note "For providers" in section 1.3.
- **Problem:** the official Notion documentation does not say: whether text `equals`, `contains` etc. are case sensitive; whether `does_not_equal` includes empty properties; how a date without time compares with a property with time; and (third party report) an empty string makes Notion ignore the condition. Without the beta header, `status` `equals` also matches a group name.
- **Interpretation:** complements always add `is_empty` explicitly (the translator's model test checks the result against both readings of `does_not_*` on an empty property, matching or not); an empty string in text, `select`, `status` and `multi_select` fails; `like` is not supported; a `date` property is treated as date only (`$plaindate` operand); the limit of 100 items per compound cited in the API schema (summary not confirmed) is not checked by the translator; text `equals` is treated as exact (assumption to confirm with the real API); the provider must send `Notion-Beta: status-group-filters-2026-10-06` for exact `status`.
- **Proposal:** record in the note "For providers" and confirm with tests on the real API.
- **Status:** resolved by the spec on 2026-11-27 (note "For providers": add empty properties to the complements and fail on what does not translate exactly). No change.
- **Deferred:** 2026-12-01 (D48): only the Notion translator was concerned; it left the repository and returns with the CRUD API providers.

## S17 Regular expressions in the sources

- **File and rule:** `01-query-model.md`, `OPS_SETS` (Regex).
- **Problem:** the Regex set requires ECMAScript expressions; MongoDB uses PCRE, PostgreSQL uses POSIX ARE and Notion has no regex. There is no exact equivalence.
- **Interpretation:** no translator supports `@regex` (it fails with `OPS_UNSUPPORTED_FAIL`); only the in-memory evaluator does.
- **Proposal:** define a portable regex subset, if desired.
- **Status:** resolved by the spec on 2026-11-27 (`REGEX_DIALECT`, section 1.5.3: the evaluator uses ECMAScript; the translator passes the pattern without translation, as a bound value, and the source dialect applies; it fails without regex or with an inexpressible flag). Change: MongoDB (`$regex` with the pattern and the options `i`, `m`, `s`) and PostgreSQL (`~` or `~*`, pattern as a parameter) now support the Regex set; Notion still fails (`OPS_UNSUPPORTED_FAIL`). See S33.
- **Deferred:** 2026-12-01 (D48): the translator part (MongoDB and PostgreSQL dialects, Notion without regex) is deferred until the CRUD API providers; the evaluator part (ECMAScript) still applies.
- **Reopened in part:** 2026-12-08 (D50): MongoDB (PCRE2, `$regex` with `i`, `m`, `s`) applies again, with vectors for `REGEX_PROVIDER_PASSTHROUGH` and `REGEX_UNSUPPORTED_FAIL`; PostgreSQL and Notion stay deferred.

## S18 `@all` and `@size` outside arrays

- **File and rule:** `01-query-model.md`, table of optional sets.
- **Problem:** it does not say what happens with a field that is not an array (MongoDB treats `$all: [x]` as `eq x` on a scalar) or whether `@size` looks at nested arrays.
- **Interpretation:** they only match when the field value is an array; they do not look at nested elements.
- **Proposal:** say it in the table.
- **Status:** resolved by the spec on 2026-11-27 (`ARRAY_SET_ARRAYS_ONLY`; table 1.5: `@size` does not count nested ones). No change; it also holds for `@elemMatch`.

## S19 Unknown `@` parameter

- **File and rule:** `04-query-string.md`, `QS_CONTROL_UNKNOWN`.
- **Problem:** the library does not know which protocol uses it.
- **Interpretation:** the parser returns all `@` parameters with the `known` mark; strict mode fails (coordinator decision).
- **Proposal:** none; record of the behavior.

## S20 Complexity of regular expressions

- **File and rule:** `05-security.md`, `SEC_LIMITS`.
- **Problem:** "complexity" is not defined.
- **Interpretation:** optional limit by the size of the `source`.
- **Proposal:** suggest metrics (size, nested quantifiers).
- **Status:** resolved by the spec on 2026-11-27 (`SEC_LIMITS` gives pattern size and nested quantifiers as examples, without obligation). No change: the optional limit is still by the size of the `source`.
- **Status (2026-12-16):** reopened by the security audit of 2026-12-15: the size of the `source` does not catch consecutive quantifiers (`.*.*.*x`, polynomial) or backreferences, and the core enforced nothing by default. Spec 0.3.0 names consecutive quantifiers, backreferences and the length of `like` patterns in `SEC_LIMITS` (still MAY); the core measures complexity with `regexComplexity` and limits it by default (D65), and adds `maxLikeLength` (D66).

## S21 Lone UTF-16 surrogates in paths and strings

- **File and rule:** `01-query-model.md`, `PATH_DOT_NOTATION`; `03-sql-syntax.md`, grammar of string and quoted identifier.
- **Problem:** the ABNF ranges (`%x2F-10FFFF`, `%x23-10FFFF`) literally include U+D800 to U+DFFF, which are not Unicode scalar values and cannot be encoded in UTF-8. The grammar also does not say that a trailing dot (`"a."`) opens an empty segment, which the `segment` rule does not allow.
- **Interpretation:** lone UTF-16 surrogates are rejected (`PATH_DOT_NOTATION`, category `syntax`), because they are not Unicode scalar values. A trailing dot (`"a."`) is an empty segment and is rejected by the same rule.
- **Proposal:** say "Unicode scalar values" in the grammar (ranges `%x20-D7FF / %xE000-10FFFF`) and add an example with a trailing dot.
- **Status:** resolved by the spec on 2026-11-27 (grammars of sections 1.2 and 3.1 with Unicode scalar values; example `address.` invalid). No change in behavior.

## S22 `in` with `null` in the list

- **File and rule:** `01-query-model.md`, `OPS_CORE` (`in`, `nin`), `NULL_EQ`, `NULL_NE`.
- **Problem:** `in` "matches when the field value equals one of the values in the list", but it is not said whether `in [null]` follows `NULL_EQ` (matches an absent field) like `eq null`. D11 only lists `eq null` as an exception.
- **Interpretation:** `in [v1, ..., vn]` is the disjunction of `eq v1`, ..., `eq vn`; with `null` in the list, it also matches an absent field and a path without candidates (same as MongoDB `$in: [null]`). `nin` is still the exact complement of `in`.
- **Proposal:** say in the table of section 1.4 that `in` is equivalent to `or` of `eq` over the list.
- **Status:** resolved by the spec on 2026-11-27 (table 1.4: `in [a, b]` is equivalent to `eq a` or `eq b`; `nin` is the exact complement). No change.

## S23 Empty GeoJSON geometries, `bbox` and foreign members

- **File and rule:** `01-query-model.md`, `GEO_GEOJSON`.
- **Problem:** RFC 7946 allows empty coordinate arrays ("null" geometry, section 3.1), a `GeometryCollection` without geometries, the `bbox` member and foreign members. The spec does not say whether such operands are accepted, or how translators treat members that the source does not know.
- **Interpretation:** error `GEO_GEOJSON`: coordinates and `geometries` must have at least one element; the geometry object can only have `type` and `coordinates` (or `geometries`); `bbox` and foreign members are rejected. The winding order of rings is not checked (the RFC asks parsers not to reject).
- **Proposal:** define the subset of GeoJSON accepted as an operand.
- **Status:** resolved by the spec on 2026-11-27 (`GEO_GEOJSON_MEMBERS`: `bbox` and foreign members are accepted and ignored; empty coordinates and a `GeometryCollection` without geometries fail). Change: the core stopped rejecting `bbox` and foreign members (kept in the operand, never read).

## S24 Repeated `NOT` in the SQL syntax

- **File and rule:** `03-sql-syntax.md`, grammar 3.1 (`not-expr`), `SQL_REJECT`.
- **Problem:** `not-expr = [ "NOT" ] primary` allows a single `NOT`, and `primary` is not `not-expr`; so `NOT NOT a = 1` does not match the grammar, although anyone who knows SQL expects it to match. Table 3.2 only says that `NOT` becomes `not`.
- **Interpretation:** the grammar applies to the letter: `NOT NOT a = 1` is `SQL_REJECT`; `NOT (NOT a = 1)` is accepted.
- **Proposal:** decide between `not-expr = "NOT" not-expr / primary` (chains of `NOT`, which then count toward the depth limit) and leaving the rule as it is, with an example.
- **Status:** resolved by the spec on 2026-11-27 (`not-expr = "NOT" not-expr / primary`). Change: `NOT NOT a = 1` is accepted; each `NOT` counts toward the built-in depth ceiling (D20).

## S25 Decimal equality (`$numberDecimal`)

- **File and rule:** `01-query-model.md`, `OPS_CORE` (`eq`, `ne`, `in`, `nin`, ranges), `NO_COERCION`; ECSON types (BSON tag `$numberDecimal`).
- **Problem:** the spec does not define the equality of `$numberDecimal` values. PostgreSQL compares `numeric` by value (`1.0 = 1.00`), while the core evaluator treats the tag as an unknown value and compares the raw text (`"1.0"` differs from `"1.00"`). Ranges (`gt`, `lt`, ...) with a decimal operand are also not defined: the core does not order unknown tags.
- **Interpretation:** the PostgreSQL translator uses numeric equality on columns mapped as `decimal`; the core rejects ranges with a decimal operand (not orderable, `NO_COERCION`). The difference from the evaluator (raw text) is recorded as a known divergence (D26).
- **Proposal:** define the comparison of decimals by value in the spec (numeric equality and order, `1.0 = 1.00`) and make the core evaluator follow it.
- **Status:** resolved by the spec on 2026-11-27 (`EQUALITY_DECIMAL`: equality and order by numeric value, only between decimals). Change: the evaluator compares `$numberDecimal` by value (type `decimal`, D38), in equality and ranges; an operand with text that is not an exact Decimal128 fails with `JSON_OPERANDS_ECSON`; PostgreSQL translates ranges on a `decimal` column; the divergence of D26 is over.

## S26 Hand built model operand outside the ECSON model

- **File and rule:** `02-json-syntax.md`, `JSON_OPERANDS_ECSON`; ECSON `5.5` (`OUT_OF_MODEL_JSON`, `OUT_OF_MODEL_REPORT`).
- **Problem:** the rule requires operands to be decoded ECSON values, which covers the JSON syntax (client input). For a model built in code, the spec does not say what happens with an operand that ECSON still accepts to write, but only with loss: since ECSON `c94d306`, `encode` treats a function, an instance of an untagged class and a symbol like `JSON.stringify` (a function becomes `null`, `{ a: fn }` becomes `{}`) instead of failing. Serializing the model (`toModelJson`) would silently replace the operand with another one (`eq null` matches absent ones, NULL_EQ).
- **Interpretation:** `toModelJson` with the default codec fails with `JSON_OPERANDS_ECSON` (category `operand`) on any value outside the model (D34). With a caller codec, its policy applies.
- **Proposal:** the UnQuery spec should declare that an operand value outside the ECSON model is a `JSON_OPERANDS_ECSON` error also on model serialization, not only on reading.
- **Status:** resolved by the spec on 2026-11-27 (`02-json-syntax.md`, new rule `JSON_OPERANDS_IN_MODEL`: an operand that ECSON would serialize with loss makes the filter fail on evaluation, on translation and on conversion to another representation, such as the JSON form of the model; it never becomes `null` and is never omitted). The error code changed from `JSON_OPERANDS_ECSON` to `JSON_OPERANDS_IN_MODEL` (category `operand`, D35). Changes: `checkCondition`, called by the evaluator and by the three translators, checks the operand against the central ECSON model before the operator rules (before, evaluation compared a function by identity and the translators failed with `NO_COERCION`); `toModelJson` also fails with a caller codec, which no longer follows the `JSON.stringify` policy (types and classes registered in it count as part of the model). `condition()` still does not check, so as not to refuse extension types coming from a parser's codec. Vectors: `conformance/vectors/{core,mongodb,postgres,notion}/operands-in-model.json` (62 cases), with the new operations `evaluateModel`, `toModelJson` and `translate*Model` and the descriptions `host` and `toJSON` of the common format.

## S27 Array unwrapping after an index

- **File and rule:** `01-query-model.md`, `PATH_ARRAYS`, `PATH_INDEX`.
- **Problem:** `PATH_ARRAYS` unwraps when "a segment resolves to an array and has no index". In `a[0].b`, if `a[0]` is itself an array, it is not said whether `b` is looked up in the elements of `a[0]`.
- **Interpretation:** no: the segment `a[0]` has an index, so the element is used as is; an array there does not have the field `b` (absent). An index followed by another index (`m[1][0]`) selects inside the array. At the end of the path, `PATH_ARRAY_VALUE` applies normally (`a[0]` `eq 1` matches `{ "a": [[1, 2]] }`).
- **Proposal:** say in `PATH_ARRAYS` that unwrapping only happens on a segment without an index, never after an index.
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, `PATH_ARRAYS`: a segment with an index uses the element as is). No change in behavior; vectors cite `PATH_ARRAYS`.

## S28 Index size

- **File and rule:** `01-query-model.md`, grammar `index`.
- **Problem:** the grammar does not limit the digits of `[n]`.
- **Interpretation:** an index above 2^53 - 1 fails with `PATH_DOT_NOTATION` (it would not be represented exactly).
- **Proposal:** none; record.

## S29 Ranges with `Duration`, `ZonedDateTime` and `NaN`

- **File and rule:** `01-query-model.md`, `ORDER_TYPES`.
- **Problem:** `ORDER_TYPES` lists `$duration` and `$zoneddatetime` as orderable, but does not say the order. `Temporal.Duration.compare` fails without a reference date when there are years, months or weeks (they have no fixed duration). The rule also lists types, not values: `NaN` (number or decimal) and an invalid date have no place in an order.
- **Interpretation:** `ZonedDateTime` is ordered by the instant (date, time and offset of the text; time zone and calendar do not change the order; equality still requires the same time zone and calendar). `Duration` is ordered by the duration, with a 24 hour day (as `Temporal.Duration.compare` without `relativeTo`); a duration with years, months or weeks is not orderable and fails with `ORDER_TYPES` as an operand (and does not match as a value). `NaN` and an invalid date as a range operand fail with `ORDER_TYPES`. The translators have no column or form for `ZonedDateTime` and `Duration` and fail with `NO_COERCION`.
- **Proposal:** say the order of `$duration` (without calendar units or with a reference date) and of `$zoneddatetime`, and whether `NaN` is a valid operand.
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, new rule `ORDER_TEMPORAL`). No change in behavior; vectors cite `ORDER_TEMPORAL` and the failure is still `ORDER_TYPES`, as the rule asks.

## S30 `undefined` as an operand and as an element

- **File and rule:** `01-query-model.md`, `NULL_UNDEFINED`, `NULL_EQ`.
- **Problem:** `NULL_UNDEFINED` treats the field value `undefined` as absent, but does not say what `eq` with an `undefined` operand does, nor an `undefined` element inside an array (plain JSON writes it as `null`).
- **Interpretation:** `eq undefined` means "the field is absent" (it matches when no candidate is present, or when an array holds `undefined`), and `ne undefined` is the complement; `in` with `undefined` in the list follows the same. An `undefined` element in an array counts as `null` for `eq null` (same result in ECSON and in plain JSON). The translators fail with `NO_COERCION` for an `undefined` operand (they have no bound form).
- **Proposal:** say in section 1.3 what applies to the operand and to elements.
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, new rule `NULL_UNDEFINED_OPERAND`). No change in behavior; vectors cite the rule. Revised on 2026-11-30 (`NULL_UNDEFINED_IN_OPERAND`, `NULL_UNDEFINED_ELEMENT`): `undefined` inside an operand makes the filter fail, except as an element of the `in`/`nin` list, and `eq undefined` no longer matches an array that holds `undefined`; see D42 and S35 to S37.

## S31 `PATH_ARRAY_EMPTY` and complements

- **File and rule:** `01-query-model.md`, `PATH_ARRAY_EMPTY`, `NULL_NE`.
- **Problem:** `PATH_ARRAY_EMPTY` says that, in a path that goes through an empty array, only `@exists false` and `@eq null` match and "other conditions do not match"; `NULL_NE` says `ne` matches where `eq` does not.
- **Interpretation:** complements (`ne`, `nin`, `not`, `nor`) follow `NULL_NE`: `a.b` `ne 1` matches `{ "a": [] }`. "Other conditions" are the positive ones (non null `eq`, ranges, `like`, `in` without `null`, `exists true`, sets).
- **Proposal:** say "other conditions, except complements, MUST NOT match".
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, `PATH_ARRAY_EMPTY`: complements follow `NULL_NE`). No change in behavior.

## S32 Forms of the `@elemMatch` operand

- **File and rule:** `01-query-model.md`, `ELEM_MATCH`.
- **Problem:** the rule decides the form by the keys (all with `@`: conditions on the element; otherwise, a filter). It does not say what to do with `@and`, `@or` and `@nor` in an operation with only `@` keys, with the operand `{}`, or with an element that is itself an array in the document form.
- **Interpretation:** only `@` keys is the value form, an object of operators like the field ones: `@not` applies, and `@and`, `@or`, `@nor` fail with `OPS_UNSUPPORTED_FAIL` (to combine, use the document form with a field key). `{}` is the value form without conditions: it matches every non empty array. In the document form, an element that is not an object (scalar, `null` or array) has no fields: all paths are absent and the array is not unwrapped. An operand that is not an object fails with `ELEM_MATCH` (category `syntax`).
- **Proposal:** say it in section 1.5.2.
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, new rule `ELEM_MATCH_FORMS`). Change: `@and`, `@or` and `@nor` in the value form (also inside `@not`) and an operand that is not an object fail with the code `ELEM_MATCH_FORMS` (category `syntax`; before `OPS_UNSUPPORTED_FAIL` and `ELEM_MATCH`); a model operand that is not a filter also fails (category `operand`).

## S33 Regex flags with no effect on matching

- **File and rule:** `01-query-model.md`, `REGEX_DIALECT`.
- **Problem:** the rule says to fail when the source "does not express a flag". The ECMAScript flags `g`, `y` and `d` do not change whether a string matches in an isolated test (the evaluator already ignores them, D14).
- **Interpretation:** the translators ignore `d`, `g` and `y`; MongoDB translates `i`, `m` and `s` to the `$regex` options and fails with `u` and `v`; PostgreSQL translates `i` to `~*` and fails with `m`, `s`, `u` and `v` (`~` has no options without changing the pattern). Failure: `REGEX_DIALECT`, category `translation`. A pattern that is invalid in the source dialect only fails at the source, on execution.
- **Proposal:** say which flags matter.
- **Status:** resolved by the spec on 2026-11-27 (`9f20f67`, `REGEX_DIALECT`: `d`, `g` and `y` are ignored). No change in behavior; new vectors in MongoDB and PostgreSQL. Revised on 2026-11-30 (`REGEX_FLAGS`): `y` anchors the match to the start of the string, and MongoDB and PostgreSQL fail with it (`REGEX_UNSUPPORTED_FAIL`); see D42.
- **Deferred:** 2026-12-01 (D48): the translator part (flags in MongoDB and PostgreSQL) is deferred until the CRUD API providers; the evaluator part (`d` and `g` ignored, `y` anchors) still applies.
- **Reopened in part:** 2026-12-08 (D50): the MongoDB flags apply again (`i`, `m`, `s` as options; `d`, `g` ignored; `y`, `u`, `v` fail with `REGEX_UNSUPPORTED_FAIL`); PostgreSQL stays deferred.

## S34 `Decimal128` from `@ecson/bson` as an operand

- **File and rule:** `01-query-model.md`, `EQUALITY_DECIMAL`; `02-json-syntax.md`, `JSON_OPERANDS_IN_MODEL`.
- **Problem:** with the `@ecson/bson` codec in the parser (`ParseOptions.ecson`), `{"$numberDecimal": "1.0"}` becomes a `Decimal128` instance. The evaluator and the translators check the operand against the central ECSON model (D35), where this instance is an object of an untagged class, so the filter fails with `JSON_OPERANDS_IN_MODEL`. Only the unknown tag of the default codec reaches the `decimal` type (D38).
- **Interpretation:** it stays as it is (coordinator decision): decimals work with the default codec; with the `@ecson/bson` codec, they fail explicitly, never silently.
- **Proposal:** decide how implementations without a codec recognize official extension types (for example, the core knowing `Decimal128` from `@ecson/bson`, or the evaluator and translators accepting a codec).
- **Status:** resolved in the evaluator by the library on 2026-12-01 (D47), with no spec change: `createMatcher`/`evaluate` accept the caller's codec (`{ ecson }`) and read a `Decimal128` as the decimal of `EQUALITY_DECIMAL` (equality and order by value); `condition()` with the codec accepts it as a range operand. The translators take no codec yet and keep failing explicitly with `JSON_OPERANDS_IN_MODEL`.
- **Deferred:** 2026-12-01 (D48): the translator part (a codec in the translators) is deferred until the CRUD API providers; the evaluator part (D47) still applies.
- **Resolved in the MongoDB translator:** 2026-12-08 (D51), with no spec change: `toMongoFilter(filter, { ecson })` takes the parser's codec, so a `Decimal128` (and `ObjectId`, `Binary`, `Timestamp`, `MinKey`, `MaxKey`) of `@ecson/bson` becomes its canonical Extended JSON v2 form; without the codec it still fails with `JSON_OPERANDS_IN_MODEL`. Types without a BSON equivalent go to the provider's `nativeValue`, with a DBRef as the default for a `$rel` collection object with one `id`, and otherwise fail with `NO_COERCION` (`TYPE_UNSUPPORTED_FAIL`). PostgreSQL and Notion stay deferred.

## S35 `eq undefined` on a path that crosses an array

- **File and rule:** `01-query-model.md`, `NULL_UNDEFINED_OPERAND`, `PATH_ARRAYS`.
- **Problem:** `eq undefined` "MUST match exactly the documents where the field is missing", and `PATH_ARRAYS` says the condition matches if the value found in at least one element matches. In `{ "items": [{ "price": 1 }, {}] }`, does `items.price` with `eq undefined` match through the second element (`PATH_ARRAYS`) or not match, because the field exists in the first?
- **Interpretation:** it stays as it was (S30): `eq undefined` matches only when no candidate is present (the example gives `false`), while `eq null` gives `true`. Only the evaluator decides; MongoDB and PostgreSQL fail with `NO_COERCION` for an `undefined` operand.
- **Proposal:** say whether `eq undefined` follows `PATH_ARRAYS` (like `eq null`) or applies to the whole path.
- **Status:** resolved by the spec on 2026-11-30 (`37a7626`, `NULL_UNDEFINED_OPERAND`: it follows `PATH_ARRAYS`, like `eq null`). Change: the evaluator matches when the field is missing in at least one element (or the path goes through an empty array); PostgreSQL translates `eq undefined` (before `NO_COERCION`); MongoDB translates a one segment path to `$exists: false` and fails on a longer path (`PROVIDER_EXACT_OR_FAIL`). See D45.

## S36 `undefined` inside a `Set` or `Map` operand

- **File and rule:** `01-query-model.md`, `NULL_UNDEFINED_IN_OPERAND`.
- **Problem:** the rule talks about an "array or object operand". A `$set` or `$map` with `undefined` inside is neither an array nor a plain object.
- **Interpretation:** only arrays and plain objects (at any depth, one inside the other) are checked; `new Set([undefined])` is still valid and is compared as is.
- **Proposal:** say whether `$set` and `$map` count as "array or object operand".
- **Status:** resolved by the spec on 2026-11-30 (`37a7626`, `NULL_UNDEFINED_IN_OPERAND` applies to `$set` and `$map`). Change: `undefined` inside a `Set` or as a key or value of an operand `Map` makes the filter fail. See D45.

## S37 `undefined` member inside a compared value

- **File and rule:** `01-query-model.md`, `NULL_UNDEFINED`, `NULL_UNDEFINED_ELEMENT`, `EQUALITY_VALUES`.
- **Problem:** `NULL_UNDEFINED` talks about "a field whose value is `undefined`"; it does not say whether an `undefined` member inside an object of the document counts as absent when the whole object is compared with `eq`. `{ "a": { "b": 1, "c": undefined } }` with `a` `eq { "b": 1 }`: plain JSON would write `{ "b": 1 }` and would match.
- **Interpretation:** it counts as absent (same result in ECSON and in plain JSON, as the Rationale says): object equality ignores `undefined` members, in the evaluator and in PostgreSQL. An `undefined` element is `null` (`NULL_UNDEFINED_ELEMENT`) also inside nested arrays.
- **Proposal:** extend `NULL_UNDEFINED` to members of compared values, or say the opposite.
- **Status:** resolved by the spec on 2026-11-30 (`37a7626`, `EQUALITY_VALUES`: an `undefined` member counts as absent). Already implemented (D42); no change.

## S38 What "empty coordinates" means in `GEO_GEOJSON_EMPTY`

- **File and rule:** `01-query-model.md`, `GEO_GEOJSON_EMPTY`.
- **Problem:** `{ "type": "Polygon", "coordinates": [[]] }` has an empty ring, but `coordinates` is not empty.
- **Interpretation:** `GEO_GEOJSON_EMPTY` applies when `coordinates` is `[]` or when the `GeometryCollection` has no geometries (or has an empty geometry); `[[]]` is invalid GeoJSON (the ring needs 4 positions) and fails with `GEO_GEOJSON`.
- **Proposal:** say whether empty parts (ring, line) also count as an empty geometry.
- **Status:** resolved by the spec on 2026-11-30 (`37a7626`, `GEO_GEOJSON_EMPTY`: only empty `coordinates`; a line with fewer than 2 positions and a ring with fewer than 4 are `GEO_GEOJSON`). Already implemented (D43); no change.

## S39 `exists false` on SQL columns depends on the storage convention

- **File and rule:** `01-query-model.md`, note "For providers" under `NO_COERCION`; `NULL_EXISTS`, `NULL_EQ`, `NULL_NE`.
- **Problem:** the note's table says that, in SQL, `exists false` is "not expressible for columns that always exist: matches nothing". That holds only when SQL `NULL` stands for the value `null`. A provider may store a missing field as SQL `NULL` instead (`@unquery/postgres` supports it per column, `nullAs: "missing"`; the CRUD PostgreSQL provider does not: it reads SQL `NULL` as `null`, CRUD D231 and Base `FIELDS_MISSING_AS_NULL`): then the column does not "always exist", `exists false` is `f IS NULL`, `exists true` is `f IS NOT NULL`, and `eq null` is `f IS NULL` because `null` itself cannot be stored in that column. The note reads as if every SQL provider had to give "matches nothing".
- **Interpretation:** the note is an example, not a rule; the rules (`NULL_EXISTS`, `NULL_EQ`) decide from what the stored value is. `@unquery/postgres` follows the provider's convention per column (`nullAs`, D55): `"null"` gives the note's answers (`exists false` is `FALSE`), `"missing"` gives `IS NULL`. Both match the evaluator on the documents the rows represent.
- **Proposal:** make the SQL cells conditional on the storage convention: "when `NULL` stands for `null`, the column always exists, so `exists false` matches nothing; when `NULL` stands for a missing field, `exists false` is `f IS NULL` and `eq null` is `f IS NULL`".
- **Status:** resolved by the spec on 2026-12-13 (`090430e`, UnQuery 0.1.1: the SQL cells of the note are conditional on the storage convention, as proposed). Already implemented (D55); no change.
