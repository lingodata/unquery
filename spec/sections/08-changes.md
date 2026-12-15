---
spec: unquery
section: "8"
title: Changes
---

# 8. Changes

This section is informative. It lists, by rule code, what each version changed from the previous one. Rules added in a version carry `since` with that version.

## 8.1 Version 0.2.0

Changes from 0.1.1. Text collations (section 1.3.2).

**Added**

- `COLLATION_NAMED`, `COLLATION_NATIVE`, `COLLATION_RESOLVE`, `COLLATION_OPERATORS`, `COLLATION_UNSUPPORTED_FAIL`: the three named collations (`exact`, the default; `case-insensitive`; `case-accent-insensitive`), native collations named by providers, which collation a condition is evaluated under, the operators a collation applies to, and exact or fail.
- `JSON_COLLATE`: `@collate` in an operator object.
- `SQL_COLLATE`: `field COLLATE 'name' tail` in the grammar; `COLLATE` is a keyword.
- `QS_COLLATE_SHORTCUT`: the `~` value prefix for `case-insensitive`.

**Changed**

- `ORDER_STRINGS`: code point order is the order of `exact`; another collation orders as it defines.
- `QS_VALUE_ORDER`: the SQL tail of a value may be preceded by the `COLLATE` clause.
- The `like` row of the core operators table: the comparison follows the collation of the condition (case-sensitive under `exact`, as before).

**Clarified, no change in behavior**

- The note "For providers" under `PROVIDER_EXACT_OR_FAIL`: Notion's text comparison (measured 2026-12-14) is offered only as the native collation `notion`.

## 8.2 Version 0.1.1

Changes from 0.1.0, the version published on 2026-11-30. No rule changed.

**Clarified, no change in behavior**

- The note "For providers" under `NO_COERCION`: the SQL cells depend on the storage convention. When `NULL` stands for `null`, the column always exists and `exists false` matches nothing; when `NULL` stands for a missing field, `exists false` is `f IS NULL`. `eq null` is `f IS NULL` either way (`NULL_EQ`). Spec issue S39.
