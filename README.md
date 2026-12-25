# coding-standards

Single source of truth for the Arcnovus coding standard.

The standard has two layers. [`standard/core.md`](standard/core.md) holds the rules
every stack follows. Each file in [`standard/profiles/`](standard/profiles) holds the
mechanics for one stack, filling the core's `<!-- profile: ID -->` slots with
`<!-- slot: ID -->` blocks under the same section numbers:

| Profile          | Stack                                                                   |
| ---------------- | ----------------------------------------------------------------------- |
| `tanstack-start` | Full-stack React on TanStack Start, Drizzle, Better Auth, playwright-bdd |
| `capacitor-pwa`  | Offline-first Vite SPA, installable PWA, Capacitor shells, Dexie         |
| `kotlin-spring`  | Kotlin JVM service on Spring Boot                                        |
| `python-fastapi` | Python HTTP backend on FastAPI and PostgreSQL                            |
| `rust-cli`       | Rust command-line tool                                                   |

Each file in [`standard/references/`](standard/references) holds the mechanics of one
technology several stacks share, or material a rule draws on, too detailed for the
standard itself:

| Reference           | Technology                                 | Named by                           |
| ------------------- | ------------------------------------------ | ---------------------------------- |
| `postgres`          | PostgreSQL, poolers, Azure Flexible Server | `tanstack-start`, `python-fastapi` |
| `drizzle`           | Drizzle ORM on node-postgres               | `tanstack-start`                   |
| `visual-directions` | A menu of visual directions (§10.1)        | `tanstack-start`, `capacitor-pwa`  |
| `ci`                | CI jobs, check names, areas, caches (§12.1) | every profile                     |
| `test-harness`      | Test ports and test databases (§11)        | every profile                      |
| `tanstack-testing`  | Contrast, axe, and worker setup (§10.2, §11) | `tanstack-start`                 |

The source lists behind the references are in [`docs/sources/`](docs/sources), which the sync
does not vendor.

A profile names the references it uses in its front matter (`references: a, b`). Each
one is vendored beside the standard as `CODING_STANDARDS.<name>.md`, and the standard
lists them under "The stack these standards assume", so a reader or agent opens one
only when the change at hand touches that technology.

Projects that follow the standard carry a **generated, vendored** copy of it at their
own root (machine-synced from here, never hand-edited), assembled from the core plus
the profiles that project uses. A banner at the top of each vendored copy says so, and
a `standards:check` script fails CI if one is edited by hand.

[`CODING_STANDARDS.md`](CODING_STANDARDS.md) at this repo's root is build output: the
core plus the `tanstack-start` profile, rebuilt by `scripts/build.mjs`. Consumers on
the pre-profile runner still sync from it.

Why a vendored file rather than a submodule or an npm package: the two consumers of
this standard are humans reading it and coding agents (Claude Code and the like), and
agents read *local* files. A real file in each repo keeps the standard offline,
self-contained, and records in that repo's git history exactly which version it was
built against.

## Using the standard in your project

Vendor these things into your repo once:

1. Copy [`scripts/standards-sync.mjs`](scripts/standards-sync.mjs) into your repo
   (e.g. `scripts/standards-sync.mjs`).
2. Add two scripts to your `package.json`, or the equivalent commands to your task
   runner (the runner needs only Node 18+):

   ```json
   "standards:sync": "node scripts/standards-sync.mjs",
   "standards:check": "node scripts/standards-sync.mjs --check"
   ```

3. Name your profiles in a `.standards.json` next to where the vendored file goes.
   Without one, the runner uses `tanstack-start`:

   ```json
   {
     "profiles": [{ "name": "python-fastapi", "scope": "backend/" }],
     "local": [{ "path": "docs/standards/frontend.md", "scope": "frontend/" }],
     "references": ["postgres"]
   }
   ```

   `references` adds reference files beyond those your profiles name (a
   `kotlin-spring` service that has a PostgreSQL database names `postgres`); a local
   profile may name them in its front matter (`references: postgres`) instead.

   A **local profile** is a file in your repo, written in the same slot format, for
   rules only your project has. When more than one profile fills a section, the
   vendored copy labels each block with its profile's title and scope.

4. Add the generated artifacts to `.prettierignore` (and any other formatter) so a
   `format` run never rewrites them:

   ```
   CODING_STANDARDS.md
   CODING_STANDARDS.*.md
   .standards-version
   scripts/standards-sync.mjs
   ```

Then run `pnpm standards:sync` (or `node scripts/standards-sync.mjs`). It writes
`CODING_STANDARDS.md` (a generated banner + the assembled body), one
`CODING_STANDARDS.<name>.md` per reference, and a sibling `.standards-version` next to
wherever it runs. Commit them all. A reference a later sync no longer names is removed.

- **`standards:sync`** fetches the core, your profiles, the references they (or your
  config and local profiles) name, and `VERSION` at the canonical `main` HEAD, pins
  the newest commit that touched any of them, and rewrites the vendored files only if
  that SHA differs from `.standards-version`, a vendored file was hand-edited or is
  missing, or a local profile changed. The banner carries the version and short
  SHA but **no timestamp**, so identical inputs produce identical bytes and re-syncs
  never create false diffs. The volatile `syncedAt` lives only in
  `.standards-version`.
- **`standards:check`** (network-free, for CI) recomputes the hash of the vendored
  body, of each reference file, and of each local profile, and fails if a vendored
  file was hand-edited or is missing, or a local profile changed without a re-sync.

The runner needs **no dependencies** and **no auth**: it uses the `gh` CLI when one is
installed and authenticated (higher rate limit), and otherwise falls back to plain
unauthenticated HTTPS against this public repo, so any Node 18+ environment can sync
it, whether or not it has a GitHub token.

To place the vendored file somewhere other than the current directory (e.g. a monorepo
sub-app), run the script from that directory, or pass `--dest <path>` /
`STANDARDS_DEST=<path>`. To rehearse an unmerged change, pass `--source <path>` with a
local checkout of this repo.

## Changing the standard

1. Decide whether a tool can enforce the rule. If it can, put the check in the profile
   that names the tool, and keep only the rule and its reason in the core. If it cannot,
   say in the pull request why it needs prose.
2. On a branch, edit [`standard/core.md`](standard/core.md) for a rule every stack
   follows, a file in [`standard/profiles/`](standard/profiles) for one stack, or a
   file in [`standard/references/`](standard/references) for one shared technology.
3. Run `node scripts/build.mjs` to rebuild the root `CODING_STANDARDS.md` and the
   `CODING_STANDARDS.<name>.md` files of the references `tanstack-start` names. CI
   runs `node scripts/build.mjs --check`, which fails when a root file is stale, a
   profile fills a slot the core doesn't have, or a profile names a reference that
   doesn't exist.
4. Bump [`VERSION`](VERSION) (semver — see [`CHANGELOG.md`](CHANGELOG.md) for what
   MAJOR/MINOR/PATCH mean) and add a `CHANGELOG.md` entry.
5. Open a PR and merge it.
6. The `release-tag` workflow tags the release: on the push to `main` that changes
   `VERSION`, it creates the annotated tag `v<VERSION>` on that merge commit. It
   never moves a tag that exists. Check the tag appeared (`git ls-remote --tags
   origin v<VERSION>`); if the workflow failed, rerun it, or tag by hand with
   `git tag -a v<VERSION> -m v<VERSION> <merge-commit>` and push the tag.

Consumers pick the change up on their next `standards:sync`. A profile change reaches
only the projects that use that profile, and a reference change only the projects
whose profiles or config name it.

## Files

```
standard/core.md           the rules every stack follows
standard/profiles/*.md     one file per stack, filling the core's slots
standard/references/*.md   one file per shared technology, vendored beside the standard
docs/sources/*.md          the sources behind the references, not vendored
CODING_STANDARDS.md        build output: core + tanstack-start
CODING_STANDARDS.*.md      build output: the references tanstack-start names
VERSION                    semver, bumped on every content change
CHANGELOG.md               one entry per version
scripts/standards-sync.mjs the vendored, self-contained sync/check runner
scripts/build.mjs          rebuilds CODING_STANDARDS.md; --check for CI
```
