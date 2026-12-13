# Spec versions and S39 (UnQuery 0.1.1)

Session 2026-12-13, on behalf of the author's coordinator (backlog of the LingoData specs). Branch `spec/versions`, not pushed.

## Context

Spec versions were never raised after the spec issue triages. The UnQuery spec in `spec/` was unchanged since the initial commit of 2026-11-30 (`9dcd512`, version 0.1.0); S39, the last open spec issue, asked for a change of an informative note.

## Decisions (D59, D60)

1. **D59** Versioning reading for `0.x` (new or changed requirements raise the minor version, notes and wording the patch) and the change record: a last "Changes" section with one subsection per version, by rule code, and `since` on every rule added from now on. Packages keep declaring 0.1.0, since a patch version changes no rule.
2. **D60** UnQuery 0.1.1: the SQL cells of the note "For providers" under `NO_COERCION` depend on the storage convention (S39 resolved). The issue's reference to the CRUD PostgreSQL provider is corrected (it reads SQL `NULL` as `null`, CRUD D231).

## Changes

- `spec/spec.yaml` 0.1.1; `spec/README.md`; `spec/sections/01-query-model.md` (the note); new `spec/sections/08-changes.md`.
- `docs/spec-issues.md`: S39 resolved, its CRUD reference corrected.
- The CRUD specs cite UnQuery without a version, so nothing changes there.

## Next steps

- The site renders section 8 and the version from `spec.yaml`; publishing is the coordinator's.
