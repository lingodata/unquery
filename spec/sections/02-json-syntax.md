---
spec: unquery
section: "2"
title: JSON syntax
reviewed: 2026-11-30
---

# 2. JSON syntax

The JSON syntax writes a filter as a JSON object. Its structure is inspired by MongoDB query documents, with one difference: operators start with `@` instead of `$`, because in the LingoData family `$` marks ECSON typed values.

## 2.1 Structure

```yaml rule
code: JSON_FILTER
requirement: MUST
text: >
  A JSON filter MUST be a JSON object in which every key is either a field
  path (a condition on that field) or a logical operator: `@and`, `@or`
  and `@nor`, whose values are arrays of JSON filters, or `@not`, whose
  value is a JSON filter. Several keys in the same object are combined
  with `and`.
```

```yaml rule
code: JSON_EMPTY_LISTS
requirement: MUST
text: >
  `@and`, `@or`, `@nor`, `@in`, `@nin` and `@all` with an empty array MUST
  make the filter fail.
```

```yaml rule
code: JSON_EMPTY_FILTER
requirement: MUST
text: >
  The empty filter `{}` MUST match every document.
```

:::note[Rationale]
An empty list is almost always a bug in the code that built the filter. Failing makes it visible instead of silently matching every document or none.
:::

```yaml rule
code: JSON_OPERATOR_OBJECT
requirement: MUST
text: >
  Under a field path, a JSON object whose keys all start with `@` MUST be
  interpreted as an operator object: each key is an operator applied to
  the field, and several operators are combined with `and`. `@not` under
  a field path takes an operator object and negates it. An object mixing
  keys that start with `@` and keys that do not MUST be rejected.
```

```yaml rule
code: JSON_COLLATE
requirement: MUST
since: 0.2.0
text: >
  In an operator object, the key `@collate` MUST be interpreted as the
  collation (section 1.3.2) of every operator of that object, including
  those inside its `@not`, unless the inner operator object has its own
  `@collate`. Its value MUST be a non-empty string; an operator object
  with `@collate` and no operator, or an `@collate` with another value,
  MUST make the filter fail.
```

:::tip[Example]
`{ "name": { "@eq": "ana", "@collate": "case-insensitive" } }` compares without regard to case; `{ "name": { "@gte": "a", "@lt": "m", "@collate": "case-accent-insensitive" } }` puts the collation on both range conditions. `@collate` is not an operator: `{ "name": { "@collate": "exact" } }` fails. An `@collate` beside `@exists`, `@size`, `@elemMatch` or `@regex` fails too (`COLLATION_OPERATORS`); inside an `@elemMatch` operand, the conditions on the element may name one, as any condition.
:::

```yaml rule
code: JSON_IMPLICIT_EQ
requirement: MUST
text: >
  Under a field path, any other value MUST be interpreted as the operand
  of `eq`.
```

```yaml rule
code: JSON_OPERANDS_ECSON
requirement: MUST
text: >
  Operands MUST be decoded as ECSON values, so that typed values such as
  `{ "$date": "..." }` are compared as their types and escaped keys are
  restored.
```

```yaml rule
code: JSON_OPERANDS_IN_MODEL
requirement: MUST
text: >
  An operand that is a value outside the ECSON model (ECSON section 5.5),
  such as a function, MUST make the filter fail, whether the filter is
  evaluated, translated or converted to another representation. It MUST
  NOT be replaced by `null` or omitted.
```

:::note[Rationale]
Replacing such an operand with `null` would change the filter silently: `@eq null` matches missing fields, so the filter would return or modify more documents than requested. This differs from ECSON, which serializes values outside its model as `JSON.stringify` does (`OUT_OF_MODEL_JSON`): an UnQuery implementation that uses an ECSON library checks operands before serializing them, and does not use that fallback.
:::

:::tip[Example]
```json
{
  "status": { "@in": ["paid", "shipped"] },
  "total": { "@gte": 100, "@lt": 1000 },
  "createdAt": { "@gte": { "$date": "2024-01-01T00:00:00.000Z" } },
  "address.city": "Recife",
  "@or": [
    { "coupon": { "@exists": true } },
    { "customer.vip": true }
  ]
}
```
This filter matches paid or shipped orders, with a total from 100 to less than 1000, created since 2024, delivered in Recife, and either with a coupon or from a VIP customer.
:::

:::tip[Example: field names with spaces and dots]
`{ "Customer name": "Ana", "\"Total.value\"": { "@gt": 10 } }`: the first key is a plain name with a space; the second is a quoted name, so its dot is part of the name.
:::

:::tip[Example: comparing with an object]
`{ "shipping": { "carrier": "acme" } }` compares the whole `shipping` field with the object `{ "carrier": "acme" }`. To compare with an object whose keys start with `@`, use an explicit operator: `{ "shipping": { "@eq": { "@id": 1 } } }`.
:::

:::note[Rationale]
MongoDB uses `$` for operator names. In the LingoData family, `$` already marks ECSON typed values (and ECSON must keep `$` to stay identical to MongoDB Extended JSON in its BSON type set). With `@` for operators, a reader can tell at a glance what is an operation and what is a type: in `{ "@gte": { "$date": "..." } }`, `@gte` is the operator and `$date` is the type of the operand. `@` plays the same role of reserved keyword in JSON-LD (`@id`, `@type`). MongoDB queries need `$` replaced by `@` to be reused as UnQuery filters.
:::
