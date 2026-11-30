---
spec: unquery
section: "5"
title: Security
reviewed: 2026-11-30
---

# 5. Security

Filters come from clients and must be treated as untrusted input.

## 5.1 Translation to data sources

```yaml rule
code: SEC_BOUND_PARAMETERS
requirement: MUST
text: >
  When translating a filter to a query language, a provider MUST pass
  operands as bound parameters (or the equivalent mechanism of the data
  source) and MUST NOT concatenate operands into query text.
```

```yaml rule
code: SEC_QUOTE_FIELDS
requirement: MUST
text: >
  A provider MUST validate field paths with `PATH_DOT_NOTATION` and quote
  them as identifiers of the target query language.
```

:::tip[Example]
`eq(status, "paid")` becomes `WHERE "status" = $1` with `$1 = 'paid'` in PostgreSQL, never `WHERE status = 'paid'` built as text.
:::

## 5.2 Resource limits

```yaml rule
code: SEC_LIMITS
requirement: MAY
text: >
  An implementation MAY limit the nesting depth of filters, the number of
  conditions, the size of `@in` and `@nin` lists and the complexity of
  regular expressions, measured for example by the length of the pattern
  or by nested quantifiers.
```

```yaml rule
code: SEC_LIMITS_FAIL
requirement: MUST
text: >
  When a limit is exceeded, the implementation MUST fail and MUST NOT
  truncate or simplify the filter.
```

:::note[Rationale]
Regular expressions with nested quantifiers can take exponential time to evaluate (ReDoS), and very large or deep filters can exhaust a data source. Truncating a filter would silently return documents that the client did not ask for.
:::

## 5.3 Access to fields

```yaml rule
code: SEC_HIDDEN_FIELDS
requirement: SHOULD
text: >
  A server SHOULD reject conditions on fields that the client is not
  allowed to read.
```

:::note[Rationale]
Filtering reveals information even when a field is not returned: by counting the results of `salary > 10000`, `salary > 20000` and so on, a client can infer a hidden salary. Filters narrow results; they do not replace the access control of the server, which applies its own restrictions independently.
:::
