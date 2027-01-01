# Win Store Packer - Agent Configuration

## Root Configuration

Inherits all behavior from `/AGENTS.md` at the monorepo root. Local rules extend or override the root file for this repository.

## Project Context

`win_store_packer` resolves Desktop, Server, and Turbo Engine DLC releases, validates staged runtime payloads, invokes desktop-owned Microsoft Store packaging, and publishes GitHub release metadata. Desktop now owns Store packaging; this repo orchestrates the pipeline.

## Working Directory

Run commands from `repos/win_store_packer/`.

## Key Commands

```bash
pnpm install
pnpm test
pnpm run verify:dry-run
pnpm run verify:publication
pnpm run verify:signing
pnpm run check:registry
pnpm run test:win-store:local   # Windows-only local MSIX generate/install/launch workflow
```

`test:win-store:local` needs the Desktop checkout at `inputs/hagicode-desktop` (git submodule, see `.gitmodules`) or `--desktop-source <path>`; its workspace defaults to `build/store-win-x64`. See `README.md` for flags.

## Key Paths

- `scripts/`: packaging, publication, and signing scripts; shared helpers live in `scripts/lib/`; `scripts/build-store-submission-update.mjs` (needs `--plan` and `--release-metadata-dir`) is not called by any workflow
- `tests/`: verification and dry-run tests
- `config/`: `store-package.json`, `workflow-defaults.json`, and `release-plan-history.json` (refreshed by CI, not hand-edited)
- `.github/workflows/`: `package-release.yml` (main pipeline), `release-draft-action.yml` (calls `HagiCode-org/hagi-release-drafter`; manual and post-release only; dispatches the preview), `release-plan-preview.yml` (refreshes the draft on push and daily, creates one when Desktop or Server has a new version, and writes the expected Desktop and Server versions into its body), `release-publish-scheduled.yml`, `list-store-apps.yml`
- `.gitea/workflows/sync-main-2way.yml`: NAS-side two-way sync of `main` with GitHub (see the file header)

## Agent Guidelines

- This repo does NOT render Store overlays or build MSIX packages independently; Desktop owns that responsibility.
- The canonical Microsoft Store version input comes from the packer draft release tag.
- Server/DLC packaging inputs resolve from public/R2 sources (`asset.directUrl` or public base + `asset.path`); Azure Blob SAS is legacy fallback only.
- `package-release.yml` builds unsigned packages (`STORE_SIGNING_MODE=disabled`) and has no signing step. `scripts/finalize-msix-signing.mjs` and `scripts/verify-signature.mjs` remain in the repo, but no workflow calls them.
- Run `pnpm run verify:signing` after changes to the signing pipeline.
- Workflow form `local-hub-source-2way` (see `hagi:repo-workflow`): commit on `main`, run `git pull --rebase origin main` before pushing to `origin` (the NAS). A bot or another author can also commit to GitHub's `main`. Never force-push, and never push to the GitHub remote directly.

## References

- `README.md`

## Package management

- The repository uses pnpm, pinned in `package.json` `packageManager`. Run `corepack enable` once, then `pnpm install`. `pnpm-lock.yaml` is the only lockfile; do not commit `package-lock.json`.
- Settings live in `pnpm-workspace.yaml` (pnpm 12 reads them there, not from `package.json`). It holds the dependency `overrides` that replace npm's `overrides` field (currently `cross-spawn@^7.0.0: ^7.1.0`, a security pin); it has no `allowBuilds` list. After changing an override, refresh and commit `pnpm-lock.yaml`: `package-release.yml` runs `git diff --exit-code -- pnpm-lock.yaml` after install and fails if the lockfile changes.
- A local registry mirror belongs in `~/.npmrc` only. Never commit a `registry=` line or a mirror URL; `pnpm run check:registry` (also run in CI) fails on any non-`registry.npmjs.org` `tarball` in the lockfile and on mirror hosts in tracked files.
- Undeclared imports fail under pnpm's strict layout: declare the package instead of hoisting it.
