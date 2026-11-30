# Published manifests without the source condition (0.1.1)

Session 2026-11-30, request from the coordinator ("Lingo Data specs backlog"). Branch `fix/publish-exports`, worktree `~/repos/lingodata/.worktrees/fix-unquery`, from `origin/main`. Nothing was published: the release workflows are dispatched by the author.

## Defect

The published `package.json` files (0.1.0, 0.1.1 for ESType) kept the development condition `@unquery/source` in `exports`, pointing at `./src/*.ts`, which is not in the package (`files` is `dist`, `README.md`, `LICENSE`). A consumer that enables the condition (or a tool that resolves every condition) would point at missing files.

## What changed

- `scripts/release.ts` (same file in the three repos), `publish`: before `bun pm pack`, writes the package manifest without the source condition (read from `customConditions` in `tsconfig.base.json`, at any depth of `exports`), packs, and restores the original file in a `finally` block. The repository keeps the condition, so tests, typecheck, conformance and `link-local` work as before.
- `checkTarball` now also fails when the packed `exports` still have the condition, when `exports`, `types` or `main` point at a file that is not in the tarball, or when a `types` entry does not point at a `.d.ts` file in `dist/`. Checked by forcing both failures.
- `.github/workflows/release.yml`: trusted publishing (OIDC) only. The `NPM_TOKEN` step is gone (the secret was deleted); `id-token: write`, npm >= 11.5.1, `setup-node` without `registry-url` and `--provenance` on public repositories stay as they were.
- Version 0.1.1 for `@unquery/core`, `@unquery/mongodb`, `@unquery/postgres`, `@unquery/notion`. `@ecson/core` stays at `^0.1.0`; internal dependencies were packed as `^0.1.0` (bun.lock still records the workspaces at 0.1.0, `bun install --frozen-lockfile` accepts it).
- `docs/decisions.md`: publication through trusted publishing, without a token.

Chosen over `prepack`/`postpack` scripts in each package: one place (the script that already packs and checks the tarball), nothing extra in the published `scripts`, and the check fails the run if the condition comes back.

## Results

- `bun run verify` (dependencies from npm): build, typecheck, `test:node` 1983 pass (3 skipped), `test:bun` 1983 pass, conformance 1495 pass.
- `bun scripts/release.ts publish --dry-run` with npm 11.6.0: packed and checked every package; `exports` in the tarballs only have `types` and `default` under `./dist/`.
- The 12 tarballs of the three repositories installed in an empty project: every entry point imports on Node 24, `tsc` 5.9 and 7.0 pass with `module: nodenext` and `skipLibCheck: false`.
- Declarations import siblings with `.ts` extensions (`./codec.ts`); they resolve to the `.d.ts` files in `dist/` (TypeScript 5.0 or later).

## Learnings

- Locally, Volta puts the npm bundled with the pinned Node (10.9.2) first in the PATH of processes started by `bun`; `publish --dry-run` needs npm >= 11.5.1, so the local run used the Volta binaries of bun and npm 11.6.0 directly.
- `bun pm pack` replaces `workspace:^` with the version recorded in bun.lock, not the one in `package.json`.

## Next steps

- The author dispatches the release workflows: `~/repos/lingodata/.worktrees/npm-publish.sh` (now reads each version from `packages/<name>/package.json` on `--ref`).
- After the publication, `bun install` in each repo to refresh bun.lock.
