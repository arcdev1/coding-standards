# coding-standards

Single source of truth for the Arcnovus coding standard.

The standard has two layers. [`standard/core.md`](standard/core.md) holds the rules
every stack follows. Each file in [`standard/profiles/`](standard/profiles) holds the
mechanics for one stack, filling the core's `<!-- profile: ID -->` slots with
`<!-- slot: ID -->` blocks under the same section numbers:

| Profile          | Stack                                                                    |
| ---------------- | ------------------------------------------------------------------------ |
| `tanstack-start` | Full-stack React on TanStack Start, Drizzle, Better Auth, playwright-bdd |
| `capacitor-pwa`  | Offline-first Vite SPA, installable PWA, Capacitor shells, Dexie         |
| `kotlin-spring`  | Kotlin JVM service on Spring Boot                                        |
| `python-fastapi` | Python HTTP backend on FastAPI and PostgreSQL                            |
| `rust-cli`       | Rust command-line tool                                                   |

Each file in [`standard/references/`](standard/references) holds the mechanics of one
technology several stacks share, or material a rule draws on, too detailed for the
standard itself:

| Reference           | Technology                                   | Named by                           |
| ------------------- | -------------------------------------------- | ---------------------------------- |
| `postgres`          | PostgreSQL, poolers, Azure Flexible Server   | `tanstack-start`, `python-fastapi` |
| `drizzle`           | Drizzle ORM on node-postgres                 | `tanstack-start`                   |
| `visual-directions` | A menu of visual directions (§10.1)          | `tanstack-start`, `capacitor-pwa`  |
| `ci`                | CI jobs, check names, areas, caches (§12.1)  | every profile                      |
| `test-harness`      | Test ports and test databases (§11)          | every profile                      |
| `tanstack-testing`  | Contrast, axe, and worker setup (§10.2, §11) | `tanstack-start`                   |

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
agents read _local_ files. A real file in each repo keeps the standard offline,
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
   /standards/
   ```

Then run `pnpm standards:sync` (or `node scripts/standards-sync.mjs`). It writes
`CODING_STANDARDS.md` (a generated banner + the assembled body), one
`CODING_STANDARDS.<name>.md` per reference, and a sibling `.standards-version` next to
wherever it runs, and the [checks](#checks) your profiles name in `standards/`. Commit
them all. A reference or a check a later sync no longer names is removed.

`node scripts/standards-sync.mjs --init` does the first sync and prints every step above
that is still to do, with the exact commands and lines. It edits none of your own files,
and you can run it again to see what is left.

- **`standards:sync`** fetches the core, your profiles, the references and checks they
  (or your config and local profiles) name, and `VERSION` at the canonical `main` HEAD, pins
  the newest commit that touched any of them, and rewrites the vendored files only if
  that SHA differs from `.standards-version`, a vendored file was hand-edited or is
  missing, or a local profile changed. The banner carries the version and short
  SHA but **no timestamp**, so identical inputs produce identical bytes and re-syncs
  never create false diffs. The volatile `syncedAt` lives only in
  `.standards-version`.
- **`standards:check`** (network-free, for CI) recomputes the hash of the vendored
  body, of each reference and check file, and of each local profile, and fails if a
  vendored file was hand-edited or is missing, or a local profile changed without a
  re-sync. It also fails if a check is not wired in, a lint rule is turned off, the
  schema test is skipped, or the baseline breaks its rules. It reads your ESLint config
  through your own ESLint, so run it after the package install.

The runner needs **no dependencies** and **no auth**: it uses the `gh` CLI when one is
installed and authenticated (higher rate limit), and otherwise falls back to plain
unauthenticated HTTPS against this public repo, so any Node 18+ environment can sync
it, whether or not it has a GitHub token.

To place the vendored file somewhere other than the current directory (e.g. a monorepo
sub-app), run the script from that directory, or pass `--dest <path>` /
`STANDARDS_DEST=<path>`. To rehearse an unmerged change, pass `--source <path>` with a
local checkout of this repo.

## Checks

A check is code your app runs to enforce rules of the standard. The sync copies each one
to `standards/<name>/`. You import it, and never edit it.

| Check               | What it is                                                                                   | Needs                                                   |
| ------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `tanstack-lint`     | ESLint rules for a TanStack Start app, on ESLint 9 or 10                                     | `eslint`                                                |
| `postgres-schema`   | A test that reads a migrated PostgreSQL 15+ database's catalog                               | `pg`, `vitest`                                          |
| `import-loops`      | Refuses a loop of imports between files, types included                                      | `dependency-cruiser` 18, `typescript`, a `tsconfig.json` |
| `ci-workflows`      | Rules for GitHub and Gitea workflow files                                                    | `yaml` 2                                                |
| `migrations`        | Compares Drizzle migrations with their journal, snapshots, schema, and git history           | `drizzle-kit` 0.x, `typescript`, the full git history   |
| `permission-census` | A census of the guard each server function and route handler names                           | `typescript`                                            |
| `app-config`        | Reads the app's configuration, scripts, and file names                                       | `typescript`                                            |

Which checks an app gets depends on its profile:

| Profile                      | Checks                                       |
| ---------------------------- | -------------------------------------------- |
| `tanstack-start`             | all seven                                    |
| `capacitor-pwa`              | `import-loops`, `ci-workflows`, `migrations` |
| `python-fastapi`             | `ci-workflows`                               |
| `kotlin-spring`, `rust-cli`  | none                                         |

A check reaches your app in one of three ways, named by `wiring.kind` in its `check.json`:

- `eslint`: you spread its rules in your ESLint config.
- `test`: a test of yours calls it.
- `run`: `standards:check` runs it. There is nothing to wire in.

Each rule has an ID, such as `standards/form-submit`, listed with its section of the
standard in the check's `check.json`. The files make no network call and read no secret.

No check reads what a test run or a build leaves outside `src/` in `playwright-report`,
`test-results`, `blob-report`, `storybook-static`, `dist`, `dist-*` or `coverage-*`, and `import-loops`
also skips every folder named `dist`, `build` or `coverage`, and the web bundle that `cap copy` puts
under `ios/` or `android/`.

`import-loops` also leaves out a file that git ignores, such as a bundle a build writes beside its
source, unless a file that the check reads imports it. A generated file that such a file imports, such
as a route tree, counts like any other. The check does not read a package in `leftOut`, a folder whose
name starts with a dot, or, in a workspace, a root config file when the settings do not name ".".

- **In a workspace,** the settings need not name a package when git ignores its `package.json` and every
  script in it. The check fails, and says to name it, when a file that it reads imports from such a
  package. In the same way, an ignored script in the root needs no "." until a file that the check reads
  imports it. For these two rules the check also looks at what the root config files import.
- **When git gives no answer,** because there is no repository or git refuses the folder's owner, the
  check takes no file as ignored, and a failure says why.
- **Three kinds of ignored build still count:** one behind an ignored symlink to a folder, one inside a
  submodule or another repository in the app, and one in a package that the settings name and that is
  read in full, because git ignores its `package.json` or all of its scripts.
- **A build beside its source can hide a loop on a local run.** With an ignored `b.js` beside `b.ts`, an
  import of `./b` leads to the build. The loop is then missed, or reported under the build's name. A
  run with no build finds it, so in CI run the check before the build.
- **An ignored build is still opened,** so one that `dependency-cruiser` cannot parse stops the check.

**Adopt the checks in one pull request** that holds the sync, the wiring and the
baseline. `standards:check` fails until all three are in place, so a pull request with
the sync alone is red.

1. Run `node scripts/standards-sync.mjs --init` and do each step it prints. Write the settings in
   `.standards.json` before step 2, because the first run of a rule fixes its total.
2. With the test database running, run `node scripts/standards-sync.mjs --baseline`. It
   writes `standards-baseline.json`, the violations your app already has. Commit it.

Two tools need a line of their own if your app uses them:

- **knip** reports the vendored files and `dependency-cruiser` as unused. Add `standards/**` to its
  `ignore`, and `dependency-cruiser` to its `ignoreDependencies`.
- **`vitest --changed`** cannot see that the schema test reads files by path. Add
  `**/standards/**`, `**/.standards.json` and `**/standards-baseline.json` to
  `forceRerunTriggers`, beside your migrations.

**The baseline only shrinks.** The first run of a rule seeds it. After that, a new
violation fails lint or the schema test, and so does an entry whose code was fixed: run
`--baseline` again to lower the count.

- `adopted` holds the number of violations each rule had when you adopted it. The seeded
  counts may never add up to more.
- `seeded` holds what is left of them, by file for a lint rule and by table, column or
  key for the schema, by import (`src/a.ts -> src/b.ts`) for a loop, and by file and name
  (`src/order/order-fns.ts#placeOrderFn`) for most of the others.
- `exempt` is written by hand, for a violation that has to stay:
  `{ "rule": "standards/named-export", "at": "src/plugin.ts", "count": 1, "reason": "…" }`.
  An entry with no reason fails `standards:check`.

**Settings go in `.standards.json`.** Each `check.json` lists the settings of its check.
`standards:check` names a setting that `permission-census` or `app-config` still needs. The settings
of `import-loops`, which only a workspace needs, are further down. This example has every other check
that takes settings:

```json
{
  "checks": {
    "tanstack-lint": {
      "submitHelpers": ["submitForm"],
      "clockModules": ["src/lib/clock.ts"],
      "configModules": ["src/lib/config.ts"]
    },
    "postgres-schema": {
      "notOwned": [{ "tables": ["user"], "reason": "Better Auth generates it" }]
    },
    "migrations": { "config": "../db/drizzle.config.ts", "base": "main" },
    "permission-census": {
      "guards": ["requirePermission"],
      "signedIn": ["authMiddleware"],
      "testGuards": ["testOnlyMiddleware"]
    },
    "app-config": {
      "values": [
        {
          "at": "playwright.config.ts#workers",
          "expression": "browserWorkers()",
          "value": 4,
          "reason": "counts the cores, at most 4"
        }
      ],
      "rules": { "standards/file-name": { "off": "components are PascalCase on purpose" } }
    }
  }
}
```

- **`tanstack-lint`** takes the clock from `src/context/clock.ts` and the environment from
  `src/config/`. Set `clockModules` or `configModules` when yours are elsewhere. A list that names a
  missing file stops the lint.
- **`migrations`** needs `config` only when the Drizzle config is not `drizzle.config.ts` beside
  `.standards.json`, and `base` only when the trunk is not `main`.
- **`permission-census`** needs `guards` or `signedIn`. Under `signedIn`, list only middleware that
  refuses a caller with no session. One that reads the session and refuses nobody would hide an open
  edge. An edge that needs no permission is an `exempt` entry in the baseline.
- **`app-config`** prints each `values` entry it needs. It compares `expression` with the code, and
  stops again when that expression changes.
- **`ci-workflows`** has no settings.

**In a workspace, `import-loops` needs the list of package folders,** because each package has its
own aliases. Without `packages` it reads the app as one package.

```json
{
  "checks": {
    "import-loops": {
      "packages": [".", "apps/web", "apps/api"],
      "leftOut": [
        { "folders": ["tools/worker"], "reason": "plain JavaScript, deployed on its own" }
      ]
    }
  }
}
```

- `"."` is the root package: the files that are in no other package folder. List it when the root holds
  source files. The runner and a tool's config file, such as `eslint.config.js`, do not count.
- `leftOut` cannot name the root package. Record its old loops with `--baseline` instead.
- Each folder in `packages` has a `package.json` and a `tsconfig.json`. `dependency-cruiser` is
  installed at the root.
- Every other folder with a `package.json` is in `packages` or in `leftOut`, or the check fails. A new
  package then cannot go unread.
- A loop between two packages fails as well.

If a generated file such as `routeTree.gen.ts` is not in git, generate it before
`standards:check`. The check fails on an import that leads to no file.

**To switch off a check that cannot apply,** give the reason and sync again:

| Check               | Switch it off when                                    |
| ------------------- | ----------------------------------------------------- |
| `postgres-schema`   | the app has no PostgreSQL                             |
| `ci-workflows`      | CI runs on another service, such as Azure DevOps      |
| `migrations`        | the app has no Drizzle migrations                     |
| `permission-census` | the app has no sign-in                                |

For example: `"postgres-schema": { "off": "DynamoDB, no PostgreSQL" }`.

**`import-loops` is on in every app whose profile names it.** An app may record its old loops in the
baseline. It may never switch the check off, and the sync refuses an `off` for it.

### Take 5.1 in an app that has 5.0

Do this in one pull request.

1. Copy the 5.1 `scripts/standards-sync.mjs` into the app, then run it with no arguments to sync. On an
   app that has checks already, `--init` does not sync.
2. Run `pnpm add -D dependency-cruiser@18.9.1 yaml@2.9.1`. `import-loops` needs Node 22, 24, or 26 and
   later, on developers' machines and in CI.
3. Write the settings, and an `off` with its reason for each check that cannot apply. After you add an
   `off`, sync again. Then run `pnpm standards:check`. It fails until step 5, and names a setting
   that `permission-census` or `app-config` still needs.
4. Set `fetch-depth: 0` on the checkout of the CI job that runs `standards:check`. In a one-commit
   checkout, `migrations` stops and says so.
5. With the test database running, run `node scripts/standards-sync.mjs --baseline`. It writes every
   finding to `standards-baseline.json`.
6. Read `standards-baseline.json`. Fix what takes a minute, and write an `exempt` entry with a reason
   for each finding that has to stay. If the app has its own test that lists each server function's
   permission, delete it and move its list of edges that need no permission to `exempt`.
7. Run `node scripts/standards-sync.mjs --baseline` again, which lowers the counts in `seeded`
   to what is left. Commit the file.
8. Run `node scripts/standards-sync.mjs --init` and do what is left. `pnpm standards:check` then passes.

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
4. For a check, edit its folder in [`checks/`](checks) and add an example it must accept
   and one it must refuse in [`test/`](test). Run `pnpm install`, `pnpm check` and
   `pnpm test`; the schema tests need PostgreSQL 15 or later installed (`PG_BIN` names its
   `bin` folder) and start a cluster of their own. A new check is a folder with a
   `check.json`, named in a profile's front matter (`checks: a, b`). It holds no Markdown,
   because consumers' CI treats Markdown as documentation and skips its tests. A check of the
   `run` kind exports `run({ app, settings })` from `index.mjs`. It returns
   `{ findings: [{ rule, at }], explain }`, and it throws when it cannot judge the app.
   `explain(fresh)` returns the messages for the findings the baseline does not allow. Leave it
   out to print each one's rule and place. A package named as `name@version` in `check.json`
   must be installed at that major version. `"required": true` there stops an app from switching
   the check off.
5. Bump [`VERSION`](VERSION) (semver — see [`CHANGELOG.md`](CHANGELOG.md) for what
   MAJOR/MINOR/PATCH mean) and add a `CHANGELOG.md` entry.
6. Open a PR and merge it.
7. The `release-tag` workflow tags the release: on the push to `main` that changes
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
checks/<name>/             one folder per check, vendored to standards/<name>/
test/                      the tests of the checks and of the runner
docs/sources/*.md          the sources behind the references, not vendored
CODING_STANDARDS.md        build output: core + tanstack-start
CODING_STANDARDS.*.md      build output: the references tanstack-start names
VERSION                    semver, bumped on every content change
CHANGELOG.md               one entry per version
scripts/standards-sync.mjs the vendored, self-contained runner: sync, check, init, baseline
scripts/build.mjs          rebuilds CODING_STANDARDS.md; --check for CI, checks included
```
