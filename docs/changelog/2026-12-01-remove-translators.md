# 2026-12-01: translators removed (D48)

## Context

Author's decision: the data source translators `@unquery/mongodb`, `@unquery/postgres` and `@unquery/notion` should not exist now. They return together with the providers of the CRUD API for each data source, where the provider owns the connection, the storage conventions and the tests against the real source. The last state is the git tag `translators-0.1.2` (on GitHub). The author unpublishes the packages from npm; nothing was released or published in this session.

## What changed

- Removed `packages/mongodb`, `packages/postgres` and `packages/notion` (source, unit tests, PGlite differential tests and real server integration tests), their vectors (`conformance/vectors/{mongodb,postgres,notion}`, 564 cases: 152, 196 and 216), the `translate*` and `translate*Model` operations of the runner, the `tsconfig.json` paths and the `@electric-sql/pglite` development dependency. `bun.lock` regenerated.
- Not changed: `scripts/release.ts` (shared by the LingoData repositories), `scripts/link-local.sh`, `scripts/test-bun.ts` and `.github/workflows/release.yml`. They list the packages from `packages/` and name none of the translators.
- Coverage: new `provider` section in `conformance/runner/not-testable.json` and a new status in `COVERAGE.md`, "provider rule, no provider in this repository", for the rules only a provider can meet. The report columns follow the directories of `conformance/vectors/` (now only `core`).
- Docs: root README, conformance README and core README no longer present the translators and point to the tag; D48 in `docs/decisions.md`; S14, S15 and S16 marked as deferred and the translator parts of S17, S33 and S34 deferred in `docs/spec-issues.md` (nothing deleted). The spec (`spec/sections`, including the notes "For providers") did not change.
- `@unquery/core` keeps version 0.1.2: its code did not change.

## Coverage before and after

- Before: 83 rules; covered 74, not testable 5, optional unsupported 4, missing 0.
- After: 83 rules; covered 68, not testable 5, optional unsupported 4, provider rules 6, missing 0.
- The six rules covered only by translator vectors: `PROVIDER_EXACT_OR_FAIL`, `TYPE_UNSUPPORTED_FAIL`, `REGEX_PROVIDER_PASSTHROUGH`, `REGEX_UNSUPPORTED_FAIL`, `SEC_BOUND_PARAMETERS`, `SEC_QUOTE_FIELDS`.
- The `core` column did not change in any rule (1033 runnable cases before and after, checked by script).

## Results

- `bun run verify`: build, typecheck, `test:node` 1314 pass, 0 fail, 1 skipped (native Temporal); `test:bun` 18 of 18 files; conformance 954 pass (before: 2018 pass, 25 files, 1518).
- No file outside `CHANGELOG.md`, `docs/changelog/`, `docs/decisions.md` and the historical design notes in `docs/superpowers/` cites the removed packages.

## Learnings

- A coverage report needs a status for "a requirement on a role this repository does not play": without it, rules for providers would show as missing, which reads as a gap in the core.
- `TYPE_UNSUPPORTED_FAIL` speaks of any implementation, but the evaluator compares every type of section 1.3.1 (unknown tags by structure), so only a provider can fail it. It went to the provider section with that justification.

## Gaps and next steps

- Core exports that existed mainly for the translators stay, because the core uses them and they are public API: `assertSupported`, `forEachCondition`, `CORE_OPERATORS`, `typeOf`, `parseDecimal`, `likeTokens`, `LIKE_ANY`, `LIKE_ONE`, and the `translation` error category. Comments in `packages/core/src` (`evaluate.ts`, `model.ts`) and a test name in `packages/core/test/json.test.ts` still mention translators.
- The npm README of `@unquery/core` 0.1.2 still cites the translators until the next release of the core.
- When the CRUD providers bring translators back, the vectors and decisions D23 to D27 can be recovered from the tag `translators-0.1.2`.
