---
spec: unquery
section: "3"
title: SQL syntax
reviewed: 2026-11-30
---

# 3. SQL syntax

The SQL syntax lets filters be written as SQL `WHERE` predicates, which are compact and readable in URLs. It is a restricted grammar, not SQL: implementations parse it into the filter model (section 1) and never send it to a database.

```yaml rule
code: SQL_PARSE
requirement: MUST
text: >
  An implementation MUST parse SQL syntax with the grammar in this
  section and translate it into the filter model.
```

```yaml rule
code: SQL_NO_PASSTHROUGH
requirement: MUST NOT
text: >
  An implementation MUST NOT pass SQL syntax text, in whole or in part,
  to a data source.
```

```yaml rule
code: SQL_REJECT
requirement: MUST
text: >
  An implementation MUST fail on any input that does not match the
  grammar, including subqueries, function calls, comments and statements
  other than predicates.
```

## 3.1 Grammar

The grammar uses ABNF ([RFC 5234](https://www.rfc-editor.org/rfc/rfc5234)). Keywords are case-insensitive. Optional whitespace (`ws`: one or more spaces, tabs, carriage returns and line feeds) is allowed between tokens; the grammar shows `ws` only where it is required. Inside strings, `''` represents one `'`.

```yaml rule
code: SQL_KEYWORD_BOUNDARY
requirement: MUST NOT
text: >
  A keyword MUST NOT be immediately preceded or followed by a letter, a
  digit, `_` or `-`: `a=1ORb=2` is invalid, while `a='x'OR b=2` is valid.
```

```yaml rule
code: SQL_QUOTED_NAMES
requirement: MUST
text: >
  Field paths follow `PATH_DOT_NOTATION` (section 1.2), except that a
  field name (the `name` of a segment, not counting its indexes) that
  contains characters other than letters, digits, `_` and `-`, or that is
  equal to a keyword (such as `AND` or `IN`), MUST be quoted:
  `"Customer name" = 'Ana'`, `items[0].price > 10`.
```

```abnf
filter       = or-expr
or-expr      = and-expr *( "OR" and-expr )
and-expr     = not-expr *( "AND" not-expr )
not-expr     = "NOT" not-expr / primary
primary      = "(" filter ")" / predicate
predicate    = field [ "COLLATE" string ] tail
tail         = comp-op literal
             / [ "NOT" ] "IN" "(" literal *( "," literal ) ")"
             / [ "NOT" ] "BETWEEN" literal "AND" literal
             / [ "NOT" ] "LIKE" string
             / "IS" [ "NOT" ] "NULL"
comp-op      = "=" / "!=" / "<>" / ">=" / ">" / "<=" / "<"
field        = sql-segment *( "." sql-segment )
sql-segment  = ( 1*( ALPHA / DIGIT / "_" / "-" ) / quoted ) *index   ; quoted, index: section 1.2
literal      = string / number / "TRUE" / "FALSE" / "NULL"
             / "TIMESTAMP" ws string / "DATE" ws string
string       = "'" *( %x20-26 / %x28-7E / "''" / non-ascii ) "'"
number       = [ "-" ] 1*DIGIT [ "." 1*DIGIT ] [ ( "e" / "E" ) [ "+" / "-" ] 1*DIGIT ]
non-ascii    = %x80-D7FF / %xE000-10FFFF   ; Unicode scalar values, encoded as UTF-8
ws           = 1*( WSP / CR / LF )
```

```yaml rule
code: SQL_COLLATE
requirement: MUST
since: 0.2.0
text: >
  `COLLATE` followed by a string, between the field and its tail, MUST
  name the collation (section 1.3.2) of every condition the tail gives
  (both conditions of `BETWEEN`); the string MUST NOT be empty. `COLLATE`
  is a keyword: as a field name it MUST be quoted.
```

:::tip[Example]
`name COLLATE 'case-insensitive' = 'ana'`, `name COLLATE 'case-accent-insensitive' LIKE 'ana%'`, `city COLLATE 'notion' IN ('Recife', 'Olinda')`. The collation name is a string literal in single quotes, like every literal of this syntax, not a quoted identifier as in SQL databases: `name COLLATE "C" = 'x'` is invalid.
:::

## 3.2 Mapping to the filter model

| SQL syntax | Filter model |
|---|---|
| `f = v`, `f != v`, `f <> v` | `eq`, `ne` |
| `f > v`, `f >= v`, `f < v`, `f <= v` | `gt`, `gte`, `lt`, `lte` |
| `f IN (a, b)`, `f NOT IN (a, b)` | `in`, `nin` |
| `f BETWEEN a AND b` | `and` of `gte a` and `lte b` |
| `f NOT BETWEEN a AND b` | `not` of the above |
| `f LIKE p`, `f NOT LIKE p` | `like`, `not` of `like` |
| `f IS NULL`, `f IS NOT NULL` | `eq null`, `ne null` |
| `f COLLATE 'c' <tail>` | the conditions of the tail, each with the collation `c` |
| `f = NULL`, `f != NULL`, `f <> NULL` | `eq null`, `ne null` |
| `f > NULL` and other ranges with `NULL` | invalid (`ORDER_TYPES`) |
| `AND`, `OR`, `NOT` | `and`, `or`, `not` |

## 3.3 Typed literals

```yaml rule
code: SQL_TYPED_LITERALS
requirement: MUST
text: >
  `TIMESTAMP '<value>'` MUST be interpreted as an ECSON `$date` whose
  string form is `<value>` (RFC 3339), and `DATE '<value>'` as an ECSON
  `$plaindate` whose string form is `<value>`.
```

```yaml rule
code: SQL_TYPED_LITERAL_INVALID
requirement: MUST
text: >
  A typed literal whose value does not satisfy the ECSON type definition
  (ECSON `TYPEDEF_VALIDATE`, with `TYPE_DATE_READ_STRICT` for `$date`)
  MUST make the filter fail.
```

:::tip[Example]
`createdAt >= TIMESTAMP '2024-01-15T00:00:00.000Z'` compares dates; `createdAt >= '2024-01-15'` compares strings and, under `NO_COERCION`, does not match date values.
:::

:::tip[Example]
`status IN ('paid', 'shipped') AND total >= 100` is the filter `and( in(status, ["paid", "shipped"]), gte(total, 100) )`.
:::

:::note[Rationale]
Passing SQL expressions "as-is" to a database and protecting it against SQL injection cannot both hold, and operators such as `EXISTS`, `ANY`, `ALL` and `SOME` need subqueries. A closed grammar keeps the convenience of SQL predicates in URLs and removes injection by design, because no input text reaches a database.
:::
