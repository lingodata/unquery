---
spec: unquery
section: "6"
title: Conformance and media types
reviewed: 2026-11-30
---

# 6. Conformance and media types

## 6.1 Conformance

| Level | Requirements |
|---|---|
| **Core** | All rules in sections 1 to 5, the JSON and SQL syntaxes, the query string mapping and the core operators |
| **Operator set** | Core, plus every operator of one optional set (section 1.5), for example "Core + Array" |

```yaml rule
code: CONFORMANCE_DECLARE
requirement: MUST
text: >
  An implementation MUST state that it meets the core level and which
  optional operator sets it supports.
```

## 6.2 Media types

Protocols that negotiate the search query format, such as the CRUD API, identify UnQuery filters with these media types.

```yaml rule
code: MEDIA_TYPES
requirement: SHOULD
text: >
  UnQuery filters exchanged over protocols that carry media types SHOULD
  be labeled `application/vnd.unquery+json` when written in the JSON
  syntax and `text/vnd.unquery.sql` when written in the SQL syntax.
```

:::note
The `+json` suffix ([RFC 6839](https://www.rfc-editor.org/rfc/rfc6839)) tells generic clients that the content is JSON. The vendor tree (`vnd.`) does not require standardization.
:::

## 6.3 Versioning

```yaml rule
code: SPEC_SEMVER
requirement: MUST
text: >
  This specification MUST be versioned independently of the other
  specifications of the LingoData family, following
  [Semantic Versioning 2.0.0](https://semver.org/).
```

:::note
While this specification is in a `0.x` version, any release may contain incompatible changes, as allowed by Semantic Versioning. Version `1.0.0` is reserved for when the reference implementation and the conformance test suite validate the specification.
:::
