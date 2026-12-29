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

**Each rule says what holds it,** in a label such as `[check: file-name; waiting]`. The core's
[How to use this document](standard/core.md#how-to-use-this-document) says what each label means. In a
vendored copy, a check that the app does not have gives way to `waiting`. **An app syncs with the new
runner:** copy the current `scripts/standards-sync.mjs` into it first. A runner from before 6.3.0 copies
the labels unchanged, and the current one's `--check` then fails on each check that the app lacks.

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
and you can run it again to see what is left. `--help` prints each flag, and a flag that the
runner does not know is refused before it writes anything.

- **`standards:sync`** fetches the core, your profiles, the references and checks they
  (or your config and local profiles) name, and `VERSION` at the canonical `main` HEAD, pins
  the newest commit that touched any of them, and rewrites the vendored files only if
  that SHA differs from `.standards-version`, a vendored file was hand-edited or is
  missing, or a local profile changed. The banner carries the version and short
  SHA but **no timestamp**, so identical inputs produce identical bytes and re-syncs
  never create false diffs. The volatile `syncedAt` lives only in
  `.standards-version`. The sync takes the newest `main` and not a tag, so the commit it
  records can differ from the one that the version's tag names.
- **`standards:check`** (network-free, for CI) recomputes the hash of the vendored
  body, of each reference and check file, and of each local profile, and compares the
  generated header of each text. It fails if a vendored file was hand-edited or is
  missing, or a local profile changed without a re-sync. It also fails if a check is not wired in, a lint rule is turned off, the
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
| `import-loops`      | Refuses a loop of imports between files or slices, an import that points up the layers, and one of another slice's repository | `dependency-cruiser` 18, `typescript`, a `tsconfig.json` |
| `dead-code`         | Refuses a file, an export, a type or a package that nothing uses, and an export that only tests use | `knip` 6                                                |
| `copied-code`       | Refuses a new copy of a piece of code, of 100 tokens or more                                 | `jscpd` 5                                               |
| `ci-workflows`      | Rules for GitHub and Gitea workflow files                                                    | `yaml` 2                                                |
| `migrations`        | Compares Drizzle migrations with their journal, snapshots, schema, and git history, and refuses `drizzle-kit push` | `drizzle-kit` 0.x, `typescript`, the full git history   |
| `permission-census` | A census of the guard on each server function, route handler, page and test endpoint         | `typescript`                                            |
| `app-config`        | Reads the app's configuration, scripts, and file names                                       | `typescript`                                            |
| `indexed-access`    | `noUncheckedIndexedAccess` is on in each `tsconfig` that compiles the app, and no `!` on a looked-up item stands in place of a test | `typescript`                                            |
| `text-entries`      | Reads the app's own texts: legal text is quoted in a step, no text is empty                  | `typescript`                                            |
| `statement-counts`  | A statement counter for tests, and a test for each representative request                    | `pg`, `typescript`                                      |
| `bdd-coverage`      | Refuses a page that no scenario that runs, and no step, names                                | `typescript`                                            |
| `other-owner`       | A test with somebody else's record for each entry that takes an id, or an owner in its input | `typescript` |
| `owner-scope`       | No query on an owned table without its owner, and no input that nobody checks                | `typescript` |
| `test-isolation`    | A test run sends nothing outside and runs on a database of its own                           | `typescript` |
| `signed-in`         | A service knows who is acting, and every role has one shell                                  | `typescript` |
| `accessibility-suites` | The token test and the browser check cover each theme, token pair, page and state         | `typescript` |
| `generated-code`    | The committed route tree is what the router's generator writes                               | `typescript` |
| `host-rules`        | Asks GitHub or Gitea, on a schedule, whether the branch rules still hold                     | `yaml`                                                  |
| `client-canary`     | Looks for server values in the client build, in CI                                           | `yaml`                                                  |
| `agent-files`       | Refuses over 5,000 characters of `AGENTS.md`, `CLAUDE.md` and rules that an agent loads     | git                                                     |
| `loosening`         | Lists what a change loosens in the guards of the standard, for the owner's approval         | `yaml`                                                  |

Which checks an app gets depends on its profile:

| Profile                      | Checks                                       |
| ---------------------------- | -------------------------------------------- |
| `tanstack-start`             | all of them                                  |
| `capacitor-pwa`              | `import-loops`, `dead-code`, `copied-code`, `ci-workflows`, `migrations`, `indexed-access`, `agent-files`, `loosening` |
| `python-fastapi`             | `ci-workflows`, `agent-files`, `loosening`   |
| `kotlin-spring`, `rust-cli`  | `agent-files`                                |

A check reaches your app in one of three ways, named by `wiring.kind` in its `check.json`:

- `eslint`: you spread its rules in your ESLint config.
- `test`: a test of yours calls it.
- `run`: `standards:check` runs it. There is nothing to wire in, and it fails when the check is missing.

Each rule has an ID, such as `standards/form-submit`, listed with its section of the
standard in the check's `check.json`. `standards:check` reads no secret. Only the step of `host-rules`
and the job `standards-approval` ask the Git host, with a token that reads.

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
- **An ignored build is still opened,** so one that `dependency-cruiser` cannot parse stops the check.

**`standards:check` runs the shipped lint rules itself,** with their own config. A comment, a later block
or an ignored folder in the app hides nothing from it, with one exception below. A rule that needs types
stays with the app's `lint` script, and `standards:check` fails when something switches it off.

**One rule takes a comment: `owner-from-request`.** It cannot tell whether a caller may pick another
account. Where the service checked that right, disable the rule on that line, and say where the right is
checked. `standards:check` then accepts the line, and it does not count in the baseline:

```ts
await requirePermission(context, 'read-all-orders')
return listOrders({
  context: {
    // eslint-disable-next-line standards/owner-from-request -- false alarm: requirePermission above
    scope: { kind: 'owner', ownerId: input.accountId },
  },
})
```

A comment without a reason, one that does not name the rule, and one for a whole file are refused. Only
the owner approves such a comment, as [each other exception](#exceptions).

**Adopt the checks in one pull request** that holds the sync, the wiring and the
baseline. `standards:check` fails until all three are in place, so a pull request with
the sync alone is red.

1. Run `node scripts/standards-sync.mjs --init` and do each step it prints. Write the settings in
   `.standards.json` before step 2, because the first run of a rule fixes its total.
2. With the test database running, run `node scripts/standards-sync.mjs --baseline`. It
   writes `standards-baseline.json`, the violations your app already has. Commit it. The schema test
   gets the variables of your shell, so set `DATABASE_URL`, or the variable that your tests read, to
   the test database first.

Two tools need a line of their own if your app uses them:

- **knip**: `node standards/dead-code/index.mjs` lists all that the check `dead-code` finds, also what the
  baseline allows. The check reads no `knip.json`. A line in `.gitignore` hides nothing from it, and no tag
  in a comment does, except `/** @internal the reason */` above an export that a test needs. It fails on a
  `knip` key in `package.json`, because knip adds that to any settings it is given. With a `knip.json` of
  your own, add `standards/**` to its `ignore`, and `dependency-cruiser` to its `ignoreDependencies`.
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
  (`src/order/order-fns.ts#placeOrderFn`) for most of the others. For `agent-files` it is the
  number of characters over the limit, by folder, with `./` for the app's own.
- `exempt` is written by hand, for a violation that has to stay:
  `{ "rule": "standards/named-export", "at": "src/plugin.ts", "count": 1, "reason": "accepted: …" }`.
  An entry with no reason fails `standards:check`. Only the owner approves one ([exceptions](#exceptions)).

**Settings go in `.standards.json`.** Each `check.json` lists the settings of its check.
`standards:check` names a setting that `permission-census` or `app-config` still needs. The settings
of `import-loops` for a workspace are further down. This example has every other check
that takes settings:

```json
{
  "owner": 12345,
  "checks": {
    "import-loops": {
      "sharedHomes": ["src/content"],
      "compositionRoots": ["src/lib/auth.ts"]
    },
    "dead-code": {
      "entry": [
        { "files": ["src/jobs"], "reason": "The scheduler starts each job by its file name" }
      ],
      "env": { "DATABASE_URL": "postgres://localhost/app_test" }
    },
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
          "source": "1ecbfa3a45e8",
          "reason": "counts the cores, at most 4"
        }
      ],
      "frameworkRules": [
        {
          "rule": "no-shadow",
          "files": ["src/components/ui/**"],
          "reason": "generated files"
        }
      ],
      "rules": { "standards/file-name": { "off": "components are PascalCase on purpose" } }
    },
    "text-entries": {
      "texts": ["src/**/*-copy.ts"],
      "legal": ["src/terms/terms-copy.ts", "src/order/order-copy.ts#REFUND.terms"],
      "legalMark": "legalKind",
      "notLegal": [{ "text": "src/help/help-copy.ts", "reason": "quotes the label of a button" }]
    },
    "statement-counts": {
      "requests": ["src/order/order-fns.ts#getOrderFn", "src/order/order-fns.ts#placeOrderFn"]
    },
    "other-owner": {
      "accounts": ["companyId"]
    },
    "bdd-coverage": {
      "tagged": true,
      "surfaces": { "rule": "node scripts/bdd/enum-rules.mjs" }
    },
    "host-rules": {
      "production": ["prod"],
      "accepted": [{ "branch": "prod", "rule": "reserved", "reason": "one person works here" }]
    },
    "client-canary": {
      "keep": { "APP_*_PARAM": "the server fetches each named secret when it starts" }
    }
  }
}
```

- **`owner`** is the number of the owner's account on the git host. The checks that ask who approved or
  marked a pull request read it.
- **`import-loops`** needs no setting. `sharedHomes` names a folder or file outside `src/lib`,
  `src/db` and `src/error` that no slice owns: it may import no slice either. `compositionRoots` names
  each file that wires slices together.
- **`tanstack-lint`** takes the clock from `src/context/clock.ts` and the environment from
  `src/config/`. Set `clockModules` or `configModules` when yours are elsewhere. A list that names a
  missing file stops the lint.
- **`migrations`** needs `config` only when the Drizzle config is not `drizzle.config.ts` beside
  `.standards.json`, and `base` only when the trunk is not `main`.
- **`permission-census`** needs `guards` or `signedIn`. Under `signedIn`, list only middleware that
  refuses a caller with no session. One that reads the session and refuses nobody would hide an open
  edge. An edge that needs no permission is an `exempt` entry in the baseline. So is a public page, as
  `src/routes/terms.tsx#page`, with a reason such as `accepted: a public page`. When two files declare a guard's name, write
  `"src/auth/middleware.ts#requirePermission"`. Every endpoint under `/api/test` needs a guard from
  `testGuards`.
- **`postgres-schema`** reads the timeouts from the setting on the database. A test database that is
  copied with `TEMPLATE`, or loaded from a plain dump, does not have it: build it with the migrations.
- **`app-config`** prints each `values` entry it needs. It compares `expression` with the code, and
  stops again when that expression changes. `source` is a hash of the code behind the value. The check
  prints it, and asks again when that code changes. `frameworkRules` lists each rule of the
  framework's ESLint config that the app lowers, with its files and the reason.
- **`text-entries`** needs `legal`. An app with no legal text writes
  `"legal": { "none": "the app has no terms and no privacy page" }`. `texts` names the files that hold
  the app's texts. `legalMark` is the property that marks a legal text in the code, if you have one. A
  text that only reads like a legal one goes under `notLegal`.
  - **Quote a legal text that has a name in it as the whole sentence,** with the scenario's name, or with
    `${name}` when the step gets the name as a parameter:
    `` getByText(`I confirm that ${name} agreed to be contacted.`) ``.
  - **Where people can edit a legal text in the running app,** a step that quotes it fails on an
    environment where somebody did. CI has the text from the code, so it passes there.
- **`statement-counts`** lists the representative requests: the main read and the main write of each
  feature. Each needs a test that calls `assertStatementCount` as a line of the test itself, with
  `await` or a direct `return`. A call in a helper, a `try` or an `if` does not count. An app with no
  list yet has one finding, which the baseline takes.
- **`other-owner`** needs no setting in most apps. `accounts` names what else your entries call the id of
  an account or a person. See [a test with somebody else's record](#a-test-with-somebody-elses-record).
- **`bdd-coverage`** needs no setting in an app whose only tags with a kind are `@route:` tags. A page
  counts as covered by the tag `@route:/clips/$id` on a scenario that runs, or by an address that a
  scenario or a step names. A page that a scenario reaches through a link needs the tag. `tagged` asks
  for the tag on every page. `surfaces` gives, for each other kind of tag, the command that lists its
  IDs, one on each line. While a kind is missing there, the check stops and prints the line to add.
- **`host-rules`** needs `production`, the branches whose every push deploys. An app that deploys nowhere
  writes `"production": { "none": "why" }`. `accepted` lists a gap that has to stay, and fails when the
  gap is gone.
  - Give it a workflow file of its own that runs weekly, such as `.github/workflows/host-rules.yml`:

    ```yaml
    name: Host rules
    on:
      schedule: [{ cron: '17 7 * * 1' }]
    permissions: { contents: read }
    jobs:
      host:
        runs-on: ubuntu-24.04
        timeout-minutes: 5
        steps:
          - uses: actions/checkout@<full commit SHA> # <version>
          - uses: pnpm/action-setup@<full commit SHA> # <version>
          - uses: actions/setup-node@<full commit SHA> # <version>
            with: { node-version-file: .nvmrc }
          - run: pnpm install --frozen-lockfile
          - run: node standards/host-rules/host.mjs
            env: { GITHUB_TOKEN: '${{ github.token }}' }
    ```

    It only reads, and costs about one billed minute a week. In an app that is not at the root of its
    repository, the last two steps run in the app's folder.
  - A step in the nightly job is refused when that job, or one it waits for, has an `if`. The nightly run
    has one where it skips a day with no new commit, and a skipped job asks nothing.
  - A workflow's token cannot see who may pass a rule by. After each change of the rules, an
    administrator runs
    `GITHUB_REPOSITORY=owner/name GITHUB_TOKEN=$(gh auth token) node standards/host-rules/host.mjs`.
- **`client-canary`** needs its wrapper in CI. Put it in front of the build command, as in
  `run: node standards/client-canary/build.mjs pnpm build`. The wrapper runs only in CI, and its build
  must never be deployed.
  - It wraps `pnpm build` or `pnpm run build` and nothing else. What the build needs goes into the app's
    build script.
  - Every variable gets a marker: each one that CI sets, that a file of the app names, or that the app's
    code asks for during the build. The exceptions are `VITE_` variables, those that the machine and the
    tools need, such as `PATH`, and those under `keep`.
  - `keep` names each variable that the build needs as it is, with the reason. A `*` stands for any part
    of a name. `dir` names another client folder.
  - A build script that sets `NODE_OPTIONS` keeps what is there: `NODE_OPTIONS="$NODE_OPTIONS …"`. If it
    does not, the wrapper stops.
- **`ci-workflows`** has no settings of its own. An app whose full run starts by a label needs `owner`,
  and a first job that runs `standards/ci-workflows/ready-mark.mjs`. That step takes the label off at a
  new commit, and refuses a label that the pull request's author gave.
- **`agent-files`** has no settings, because the limit is the same in every app. The `AGENTS.md`, the
  `CLAUDE.md` and the rules at the app's root count together, and so do those of each other folder.
  - **It counts what a session loads.** A file behind a symlink counts once. A file that an `@path`
    import brings in counts too, by
    [the rules of Claude Code](https://code.claude.com/docs/en/memory#import-additional-files): from
    the folder of the file that holds it, for four hops. The two files in `.claude/` count with the
    folder that holds it, and so does a `CLAUDE.local.md` that git does not ignore.
  - **Code hides an import in two forms only:** a fence at the left margin below a blank line, and a code
    span on one line of a paragraph. An import counts in these forms too, although a session does not
    load it:
    - in a fence in a list or a quote, in one that is indented or has no end, and in one straight below a
      line of text
    - in any fence further down than one of those, than `<pre>`, or than a comment over more than one line
    - in an indented code block, in a code span over two lines, and in a span of a list or beside a
      backtick without a pair
    - in a comment or an HTML block

    Put such a path in quotes to keep it out of the count, as in `curl -d "@docs/a.json"`.
  - **A rule in `.claude/rules/` counts when it has no `paths`,** also from a folder below, because it
    loads at the start of every session. With `paths` it loads only for matching files, and has no
    limit. Write each pattern in quotes, as in
    [Claude Code's docs](https://code.claude.com/docs/en/memory#path-specific-rules):

    ```yaml
    ---
    paths:
      - "src/db/**"
    ---
    ```

    A pattern in a list that starts with `*` or `{` and has no quotes is not valid YAML. Claude Code then
    loads the rule every time, so it counts. So does one whose `paths` are empty or only `"**"`, and one
    whose front matter has an unusual form, such as a list in a list. What a rule imports counts in every
    case, because Claude Code loads an import at once.
  - **It leaves out** the folder of a skill, which is `skills/<name>/` with a `SKILL.md`,
    `node_modules`, what git ignores, and another repository inside the app. It leaves out each file
    outside the repository, such as an import from the home folder or a link that leads out. In an app
    that is not at the root of its repository, it also leaves out the files above the app, unless the
    app's own files import them.
  - **A file over the limit may wait in the baseline.** It may shrink there, and never grow. Run
    `--baseline` again after each change that makes it smaller. An `exempt` entry has the folder as its
    `at`, such as `./`, and the number of characters as its `count`. In an app that has `loosening`, the
    owner approves that entry and every higher count.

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
| `host-rules`        | the code is on another host, such as Azure DevOps     |
| `migrations`        | the app has no Drizzle migrations                     |
| `permission-census` | the app has no sign-in                                |
| `statement-counts`  | the app has no PostgreSQL                             |

An app on Azure DevOps that switches `ci-workflows` off loses the rule for a smoke check after each deploy,
until a later version reads its pipeline without a GitHub or Gitea workflow.

For example: `"postgres-schema": { "off": "DynamoDB, no PostgreSQL" }`.

**`import-loops` is on in every app whose profile names it.** An app may record its old loops in the
baseline. It may never switch the check off, and the sync refuses an `off` for it. The same is true of
`dead-code`, `loosening` and `agent-files`. A file that has to stay over the limit of `agent-files`, or
unused code that has to stay, gets an `exempt` entry in the baseline, and the owner approves it.

### A test with somebody else's record

`other-owner` reads each server function and route handler, and finds those that take an id. Each one needs a
test that calls `assertOthersRefused` with the name of the entry:

```ts
import { assertOthersRefused } from '../../standards/other-owner/refusal.mjs'

it('refuses the order of another account', async () => {
  const [ada, bob] = await twoMembersOfDifferentAccounts()
  const order = await placeOrder({ context: ada, input: ORDER })
  await assertOthersRefused({
    entry: 'src/order/order-fns.ts#getOrderFn',
    owner: ada,
    other: bob,
    run: (context) => getOrder({ context, input: { id: order.id } }),
  })
})
```

- **It runs the call twice,** first as the other person and then as the owner. The other has to be refused: an
  error `FORBIDDEN` or `NOT_FOUND`, the status 403 or 404, TanStack's `notFound()`, or nothing found. The
  owner has to get an answer. So a test with an id that nobody has fails, and so does one on a mocked
  database that is always empty.
- **`run` calls the entry,** or the service that the entry only passes its input to. An existing test keeps
  its setup, and only its last lines change.
- **An entry that takes an account needs a second one,** with `sends: 'account'`. There the other person sends
  the account of the owner.
- **A schema that names an owner,** as `organizationId`, passes when each entry that takes it has that second test.
  `ownerFields` of `tanstack-lint` lists the names that count. A schema that no entry takes is reported too.
- **`entry` and `sends` are plain text,** because `standards:check` reads the tests and does not run them. A
  test that is skipped, or a call that nobody awaits, does not count.
- **An entry that everyone may ask** gets an `exempt` entry: public data, data that all users share, an entry
  for the operator, or a token from an email. The owner approves it ([exceptions](#exceptions)).

The first `--baseline` records the entries that have no such test yet. Each new entry needs one.

**What it does not see:** whether the record in the test belongs to somebody else, whether `run` calls the
entry that `entry` names, and an id that has another name, such as a slug.

### The approval job

Only the owner approves a loosened guard (core §12). The check `loosening` lists what a change loosens:
a higher count, a new exemption, a changed setting, a new hook for tests, a new file that counts as used for its
name, a gate command that is gone or narrower, a vendored
file that differs from its release, a test setting that allows more, a change of which tests run, a
deny rule that is taken out of `.claude/settings.json`, or a new config that a tool may load in place of
the old one. For CI it compares the workflow folder that each
host reads. `standards:check` prints the list and fails nothing for it. The job `standards-approval` fails until the owner has approved each line.

**A change to a profile is on the list too,** because a profile decides which rules of the vendored text
say `waiting`. These get a line, which says what changed:

- a local profile that lists other checks or references in its front matter
- a profile that covers another folder, or that is dropped
- a local profile that is added with a `scope`, checks or references
- a profile of the standard that is added, when a label of the text changes. Only the job can tell, so
  `standards:check` prints a note.

The sentences of a local profile get a note and no line. So does one that moves to another file with the
same checks, references and folder. A reference that `.standards.json` adds gets a note too, because it
only brings a file and changes no label. One that it drops gets a line.

**Each exception is on it,** for every check and every tool. See [exceptions](#exceptions).

In CI the list needs the history: give the checkout of that step `fetch-depth: 0`.

**Turn it on in this order:**

1. Write `"owner"` at the top of `.standards.json`: the number of the owner's account on that host.
2. Copy `standards/loosening/standards-approval.yml`, unchanged, to `.github/workflows/` or
   `.gitea/workflows/`. If your runner has another label, set the variable `CI_RUNNER`. The job runs on
   Node, so the repository needs an `.nvmrc`, also in a Python app.
3. Merge that pull request. On GitHub it gets no run of the job, because the job runs from the default
   branch. The owner reads its list from `standards:check`.
4. Then require the check in the rule of the default branch. Its name is `standards-approval` on GitHub,
   and `standards-approval / standards-approval (pull_request_target)` on Gitea. Require it on a release
   branch after the first promotion that carries the file.
5. In the same rule, require that a branch is up to date before it merges. On GitHub that is "Require
   branches to be up to date before merging", `strict_required_status_checks_policy` in the API. On Gitea
   it is "Block merge if pull request is outdated", `block_on_outdated_branch`. Why: the job compares with
   the default branch of that moment, and nothing starts it when that branch moves. A green result can
   then hide a loosening. An update of the branch starts the job again, and an approval stands. It starts
   the rest of CI again too, so update the branch before you set `ready-to-merge`.
6. Keep "Dismiss stale approvals" off in the rule. An approval then stands after a new commit that adds
   no loosening.

**How the owner approves:**

- **The author has another account, such as the project's GitHub App.** The owner approves the pull
  request with a review. It covers the list of the commit it was given on. A review starts nothing: set
  `ready-to-merge` after it, and take that label off first if it is on. The label alone approves nothing.
- **The author uses the owner's account.** The approval is the line
  `Loosening approved YYYY-MM-DD [codes]: "the owner's words"` in the description, and then the label
  `loosening-approved`. It rests on trust. On a host where agents have no account of their own, every
  approval does.

**What it does not stop.** The job stops accidents and shortcuts:

- It compares what CI and the package scripts say, and does not see what a program does: a script that a
  gate calls, the code of an action, or an earlier step that changes files. It prints a new or changed
  step before a gate, and the reviewer reads the rest in the diff.
- Some changes are only printed, under "Changed, not blocked" in the job's output, because the job cannot
  judge them. The reviewer reads those notes, and the diff behind them. When one lets a finding through,
  the reviewer asks the owner:
  - a change inside an ESLint config that was there, or in another tool's file that the job does not
    judge, such as a `tsconfig` or a config of Prettier
  - the first test config of an app or a package. The job lists at most the settings that are looser than the tool's
    defaults, and not which tests the config chooses.
- It does not follow every import of a test config. A file imported by an alias or from a package counts
  by its import line only, and a limit or a number of retries counts only where it stands in the config
  itself. A change in such a file gives no note, so the reviewer looks for it in the diff.
- No agent ever submits a review with the owner's account. An agent that can read the owner's token
  could, and could also change the branch rule. The approval is proof only when that token is out of the
  agents' reach.
- A pull request's own CI files can report a green result under the job's name. That does not open the
  merge while the real job is red. The job lists a new right to write a status as a loosening.

### Exceptions

Only the owner accepts an exception (core §5.3). The author gives the reason, and the reviewer checks that
it is true. `loosening` gives a line, with the file, the code and the reason, for each new one:

- **a comment that silences a tool:** `eslint-disable` in all its forms, a config such as
  `/* eslint no-var: "off" */`, `oxlint-disable`, `stylelint-disable`, `biome-ignore`, `@ts-expect-error`,
  `@ts-ignore`, `@ts-nocheck`, `prettier-ignore`, the `ignore` of `v8`, `c8`, `istanbul` and
  `node:coverage`, `node:coverage disable`, and `gitleaks:allow`. In Python: `noqa`, `ruff: disable`,
  `type: ignore`, `mypy:`, `fmt: off`, `fmt: skip`, `pragma: no cover`, and a `pyright:` that makes it less
  strict
- **an `exempt` entry** in `standards-baseline.json`
- **an entry in the ignore file** of ESLint, oxlint, Prettier, Stylelint or gitleaks, in
  `eslint-suppressions.json`, or in `a11y-exemptions.json`, and each change of `.gitleaks.toml`

One that was there gives no line, and neither does one that goes. The files that the sync writes and
`routeTree.gen.ts` are left out. The line of code that `gitleaks:allow` hides is not shown.

**The reason of a comment or an `exempt` entry starts with its kind.** The owner cannot approve one without
it:

```ts
// eslint-disable-next-line no-await-in-loop -- accepted: the host refuses two at a time
// @ts-expect-error -- false alarm: the types of this package lag behind it
```

- `false alarm:` the code follows the rule, and the check is wrong.
- `accepted:` the code breaks the rule, and the owner takes that.

An older comment needs no change. To see how many there are of each rule and kind, run
`node scripts/standards-sync.mjs --exceptions`. It prints JSON, with the file and the code of each one, and
sends nothing anywhere. A false alarm is a fault of the check (core §5.4).

**An approval stands.** The owner is not asked twice about the same rule, the same code and the same reason:

- **In the same pull request,** also after a push, a rebase or a merge, when the code moves in its file, when
  the file gets another name, or when only the layout changes.
- **After the merge,** also when the function gets another name or the code goes to another file. A comment that moves so
  gives a note, and the reviewer looks whether its reason still holds there.
- **In another pull request that brings the same comment.** Add the line `Loosening approved in #12` to the
  description. The job reads on the host what the owner approved there, so a false claim approves nothing.
  When the author uses the owner's account, copy the line with the owner's words. Such a comment has the same
  code in each pull request.

**It ends** when the code or the reason changes. A comment that goes to other code, which had none, is a new
one. In an open pull request, so is one in a function with another name. A yes to anything else holds for its
own pull request only: a comment for several lines or a whole file, an entry in an ignore file, a check that
is off, or a setting. So does one to an `exempt` entry, because the entry says nothing of the code that it
excuses.

**When the rule finds nothing there any more, delete the comment.** ESLint says so with
`reportUnusedDisableDirectives: 'error'`, which `app-config` asks for. TypeScript does for
`@ts-expect-error`, and `standards:check` does for an `exempt` entry. Prettier, the coverage and gitleaks
say nothing, so the reviewer looks.

**What the list does not see:**

- a change elsewhere in the function, such as the check that a reason names
- code that is added to a file below an old comment for all of it. A part with an end gives a line when it
  holds more
- the attributes of Rust and Kotlin, and a cast that silences the type checker
- an ignore list inside the config of a tool, which gives a note only

### Take 6.1 in an app that has 6.0

Do this in one pull request. An app that still has 5.1 does the steps of
[the next section](#take-52-in-an-app-that-has-51) in the same one, with the 6.1 runner.

1. Copy the 6.1 `scripts/standards-sync.mjs` into the app, then run it with no arguments to sync. The
   older runner stops with "Maximum call stack size exceeded" when a file is far over the limit and grows.
2. **On `kotlin-spring` and `rust-cli`** this is the first check. Add a CI step that runs
   `node scripts/standards-sync.mjs --check`. If a formatter reads Markdown or JavaScript in the app, let
   it leave alone the files that `node scripts/standards-sync.mjs --init` lists. In an app without a
   `package.json`, the step for that file does not apply, and `--init` keeps printing it as "to do".
3. Run `node scripts/standards-sync.mjs --baseline`, with the test database running if the app has
   `postgres-schema`. It records how many characters each folder's files are over the limit. The schema
   test gets the variables of your shell, so set `DATABASE_URL`, or the variable that your tests read, to
   the test database first. An app under the limit needs this step too: it adds a line with 0, and
   `standards:check` stays red without it.
4. Commit `standards-baseline.json` with the sync.

**Then bring each file under the limit,** in the same pull request or in one of its own. An app whose
files are all under it does only the third of the steps below:

1. Keep what every task needs. Move the rest to pages, one for each kind of work. Text that belongs to
   certain files can go in a rule in `.claude/rules/` with `paths`.
2. Add a table that says which page to read for which work. Write each path without an `@`: an import
   loads at once, so it counts. An import of `CODING_STANDARDS.md` alone is far over the limit.
3. Tell your agents, where they read how to finish a ticket, to add to those pages or to the developer
   guide.
4. Run `--baseline` again, and commit the file.

### Take 5.2 in an app that has 5.1

Do this in one pull request. An app that still has 5.0 does the steps of the 5.1.0 entry in the
[changelog](CHANGELOG.md) in the same one.

1. Copy the 5.2 `scripts/standards-sync.mjs` into the app, then run it with no arguments to sync.
2. Write the settings in `.standards.json`: `owner`, `legal` for `text-entries`, `production` for
   `host-rules`, and an `off` with its reason for each check that cannot apply. An app whose CI runs only
   on Azure DevOps writes that as the `off` of `ci-workflows` and `host-rules`. After you add an `off`,
   sync again.
3. **If the scenarios have tags of other kinds than `@route:`, such as `@rule:`,** name the command that
   lists each kind under `surfaces` of `bdd-coverage`. Do it before the first `--baseline`: until then
   `bdd-coverage` stops, and `standards:check` prints the line to add.
4. If `.standards.json` has `values` entries, run `pnpm standards:check`. It fails, because the baseline
   does not record the new rules yet. Below that message, a finding for each entry prints its `source`.
   Read the code behind the value, then add the `source` to the entry. It is what makes the check report a
   later change of that code. Without it, step 5 records the finding, the check passes, and nobody is told
   when the value is no longer true.
5. With the test database running, run `node scripts/standards-sync.mjs --baseline`. It writes the
   findings of the new rules to `standards-baseline.json`. The counts of the old rules must not rise.
6. Write an `exempt` entry with a reason for each public page. Leave a page that should have a guard in
   the baseline.
7. Fix what takes a minute, such as `--max-warnings 0` in `lint`, the name `Smoke check`, and the
   `db:push` script. Put the wrapper of `client-canary` in front of the build command in CI. Set
   `tagged`, if every page has its tag.
8. Delete the copied script that `bdd-coverage` replaces. The `bdd:check` script in `package.json` names
   its path and, after `--manifest`, its config. `bdd:check:test` names its test. Delete those three files,
   both entries in `package.json`, and their CI step.
9. Run `--baseline` again, and commit the file.
10. Copy the workflow of [the approval job](#the-approval-job). Require its check only after this pull
    request is merged.

To try these steps in a copy of the app first, give the copy its own `node_modules` and set a test
database of its own by hand. `--baseline` starts the app's Vitest, which writes to that database.

**`standards:check` takes about three times as long as in 5.1:** 18 seconds in place of 5 in the largest
app we measured. `--baseline` also runs the two promise rules with types, which takes over a minute there.

**An app that has `no-floating-promises` and `no-misused-promises` in its own config can drop them** once
`standards/floating-promise` and `standards/misused-promise` run, unless its own options are stricter.
The shipped rules let `invalidateQueries` and a plain page change pass.

**From then on, the owner reviews each merge that loosens a guard, such as a new exemption, a changed
setting, or a change around a gate in CI, and no other.** Over seven apps together, from October to
December 2026, that was a median of 2 merges a week, and 16 in the busiest week. The adoption itself is
one long list, which the owner reads once.

**A green check is not the end of the adoption.** Some work needs pull requests of its own and stands in
the baseline until then. The 5.2.0 entry of the [changelog](CHANGELOG.md) lists it under "Still to do
after the adoption".

## Changing the standard

1. Decide what holds the rule. [§5.4 of the core](standard/core.md#54-agent-instructions)
   gives the three outcomes, and the table that says which tool fits. A new rule complies in
   the pull request that adds it.
   - **A check:** put it in the profile that names the tool, and keep only the rule and its
     reason in the core. When it decides only a part, the rest is a judgment.
   - **A judgment:** write in the rule what the reviewer looks at and what evidence they
     give. Say in the pull request why no tool can decide it.
   - **Deleted:** only the owner decides that a rule goes.

   Write the outcome as a label in the rule, after its first sentence: `[check: <names>]` with the rules
   of the check, without `standards/`, or `[judgment]` with its reason. Each paragraph and each list item
   that opens in bold has a label of its own. A plain list or a table shares the one above it. A text that
   asks for nothing is a `[note]`.
2. On a branch, edit [`standard/core.md`](standard/core.md) for a rule every stack
   follows, a file in [`standard/profiles/`](standard/profiles) for one stack, or a
   file in [`standard/references/`](standard/references) for one shared technology.
3. Run `node scripts/build.mjs` to rebuild the root `CODING_STANDARDS.md` and the
   `CODING_STANDARDS.<name>.md` files of the references `tanstack-start` names. CI
   runs `node scripts/build.mjs --check`, which fails when a root file is stale, a
   profile fills a slot the core doesn't have, or a profile names a reference that
   doesn't exist. It also fails when:
   - a rule has no label, or a label names a check that does not exist or that the profile does not ship
   - no label in the section that a check cites names the check's rule
   - more rules wait for a check than in the last commit or, on a pull request, than on its base branch

   A label may gain `waiting` while the words of its rule stay the same, because that corrects a label
   that claims too much. The build also prints each rule whose words are the same and whose label lost a
   check or `waiting`, with no check in its place. Look at those lines in the review. Without git, as in
   an unpacked archive, the number has no limit, and the build says so.

   The build does not see these, so the reviewer looks for them:
   - a new rule in a paragraph that has a label, in one that opens with "Why:", or in a list that is a
     note as a whole
   - a new rule in §13, in "How to use this document", or before the first section of a reference
   - a label that names a check which does not hold the rule
   - a new waiting rule in a change that makes another one a judgment or a note: the number stays the
     same, and the build prints only the other one

   A green run can also be out of date, because it compared the branch with the `main` of that moment.
   If `main` has changed since, a merge can raise the number again, or bring in a rule without a label
   and turn `main` red. In the ruleset of `main`, `strict_required_status_checks_policy: true` for the
   check `build` closes this: a branch must be up to date before it merges. It costs each open pull
   request another run after every merge. The owner decides whether to set it.
4. For a check, edit its folder in [`checks/`](checks) and add an example it must accept
   and one it must refuse in [`test/`](test). Run `pnpm install`, `pnpm check` and
   `pnpm test`; the schema tests need PostgreSQL 15 or later installed (`PG_BIN` names its
   `bin` folder) and start a cluster of their own. A new check is a folder with a
   `check.json`, named in a profile's front matter (`checks: a, b`). It holds no Markdown,
   because consumers' CI treats Markdown as documentation and skips its tests. A check of the
   `run` kind exports `run({ app, settings, owner, parseProfile })` from `index.mjs`, where
   `parseProfile` is the runner's reader of a profile. It returns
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
scripts/shared/            code that several checks carry a copy of
test/                      the tests of the checks, of the runner and of the labels
docs/sources/*.md          the sources behind the references, not vendored
CODING_STANDARDS.md        build output: core + tanstack-start
CODING_STANDARDS.*.md      build output: the references tanstack-start names
VERSION                    semver, bumped on every content change
CHANGELOG.md               one entry per version
scripts/standards-sync.mjs the vendored, self-contained runner: sync, check, init, baseline
scripts/build.mjs          rebuilds CODING_STANDARDS.md; --check for CI, checks included
scripts/labels.mjs         reads the label of each rule, for the build
```
