---
spec: unquery
section: "1"
title: Query model
reviewed: 2026-11-30
---

# 1. Query model

UnQuery defines an abstract **filter**: a tree of conditions over the fields of a document. The JSON syntax (section 2) and the SQL syntax (section 3) are two ways of writing the same filter. Implementations translate the filter to each data source; neither syntax is passed to a data source as text.

## 1.1 Filters and conditions

A filter is one of:

- a **condition**: a field path, an operator and an operand, such as `age` `gte` `18`;
- a **logical combination**: `and` or `or` over a list of filters, `nor` over a list of filters, or `not` over a single filter.

```yaml rule
code: MODEL_TRANSLATE
requirement: MUST
text: >
  An implementation MUST translate every filter, in any syntax, into the
  abstract filter model before evaluating it or translating it to a data
  source.
```

## 1.2 Field paths

A field path is a sequence of **segments** separated by `.`, one segment per nesting level. Each segment is a field name, written either plain or between double quotes, optionally followed by array indexes.

```abnf
path        = segment *( "." segment )
segment     = name *index
name        = plain / quoted
plain       = 1*( %x20-21 / %x23-2D / %x2F-5A / %x5C / %x5E-D7FF / %xE000-10FFFF )  ; any Unicode scalar value from U+0020, except ".", DQUOTE, "[" and "]"
quoted      = DQUOTE 1*( %x20-21 / %x23-D7FF / %xE000-10FFFF / DQUOTE DQUOTE ) DQUOTE  ; any Unicode scalar value from U+0020
index       = "[" ( "0" / %x31-39 *DIGIT ) "]"   ; zero-based, no leading zeros
```

```yaml rule
code: PATH_DOT_NOTATION
requirement: MUST
text: >
  A field path MUST follow the `path` grammar above. A plain name may
  contain any character from U+0020 except `.`, `"`, `[` and `]`; a quoted
  name may contain any character from U+0020, and represents a `"` as
  `""`. Control characters (U+0000 to U+001F) are not allowed in names.
```

```yaml rule
code: PATH_RESERVED_START
requirement: MUST NOT
text: >
  A field name (the `name` of a segment, after removing the quotes of a
  quoted name, without its indexes) MUST NOT start with `$` or `@`, which
  are reserved in the LingoData family for ECSON typed values and for
  operators and control parameters.
```

```yaml rule
code: PATH_INDEX
requirement: MUST
text: >
  An index `[n]`, after a field name or after another index, MUST select
  the element at the zero-based position `n` of the array at that point of
  the path. When the value at that point is not an array, or the array has
  no element at that position, the field MUST be treated as missing.
```

```yaml rule
code: PATH_NUMERIC_SEGMENT
requirement: MUST
text: >
  A segment made only of digits, such as `0` in `items.0.price`, MUST be
  read as a field name, never as an array index.
```

```yaml rule
code: PATH_ARRAYS
requirement: MUST
text: >
  When a segment of a field path resolves to an array and has no index,
  the rest of the path MUST be resolved in each element of the array, and
  the condition MUST match if it matches the value found in at least one
  element.
```

```yaml rule
code: PATH_ARRAY_NESTED
requirement: MUST
text: >
  When the rest of the path is resolved in the elements of an array
  (`PATH_ARRAYS`), an element that is not a plain object, or that does not
  have the next field, MUST count as missing for that element. Arrays
  nested inside arrays MUST NOT be flattened.
```

```yaml rule
code: PATH_INDEX_AS_IS
requirement: MUST
text: >
  A segment with an index MUST use the selected element as it is: when
  that element is an array, the next segment MUST NOT be resolved in its
  elements.
```

```yaml rule
code: PATH_ARRAY_VALUE
requirement: MUST
text: >
  When the value at the end of the path is an array, a condition MUST
  match if it matches the whole array or at least one of its elements.
  This rule does not apply to the operators of the Array set (section
  1.5.2), which evaluate only the value at the end of the path.
```

```yaml rule
code: PATH_ARRAY_COMPLEMENTS
requirement: MUST
text: >
  The complements `ne`, `nin`, `not` and `nor` MUST match exactly when
  the condition they negate does not match (`NULL_NE`). The array rules of
  this section apply to the negated condition, never to the complement
  itself: `items.price` with `nin [5]` does not match
  `{ "items": [{ "price": 5 }, { "price": 6 }] }`, because `in [5]` does.
```

```yaml rule
code: PATH_ARRAY_EMPTY
requirement: MUST
text: >
  A path that continues past an empty array, such as `items.price` when
  `items` is `[]`, has no value and MUST be evaluated as a missing field
  (section 1.3): `exists` with operand `false` and `eq` with operand
  `null` match, and conditions such as `gt` or `exists` with operand
  `true` do not. An empty array at the end of the path is a present value.
```

```yaml rule
code: PATH_ARRAY_CONDITIONS
requirement: MUST
text: >
  A condition on a field path MUST be evaluated independently of the
  other conditions on the same path, so different conditions MAY be
  satisfied by different elements of an array.
```

:::note
To require that one element matches several conditions, a filter can use `@elemMatch` (section 1.5.2, optional Array set).
:::

:::caution[Brackets in field names and query strings]
`[` and `]` are reserved in plain names; a field name that contains them is written as a quoted name, such as `"tags[]"`. In query strings, RFC 3986 requires `[` and `]` to be percent-encoded (`%5B`, `%5D`), as the note on percent-encoding in section 4.3 says, but browsers and the WHATWG URL parser also send and accept them unencoded; `QS_DECODE` (section 4.1) reads both forms as the same key. Some web frameworks parse keys with brackets into arrays and nested objects (for example, [qs](https://github.com/ljharb/qs) reads `items[0]` as an array); implementations decode the query string as `QS_DECODE` defines, not as such frameworks do.
:::

:::note
Field names may contain spaces, dots and other characters, as is common in spreadsheets and in tools such as Notion and Airtable. Names made only of `A` to `Z`, `a` to `z`, `0` to `9`, `_` and `-` are unreserved characters in [RFC 3986, section 2.3](https://www.rfc-editor.org/rfc/rfc3986#section-2.3) and need no percent-encoding in URLs; other names are percent-encoded (section 4.1). Dot notation is also the notation used by the [CRUD API Base Specification](/base/general-rules/#312-fields) for nested Fields.
:::

:::tip[Example]
| Path | Field |
|---|---|
| `address.city` | `city` inside `address` |
| `Customer name` | `Customer name` |
| `"Total.value"` | `Total.value`, a single level |
| `order."Total.value"` | `Total.value` inside `order` |
| `items[0].price` | `price` of the first element of the array `items` |
| `items.0` | a field named `0` inside `items` |
| `address.` | invalid: an empty segment after the dot |

`address.city` matches `{ "address": { "city": "Recife" } }`. `items.price` with `gt 100` matches `{ "items": [{ "price": 50 }, { "price": 150 }] }`, because one element matches. `tags` with `eq "a"` matches `{ "tags": ["a", "b"] }` (an element), and with `eq ["a", "b"]` matches it too (the whole array). `items.price` with `gt 10` and `lt 20` matches `{ "items": [{ "price": 5 }, { "price": 25 }] }`, because each condition is matched by a different element.
:::

## 1.3 Missing fields, null and types

Filters use two-valued logic: a condition either matches a document or does not, and the result of the rules in this section never depends on the data source. Two optional sets are the exceptions: `@regex` follows the dialect of each data source (section 1.5.3), and geospatial results may differ near the edges of large polygons (section 1.5.1).

```yaml rule
code: NULL_EQ
requirement: MUST
text: >
  `eq` with operand `null` MUST match documents where the field is `null`
  or missing.
```

```yaml rule
code: NULL_EXISTS
requirement: MUST
text: >
  `exists` with operand `false` MUST match only documents where the field
  is missing; with operand `true`, only documents where the field is
  present, including when its value is `null`.
```

```yaml rule
code: NULL_UNDEFINED
requirement: MUST
text: >
  A field whose value is `undefined` (ECSON `$undefined`) MUST be treated
  as missing.
```

```yaml rule
code: NULL_UNDEFINED_OPERAND
requirement: MUST
text: >
  `eq` with the operand `undefined` MUST match exactly the documents where
  the field is missing (`NULL_UNDEFINED`), and MUST NOT match a field whose
  value is `null` or an array with an `undefined` element
  (`NULL_UNDEFINED_ELEMENT`). On a path through an array, it follows
  `PATH_ARRAYS`, like `eq null`: it matches when the field is missing in at
  least one element. `in` with `undefined` in its list MUST match missing
  fields too.
```

```yaml rule
code: NULL_UNDEFINED_IN_OPERAND
requirement: MUST
text: >
  An `undefined` inside an array, object, `$set` or `$map` operand, such as
  `eq [1, undefined]`, MUST make the filter fail, except when it is itself
  an element of the list of `in` or `nin`.
```

```yaml rule
code: NULL_UNDEFINED_ELEMENT
requirement: MUST
text: >
  An `undefined` element inside an array of a document MUST be treated as
  `null`. This rule does not apply to operands
  (`NULL_UNDEFINED_IN_OPERAND`).
```

:::note[Rationale]
The plain JSON form of ECSON omits members whose value is `undefined` (ECSON section 5.3), so treating them as missing gives the same result whether the document travels in ECSON or in plain JSON. Inside arrays, the plain JSON form turns `undefined` into `null`, so an operand such as `[1, undefined]` would become `[1, null]` and the result would depend on the envelope of the filter; the filter fails instead.
:::

```yaml rule
code: NULL_NE
requirement: MUST
text: >
  `ne` MUST match every document where `eq` with the same operand does not
  match, including documents where the field is `null` or missing. `nin`
  MUST likewise match every document where `in` does not.
```

```yaml rule
code: NULL_RANGE
requirement: MUST
text: >
  `gt`, `gte`, `lt`, `lte` and `like` MUST NOT match documents where the
  field is `null` or missing.
```

```yaml rule
code: NO_COERCION
requirement: MUST
text: >
  Conditions MUST compare values without type conversion: a value matches
  only operands of the same type, and range operators MUST NOT match
  values of a different type than the operand.
```

:::note[For providers]
Data sources disagree on these cases, so providers must translate them explicitly:

| Filter | MongoDB | SQL (PostgreSQL) | Notion |
|---|---|---|---|
| `eq null` | `{ f: null }` (native: matches null and missing) | `f IS NULL` | property is empty |
| `exists false` | `{ f: { $exists: false } }` | when `NULL` stands for `null`, the column always exists, so this matches nothing; when `NULL` stands for a missing field, `f IS NULL`; for JSON columns, `NOT (doc ? 'f')` | property not in the database: matches every row |
| `ne v` | `{ f: { $ne: v } }` (native: matches null and missing) | `f IS DISTINCT FROM v` (plain `f <> v` would skip `NULL`) | property is empty or different from `v` |
| `nin [a, b]` | `{ f: { $nin: [a, b] } }` | `f IS NULL OR f NOT IN (a, b)` | property is empty or not one of the values |
| `gt v` | `{ f: { $gt: v } }` (native type bracketing) | `f > v`, with `v` bound to the column type; a type mismatch matches nothing | numeric or date property greater than `v` |

The SQL cells depend on what a SQL `NULL` stands for in the column, which is the provider's storage convention: the value `null` (the column always exists, and `null` is stored as `NULL`) or a missing field (`null` itself cannot be stored in that column). `eq null` is `f IS NULL` either way, because both `null` and a missing field match it (`NULL_EQ`).

SQL uses three-valued logic, where `f <> 'x'` is unknown, and therefore excluded, when `f` is `NULL`. UnQuery deliberately follows two-valued logic, so a filter with these operators returns the same documents from any provider.
:::

```yaml rule
code: PROVIDER_EXACT_OR_FAIL
requirement: MUST
text: >
  A provider MUST fail on a condition that it cannot translate with the
  semantics of this specification, and MUST NOT approximate it. A
  provider MAY rely on an assumption about the stored data, such as the
  type of a field, only when it documents that assumption.
```

:::note[For providers]
Other differences that providers must handle:

- **MongoDB numbers**: MongoDB compares 32-bit and 64-bit integers, doubles and Decimal128 as one numeric family, while UnQuery never compares different types (`NO_COERCION`). A provider documents the assumption that each field holds a single numeric type, or checks the type explicitly.
- **MongoDB objects**: MongoDB compares embedded documents by key order, while UnQuery ignores key order (`EQUALITY_VALUES`). A provider that cannot compare objects without key order fails on object operands with more than one key (`PROVIDER_EXACT_OR_FAIL`).
- **Notion**: the Notion API does not document whether `does_not_equal` includes empty properties, or how a date without time compares with a property that has time. Its text comparison ignores case and trailing spaces and treats NFC and NFD forms as equal (measured on 2026-12-14), so it is none of the named collations of section 1.3.2: a Notion provider offers it only as the native collation `notion`, and fails on a text condition under `exact` or any other collation (`COLLATION_UNSUPPORTED_FAIL`). For complements, providers include empty properties explicitly, and fail on conditions they cannot translate exactly instead of approximating them (`PROVIDER_EXACT_OR_FAIL`).
:::

### 1.3.1 Equality and order

```yaml rule
code: EQUALITY_VALUES
requirement: MUST
text: >
  Equality MUST compare values by type and content: numbers by numeric
  value (`1` equals `1.0`), plain objects by their members without regard
  to order (a member whose value is `undefined` counts as missing,
  `NULL_UNDEFINED`), and arrays element by element, in order. Values of different
  types, such as a JSON number and a `$bigint`, MUST NOT be equal.
```

```yaml rule
code: EQUALITY_NUMBERS
requirement: MUST
text: >
  JSON numbers and ECSON `$number` values MUST be compared as one type,
  number. Negative zero MUST be equal to zero, and `NaN` MUST be equal to
  `NaN`.
```

```yaml rule
code: EQUALITY_ZONED
requirement: MUST
text: >
  Two `$zoneddatetime` values MUST be equal only when their instant, time
  zone and calendar are equal.
```

:::note
`$zoneddatetime` values are ordered by their instant alone (`ORDER_TEMPORAL`), so for this type `eq a` is not the same as `gte a` and `lte a`: the range also matches the same instant in other time zones. This follows `equals` and `compare` of `Temporal.ZonedDateTime`.
:::

```yaml rule
code: EQUALITY_DECIMAL
requirement: MUST
text: >
  Values of the BSON `$numberDecimal` type MUST be compared by numeric
  value, for equality and for order (`1.0` equals `1.00`), and only with
  other `$numberDecimal` values.
```

```yaml rule
code: ORDER_TYPES
requirement: MUST
text: >
  The operand of a range operator (`gt`, `gte`, `lt`, `lte`) MUST be of an
  orderable type: a number (a JSON number or an ECSON `$number`), a
  string, a `$bigint`, a `$numberDecimal`, a `$date`, or a Temporal
  `$instant`, `$zoneddatetime`, `$plaindate`, `$plaindatetime`,
  `$plaintime`, `$plainyearmonth` or `$duration`. Any other operand,
  including `null`, booleans, arrays and objects, MUST make the filter
  fail. `-Infinity` and `Infinity` are the lowest and the highest numbers.
```

```yaml rule
code: ORDER_TEMPORAL
requirement: MUST
text: >
  `$zoneddatetime` values MUST be ordered by their instant, whatever their
  time zone and calendar. `$duration` values MUST be ordered by their
  length, with days of 24 hours.
```

```yaml rule
code: ORDER_UNORDERABLE
requirement: MUST
text: >
  A `$duration` with years, months or weeks, a `NaN` number or decimal and
  an invalid `$date` are not orderable: as the operand of a range operator
  they MUST make the filter fail (`ORDER_TYPES`), and as a field value
  they MUST NOT match a range operator.
```

```yaml rule
code: TYPE_UNSUPPORTED_FAIL
requirement: MUST
text: >
  An implementation that cannot compare values of a type as section 1.3.1
  requires MUST make the filter fail on a condition whose operand has that
  type, such as an implementation that reads `$numberDecimal` as an
  unknown tag (ECSON section 7) and cannot compare it by numeric value, or
  one that keeps Temporal values as opaque strings (ECSON
  `TYPE_TEMPORAL_OPAQUE`) and cannot order them.
```

```yaml rule
code: ORDER_STRINGS
requirement: MUST
text: >
  Under the `exact` collation (section 1.3.2), range operators MUST order
  strings by Unicode code point, whatever the collation of the data
  source. Under another collation, they MUST order strings as that
  collation defines.
```

:::note
Code point order is what MongoDB gives by default (binary comparison of UTF-8) and what PostgreSQL gives with the `"C"` collation in a `UTF8` database. Other data sources may need an explicit binary collation. It is not the alphabetical order of a language: `"Zé"` comes before `"Ágata"`. A condition that needs another comparison names a collation (section 1.3.2).
:::

:::caution[Strings in JavaScript]
The JavaScript operators `<` and `>` compare strings by UTF-16 code units, not by code points: `"\u{1F600}" < "�"` is `true`, although U+1F600 is greater than U+FFFD. An implementation in JavaScript compares code points (for example, with `codePointAt`) to follow `ORDER_STRINGS` for characters above U+FFFF.
:::

### 1.3.2 Text collations

A **collation** is the rule that decides when two strings are equal and which comes first. Every comparison of strings in a filter (`eq`, `ne`, `in`, `nin`, the range operators and `like`) happens under one collation. Analogy: the collation is the referee of a spelling contest; the words are the same, but whether `Ana` and `ana` count as one word depends on which referee is named.

```yaml rule
code: COLLATION_NAMED
requirement: MUST
since: 0.2.0
text: >
  Every implementation MUST know the three named collations: `exact`,
  which compares and orders strings by Unicode code point, the default;
  `case-insensitive`, which compares and orders the strings after NFC
  normalization and Unicode full case folding (CaseFolding.txt, statuses
  C and F), without trimming and without removing accents;
  `case-accent-insensitive`, which is `case-insensitive` followed by the
  removal of every nonspacing mark (general category `Mn`) of the NFD
  form. Under the last two, strings compare and order by the code points
  of the transformed strings, and the literal characters of a `like`
  pattern are transformed the same way (`%` and `_` then match the
  transformed string).
```

```yaml rule
code: COLLATION_NATIVE
requirement: MAY
since: 0.2.0
text: >
  A provider MAY offer other collations, native to its data source, under
  names of its own that MUST NOT be one of the three named collations
  (for example `notion`, `mysql:utf8mb4_0900_ai_ci`,
  `postgres:und-x-icu` or `mongodb:pt/2`). The provider MUST document
  exactly what each native collation does: which strings it equates,
  how it orders them and what it does with `like`.
```

```yaml rule
code: COLLATION_RESOLVE
requirement: MUST
since: 0.2.0
text: >
  A condition that compares strings MUST be evaluated under the
  collation it names; when it names none, under the collation declared
  for its field by the protocol that uses UnQuery (the `collation`
  keyword of the CRUD Schema extension); when none is declared, under
  `exact`. A condition on a path inside an `@elemMatch` operand takes
  only the collation it names, else `exact`.
```

```yaml rule
code: COLLATION_OPERATORS
requirement: MUST
since: 0.2.0
text: >
  A collation applies to `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`,
  `lte` and `like`, and changes nothing when the values compared are not
  strings (a number, `null`, a date). A collation named on any other
  operator (`exists`, `@all`, `@size`, `@elemMatch`, `@regex`, the
  geospatial operators) MUST make the filter fail, and so MUST an empty
  collation name.
```

```yaml rule
code: COLLATION_UNSUPPORTED_FAIL
requirement: MUST
since: 0.2.0
text: >
  An implementation MUST honour the resolved collation of a condition
  exactly, or fail the filter: a provider whose data source cannot
  compare strings as a named collation defines MUST fail on a condition
  under it, as it MUST on a native collation it does not offer
  (`PROVIDER_EXACT_OR_FAIL`); the failure is reported as unsupported.
```

:::tip[Example: the default is exact]
`{ "name": "ana" }` matches the document `{ "name": "ana" }` and not `{ "name": "Ana" }`, `{ "name": "aná" }` or `{ "name": "ana " }`: without a collation named or declared, strings must be the same code points. `{ "name": { "@gt": "Z" } }` does not match `{ "name": "ana" }`, because every lowercase letter comes after `Z` in code point order.
:::

:::tip[Example: a collation on one condition]
The three syntaxes name a collation on a condition (sections 2, 3 and 4):

| Syntax | Filter |
|---|---|
| JSON | `{ "name": { "@eq": "ana", "@collate": "case-insensitive" } }` |
| SQL | `name COLLATE 'case-insensitive' = 'ana'` |
| Query string | `?name=~ana` (the `~` shortcut) or `?name={"@eq":"ana","@collate":"case-insensitive"}` |

Each matches `{ "name": "Ana" }`, `{ "name": "ANA" }` and `{ "name": "ana" }`, and not `{ "name": "aná" }` or `{ "name": "ana " }` (accents and spaces stay). With `case-accent-insensitive` instead, `{ "name": "aná" }` and `{ "name": "ÁNÀ" }` match too, while `{ "name": "øla" }` never matches `ola`: `ø` is a letter of its own, not `o` with a mark. `{ "name": { "@like": "stra%", "@collate": "case-insensitive" } }` matches `"STRASSE"` and `"Straße"` (`ß` folds to `ss`), and the pattern `stra_e` does not match `"Straße"` under that collation, because `_` matches one character of the folded string `strasse`.
:::

:::tip[Example: a collation declared for the field]
A protocol can declare the collation of a field, so that every condition on it compares that way without naming anything. In the CRUD API, the Schema extension declares it with the `collation` keyword, for a whole Collection or for one text Field (CRUD Schema section 1.4). With `"collation": "case-insensitive"` declared on `name`, `?name=ana` matches `Ana` and `ANA`; the same request on a Collection without a declared collation matches only `ana`. A condition that names a collation wins over the declared one: `?name={"@eq":"ana","@collate":"exact"}` matches only `ana`, whatever the schema says.
:::

:::tip[Example: a native collation]
A Notion data source compares text its own way, which is neither `exact` nor one of the other named collations: it ignores case and trailing spaces. A Notion provider offers that comparison as the native collation `notion` and declares it on every text Field it derives (CRUD Schema `SCHEMA_DERIVE`), so a Client reading the schema learns that `?name=ana` on that Field matches `Ana` and `ana ` too. The same `?name=ana` on a PostgreSQL text column without a declared collation matches `ana` only. On the Notion Field, `?name=~ana` fails as unsupported (`COLLATION_UNSUPPORTED_FAIL`): the provider has no way to compare with Unicode case folding and must not approximate it with Notion's comparison, and `?name={"@eq":"ana","@collate":"exact"}` fails for the same reason. A Client that needs a portable comparison asks for a named collation and accepts the refusal of data sources that cannot give it; one that wants whatever the data source does names nothing.
:::

:::note[For providers]
What each data source can honour exactly:

- **MongoDB**: the query `collation` option, applied to the whole query. A provider puts the one collation of the filter's text conditions there (`{ locale: "simple" }` for `exact`), and fails when two text conditions of one filter resolve to different collations. MongoDB's collations are ICU collations by strength; none of them is Unicode case folding (at strength 2, `ａ` equals `a`, which case folding keeps apart), so the named `case-insensitive` and `case-accent-insensitive` are refused, and only `exact` and the native `mongodb:<locale>[/<strength>]` collations are offered.
- **PostgreSQL**: a collation per comparison. `exact` is `COLLATE "C"`; `case-insensitive` is `casefold(normalize(x, NFC) COLLATE "und-x-icu")` on both sides, compared under `"C"` (PostgreSQL 18, ICU); `case-accent-insensitive` adds `normalize(..., NFD)`, the removal of the `Mn` ranges with `regexp_replace`, and `normalize(..., NFC)`; a native `postgres:<name>` collation is `COLLATE "<name>"` on the stored text, with the equality, order and `LIKE` of that collation.
- **Notion**: only the native `notion` collation (see the note under `PROVIDER_EXACT_OR_FAIL`).
:::

:::note[Rationale]
Case folding, not lowercasing, is the Unicode definition of caseless matching (Unicode Standard, section 3.13), and it is what `casefold` of PostgreSQL 18 and ICU implement, so the two named collations have one exact definition that an in-memory evaluator and a database can both meet. Ordering by the code points of the transformed strings keeps the order of `exact` for strings the collation does not equate, so sorting and range filters agree (CRUD Base `SORTING_SAME_TYPE`). Language-specific orders (`é` next to `e`, `ch` as one letter) vary with the data source and its version; they are native collations, named and documented by each provider.
:::

## 1.4 Core operators

```yaml rule
code: OPS_CORE
requirement: MUST
text: >
  Every implementation MUST support the core operators: `eq`, `ne`, `gt`,
  `gte`, `lt`, `lte`, `in`, `nin`, `exists` and `like`, and the logical
  combinations `and`, `or`, `not` and `nor`.
```

| Operator | JSON syntax (section 2) | Matches when the field value |
|---|---|---|
| `eq` | `@eq` | equals the operand |
| `ne` | `@ne` | does not equal the operand |
| `gt`, `gte`, `lt`, `lte` | `@gt`, `@gte`, `@lt`, `@lte` | is greater than, greater than or equal to, less than, less than or equal to the operand |
| `in` | `@in` | equals one of the values in the operand list; `in [a, b]` is equivalent to `eq a` or `eq b`, so a `null` in the list also matches missing fields (`NULL_EQ`) |
| `nin` | `@nin` | equals none of the values in the operand list; the exact complement of `in` |
| `exists` | `@exists` | exists (operand `true`) or does not exist (operand `false`) |
| `like` | `@like` | is a string matching the operand pattern, where `%` matches any sequence of characters and `_` matches exactly one character; compared under the collation of the condition (section 1.3.2), so case-sensitive under `exact` |

```yaml rule
code: LIKE_ESCAPE
requirement: MUST
text: >
  In a `like` pattern, `\` followed by `%`, `_` or `\` MUST match that
  character literally. A `\` followed by any other character, or at the
  end of the pattern, MUST make the filter fail.
```

:::tip[Example]
`50\%` matches the string `50%` only. In the JSON syntax, the backslash must also be escaped as JSON requires: `{ "discount": { "@like": "50\\%" } }`. In the SQL syntax: `discount LIKE '50\%'`.
:::

## 1.5 Optional operator sets

```yaml rule
code: OPS_SETS
requirement: MAY
text: >
  An implementation MAY support any optional operator set, in whole.
  Partial support of a set is not compliant with that set.
```

| Set | Operators |
|---|---|
| Array | `@all` (the field is an array that contains every value in the operand list), `@size` (the field is an array with exactly the operand number of elements; each nested array counts as one element), `@elemMatch` (at least one element of the array field matches the operand, section 1.5.2) |
| Regex | `@regex` (the string field matches a regular expression, given as a string or as an ECSON `$regexp` value, section 1.5.3) |
| Geospatial | `@geoWithin`, `@geoIntersects`, `@near`, with [GeoJSON](https://www.rfc-editor.org/rfc/rfc7946) operands (section 1.5.1) |

```yaml rule
code: OPS_UNSUPPORTED_FAIL
requirement: MUST
text: >
  An implementation MUST fail when a filter uses an operator it does not
  support, and MUST NOT ignore the condition.
```

:::note[Rationale]
Some MongoDB query operators, such as `$expr`, `$mod` and `$type` with BSON type names, cannot be implemented in general by providers such as PostgreSQL, MySQL, Notion or Airtable. The core set is what every data source can evaluate; the rest are optional sets. Ignoring an unsupported condition would silently return or modify more documents than requested, so it must fail.
:::

### 1.5.1 Geospatial set

```yaml rule
code: GEO_GEOJSON
requirement: MUST
text: >
  Operands of the geospatial set MUST be GeoJSON geometry objects
  ([RFC 7946](https://www.rfc-editor.org/rfc/rfc7946)), with positions in
  WGS 84 as longitude, then latitude. Distances MUST be in meters.
```

```yaml rule
code: GEO_GEOJSON_MEMBERS
requirement: MUST
text: >
  Implementations MUST accept the `bbox` member and foreign members of
  GeoJSON objects and ignore them (RFC 7946,
  [section 5](https://www.rfc-editor.org/rfc/rfc7946#section-5) and
  [section 6.1](https://www.rfc-editor.org/rfc/rfc7946#section-6.1)).
```

```yaml rule
code: GEO_GEOJSON_EMPTY
requirement: MUST
text: >
  A geometry whose `coordinates` is an empty array, or a
  `GeometryCollection` without geometries, MUST make the filter fail. A
  line with fewer than two positions or a ring with fewer than four is
  invalid GeoJSON (`GEO_GEOJSON`).
```

:::note
`GEO_GEOJSON_EMPTY` is stricter than RFC 7946, which allows empty coordinates and empty `GeometryCollection` objects ([sections 3.1](https://www.rfc-editor.org/rfc/rfc7946#section-3.1) and [3.1.8](https://www.rfc-editor.org/rfc/rfc7946#section-3.1.8)): an empty geometry has no point to compare, so a condition on it would have no clear result.
:::

```yaml rule
code: GEO_FIELD
requirement: MUST
text: >
  A geospatial condition MUST match only documents whose field holds a
  GeoJSON geometry object. Missing fields, `null` and other values MUST
  NOT match.
```

| Operator | Operand | Matches when |
|---|---|---|
| `@geoWithin` | a `Polygon` or `MultiPolygon` | the geometry of the field lies entirely inside the operand |
| `@geoIntersects` | any geometry | the geometry of the field and the operand have at least one point in common |
| `@near` | `{ "point": <Point>, "maxDistance": <meters>, "minDistance": <meters> }`, with `maxDistance` required and `minDistance` optional (default `0`) | the distance between the geometry of the field and `point` is at least `minDistance` and at most `maxDistance` |

```yaml rule
code: GEO_OPERATORS
requirement: MUST
text: >
  The geospatial operators MUST match as specified in the table above.
```

```yaml rule
code: GEO_NEAR_NO_SORT
requirement: MUST NOT
text: >
  `@near` MUST NOT change the order of the results: like every
  condition, it only decides whether a document matches.
```

```yaml rule
code: GEO_DISTANCE
requirement: MUST
text: >
  Distances MUST be measured on the surface of the Earth, on a sphere or
  on the WGS 84 spheroid.
```

:::tip[Example]
`{ "location": { "@near": { "point": { "type": "Point", "coordinates": [-46.6333, -23.5505] }, "maxDistance": 2000 } } }` matches documents whose `location` is at most 2 km from the center of São Paulo.
:::

:::note
Data sources compute edges of polygons differently: GeoJSON defines a line between two positions as a straight Cartesian line ([RFC 7946, section 3.1.1](https://www.rfc-editor.org/rfc/rfc7946#section-3.1.1)), MongoDB uses spherical geometry and PostGIS `geography` uses geodesic lines. Results may differ for geometries near the edges of large polygons. Sorting by distance is out of the scope of this version.
:::

### 1.5.2 Array set

```yaml rule
code: ARRAY_SET_ARRAYS_ONLY
requirement: MUST
text: >
  `@all`, `@size` and `@elemMatch` MUST NOT match a field that is missing,
  `null` or not an array.
```

```yaml rule
code: ELEM_MATCH
requirement: MUST
text: >
  A field with `@elemMatch` MUST match when it holds an array with at least
  one element that matches the whole operand. When every key of the
  operand starts with `@`, the operand is a set of conditions applied to
  the element itself; otherwise the operand is a filter applied with the
  element as the document. `ARRAY_SET_ARRAYS_ONLY` covers fields that are
  not arrays.
```

```yaml rule
code: ELEM_MATCH_FORMS
requirement: MUST
text: >
  In the form with only `@` keys, the operand is an operator object, as
  under a field path (`JSON_OPERATOR_OBJECT`): `@not` takes an operator
  object, and `@and`, `@or` and `@nor` MUST make the filter fail.
```

```yaml rule
code: ELEM_MATCH_EMPTY
requirement: MUST
text: >
  The operand `{}` belongs to the form with only `@` keys and MUST match
  every array with at least one element.
```

```yaml rule
code: ELEM_MATCH_NON_OBJECT
requirement: MUST
text: >
  In the filter form, an element that is not a plain object MUST be
  treated as an object with no fields.
```

```yaml rule
code: ELEM_MATCH_OPERAND
requirement: MUST
text: >
  An operand of `@elemMatch` that is not an object MUST make the filter
  fail.
```

:::tip[Example]
`{ "items": { "@elemMatch": { "price": { "@gt": 10, "@lt": 20 } } } }` matches `{ "items": [{ "price": 5 }, { "price": 15 }] }`, but not `{ "items": [{ "price": 5 }, { "price": 25 }] }`, because no single element has a price between 10 and 20. `{ "scores": { "@elemMatch": { "@gte": 80, "@lt": 85 } } }` matches `{ "scores": [82, 90] }`.
:::

:::note
The form depends only on the keys of the operand. `{ "@or": [...] }` has only `@` keys, so it is an operator object and fails; `{ "@or": [...], "x": 1 }` has a field key, so it is a filter (`JSON_FILTER`) and is valid. `@or` combines conditions on the fields of an element only in the filter form.
:::

:::note
`@elemMatch` follows the [MongoDB `$elemMatch` operator](https://www.mongodb.com/docs/manual/reference/operator/query/elemMatch/). Like the other operators of the Array set, it has no form in the SQL syntax.
:::

### 1.5.3 Regex set

```yaml rule
code: REGEX_DIALECT
requirement: MUST
text: >
  An implementation that evaluates filters itself MUST interpret `@regex`
  patterns as ECMAScript regular expressions. A provider MUST apply the
  dialect of the regular expressions of its data source.
```

```yaml rule
code: REGEX_PROVIDER_PASSTHROUGH
requirement: MUST
text: >
  A provider MUST pass the pattern to the regular expression engine of its
  data source unchanged, as a bound value.
```

```yaml rule
code: REGEX_UNSUPPORTED_FAIL
requirement: MUST
text: >
  A provider MUST fail when its data source has no regular expressions, or
  cannot express a flag of the pattern that changes whether a string
  matches.
```

```yaml rule
code: REGEX_FLAGS
requirement: MUST
text: >
  The flags `d` and `g` do not change whether a string matches and MUST be
  ignored: each string is matched from its start, as with `lastIndex` 0.
  The flag `y` MUST make the match start at the beginning of the string.
```

:::tip[Example]
`/a/y` does not match `"ba"`, while `/a/` and `/a/g` do. A provider whose data source cannot anchor a pattern through an option fails on `y` (`REGEX_UNSUPPORTED_FAIL`).
:::

:::caution[Dialects differ]
MongoDB uses [PCRE2](https://www.mongodb.com/docs/manual/reference/operator/query/regex/) (PCRE before version 6.1), PostgreSQL uses [POSIX regular expressions](https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP) and Notion has none. Simple patterns (literal ASCII text, `^`, `$`, `.`, `*`, `+`, `?` and bracket expressions such as `[a-z0-9]`) behave the same in strings without line breaks; patterns with other features, and any pattern on strings with line breaks, may match differently in each data source. For example, `$` in PCRE2 also matches before a final line feed, and `.` in PostgreSQL matches a line feed by default, while neither does in ECMAScript.
:::
