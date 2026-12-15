---
spec: unquery
section: "4"
title: Query string mapping
reviewed: 2026-11-30
---

# 4. Query string mapping

In a URL query string, keys starting with `@` are control parameters, and every other key is a condition on one field: the key is the field path and the value is the condition.

## 4.1 Decoding

```yaml rule
code: QS_DECODE
requirement: MUST
text: >
  Keys and values MUST be interpreted after decoding the query string with
  the `application/x-www-form-urlencoded` parser of the
  [WHATWG URL Standard](https://url.spec.whatwg.org/#application/x-www-form-urlencoded),
  so that `%40sort` and `@sort` are the same key and `+` is a space.
```

## 4.2 Keys

```yaml rule
code: QS_CONTROL_PREFIX
requirement: MUST
text: >
  A key starting with `@` MUST be interpreted as a control parameter, never
  as a field condition. Control parameters are defined by this
  specification (`@q`) or by the specification of the protocol that uses
  UnQuery.
```

```yaml rule
code: QS_CONTROL_UNKNOWN
requirement: MUST
text: >
  A key starting with `@` that is not a defined control parameter MUST NOT
  be interpreted as a condition. An implementation MUST report it as an
  error, unless the protocol specification that uses UnQuery defines
  another handling, such as reporting it as a warning.
```

```yaml rule
code: QS_KEY_PATH
requirement: MUST
text: >
  Any other key MUST be a field path as defined in `PATH_DOT_NOTATION`, and
  an implementation MUST fail on keys that are not, except for keys in its
  ignore list (`QS_IGNORE_LIST`).
```

```yaml rule
code: QS_IGNORE_LIST
requirement: MAY
text: >
  An implementation MAY exclude keys from filtering, either because it is
  configured with a list of keys to ignore (such as `utm_source`) or
  because the protocol specification that uses UnQuery assigns them
  another meaning (such as the parameters of a saved query). Excluded keys
  are neither conditions nor errors.
```

:::note[Rationale]
Field paths never start with `@` (`PATH_DOT_NOTATION`), so control parameters cannot collide with fields, without any list of reserved names. The same convention is used by the JSON syntax, where `@` marks operators, and across the LingoData family, where `@` marks operations and control and `$` marks types. OData follows the same pattern with `$` (`$filter`, `$orderby`). Reporting unknown `@` keys turns typos such as `@srot` into errors (or warnings, when the protocol prefers) instead of silently ignored parameters.
:::

:::tip[Example]
```
/orders?status=paid&total=>100&@sort=-createdAt&@limit=20
```
`status` and `total` are conditions; `@sort` and `@limit` are control parameters defined by the protocol (for example, the CRUD API HTTP protocol).
:::

## 4.3 Values

Values are interpreted by trying each syntax in order, so that common cases need no extra characters.

```yaml rule
code: QS_VALUE_ORDER
requirement: MUST
text: >
  A query string value MUST be interpreted as the first of the following
  that parses successfully: (1) a JSON text (RFC 8259); (2) a SQL syntax
  predicate tail, that is, the `tail` rule of section 3.1 with the key as
  the field, optionally preceded by the `COLLATE` clause of a predicate
  (`SQL_COLLATE`); (3) otherwise, a string literal. Forms (1) and (3) are
  conditions with the `eq` operator, unless the JSON text is an operator
  object (section 2).
```

```yaml rule
code: QS_COLLATE_SHORTCUT
requirement: MUST
since: 0.2.0
text: >
  A value starting with `~` MUST be interpreted as the rest of the value
  (by `QS_VALUE_ORDER`) with the collation `case-insensitive` on every
  condition it gives. When the rest of the value already names a
  collation, or gives a condition that takes none (`COLLATION_OPERATORS`),
  the filter MUST fail. A string literal that starts with `~` is written
  as a quoted JSON string.
```

:::tip[Example]
`?name=~ana` is `eq(name, "ana")` under `case-insensitive`, so it matches `Ana` and `ANA`; `?name=~LIKE 'a%'` and `?name=~IN ('ana', 'bia')` put the collation on the tail's conditions; `?name=~{"@ne":"ana"}` on the operator object's. `?name="~ana"` is the string `~ana`, compared exactly. The long forms, `?name={"@eq":"ana","@collate":"case-accent-insensitive"}` and `?name=COLLATE 'case-accent-insensitive' = 'ana'`, name any collation; `?name=~COLLATE 'exact' = 'ana'` fails, as does `?tags=~{"@size":2}`. On a data source that cannot compare with Unicode case folding, `?name=~ana` fails as unsupported (`COLLATION_UNSUPPORTED_FAIL`): the shortcut asks for that collation, never for "whatever the data source does".
:::

```yaml rule
code: QS_VALUE_COMMITTED
requirement: MUST
text: >
  Once a value parses as a JSON text, or as a SQL syntax predicate tail,
  any later error, such as a mixed operator object, an unknown operator,
  an invalid ECSON value or an invalid typed literal, MUST make the filter
  fail. The value MUST NOT fall back to the next form.
```

:::note[Rationale]
Falling back to a string literal would turn a mistyped condition into an equality with a text that matches nothing, or with something other than intended, without any error.
:::

| Query string | Condition |
|---|---|
| `?age=30` | `eq(age, 30)`, a number |
| `?active=true` | `eq(active, true)`, a boolean |
| `?name=Ana` | `eq(name, "Ana")`, a string |
| `?zip="01234"` | `eq(zip, "01234")`, a string (quoted JSON) |
| `?zip=01234` | `eq(zip, "01234")`, a string (not valid JSON, not SQL) |
| `?age=BETWEEN 18 AND 30` | `and(gte(age, 18), lte(age, 30))` |
| `?status=IN ('paid', 'shipped')` | `in(status, ["paid", "shipped"])` |
| `?total={"@gte":100}` | `gte(total, 100)`, an operator object (section 2) |
| `?deletedAt=null` | `eq(deletedAt, null)`: null or missing |
| `?address.city=Recife` | `eq(address.city, "Recife")` |
| `?Customer%20name=Ana` | `eq("Customer name", "Ana")` |
| `?%22Total.value%22=%3E10` | `gt("Total.value", 10)` |
| `?name=~ana` | `eq(name, "ana")` under `case-insensitive` (`QS_COLLATE_SHORTCUT`) |
| `?name=COLLATE 'notion' = 'ana'` | `eq(name, "ana")` under the native collation `notion` |

:::note[Percent-encoding]
`@` and `$` are allowed in query strings by RFC 3986, as are field names made of letters, digits, `_`, `-` and `.`. Characters such as spaces, `"`, `[`, `]`, `{` and `}` are not, so clients MUST percent-encode keys and values as required by [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986): `?total={"@gte":100}` is sent as `?total=%7B%22@gte%22:100%7D`, `?Customer name=Ana` as `?Customer%20name=Ana`, and `?"Total.value"=>10` as `?%22Total.value%22=%3E10`.
:::

:::caution[Typed values from strings]
Because JSON is tried first, `?zip=12345` is the number `12345`, while `?zip=01234` is the string `"01234"`. Under `NO_COERCION`, the number does not match a string stored as `"12345"`. Clients SHOULD quote values that must be strings and look like JSON scalars (numbers, `true`, `false`, `null`), start with `~` (`QS_COLLATE_SHORTCUT`) or parse as a SQL tail: `?zip="12345"`, `?name="null"`, `?nick="~ana"`.
:::

:::note[Rationale]
Writing `?age=30` for a number is easier than any explicit marker. The cost is the case above, which only affects strings that look like numbers, booleans or `null`, and has an explicit solution (quoting). Typos that stop a value from parsing as JSON or as a SQL predicate tail fall back to a string literal; the failure mode is a filter that matches fewer documents, never more. Once a value parses, any later error fails the filter (`QS_VALUE_COMMITTED`).
:::

## 4.4 Combining conditions

```yaml rule
code: QS_COMBINE_AND
requirement: MUST
text: >
  All conditions in a query string, including repeated keys and the
  filter in `@q`, MUST be combined with `and`.
```

:::tip[Example]
`?age=>18&age=<30` is `and(gt(age, 18), lt(age, 30))`. Alternatives are written with `@in`, `IN` or `@or`, never with repeated keys.
:::

:::note
An empty value is a string literal: `?nickname=` is `eq(nickname, "")`.
:::

## 4.5 Control parameter `@q`

`@q` carries a complete filter, for conditions that per-key parameters cannot express, such as `or` across fields, or fields whose names would need escaping.

```yaml rule
code: QS_Q_FILTER
requirement: MUST
text: >
  The value of `@q` MUST be interpreted as the first of the following that
  parses successfully: (1) a JSON filter (section 2); (2) a SQL syntax
  filter (the `filter` rule of section 3.1). An implementation MUST fail
  if neither parses.
```

:::tip[Example]
```
/orders?@q=status = 'paid' OR total > 100&createdAt=>= TIMESTAMP '2024-01-01T00:00:00.000Z'
/orders?@q={"@or":[{"status":"paid"},{"total":{"@gt":100}}]}
```
Both filters are combined with the other conditions with `and`.
:::

:::note[Rationale]
If `@q` took precedence over the other keys, they would be silently ignored and responses could include more documents than requested. Combining with `and` makes `@q` composable. Unlike per-key values, `@q` has no string-literal fallback, because a bare string is not a complete filter.
:::
