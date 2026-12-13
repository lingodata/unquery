---
spec: unquery
section: "8"
title: Changes
---

# 8. Changes

This section is informative. It lists, by rule code, what each version changed from the previous one. Rules added in a version carry `since` with that version.

## 8.1 Version 0.1.1

Changes from 0.1.0, the version published on 2026-11-30. No rule changed.

**Clarified, no change in behavior**

- The note "For providers" under `NO_COERCION`: the SQL cells depend on the storage convention. When `NULL` stands for `null`, the column always exists and `exists false` matches nothing; when `NULL` stands for a missing field, `exists false` is `f IS NULL`. `eq null` is `f IS NULL` either way (`NULL_EQ`). Spec issue S39.
