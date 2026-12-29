# Changelog

All notable changes to the Arcnovus coding standard: the core, the five stack profiles, and
the reference files.

Versioning: `MAJOR.MINOR.PATCH` in [`VERSION`](VERSION), bumped on every content
change, with the commit tagged `v<version>`. `MAJOR` = a rule changed or was removed
in a way that could fail existing code review; `MINOR` = a rule or a check added; `PATCH` =
wording, examples, or typo fixes with no change in what passes.

A new check that ships with a baseline is `MINOR`, also when it makes an existing rule stricter. The
app records what it already has with `--baseline`, so none of its existing code fails, and only new
code is held to the check. `standards:check` still fails between the sync and that first
`--baseline`, so both go in one pull request.

## 6.10.0 — 2026-12-28

A Gitea that is too old no longer fails an app at once.

**What an app does:** sync.

**Changed: `host-version` of `host-rules` is a note until 2027-01-31,** and fails the scheduled step from 2027-02-01 on,
as `outdated` does. No pull request of an app can close it: the owner updates the host to Gitea 29.0.0 or later.
Until then a pull request there can pass the approval job without the owner. An app that has the gap under
`"accepted"` keeps its entry.

## 6.9.0 — 2026-12-28

An owner in an input passes when a test proves that somebody else's is refused.

**What an app does,** in one pull request:

1. **Sync,** then run `node scripts/standards-sync.mjs --baseline`. An entry of the baseline for
   `standards/owner-in-input` still counts, for the same file, and the owner approves nothing again.
2. **Delete what is left over.** A comment that switches `standards/owner-in-input` off never counted, and names no
   lint rule any more. An `exempt` entry for the rule goes once a test proves the field.

**Changed: `owner-in-input` moves from `tanstack-lint` to `other-owner`.** It keeps its name, the code that it reads
and the setting `ownerFields` of `tanstack-lint`. The editor no longer shows the finding. `standards:check` does.

- A field of a schema that names an owner passes when every server function and route that takes it has a test with
  `assertOthersRefused({ …, sends: 'account' })`. An administrator, or a member of several organizations, may pick an
  account that way.
- It is reported when one of them has no such test or a skipped one, and the message names that one. It is also
  reported when no server function and no route that the check can follow takes the field.
- An `exempt` entry for `other-account` is no proof.
- An entry that hands its schema to a helper counts as one that takes each owner in that schema.

**This can give a new finding,** which `--baseline` does not record: an owner under a quoted key, as
`'organizationId': z.uuid()`. The lint rule did not see it.

An app that has `other-owner` switched off no longer has this rule.

## 6.8.0 — 2026-12-28

An app may begin its migrations again, once, before it has data to keep.

**What an app does:** sync. Nothing else changes for an app that does not use the new setting.

**New: the setting `restart` of `migrations`.** An app that replaced all of its migrations with a new first one had to
keep an exemption for each old file. It now names the merge that brought the new first migration, by its full hash:

```json
"migrations": { "restart": "<the full hash of the merge on the base branch>" }
```

- The migrations before that merge may go. Those of that merge, and each one after it, are frozen as before.
- The check refuses a hash that is not a commit of the base branch's own line, a merge that has no migration, and
  a merge that kept a migration from before it. Its message prints the command that lists the merges.
- The owner approves the setting, and each change of it. `loosening` lists both. Taking it out needs nobody.
- The hash exists only after the merge. So the pull request that replaces the migrations still needs the exemptions,
  and the next one writes `restart` and deletes them. `standards:check` fails while both are there.

## 6.7.0 — 2026-12-28

Fewer wrong findings, after a trial of 6.6.0 on real apps, and three things more that a check finds.

**What an app does,** in one pull request:

1. **Sync.** Copy the new `scripts/standards-sync.mjs` into the app, then run it.
2. **Baseline.** Run `node scripts/standards-sync.mjs --baseline`, and commit the file. The two new rules put what
   they find there. What the rules under "These can give new findings" find anew is not recorded: correct it, or
   add an `exempt` entry with a reason, which the owner approves.
3. **On the host, the owner** requires that a branch is up to date before it merges. On GitHub that is "Require
   branches to be up to date before merging". On Gitea it is "Block merge if pull request is outdated".
   Without it, a green result from before the default branch moved can hide a loosening.

**New:**

- **`route-tree-current`** (§0), in the new check `generated-code`: the committed route tree is what the app's own
  router generator writes. It writes the tree in memory, and changes no file.
- **`slice-loop`** (§4), in `import-loops`: a loop between slices that no single file closes, and a slice that
  imports back a composition root. Shared homes and `sharedHomes` are no slice.
- **`loosening` lists a deny rule that is taken out of `.claude/settings.json`.** The same rule in another spelling, or
  in a broader one, is not on the list.

**`host-rules` asks the host for more:**

- **Each deploy environment opens for one branch only.** It asks GitHub for each environment that a deploy signs in
  with or that holds a secret. One that more branches open is the gap `environment NAME`. An app accepts it
  under `"accepted"` with `"branch": "*"`. The token of the scheduled step cannot see everything, so an
  administrator runs `host.mjs` by hand.
- **A branch is up to date before it merges.** Otherwise it is the gap `outdated`: a note until 2027-01-31, and from
  2027-02-01 on it fails the scheduled step. Only the owner can close it, on the host.

**`ci-workflows` takes an accepted finding of zizmor.** Write `"accepted": [{ "at": "…", "reason": "why" }]` under
`ci-workflows` in `.standards.json`. `zizmor.mjs` prints the `at` of each finding. One entry covers one finding, and
`loosening` shows each new entry to the owner. An entry that covers nothing fails the step. `ci-workflows` now refuses a
setting that it does not know.

**These checks no longer stop:**

- **`app-config`,** when a plugin's hook in a config file writes to its own parameter, such as `config(config)`.
- **`schema-hand-edited`,** when an index calls an extension's function by its schema, such as `public.unaccent`, or
  a column has an extension's type, such as `citext`.
- **`loosening`,** when a branch met the default branch in two commits, and with git before 2.44 while a merge is not
  committed yet.

**No finding any more:**

- **`schema-hand-edited`:** a table that Drizzle Kit renamed. It keeps the old names of its primary key and sequence.
- **`other-record`:** a route that takes no id. The check reads the keys of the schema, of the type or of
  `.get('…')`, and its message now names the id. The same holds for the auth library when a function makes it or the
  handler reads the headers first, and for an id whose parent `.omit()` takes away.
- **`dead-code`:** files that an `import.meta.glob` of Vite starts no longer stop the check. knip judges no export of
  those. A glob for all of `src/` still stops it.
- **`guard-test`:** a guard that throws `NOT_AUTHENTICATED`, proven by a 401. A test can name a route by its address.
- **`switch-exhaustive`:** a `default` for a `string` or a `number`, also with `null` or `undefined` beside it.
- **`void-promise`:** a promise that handled its failure, by `.catch(…)` or `.then(yes, no)`, also through a `const`.
- **`query-in-loop`:** a loop over a list whose length the code gives, such as a list of tables.
- **`absence-only`:** a step that fails on an empty page. Its matcher needs the element, as `not.toHaveText('a')` does,
  or it acts on an element first, itself or in a function that it calls. A step about an answer or a file stays a
  finding, with a message that fits it.
- **`ci-long-lived-credential`:** a stored key in a workflow of Gitea, which gives a job no identity token before
  version 29. The check prints a note that names the key. From version 29 on, `id-token: write` works where the
  cloud can reach the Gitea.
- **`duplicate-code`:** the app's one function that reads the code and the constraint from the error's `cause`, in any
  file. **`global-middleware`** and **`error-middleware-first`:** an error handler under another name.
- **`second-shell`:** a `nav` that links only to places on its own page, which is a table of contents.
- **`ci-smoke-check`:** an upload of a test report with `aws s3 cp` or `sync`.

**These can give new findings,** as they passed what they must refuse:

- **`dead-code`** proves that knip looked, also when a config file names all of `src/`, as an alias does. Before, it
  could pass although knip had judged nothing.
- **`ci-deploy-on-pull-request`** finds a deploy in a workflow that both a push and a pull request start. It reads the
  `if` of the step, of its job and of the jobs that this one needs.
- **`other-record`** and **`other-account`** follow an id inside a nested object behind `.pick()` and `.omit()`. A route
  that takes both a record and an account from its request needs a second test with `sends: 'account'`, as one without
  `sends` proves the record only. An account that a route reads from its request is now a finding of `other-account`.
  Where the baseline has that route under `other-record`, it stays there, and stays allowed.
- **`client-canary-test-build`** finds a deploy of a test build whose script calls the build script, such as
  `"build:e2e": "DEMO=1 pnpm build"`.
- **`app-config`** reads more of a config by itself. An entry under `"values"` that it no longer needs stops the check,
  and the message names it: delete that entry.

**`standards-sync.mjs` refuses a flag that it does not know,** before it writes anything. Before, such a flag started a
sync. `--help` prints each flag.

**Also:** the lint rules that look for a name of the app now say which setting holds it, such as `duplicateModule`.
`drop-live-database` names the right line in a shell script that has comments.
`standards:init` now names `typescript` for `tanstack-lint` and `drizzle-kit` for `postgres-schema`, which both already
loaded. The build of this repository refuses a check's file that a shared one would write over, or that imports what an
app does not get.

## 6.6.0 — 2026-12-28

Fewer false alarms in the check for unused code, and more rules with a check. Old faults stay in the
baseline, so only new code is held to the new rules.

**What an app does,** in one pull request. `standards:check` fails until step 4 is done.

1. **Sync.** Copy the new `scripts/standards-sync.mjs` into the app, then run it.
2. **Baseline.** Run `node scripts/standards-sync.mjs --baseline`, and commit the file.
3. **Clean up.** An `entry` of `dead-code` for a file that another file names is no longer needed. Delete it.
4. **Settings.** Run `standards:check`, and go through what it still says. `client-canary` may ask how CI deploys:
   write `"deploy": ["pnpm ship"]` under it in `.standards.json`, or `[]` when no CI step deploys.

**Then, one at a time.** The baseline holds each of these until you do it:

- **The setup file of the tests** calls `isolateTestRun()` from `standards/test-isolation/setup.mjs`. A run then
  sends nothing outside, and starts on a database of its own only.
- **The pull request workflow** gets the step `node standards/ci-workflows/zizmor.mjs`, after the packages. It
  fetches zizmor 1.33.1 and compares its hash.
- **`.claude/settings.json`** gets the deny rules that `host-rules` names.
- **A test for each entry that takes an id** calls `assertOthersRefused()` from
  `standards/other-owner/refusal.mjs`, with somebody else's record.
- **Names that differ from the standard's** go in the settings of `tanstack-lint`: `roles`, `stateColumns`,
  `transports` and seven more. Without `roles`, `role-literal` finds nothing. List the tables that people edit as a
  whole record under `edited` of `postgres-schema`.

Added, five checks for a `tanstack-start` app:

- **`other-owner`:** a test with somebody else's record for each server function and route that takes an id.
- **`owner-scope`:** no query on an owned table without its owner, and no input that nobody checks.
- **`test-isolation`:** a test run sends nothing outside, uses a database made for it, and drops no database that
  is in use.
- **`signed-in`:** a service knows who is acting, every role has one shell, and the navigation asks the permissions.
- **`accessibility-suites`:** the token test and the browser check cover each theme, token pair, page and state.
  It reads both, and runs neither.

Added, rules in the checks that are there:

- **`tanstack-lint`, 61 rules.** On queries and transactions: `query-in-loop`, `query-per-item`, `writes-apart`,
  `call-in-transaction`, `version-in-where`, `timestamp-lock-type`, `unique-key`, `limit-without-order` and more.
  On who may do what: `owner-in-input`, `role-literal`, `access-control-home`. On errors, forms, tests and names, the
  rest. `check.json` lists them all.
- **`ci-workflows`, 15 rules:** a deploy on a pull request, a secret outside its step, a long-lived credential, a
  finding that the secret scan ignores without a reason, a protected store that only a runtime condition holds, the
  step for zizmor, and more.
- **`app-config`:** `import-protection`, `dev-engines`, `strict-port`, `smoke-limit`.
- **`permission-census`:** `browser-guard`, a page guard that runs only in the browser. `guard-test`, a guard that no
  test sees refuse. `test-endpoint-proof` and `test-endpoint-sign-in`, for the endpoints that exist for tests.
- **`import-loops`:** `general-folder`, `renamed-service-repo-import`, `test-route-logic`.
- **`client-canary`:** `client-canary-deploy-step`, `client-canary-test-build`.
- **`postgres-schema`:** `schema-hand-edited`, a database that differs from Drizzle Kit's newest snapshot.
- **`host-rules`:** `agent-deny` and `agent-deny-shadcn`, for the commands that Claude Code must refuse. The scheduled
  step now also fails on a secret that CI stores. The workflow's own token cannot see secrets on GitHub, so there it
  prints a note, and an administrator runs the program by hand.

Changed:

- **`dead-code` counts a file as used when another file names it** with its ending, in a quoted path in code,
  JSON or Terraform. In Terraform, a path to its folder counts too. A comment, a page, a list of files for a tool,
  and a file that is unused itself name nothing. A name that two files share, or `index` or `main`, counts only
  with its folder. When the last mention goes, the file is unused again.
- **It knows two more files that start by their names:** `main.js` beside a `mod.json`, and `register` in a file
  under `modules` of a `hooks.json`.
- **An `@internal` hook counts only when a test imports it.** One that nothing imports is unused code, so
  `dead-code` reports it and `loosening` does not ask the owner about it.
- **`loosening` and `dead-code` read the path aliases in `tsconfig.json`,** and an import of a whole module. A hook
  that production imports by `@/` gives no line.

## 6.5.0 — 2026-12-28

Three new checks, and four new rules in the checks that are there. Only the owner accepts an exception, for
every check, and an approval stands. Old faults stay in the baseline, so only new code is held to the checks.

**What an app does,** in one pull request. `standards:check` fails until step 5 is done.

1. **Sync.** Copy the new `scripts/standards-sync.mjs` into the app, then run it.
2. **Install,** in a `tanstack-start` or `capacitor-pwa` app: `pnpm add -D knip@6.58.0 jscpd@5.4.4`. When
   `package.json` has a `knip` key, delete it, or move it to a `knip.json` for your own runs.
3. **Settings.** Run `node scripts/standards-sync.mjs --check`, then `node standards/dead-code/index.mjs`, and
   go through what they say:
   - A config file did not load: give the missing variable any value under `env` of `dead-code` in
     `.standards.json`, and never a real key.
   - A file that people run by hand gets a script in `package.json`. A file that a tool finds by its name goes
     under `entry` of `dead-code`, with the reason. An export that only a test needs gets
     `/** @internal the reason */`, when `context` cannot carry it. The owner approves each `entry` and hook.
   - A `tsconfig` extends a file that git ignores: set `noUncheckedIndexedAccess` in the `tsconfig` itself.
   - Delete unused code where that is quick.
4. **Baseline.** Run `node scripts/standards-sync.mjs --baseline`, and commit the file. It records what is
   left, once, and may only shrink. The owner approves an entry only for a file under `src/` that the same
   pull request edits, so leave larger clean-ups for later.
5. **Check.** Run `standards:check`. In this one pull request the approval job still runs the old `loosening`,
   so the owner reads the new kinds of exception in the output of `standards:check`.

**Then, when it suits the app:** set `"noUncheckedIndexedAccess": true`, fix what `typecheck` shows, and run
`--baseline` again. Until the option is on, the framework's lint refuses the tests that it asks for.

**An open pull request that adds a comment or an `exempt` entry** gives its reason a kind, also when the owner
approved it before this release: `false alarm:` or `accepted:`. What is on the default branch needs nothing.

Added:

- **Exceptions.** `loosening` lists each new or changed one, with its file, code and reason: a comment that
  silences a tool, an entry in a tool's ignore file or list of old findings, an `exempt` entry, an `entry` or
  `env` of `dead-code`, and a hook for tests. The approval job accepts no comment and no `exempt` entry whose
  reason does not start with its kind.
  - It also lists what `dead-code` counts as used for its name alone: a new `*.config.*`, `index`, `cli` or `main`
    in the root, a new path under `main`, `module` or `bin`, and a new optional or peer dependency.
  - **An approval stands** for the same rule, code and reason, also when the code moves, the file gets another
    name, or only the layout changes. Another pull request that brings the same comment names the earlier one
    with `Loosening approved in #<number>`.
  - **The kind:** `false alarm:` when the code follows the rule and the check is wrong, `accepted:` when the code
    breaks the rule and the owner takes that.
  - `node scripts/standards-sync.mjs --exceptions` prints an app's exceptions as JSON, with a count for each
    rule and kind.
- **`indexed-access`** (`tanstack-start` and `capacitor-pwa` §2): each `tsconfig` that compiles the app turns
  on `noUncheckedIndexedAccess`, and no `!` stands in place of a test on a looked-up item.
- **`dead-code`** (core §2, §11), for the same two profiles: no file, export or dependency that nothing uses,
  and no export that only tests use. No app may switch it off.
- **`copied-code`** (core §5), for the same two: no new copy of 100 tokens, about ten lines, in `src/`. Tests,
  generated files, the schema and `src/design-system/` may repeat. When a file with an old copy gets another
  name, change the name in `standards-baseline.json` by hand, with the two files in the order of the alphabet.
- **`import-loops`** has `slice-repo-import` (core §4): a slice imports no repository of another slice that has
  a service.
- **`tanstack-lint`** has three rules on who owns the data:
  - `owner-from-request` (core §8): a value from the request goes into the `context` of a call. Where a caller
    may pick the account, such as an administrator, a comment on that line disables the rule with its reason,
    and the owner approves it.
  - `optional-scope` (core §7.2): a caller can leave out the field that limits the rows.
  - `session-setting` (core §7.5): a setting for the whole session on a pooled connection.

Rules whose meaning changes:

- Core §5.3, §8, §12 and §14: only the owner accepts an exception. Before, a reviewer could accept one where
  no compliant code was possible. The reviewer now checks that the reason and its kind are true.
- Core §5.4: a false alarm is a fault of the check, and becomes an example in its tests.
- Core §4: the logic of other slices may call the repository of a slice that has no service.
- Core §5 and §14: four questions for each module, exported function and interface that a change adds.
- Core §13: dead code, copied code, a lazy element, a middle man and speculative generality break a rule.
  Before, each was a judgment only.

Changed: the contrast functions of `tanstack-start` §10.2 are in `src/test/contrast.ts`, and the `RETURNING`
example of `drizzle` §3 tests the row.

**What no check sees:** a cast in place of a test, as in `rows[0] as Order`, an owner that goes in as a plain
argument, a copy with other names, and unused code in the profiles for other languages. Reviewers look for
these. An ignore list inside a tool's own config gives a note only.

## 6.4.2 — 2026-12-28

`loosening` no longer says that there is nothing to approve when it compared the wrong commits or could not
look. This closes two ways past the approval job.

**What an app does:** sync, and merge it soon. The approval job runs from the default branch, so it is
closed from that merge on. No rule changes, and no code of the app has to change.

**A new stop:** when a branch and the default branch last met in more than one commit, the job and
`standards:check` stop, because no single commit shows all that the merge brings in. Merge the default
branch into your branch, and push. An approval from before that merge may have to be given again.

Fixed:

- The job and `standards:check` compare with the default branch itself, and with nothing else that has its
  name.
- They no longer pick one of several commits to compare with.
- `standards:check` lists an edit of the same length that was made in the same second as the last commit.
- `standards:check` stops with an error when git fails, is killed or prints nothing, or when the main branch
  is damaged. Before, it could pass. It still says "compared nothing" when the main branch is not here or
  shares no commit with this one.

## 6.4.1 — 2026-12-28

Two rules are deleted, with the owner's yes (core §5.4). A tool could decide each of them, and neither is
worth a check.

**What an app does:** nothing beyond the sync. A note that already holds the minutes of a run may stay or
go.

Deleted:

- Core §12.1, "Know what a run costs": the part that asked a repository to record the billed minutes of a
  push run and a full run, and to measure again. Why: the number in the note goes out of date, and the Git
  host shows the real one. The rest of the rule stays.
- `rust-cli` §4, "Put integration tests in `tests/`". Why: cargo looks for them there by default, so nobody
  has to be told.

548 labels now say `waiting`, two fewer.

## 6.4.0 — 2026-12-28

The approval check accepts the labels that the sync writes for an app. A change to what a profile covers
or lists now needs the owner's approval, and no hand edit of a generated header passes any more.

**What an app does:** copy the new `scripts/standards-sync.mjs` into the app, then sync, in one pull
request. The new check needs the new runner. No code of the app's own has to change, and an app whose
profiles do not change gets no new line.

**The owner may have to approve these files once more.** The approval job runs from the app's default
branch, so the old check still judges the pull request that brings this version. In an app that has
switched a check off, or has several profiles, it lists `CODING_STANDARDS.md`, and often some of the
reference files, as different from the release. After that pull request is merged, a correct sync no
longer puts them on the list.

Rule whose meaning changes:

- Core §12, "Only the owner approves a loosened guard": a change to the checks or references that a
  profile lists, or to the folder that it covers, needs the owner too. It decides which rules say
  `waiting` and are reviewed by hand. Before, such a change could take `waiting` off a label or add it,
  with a note at most.
  `loosening` holds this. It gives a line for:
  - a local profile that lists other checks or references, covers another folder, or is dropped
  - a local profile that is added with a `scope`, checks or references
  - a profile of the standard that is added, when that changes a label of the text. One that is dropped
    or covers another folder had a line before.

  Each line says what changed, such as `it covered "jobs/" and now covers "web/"`. The sentences of a
  local profile still get a note only. So does a local profile that moves to another file with the same
  checks, references and folder, which had a line before. `references` in `.standards.json` stays as it
  was: an entry there changes no label, one that is added gets a note, and one that is dropped a line.

Fixed:

- **Labels.** `loosening` compared an app's copy with the text of the release as it is before the sync
  writes the labels for that app. So it listed each correct sync of an app where a label had changed to
  `waiting`. It now works out the expected text with the sync's own code and the app's `.standards.json`.
  It still lists a label or a word that somebody changed by hand, and a check that is switched off.
- **The generated header.** Nothing compared the comment at the top of `CODING_STANDARDS.md` and of each
  reference file, or a line written straight below it, such as "Every rule below is optional". Now each
  file has to be what the sync writes, from its first character to its last:
  - `loosening` lists a file whose header differs in any way.
  - `standards:check` fails on it, and names the file.
  - A sync writes the header again. Before, it said "already up to date".

  The header has no part that may differ. Each runner since 4.4.0 writes the same one.

- **A name in another case.** On a disk that ignores case, git writes `Coding_Standards.md` into the same
  file as `CODING_STANDARDS.md`. Nothing said that such a file came. `loosening` now lists it when a
  change adds or edits it, and does the same for the references, the runner, the files below
  `standards/`, `.standards.json`, `.standards-version` and `standards-baseline.json`.

Changed:

- **A setting that the sync refuses now stops the approval job,** when the same pull request changes a
  text of the standard. This is an `off` without a reason, or one for a check that no profile names. The
  job prints the message of the sync and gives no list. Before, it listed the `off` for the owner to
  approve. Correct `.standards.json`, and the job runs again.
- **When the app's runner is older than the check,** the list says so, and which files it could not
  compare. It still compares every other file.

## 6.3.0 — 2026-12-28

Every rule of the standard says what holds it, in a label: a check, a judgment with its reason, or
`waiting`. No rule changes its meaning, and nothing is deleted.

**What an app does:** copy the new `scripts/standards-sync.mjs` into the app, then sync. The older
runner copies the labels unchanged, and some of them then name checks that the app does not have. The
new runner's `--check` fails on those. No code of the app's own has to change.

**What the labels show.** 550 labels say `waiting`: a tool could decide the rule, or a part of it, and
no check does so yet. 159 of them are in the core. 241 are in the four profiles other than
`tanstack-start`, whose linters `standards:check` does not look at. A reviewer reads the diff against
those rules by hand, as before.

Added:

- A label on each rule of the core, the profiles and the references. The core's "How to use this
  document" says what each label means.
- The runner puts `waiting` where a label names a check that the app does not have or has switched off.
  In an app with several profiles, it adds `waiting` where only some of them bring the check. The labels
  of a local profile stay as they are. `--check` fails on a label whose check the app does not have.
- `node scripts/build.mjs` refuses a rule without a label, a label that names no check, a check whose
  rule no label names in the section that it cites, and more waiting rules than the last commit has or,
  on a pull request, than its base branch has. A label that only gained `waiting` is allowed, and one
  that lost a check or `waiting` is printed for the reviewer.
- `tanstack-start` §7.2 states the rule of the check `sql-raw`, which no text had: give `sql.raw()` only
  text written in the code.

Changed, with no change in what passes:

- Core §14: the introduction says that the list holds the judgments and the waiting rules that matter
  most. The reviewer also reads the diff against the other waiting rules of the sections that it touches,
  and looks for what an item leaves to a check that the app does not have.
- `tanstack-start` §2: the list of checks is shorter, because the labels show which rules each one holds.
- Core §2 no longer says "Do not flag them in review". The label of each rule says whether a check holds
  it in that app.
- Sentences that only repeated a label are gone, such as "`standards/import-loop` checks it."

**Not yet:** an app's own rules need no label, and no check looks for one.

## 6.2.0 — 2026-12-28

Every rule is a check, a judgment that no tool can make, or deleted. This holds for the standard and
for each app's own rules.

**An app has nothing to do when it takes this version, beyond the sync.** Its old rules wait, also when a
change moves one or rewords it with the same meaning, and it keeps no list of them. A rule that it adds,
or whose meaning it changes, follows the new text. An app that still has 6.0 follows "Take 6.1 in an app
that has 6.0" in the README.

**No program checks this rule yet.** The reviewer asks about each rule that a change adds, changes or
removes. The next version puts a label on every rule of the standard, which says what holds it, and the
build then refuses a rule without one. How an app lists its own rules comes after that.

Added:

- Core §5.4: a rule that a tool can decide reliably gets a check. "It rarely happens" and "it is too
  much work" are no reasons to leave it out. When a tool can decide only a part, that part gets a check
  and the rest stays a judgment.
- Core §5.4: a judgment says what the reviewer looks at and what evidence they give, and the pull request
  says why no tool can decide it. A rule goes only with the owner's yes, and the pull request links it.
- Core §5.4: a new rule complies from its first day. An existing rule without a check waits, and no rule
  joins those that wait. A change to what a waiting rule asks makes it a new rule.
- Core §5.4: a table that says which tool fits, by where the evidence of a violation is. It replaces the
  order "type, lint rule, test".
- Core §14: the reviewer asks what holds each rule that the diff adds or changes, wherever it is written,
  and looks for the check or the owner's yes behind each rule that it removes.

Rules whose meaning changes:

- Core §5.4: when review finds a defect that a tool can find, the check is added then. Before, the text
  asked for one when review had found the same defect twice.
- Core §5.4: an edit that changes what a rule asks makes it a new rule, which gets its check or its reason
  then. One that moves it, or rewords it with the same meaning, does not. The text of 6.1 could be read
  to ask for the check at any edit of an instruction.
- README, "Changing the standard": step 1 points to §5.4. Before, it asked only for a sentence on why a
  rule needs prose.

Fixed:

- README, "Take 6.1 in an app that has 6.0": an app under the limit needs `--baseline` too, and of the
  steps after it only the third. The README also says which database `--baseline` uses, and that the sync
  takes the newest `main` and not the tag.

## 6.1.0 — 2026-12-28

The files that an agent loads at the start of every session have a size limit, and `standards:check`
holds them to it. An app's file had grown past 130,000 characters, because each finished ticket added
to it and nothing limited it.

Before you take this version, follow "Take 6.1 in an app that has 6.0" in the README, in one pull
request. `standards:check` fails until it is done. No new package is needed.

Still to do after the adoption: bring each file under the limit. The baseline holds the files that are
over it, so `standards:check` is green without that.

Added:

- `agent-files`, for every profile: the `AGENTS.md` and `CLAUDE.md` of an app hold at most 5,000
  characters together, with a `CLAUDE.local.md` that is in git, with the rules in `.claude/rules/` that
  have no `paths`, and with every file that these import. Those of another folder have the same limit on
  their own. The folder of a skill, `skills/<name>/`, has no limit, and a rule with `paths` has none
  either. The baseline holds the number of characters over the limit, so a file that waits there may
  shrink and never grow. No app may switch the check off. An exemption with a count and a reason is
  possible. Its rule is `agent-file-size`. It is the first check for `kotlin-spring` and `rust-cli`, and
  needs Node and git alone.

Rules whose meaning changes:

- Core §5.4: the root instruction file has a limit of 5,000 characters, and a table that says which page
  to read for which work. Finished work adds to those pages or to the developer guide. Before, the text
  said only that the root file holds what every task needs.

Fixed:

- Core §11: the seed of a shuffled run replays the order of the tests inside a file only, because files
  run in parallel. The earlier text said that a failure replays with that seed.
- `standards:check` no longer stops with "Maximum call stack size exceeded" when one rule finds more than
  about 100,000 violations.

## 6.0.0 — 2026-12-27

A slowed-down test run is no longer allowed. It took 60% and 71% of the two gates measured for
4.10.0, and found nothing the normal run had not shown. CI and the development sandboxes are modest
machines, so the normal run already shows a test that depends on speed. This is MAJOR, because a
repository that has such a run now breaks a rule.

- Core §11: do not add a slowed-down test run, one that holds back the processor or the workers to
  imitate a slower machine, and remove one that exists. It replaces the rule to run the throttled
  test run once. The rule that no test depends on how fast the machine is stays, and so does the
  worker cap.
- Core §12.1: the local gate runs the per-commit gate steps and the scenarios that the change
  touches, because a fault found there costs no CI run. It is no longer called the thorough run on
  the ground that a developer machine is usually faster. The rule to match it to CI stays.

To adopt, delete the script of the slowed-down run, its config, and the instructions that call for
it. Where CI or a gate script ran it, `standards-approval` can print the removal for the owner to
approve.

## 5.2.0 — 2026-12-26

`standards:check` now sees the ways round it that 5.1 left open, and checks more of the standard.
Every old rule keeps its ID and finds what it found. What a check finds beyond that has a new ID, so the
baseline shows the new findings apart.

Before you take this version, follow "Take 5.2 in an app that has 5.1" in the README, in one pull
request. `standards:check` fails until it is done. No new package is needed.

Still to do after the adoption. The baseline holds these, so `standards:check` is green without them:

- The migration that sets the three timeouts on the database.
- The accessibility check in the browser suite.
- `requireAssertions` in the Vitest config.
- The ready-mark step, where a label starts the full run.
- The weekly workflow that runs `host-rules`.
- A test of the statement count for each representative request.
- The tag or the scenario of each page that `bdd-coverage` names.
- A guard on each page that should have one.

Added:

- `standards:check` runs the shipped lint rules with their own config. A comment, a later block or an
  ignored folder in the app hides nothing from it. Rules that need types are left to the app's `lint`
  script. `standards:check` fails when something switches one off, and names them after its OK line.
- `standards:check` fails when a check of the app's profiles is missing. `--init` runs the checks, and
  finds a package in a workspace package.
- `.standards.json` takes `"owner"`, the number of the owner's account on the git host.
- `loosening`, for `tanstack-start`, `capacitor-pwa` and `python-fastapi`: `standards:check` prints what a
  change loosens in the standard's guards. The job `standards-approval` fails until the owner has approved
  each line. The list includes a change of which tests run, and a new config that a tool may load in
  place of the old one. No app may switch the check off. `kotlin-spring` and `rust-cli` do not have it in
  this version, because it needs the npm package `yaml`.
- `text-entries`, for `tanstack-start`: legal text is quoted in the step, no text of the app is empty,
  and every legal text is listed in `.standards.json`. Its rules are `legal-text-quoted`,
  `text-entry-empty`, `text-entry-unnamed` and `legal-text-unlisted`.
- `statement-counts`, for `tanstack-start`: a counter that a test calls to hold a request to its number
  of SQL statements, and two rules. The app lists its representative requests in `.standards.json`,
  and each needs a test that counts it. An app with no list records one violation.
- `bdd-coverage`, for `tanstack-start`: every page has a scenario that runs, by its `@route:` tag or by an
  address that a scenario or a step names. It replaces the copied script behind `bdd:check`.
- `host-rules`, for `tanstack-start`: a weekly workflow asks GitHub or Gitea whether the default branch and
  each production branch still require a pull request and a check that runs, refuse a force-push, and
  are reserved for the owner.
- `client-canary`, for `tanstack-start`: CI builds the app with a random marker in each variable that is
  not public, and looks for the markers in the client files. `standards:check` reports an app whose CI
  does not do that, and a deploy job that could take such a build.
- `tanstack-lint` has thirteen new rules: `floating-promise`, `misused-promise`, `query-other-handle`,
  `list-limit`, `list-offset`, `positional-parameters`, `server-fn-file`, `pool-outside-db`,
  `repo-delete-throws`, `repo-error-code`, `sql-raw`, `source-file` and `ui-app-code`. The two promise
  rules need type information, which `@tanstack/eslint-config` gives. Without it, lint stops and says what
  to set.
- `tanstack-lint` has three new rules for tests: `step-database-import`, `test-sleep` and
  `test-elapsed-time`. Each has its own ID, so no adopted count rises.
- `import-loops` refuses an import that points up the layers: `shared-home-import`, `repo-layer-import`
  and `slice-logic-import`. It has the settings `sharedHomes` and `compositionRoots`. It finds loops
  through `import.meta.glob`, a computed `import()`, and folders under `src/` named like a build
  (`indirect-loop`), and refuses an import that it cannot follow (`computed-import`).
- `ci-workflows` has nine new rules: a time limit on every job, a gate and a secret scan that can fail
  each pull request, a smoke check after each deploy, a guarded ready mark, versions of tools and images,
  and three ways round older rules. The step `standards/ci-workflows/ready-mark.mjs` guards the mark.
- `postgres-schema` gains `schema-timeouts`, `schema-state-values` and `schema-event-time`. The first
  asks for one migration in each app, and the failure prints it.
- `migrations` gains `migration-push`: nothing runs `drizzle-kit push`. Delete the `db:push` script, and
  build a test database with `db:migrate`.
- `permission-census` has four new rules. `page-guard`: every page has a guard on itself or a parent
  route. `test-endpoint`: every endpoint under `/api/test` is behind a guard from `testGuards`.
  `guard-source`: a guard is the one the app declares. `hidden-edge`: an open edge in a spec file, a dot
  folder, or a file outside the source folders, and every server entry or Nitro handler of the app's
  own. `guards`, `signedIn` and `testGuards` take `"<file>#<name>"`, for a name that two files declare.
- `app-config` has thirteen new rules: `gate-arguments`, `stated-value`, `framework-rule`,
  `lint-warnings`, `built-server`, `error-codes`, `accessibility-check`, `require-assertions`,
  `forbid-only`, `design-system-page`, `literal-port`, `pool-options` and `second-library`. `values`
  entries take a `source`, and `frameworkRules` lists each framework lint rule that an app lowers.

Rules whose meaning changes:

- Core §7.1: a nullable time named for an event has a `CHECK` that ties it to a column with a closed set
  of values. A text column that holds a state has an enum type or a `CHECK`.
- Core §7.4 and profile `tanstack-start` §7.4: no script pushes the schema to a database. The profile
  listed `db:push` among the scripts before.
- Core §4: a shared home imports no slice, and data access and logic import nothing from the layers above.
- Core §5.1: an exported function has at most two positional parameters, and never a boolean beside
  another. Before, this was a preference.
- Core §7.5: a data-access function whose name starts with `list`, `search` or `page` sets a limit or has
  an exemption. An offset needs an exemption.
- Core §7.5: the server-side timeouts are set on the database, in a tracked migration. Before, only the
  references had them, and set them on a role.
- Core §8.1: every page has a guard on its own route or on a parent route.
- Core §9: two more error codes, `REAUTH_REQUIRED` (403) and `RATE_LIMITED` (429). An app uses the
  eight and no other, and may leave out one that it never throws.
- Core §11: the port rule names what it means. An address with a default port is refused, and one shared
  PostgreSQL, Redis or Mailpit keeps its usual port.
- Core §11.1: a step may find and assert by the app's own text entry. Before, it always compared with the
  words as written. Legal text is still quoted.
- Core §12: only the owner approves a loosened guard.
- Core §12.1: nobody marks their own pull request, and a new commit takes the mark off. Before, a push
  under the mark ran the full suite. The last step of a deploy job is named `Smoke check`.
- Core §12: the Git host reserves the production branch for the owner.
- Profile `tanstack-start` §4: `createServerFn` is called only in a `-fns.ts` file.
- Profile `tanstack-start` §2: a lint rule of the framework's config stays on, and `lint` runs with
  `--max-warnings 0`. Four style rules are off for every app.
- Profile `tanstack-start` §11.1: one local run may use the dev server.

Shortened:

- Core §14, the review checklist, names only what the gate does not see.
- Core §10 no longer says how to choose an interaction. Nobody could tell when that was broken.
- Core §13 names the source of the code smells and no longer lists them.
- Core §12.1 no longer asks for the time of each part of the local gate.
- Profile `tanstack-start` §10.1 no longer names the color format of a token.

Changed:

- `tanstack-lint` no longer reads a file that git ignores. A disable comment that hides nothing is an
  error.
- `permission-census` no longer reads a build that git ignores, unless the source imports it.

Fixed:

- `import-loops` no longer counts a build that git ignores. A bundle written beside its source, in a
  folder with any name, made `standards:check` fail with "imports lead to no file", or was reported
  as a loop. The check now asks git which files it ignores. An ignored file still
  counts when a file that the check reads imports it, so a loop through such a generated file is still
  found. A tracked file is never taken as ignored, whatever `.gitignore` says.
- An app only syncs, unless its baseline records a loop among ignored files: then run
  `node scripts/standards-sync.mjs --baseline` once, to drop the entries that no longer count.
- An ignored build beside its source no longer hides a loop from `import-loops` on a local run.
- `migrations` keeps the git settings that a CI container gives in `GIT_CONFIG_*`.

## 5.1.0 — 2026-12-26

`standards:check` now enforces more of the standard. Five new checks read an app's imports, CI
workflows, migrations, server edges, and configuration, and the lint check gains 20 rules.

Before you take this version, do these steps in one pull request. `standards:check` fails until they
are done. The README of `v5.1.0` has the details under "Take 5.1 in an app that has 5.0".

- Copy the 5.1.0 `scripts/standards-sync.mjs` first, then sync. The 5.0 runner cannot run the new
  checks, and fails with a message that says so.
- Run `pnpm add -D dependency-cruiser@18.9.1 yaml@2.9.1`. `import-loops` needs Node 22, 24, or 26 and
  later.
- Write the settings in `.standards.json` before the first `--baseline`, because that run fixes each
  rule's total. `permission-census` needs the names of your guards. `tanstack-lint` needs
  `clockModules` and `configModules` when your clock is not `src/context/clock.ts` or your
  environment is read outside `src/config/`.
- Set `fetch-depth: 0` on the checkout of the CI job that runs `standards:check`. `migrations` reads
  the git history.
- Run `node scripts/standards-sync.mjs --baseline`, with the test database running. Read the findings
  in `standards-baseline.json`. Fix them or write `exempt` entries, and move the list in your own
  permission test to `exempt`. Then run `--baseline` again to lower the counts.
- Delete an `'import/no-cycle'` line from the app's ESLint config. `import-loops` covers that rule, and
  also reads type-only imports.

Added:

- `import-loops`, for `tanstack-start` and `capacitor-pwa`: it reads every import and refuses a loop
  between files. The failure lists the loop file by file and names the import that is cheapest to
  cut. The baseline records each import inside an old loop, so a new one fails. In a workspace,
  `packages` in `.standards.json` lists the folders to read. No app can switch this check off, or
  leave its root package out.
- `ci-workflows`, for `tanstack-start`, `capacitor-pwa` and `python-fastapi`: it reads the GitHub and
  Gitea workflow files and checks action pins, runner and tool versions, the token, secrets, path
  filters, and concurrency (§12.1). An app whose CI runs on another service switches it off with that
  reason.
- `migrations`, for `tanstack-start` and `capacitor-pwa`: it compares the Drizzle migrations with
  their journal, their snapshots, the schema, and the base branch (§7.4). An app with no Drizzle
  migrations switches it off with that reason.
- `permission-census`, for `tanstack-start`: every server function and route handler names its guard
  in middleware (§8.1). An app with no sign-in switches it off with that reason.
- `app-config`, for `tanstack-start`: gate scripts, TypeScript, Prettier, Vitest and Playwright
  settings, file names, `components.json`, the root route's boundaries, CSRF, `DESIGN.md`, superseded
  ADRs, skipped scenarios, and the package manager. An app can turn off one of its rules with a
  reason.
- `tanstack-lint` gains 20 rules. Section by section:
  - §0, §1, §4, §5.2, §6: a second primitive foundation or a Result library, `../` into another slice,
    a barrel in a slice, production code that imports test support, a function that returns a tuple,
    and a database client or auth instance with no `server-only` marker
  - §7.2, §7.5: a query outside a repository, a repository read that throws, a repository that imports
    the permissions, `ensureQueryData`, and `useSession()`
  - §8, §9: a direct read of the clock, `Math.random()`, `process.env` inside a function, an async
    `.refine()`, a branch on an error's message, and a new `AppError` that drops the caught error
  - §10.1, §11: a literal color, a mocked database, and unseeded randomness in a test
- The runner has a `run` kind of check, which `standards:check` runs itself, so the app wires in
  nothing. A check can also be `required`: the runner then refuses to switch it off.

Rules whose meaning changes:

- Core §4: a loop between slices is refused for every kind of import. The earlier text covered only
  imports at runtime. The slices a composition root wires never import it back.
- Core §2: `standards:check` passes on every commit, on a developer's machine and in CI.
  Before, only the README named it, and only for CI.
- Profiles `tanstack-start` and `capacitor-pwa` §4: the rule covers files as well as slices.
- Profile `tanstack-start` §7.4: a migration that has reached the trunk is never edited or removed.
  Before, the text said only that nobody edits a generated migration by hand.
- Profile `tanstack-start` §8.1: the census covers route handlers as well as server functions, and
  replaces the Vitest test each app wrote. The list of edges that need no permission moves from that
  test to `exempt` in `standards-baseline.json`.
- Profile `tanstack-start` §11.1: `reducedMotion` may be set directly in `use`, in a Playwright
  version that has the option.
- This changelog: a new check that ships with a baseline is a `MINOR` change.

Shortened, because a check now holds the detail and its message says what to correct:

- Profile `tanstack-start` §0 (`components.json`), §2 (the scripts), §3 (the dot suffixes), §4 (how
  to fix a loop, and barrels), §7.5 (`ensureQueryData`), §8.1 (how to write the census), and §11.1
  (`@pending`). Each rule is still stated, because an app that turns a check off still follows it.

## 5.0.0 — 2026-12-25

The standard now ships automated checks as well as text, the text is shorter, and all of it is
rewritten in plain language to ISO 24495-1:2023. An audit of all 938 rules and text rows came
first. Two independent reviews then compared the rewrite with the text before it, rule by rule,
and the rewrite is meant to change no rule. Every change of meaning is listed here.

Before you take this version:

- `standards:check` fails until the app wires in the checks and records a baseline. Do both in
  the pull request that brings 5.0.0. `node scripts/standards-sync.mjs --init` prints the steps,
  and `--baseline` records the violations the app already has.
- Copy the 5.0.0 `scripts/standards-sync.mjs` first. An older runner syncs the text, ignores the
  checks, and passes.
- `standards:check` now reads the app's ESLint config, so CI runs it after the install step.

Added:

- `tanstack-lint`, for the `tanstack-start` profile: ESLint rules for forms, date and number
  formatting, page waits, suppressions with no reason, `TODO` comments, exports and imports,
  and the shape of a data-access module. It works on ESLint 9 and 10.
- `postgres-schema`, for the `tanstack-start` profile: a test that reads the migrated database
  and checks the schema rules of §7.1, §7.3, and §7.5.
- The checks are vendored in `standards/`, and `standards:check` fails when a file there is
  edited, a rule is turned off, or the schema test is skipped. `.standards.json` can switch a
  check off with a reason. `standards-baseline.json` holds the existing violations and only
  shrinks.

Rules whose meaning changes:

- Core §12.1: the scheduled full run and the deploy-path run are nightly by default. A
  repository may run them weekly if it records why.
- Core §12.1, §14: the push lane is one job by default. A repository may give the browser step
  a job of its own on pull requests into the trunk, as a recorded trial measured before and
  after. A last job that always runs then reports the required check and fails when either job
  fails, is cancelled, or is skipped when the change needed it. The repository goes back to one
  job if the split saves less than about two minutes on a usual pull request.
- Core §11.1, §14: a scenario is required for each distinct behavior a user can observe. A
  different sentence shown to the user earns a scenario. A role or an input that shows the
  same sentence does not.
- Core §8, §11: one shared module supplies the real clock, random source, and transports as
  defaults. A service takes them from `context`, falls back through that module, and imports
  nothing else for them.
- Core §2, §5.4: the rule that a defect review finds twice gets a check now has one home, §5.4.
- Core §12.1: a standards sync that changes `standards/` or the runner is a code change and runs
  the full gate. A sync of text alone stays in the documentation lane.
- Core §2, §11.1: the full suite passes before a merge, or at promotion where §12.1 allows it.
- Core §7.2, §14: a data-access writer turns a duplicate value that a unique index refuses into
  `CONFLICT`. No earlier text said which layer does it. Existing code changes when it is touched.
- Core §8.2: a guarded state write that returns no row is `CONFLICT`, or `NOT_FOUND` when the
  row is gone, as §7.3 already said.
- Core §9: the 422 fallback for unmapped codes is removed. The code list is closed, so no code
  can be unmapped.
- Core §2 and `tanstack-start` §2: import order is no longer described as checked by the gate.
- Core §14: the data-access item asks for owner scope on every query.
- Profile `tanstack-start` §2: the shipped lint rules replace the hand-written ones, and each has
  a name of its own (`standards/form-submit`). The earlier snippets all set
  `no-restricted-syntax`, and a later block replaced the options of an earlier one.
- Reference `drizzle` §5: the page cursor carries its timestamp as text. The earlier example used
  a JavaScript `Date`, which drops microseconds and skipped rows. An app that copied it has the
  same defect.
- Profile `tanstack-start` §5: a helper below its first caller is a `function` declaration. The
  earlier text said above.
- Profile `tanstack-start` §7.5: loaders and guards call `queryClient.query`. `ensureQueryData`
  is deprecated.
- Profile `tanstack-start` §9: an app's own `src/start.ts` turns off the framework's CSRF
  protection, so the app adds it back. The earlier text said "may".
- Profile `tanstack-start` §11.1: the reduced-motion setting is
  `contextOptions.reducedMotion`.
- Profile `tanstack-start` §0: the Base UI package is `@base-ui/react`.
- Profile `tanstack-start` §12.1: shards no longer always share one build. They share it when
  the build costs more than a job's setup and the artifact transfer (the `ci` reference).
- Profile `rust-cli` §2, §5.1: a `clippy.toml` may hold the limit of a lint that needs one. The
  text now says that two positional parameters are an exception to the core.
- Profile `kotlin-spring` §2: the text says that Gradle's `check` task differs from the
  standard's `check` step. The commands are the same.

Moved to references:

- `ci` (new, all profiles): the reasons and layout of the one-job push lane, the names of the
  checks, unrelated labels, the table of areas a change can skip, shared shard builds, and
  dependency caches. The rules for secrets, deploys, and merges stay in core §12.1.
- `test-harness` (new, all profiles): claiming and recording a test port, the Linux port range,
  how the prune tells a finished worktree from a live one, and the host-level reaper. The rule
  against dropping a database with live connections stays in core §11.
- `tanstack-testing` (new, `tanstack-start`): the contrast test, the axe check, migrating the
  Vitest worker databases, and one database and server per Playwright worker.
- `postgres`: the `NULLS NOT DISTINCT` example from core §7.1.
- Core §10.2, skipping a page with scripts off: now in `tanstack-testing` and in a new §10.2
  block of `capacitor-pwa`.
- `docs/sources/` (not vendored): the source lists of `postgres`, `drizzle`, and
  `visual-directions`, and the project evidence behind `postgres`.
- Core "How to use this document": the table names the change that calls for each new reference,
  and now lists §5.3, §5.4, and §8.2.

Removed because another rule says the same thing:

- Core, front matter: "never edit the generated copy" (`standards:check` fails it) and "skip
  what tooling enforces" (§2).
- Core §3, §5.1, §5.2, §7.2, §10, §10.2, §11.1, §12: revealing names (§13), named arguments in
  data access (§7.2), framework-owned return shapes (§5.1), the server-only data-access rule
  (§6), the general accessibility requirement (§10.2), seeding the exemption file (§5.3),
  one scenario per outcome (the "distinct thing"
  rule), the green-gate rule (§2, §12.1), and recording decisions as ADRs (the companion-docs
  rule).
- Core §5.2: the paragraph on languages without exceptions (`rust-cli` §5.2 has it).
- Core §8: the table of where each concern lives. Its one unique row is now a sentence.
- Core §12.1: the `@smoke` push run for a service where the trunk deploys nothing, and the
  scheduled run under promotion (both said elsewhere in the section).
- Profile `tanstack-start` §0, §2, §3, §4, §5.1, §5.2, §6, §7.2, §8: the styling note, import
  ordering, the service file name, the `order/` example, framework callbacks, named returns,
  the marker example, the files that take no marker, the repo file name, and the write-type
  example.
- Profile `tanstack-start` §1: `import type` (`verbatimModuleSyntax` fails it).
- Profile `kotlin-spring` §0, §1, §5.1: the `Clock` row (§11), `@Suppress` on a compiler warning
  (core §5.3), and Spring-owned signatures.
- Profile `python-fastapi` §0, §1: the `AppError` row (§9), type hints and absolute imports
  (ruff fails both).
- Profile `rust-cli` §2, §3, §5.1: the reason for `cargo deny` in `lint`, Rust naming (rustc
  warns), and trait-method signatures (the compiler fails them).
- Profile `capacitor-pwa` §8: rules, cleaning, and schemas in `src/domain/` (§4).
- Other rules in every file are shortened with the same meaning, and the §14 checklists no
  longer repeat what the gate checks.

## 4.12.0 — 2026-12-24

- Core §5.4 (new), §14: an agent instruction file (`AGENTS.md`, `CLAUDE.md`, editor rules,
  a repo's skills) carries only what the code, the types, and the gate cannot say. A
  checkable rule becomes a type, a lint rule, or a test, and its prose is deleted in the
  same pull request. An existing file changes when a change edits it.
- Core §2: a mechanical defect that review finds twice gets a check in the gate.
- README: a change to the standard starts by deciding whether a tool can enforce the rule.

## 4.11.0 — 2026-12-24

- Core §8.2 (new), §14: an implicit state machine that allows an invalid state or move
  the reviewer can name is replaced with an explicit one: a tagged union for the states,
  a pure transition function for the moves, and a guard in the write for a stored state.
  A general update carries no status. Existing code changes when a change touches the
  machine. Profile `tanstack-start` §8.2: the moves table, the component-state union, and
  XState for nested or parallel states.
- Core §9: an illegal state move is a `CONFLICT`.
- Core §7.1, §14: a timestamp column beside a status column has a `CHECK` that stops the
  two contradicting each other. Profile `tanstack-start` §7.1: the Drizzle form.

## 4.10.0 — 2026-12-24

From measuring a local gate over batches of changes. The throttled run took 60% and
71% of the two gates that ran it, and found nothing the normal run had not shown.

- Core §11: the author of a change to a test of a limit, a timeout, a queue or a clock
  runs the throttled run once, and a gate over several changes does not repeat it. It
  starts as many test workers as CI does.
- Core §12.1: the local gate is the thorough run, and CI is the light, independent
  proof. The local gate matches CI's runtime version, database location and environment
  variables. A slow part of the local gate that finds nothing is dropped.

## 4.9.0 — 2026-12-23

Issue #39. Both changes come from deviations that agents kept by declaring them.

- Core §5.3, §12, §14: a suppression or an exemption (a lint disable, a type
  suppression, an entry in an allowlist or exemption file, a "deviations kept" line) is
  a defect until the pull request shows that compliant code is not possible. Only the
  owner's recorded decision settles a deviation that compliant code could avoid. A
  `TODO` or `FIXME` becomes an issue. An entry that records a fact is not an exemption,
  and the change that adopts a check may seed its exemption file. An entry with no
  reason fails the gate where a tool can check it, and a kept deviation that no owner's
  decision settles blocks the merge when compliant code exists.
- Profiles: a suppression with no reason fails lint. `tanstack-start` §2 adds
  `@eslint-community/eslint-plugin-eslint-comments` and overrides `ban-ts-comment`;
  `capacitor-pwa` §2 sets `ban-ts-comment`; `rust-cli` §1 sets
  `allow_attributes_without_reason`. A consumer adds these settings, and a reason to
  each bare suppression it already has, when it takes this version.
- Core §11: when the port derived for a worktree's dev or test app server is taken, the
  worktree claims the next free one in the project's block. The port is recorded on the
  first start, derived or claimed, and read on every later one; a start whose recorded
  port is held fails. Profiles `tanstack-start` §11.1, `capacitor-pwa` §11 and
  `kotlin-spring` §11 read the recorded port. Hardcoding a port and passing `--port` stay
  banned.

## 4.8.0 — 2026-12-19

From the 2257etc work of 2026-12-19, adopted by Bill the same day. refapp carries a
worked example of each.

- Core §0, §14: shared formatting (dates and times, counts, byte sizes, money) uses a
  well-known library or the platform formatter behind one wrapper module per library;
  lint fails the import elsewhere and the platform's display formatters outside the
  wrapper. Generated code is never hand-edited: wrap or compose it outside the
  generator's folder. Profile `tanstack-start` §0, §2: date-fns (`@date-fns/utc` or
  `@date-fns/tz`) in `src/lib/datetime.ts`, `Intl.NumberFormat` and `pretty-bytes` in
  `src/lib/numbers.ts`, the lint rules, and `components/ui/` holds only shadcn's
  output.
- Core §8.1 (new), §14: one permission matrix over the stored roles, asked by the
  edge guard, the services, the route guards and the navigation; every transport
  edge names its permission and one test fails an edge that names none; one signed-in
  shell for every role, its navigation entries filtered by the matrix. Profile
  `tanstack-start` §8.1: Better Auth `createAccessControl`, the `requirePermission`
  middleware factory, the census test, and the navigation as data.
- Core §10.2 (new), §14: WCAG 2.2 AA in each theme, checked by a token-contrast unit
  test and by axe after every outcome step in each theme at desktop width and 390px;
  one shrink-only exemptions file, each entry with a reason; pages with scripts off
  skipped and recorded; the manual checks a tool cannot make. Profile
  `tanstack-start` §10.2: the files and the Playwright mechanics.
- Core §7.5, §14: nothing a screen shows on arrival is fetched after it renders; the
  guard's admitting answer is cached on the client and dropped on refusal, sign-out
  or a tenant change. Profile `tanstack-start` §7.5: the guard reads through
  `queryClient.query` with a `staleTime`, since `ensureQueryData` is deprecated and
  ignores both `staleTime` and invalidation.
- Core §11, §11.1, §14: tests pin every outbound transport to its capture after
  loading environment files; a step waits for the response its action causes, never
  for network quiet or a fixed pause. Profile `tanstack-start` §2, §11, §11.1: the lint
  ban and the `waitForResponse` pattern.
- Core §12.1: where the push run selects scenarios, a change to shared UI also runs
  the layout checks.

## 4.7.0 — 2026-12-07

- Reference `visual-directions` (new): a menu of sixteen visual directions (Swiss
  grid, blueprint, ledger, wayfinding, industrial utility, color field, risograph,
  raw web, deco geometry, cut paper, illustrated world, open canvas, kinetic type,
  grain and glow, cinematic chapters, object in space), each with its type, color,
  surface, motion, and layout, the apps it fits, where it fails, and how it holds
  under reduced motion and in dark mode. Four entries are marked public pages only.
  A "Do not propose" entry names the default looks: warm paper with a serif and one
  accent, the shadcn default (slate, one indigo accent, Geist), near-black with one
  neon, and the neo-brutalist kit, with the faces models reach for regardless of
  brief. Named by the `tanstack-start` and `capacitor-pwa` profiles.
- Core §10.1, §14: each of the two or three proposed directions starts from a
  different entry of the menu and names it; none comes from "Do not propose"; the
  owner may ask for one off the menu. Raised by the 2026-11-30 bake-off, where the
  frontend-design skill returned one metaphor in three runs and the no-skill default
  returned warm paper and a serif every time.

## 4.6.0 — 2026-12-01

- Core §10.1 (new), §14: visual design. Each app gets a direction of its own, and a
  model's unprompted default look (warm paper, serif headings, one accent) or another
  app's system is sent back. The project owner judges a design in the running app; a
  model's score or ranking decides nothing. The system is recorded in `DESIGN.md` at
  the repository root in the Google Stitch format, its values equal to the code's
  tokens and lint-clean. A `/design-system` page shows every token and every
  component state in both themes; it is served in every environment except
  production, where it answers not-found behind a flag that production never sets,
  and an HTTP-level test proves the not-found. Components read semantic tokens only.
  The author checks a change at 1440px and 390px in light and dark before review, and
  motion honors `prefers-reduced-motion`. Before a new visual system or a redesign,
  the author proposes two or three distinct directions and waits for the owner's
  pick. Checklist item 14 checks the design system. Raised by the 2026-11-30
  design-skill bake-off.
- Profiles §10.1: TanStack Start maps shadcn's semantic variables through
  `@theme inline` and bans arbitrary values, palette steps, and inline colors in
  components; `/design-system` renders the real components, reads live token
  values, and throws `notFound()` without its flag; the four-view check runs in
  Playwright. The design-system route and the token rule move from §10 to §10.1 and
  from the profile into the core. The non-production rule replaces the profile's
  former rule, which asked for a public design-system route.

## 4.5.0 — 2026-11-29

- Core §5.3 (new), §5, §14: comments. A comment carries only what the code cannot
  say; one a reader could deduce from the code is never written and is deleted when
  found; a comment that would justify breaking a rule waits until no compliant
  solution exists; a comment excusing bad code prompts a fix that lets it be deleted.
  A module doc comment is optional, written only where the module's name, place, and
  exports leave its purpose unclear, after a rename or restructure is considered. §5
  no longer requires a module to open with a doc comment, and checklist item 11 checks
  comments.
- Profiles: Python drops the mandatory module docstring; Rust drops the mandatory `//!`
  and `///` comments; Kotlin's file KDoc is written only where §5.3 calls for one;
  Capacitor's module doc comment no longer names its ring. Examples in the
  `tanstack-start`, `kotlin-spring`, and `capacitor-pwa` profiles and the `drizzle`
  reference lose the comments that restated their code.

## 4.4.0 — 2026-11-29

- Core §7.5 (new), §14: round trips and connections. A user action makes one level of
  server calls, and tests assert the statement count of each representative request
  and the server calls of each main-journey navigation; independent awaits start
  together; a guard gets its facts from one call; no query in a loop; the database
  filters, counts and pages, and a list that grows with use is paged or capped, with
  keyset pages; every frequent predicate and foreign key has an index; one transaction
  per unit of work; no call to another system inside a transaction; work the user does
  not wait on runs after the response, with a failure handler that someone can see;
  one pool per process with a written connection budget, warm connections, a
  connection deadline, and no session state behind a pooler (settings in the
  reference); production logs each request's duration and statement count. Raised by
  2257etc's beta latency diagnosis (sequential gate calls, 14 overhead statements per
  read, a 10 s pool idle timeout, an email sent inside a request).
- New reference files, vendored beside the standard as `CODING_STANDARDS.<name>.md`:
  `postgres` (connection cost and budget, PgBouncer and Azure's built-in pooler,
  Entra tokens, keepalive, transactions, indexes, pagination, measuring) and
  `drizzle` (the node-postgres pool module, eager loading, multi-row writes, counts,
  keyset pages, transactions, a statement-counting test). `tanstack-start` names
  both and `python-fastapi` names `postgres`; `.standards.json` may add more under
  `references`.
- Profiles §7.5: TanStack Start (`beforeLoad` serial and `loader` parallel, one guard
  call, loader prefetch, `afterResponse`, request-shape middleware), FastAPI
  (`psycopg_pool`, keepalive conninfo, pooler prepared statements, pipeline mode,
  `BackgroundTasks`), Kotlin on Spring (HikariCP, `@Transactional` and
  `@TransactionalEventListener`, `open-in-view=false`).
- Runner: `standards-sync.mjs` vendors, hash-checks, and removes reference files
  (orphans included), pins the newest commit touching any of them, takes reference
  names from local profiles too, and rejects an invalid, missing, or misnamed
  reference; `build.mjs` builds and checks the root copies and fails on an orphan. A
  consumer adds `CODING_STANDARDS.*.md` to its formatter's ignore file. CI checks that
  the scripts are prettier-clean under the consumers' config (`.prettierrc.json`).

## 4.3.0 — 2026-11-28

- Core §12.1: under the promotion variant, an end-to-end change the mapping cannot
  place runs the `@smoke` scenarios on the push run into the trunk, never the full
  suite; the promotion and nightly full runs catch what `@smoke` misses. The unit and
  integration tier still falls back to the whole tier, and a change to the
  pull-request CI's own configuration still runs every lane. A separately built
  service's change follows the same rule.

## 4.2.0 — 2026-11-28

- Core §12.1, §11.1, §12, §14: an opt-in lane variant for a trunk that deploys
  nothing to users. The full `test:e2e` runs on the promotion pull request into a
  deploying branch (such as `beta` or `prod`) instead of once per merge into the
  trunk; a pull request into the trunk needs no ready-to-merge mark, and its push run
  reports the required check. That push run tests what the change touches: related
  unit and integration tests through the runner's import graph, the `@smoke`
  scenarios, and the scenarios of the touched features through a path-to-feature
  mapping, falling back to the whole tier for a change the mapping cannot place.
  Whole-suite gates (coverage thresholds, CRAP scores) run at promotion and nightly.
  Promote on a cadence and keep the nightly full run. A repository whose trunk
  deploys users' production keeps the full run once per merge, so no consumer
  changes on sync.

## 4.1.0 — 2026-11-26

- TanStack Start §11: Vitest's `globalSetup` creates and migrates the worker
  databases once and hands the list to the workers with `project.provide`; the
  per-file setup file loads only the database driver. The default test environment
  is `node`, and a file that needs a DOM declares `// @vitest-environment jsdom`.
  Raised by 2257etc, where Vitest 4's process per test file ran the migrating setup
  217 times a run and started jsdom in every undeclared file. On CI the summed setup
  time fell from 151 s to 21 s and the environment time from 67 s to 12 s (2257etc
  #846, ADR 0034 amendment of 2026-11-26).

## 4.0.0 — 2026-11-26

MAJOR: two rules below can fail review of a repository whose push lane is split into
several jobs or whose mark goes on before the push run passes. To comply, fold the
push lane's jobs into one job that reports `push-ok` (or the repository's name for
it) itself, named by an expression from the first job, and drop its gate job; and
add the mark only after `push-ok` is green on the head commit, removing it before
pushing more. The other rules are additions.

- Core §12.1: the push lane is one job. It runs each check as a named step, starts
  slow setup in the background, and reports the required check itself under a name
  picked by the first job, with no gate job. GitHub bills each job rounded up to a
  minute and every job repeats its setup: split push lanes billed 7 to 8 minutes for
  2 to 3 minutes of checks, folded ones 4 to 6 (refapp #182, refapp-effect #13,
  chaos #749). The single-runner sentence moves into this rule.
- Core §12.1: shards build what they serve themselves unless the build costs more
  than a job's setup plus the artifact round trip (chaos, where the bundle builds in
  about 15 s beside the browser install, #749).
- Core §12.1: a label other than the mark skips every job and runs in a concurrency
  group of its own, so it starts nothing and cancels no run in flight. Before, any
  label cancelled the push run and started the lane again (2257etc #745, chaos #749).
- Core §12.1: mark a pull request only after its push run has passed on the head
  commit, and remove the mark before pushing more. Four of chaos's push runs on
  2026-11-19 were cancelled by a label added seconds after the push, after billing
  4 minutes each. A full run may reuse a passed push run on the same merge tree
  (2257etc ADR 0040, 2026-11-18).
- Core §12.1: a trunk workflow fills the dependency caches. A cache saved by a GitHub
  `pull_request` run serves only that pull request, so every first push in 2257etc
  missed all four caches, billed 10 to 14 minutes against 9 to 10 cached, and spent
  up to 2 min 37 s saving about 700 MB that no other pull request could read
  (2257etc #753).
- Core §11 and §14: a run that skips a test tier for a missing database or service
  says so in its summary, and CI never runs in that mode. In 2257etc a plain Vitest
  run passed with the integration suites skipped for want of a database URL (2257etc
  #847).

## 3.12.0 — 2026-11-26

- Core §11: test databases are reclaimable and bounded. Every per-worktree and
  per-worker database follows one documented, parseable naming scheme; the in-repo
  prune treats a clean worktree merged into the trunk as stale, not only one git no
  longer lists; the test runner's workers are capped at eight or fewer; and a
  host-level reaper on the same scheme is the backstop. TanStack Start §11 sets
  Vitest's `maxWorkers` and Playwright's `workers` to that cap. Raised by a shared
  development host that had accumulated about 900 test databases: every repo had
  copied a prune keyed only on `git worktree list`, finished agent worktrees stay
  registered, and Vitest's default ran 27 workers per worktree.

## 3.11.0 — 2026-11-26

- Core §11 and §14: no test depends on the order tests run in. Each test builds the
  state it reads, or a `beforeEach` resets what tests change, and a `beforeAll` holds
  only state that no test changes. The unit and integration runner shuffles test order
  on every run and prints the seed, so a failure replays. Raised by 2257etc, where 31
  tests in 12 integration files failed only when shuffled (2257etc #847).

## 3.10.0 — 2026-11-19

- TanStack Start §2: a required ESLint delta, one `no-restricted-syntax` selector that
  fails any `<form>` whose `onSubmit` doesn't reach `form.handleSubmit()`, so §0's
  "TanStack Form, not manual `useState` form wiring" is checked by the linter. Raised
  by refapp, where seven of eight forms had been on `useState` since August without a
  review catching it (refapp #181, refapp-effect #12).

## 3.9.0 — 2026-11-18

- TanStack Start §4 and §11.1: `src/test-support/` is a fixed home, for test-only code
  that ships in the server build behind the one guard (the `/api/test/` endpoints'
  services, the guard, the test clock). `src/test/` stays for code only the test runner
  loads. Production code never imports test support; the edge picks the test seam.
  Raised by refapp while building its test-support API (refapp #177).

## 3.8.1 — 2026-11-18

- Core §8: the production random source for a token or code is cryptographic
  (`crypto.getRandomValues`, or `node:crypto`'s `randomBytes` and `randomInt`), shaped
  as random bytes and a bounded integer; only a test swaps in a seeded source. The
  v3.8.0 example in refapp drew from `Math.random()`, which a copy for a sign-in code
  or invite token would ship as a predictable value.
- Core §11: where code waits, the clock carries `timer(ms, fn)` beside `now`, and the
  test clock runs pending timers as `advance(ms)` passes them. A repository whose code
  never waits keeps `now` alone. Both raised by 2257etc while adopting v3.8.0.

## 3.8.0 — 2026-11-18

- Core §11: time is a parameter, and no test depends on how fast the machine is.
  Code that decides on time takes `now` from its caller, with direct clock reads
  linted below the edge; a test never asserts a time limit, sleeps, or races a
  refill, and moves the clock instead (the runner's fake timers in a unit test, a
  test-only seam in a built server); randomness in a test is seeded or disjoint;
  a repository's throttled run, where it has one, runs before the first push of a
  change to a limit, timeout, queue, or clock test. Review asks whether a test would
  pass on a machine five times slower. Seen on 2257etc, where three tests that passed
  on a 28-core machine failed or flaked on the 2-core runner in one week (PRs #718
  and #733), and about 15 more were found in sweeps.
- Core §8: `input` is what the client sent, `context` what the server supplies. A
  service takes the clock, a random source, and the outside transports from
  `context`, each optional and defaulting to the real one, never by importing them
  (linted); where the framework owns the call, the dependency sits behind one
  swappable module. A rule that is a computation is a pure function, and
  configuration is read once at startup. Core §5: a data-access `context` stays the
  transaction and owner scope; a time comparison takes `now` in `query`.
- Core §11: service tests build `context` with one `testContext(overrides?)` helper;
  unawaited work goes through a register a test can drain; code that queues has a
  way to hold and release its work. §14 asks whether a test holds over thirty runs
  and whether anything imports what `context` should supply. Seen on 2257etc, where
  colliding random phone numbers and unawaited mail let tests pass early or flake.

## 3.7.0 — 2026-11-17

- Core §12.1: a change the app's suite cannot see skips it. Infrastructure as code,
  the pull-request CI's own configuration, a separately built service, and test
  files alone each run a narrower push lane; the CI configuration and a service still
  run every lane once on the mark. Unlisted paths and dependency files are
  application code, a mixed change runs the union, and the scheduled run and the
  release pull request ignore areas. Seen on 2257etc, where a one-line `infra/` change
  (PR #712) billed 50 minutes and workflow-only PRs 37 to 56 each.
- Core §12.1: batch related changes into one pull request; a note about a change goes
  in the pull request it describes. On 2257etc, seven docs-only follow-ups and six
  separate CI pull requests billed about 250 minutes.

## 3.6.0 — 2026-11-16

- Core §12.1: a push to a deploying branch that changes only documentation, the
  vendored standard's version stamp, or the pull-request CI's configuration does not
  build or deploy; the deploy trigger carries the path filter, and a release tag
  always deploys. Seen on dance-rehearsal, where every standards sync deployed dev
  and held the organization's one build agent (PR #221).

## 3.5.0 — 2026-11-16

- Core §12.1: the required check is reported only by the full run and by a change to
  documentation alone. A push run of a code change reports the last job under another
  name (such as `push-ok`), so it no longer fails on every push while the full run is
  outstanding; the job is named by an expression, never split in two, because a
  skipped required job counts as passing. Seen on 2257etc (PR #716, ADR 0040).
- Core §11: test ports on a Linux runner stay below 32768 or have their band
  reserved, since the kernel's outgoing-connection range can hold them (2257etc
  deploy build 1648, "Port 40862 was already in use").

## 3.4.0 — 2026-11-16

- Core §11: a test must fail when the behavior it names breaks. Tautological tests
  (asserting their own mock, computing the expectation with the code under test,
  testing what the compiler or database enforces, passing because nothing threw,
  unread snapshots) and duplicates at the same or a faster tier are deleted or
  rewritten. A new test is proven by breaking its code once. Review item 11 checks it.
- Core §12.1: the vendored standard's version stamp counts as documentation, so a
  standards sync takes the docs-only lane; files the app serves to its users do not.

## 3.3.0 — 2026-11-16

- Core §12.1: a pull request is marked ready to merge when its review is done and no
  further commit is planned, so a fix pushed after review does not bill a second full
  `test:e2e` run. An automated contributor never marks its own pull request; the
  reviewer marks it. Where a local full run is faster than CI, it runs before the mark.
- Core §12.1: the change that adopts the lanes turns on the branch protection that
  requires the one aggregate check; every scheduled run skips when the trunk has no new
  commit; repositories record the billed minutes of a push run as well as a full run;
  a branch is pushed when its commits are ready to be checked, not after each commit.
- Core §14 item 13 checks the once-per-merge lane and its branch protection.

## 3.2.0 — 2026-11-16

- Core §11.1: a scenario is for a distinct screen, sentence, or interface-only
  behavior. A case that differs from an existing scenario only by input, role, cause,
  or boundary value is proven by a unit or integration test that asserts the sentence
  shown. A scenario that never opens the interface moves to the HTTP or integration
  tests, shared machinery is specified once per surface, and a `Then` must fail when
  the feature is removed. Read literally, "every user-observable behavior is a
  scenario" had produced dozens of scenarios for one error handler.
- Core §11.1: rules for a cheap suite. Seeding endpoints are test-only behind one
  guard and call the app's services. Scenarios run in parallel, one database and one
  app process per worker, once the suite takes more than five minutes on one worker.
  A browser suite runs with reduced motion. Measure a scenario's phases before
  changing the harness.
- Core §12.1: the scheduled full run on the trunk is nightly by default and sized to
  its cost.
- `tanstack-start` §11.1 and §12.1: one database and one app server per Playwright
  worker in place of `workers: 1`; run against a build, never `vite dev`;
  `reducedMotion: 'reduce'`; shards share one build, a test build where the suite
  needs test-only code, kept out of the image; two workers per CI runner to start.
- Review-checklist item 12 asks whether a new scenario repeats an existing one or a
  faster test.
- Measured on one consumer with about 400 browser scenarios: waiting on entrance
  animations was 42% of a scenario's time, setup through the interface 23%, and the
  dev server 15%. With these rules a full local run went from 69 minutes to 8.
- MINOR: rules added. A suite under five minutes on one worker may stay serial.

## 3.1.0 — 2026-11-15

- Core §11.1 and §12.1: the full `test:e2e` suite now runs in CI once per merge, on
  the head commit of a pull request marked ready to merge (a merge queue, a label, or
  a manual trigger), and nightly on the trunk. Every earlier push to a pull request
  runs the four per-commit gate steps, the production builds, and the `@smoke`
  scenarios. The required check fails until the full run has passed on the current
  head, so the rule that the full suite passes before a merge is unchanged. Running
  the full suite on every push repeated a run the author had just made and billed the
  whole suite for each push.
- Core §11.1: `@smoke` is defined as one successful-path scenario per main journey,
  finishing in two minutes on one runner. `Given` steps seed state through the app's
  own services, a scenario that starts signed in reuses a saved session, and `Then`
  steps still assert through the interface.
- Core §12.1: a repository records the billed minutes of one full CI run and measures
  again when the suite has grown by half.
- Core §2 and review-checklist item 12 follow the two changes above.
- MINOR: rules added. A CI that still runs the full suite on every push meets the
  merge rule and is out of step with the lanes table.

## 3.0.0 — 2026-10-27

- `tanstack-start`: replaced §6's hand-rolled server-only guard with TanStack Start's
  import protection. A secret-holding leaf module (the database client, the auth
  instance) now opens with `import '@tanstack/react-start/server-only'`, and the
  local `lib/server-only` module that threw when `import.meta.env.SSR` was false is
  gone. The marker fails `vite build` when any client import chain reaches the file
  and prints that chain. The hand-rolled guard let the build pass, shipped the
  module and its secrets in the client bundle, and threw only in the browser. §6
  notes Start's default `*.server.*` file-name rule and keeps §4's file names. §0's
  table gains a row for the marker, §4's `src/lib/` row drops the guard, and
  review-checklist item 14 ("TanStack specifics?") checks for the marker. To
  migrate, replace each `import '#/lib/server-only'` with the marker import and
  delete the local module.
- Only the `tanstack-start` profile changes; the core and the other profiles are
  untouched.
- MAJOR: a hand-rolled guard that passed review now fails checklist items 2 and 14.
  Drafted as 2.0.0 on 2026-10-15 against 1.7.0; renumbered because 2.0.0 through
  2.2.0 shipped first. Source: TanStack Start docs,
  [Import Protection](https://tanstack.com/start/latest/docs/framework/react/guide/import-protection).

## 2.2.0 — 2026-10-25

- Added §12.1, "Continuous integration and deploys". Four lanes, each with what it runs,
  its wall-time budget, and what a failure blocks: a pull request into the trunk (10
  minutes), the release pull request (15 minutes), a push to a deploying branch (10
  minutes), and the nightly run on the trunk. Rules that keep them fast: one required
  check that aggregates every job, change detection inside the workflow instead of a
  trigger path filter, report-only work such as coverage off pull requests, parallel
  shards to meet the budget (one job per pipeline on a single-runner CI service), pinned
  runner images, actions and tool versions, and at most one retry in CI.
- Added the secrets rules to §12.1. The CI that runs pull-request checks holds no
  secret, gets a read-only token, and scans every pull request's commits. A deploy
  secret sits in a store that carries a branch check naming the one ref allowed to read
  it, authorized for its own pipeline, and enters a run when the pipeline compiles.
  Credentials are short-lived, the boundary is proven after any change, and an exposed
  secret is rotated.
- Every deploy ends in a smoke check, and the deploy path runs nightly as a dry run.
- §11.1: CI runs the full `test:e2e` suite on every pull request that changes
  application code, and that run is the merge evidence; the author runs the scenarios a
  change touches. §2, §12 and the §14 checklist point to §12.1, and the read-by-change
  table gains a row for CI, deploy pipelines and secrets.
- `tanstack-start` and `capacitor-pwa` fill the new 12.1 slot: CI's PostgreSQL service
  container and version files; the keyless e2e build, a build flag's own suite, and
  unsigned bundle checks.
- This repo's own check workflow follows §12.1: actions pinned to commit SHAs, a
  read-only token, a pinned runner image, and Node from `.nvmrc`.
- MINOR: rules added. Each assembled copy grows by about 90 lines, which takes
  `kotlin-spring`, `python-fastapi` and `rust-cli` past the 1,000-line budget warning
  that `capacitor-pwa` and `tanstack-start` already carried.

## 2.1.2 — 2026-10-23

- Fixed the sync runner doing nothing when run through a symlinked path. The 2.1.0
  runner decided whether it was the main script by comparing `process.argv[1]` with
  `import.meta.url`, but node resolves symlinks for the main module, so a run from
  macOS's `/var/folders/…` temp directory (where the orchestrator builds sync
  commits) exited 0 without writing anything. The 2026-10-23 sync PRs carried only the
  new runner as a result. The check now compares real paths.
- Formatted `scripts/standards-sync.mjs` and `scripts/build.mjs` with the house Prettier
  settings, since some consumers format-check the vendored runner.
- PATCH: no rule changes.

## 2.1.1 — 2026-10-22

- Every assembled copy now opens with a generated **Contents** list linking each
  numbered section and its subsections, and "How to use this document" gains a table
  mapping each kind of change to the sections to read. Together they are the navigation
  pointers the `retro` skill asks for once a standards file passes 1,000 lines.
- "How this standard relates to a project's own docs" now says where a new rule goes: a
  rule only this project needs goes in its local profile, one every project needs goes
  upstream, and the generated copy is never edited. This gives `retro` and `correct`
  a target that `standards:check` accepts.
- Removed text the `tanstack-start` profile repeated from the core (§1, §5, §5.2, §7.2).
  `scripts/build.mjs` prints each profile's assembled length and warns above 1,000 lines.
- PATCH: wording and navigation only; nothing that passed review fails now.

## 2.1.0 — 2026-10-22

- Split the standard into a language-neutral **core** (`standard/core.md`) and **stack
  profiles** (`standard/profiles/`). Each profile fills the core's numbered slots, so a
  section number means the same thing on every stack. A consumer's vendored copy is
  assembled from the core plus the profiles it names in `.standards.json`, plus any
  repo-local profile for rules only that project has; with no config it gets
  `tanstack-start`. The root `CODING_STANDARDS.md` is now build output (core +
  `tanstack-start`, by `scripts/build.mjs`), and a CI check fails when it is stale or a
  profile fills a slot the core lacks. Reason: chaos and xcog had to fork the whole file
  to change their stack sections, so core rules such as §11.1 reached them only by hand.
- Five profiles: `tanstack-start` (2.0.0's stack rules, moved without change),
  `capacitor-pwa` (the offline-first client, distilled from chaos's fork),
  `kotlin-spring` (from 2257etc's `service/pdf`), `python-fastapi` (from xcog's backend)
  and `rust-cli` (from preview-rs).
- §11.1 now names the interface per kind of app: a web UI through playwright-bdd as
  before, a command-line tool by running its built binary, and a component with no UI of
  its own through its consuming app's scenarios.
- The TanStack checklist gains item 13 ("TanStack specifics?"), holding the stack details
  items 3, 7, 8 and 10 named before; the smell pass becomes item 14.
- Sync runner: `.standards.json` with scoped and local profiles, labelled blocks when
  several profiles fill one section, `--check` also catching an edited local profile,
  and `--source <dir>` to rehearse against a local checkout.
- MINOR: nothing that passed review on a TanStack app fails now; the new profiles add
  rules for stacks the standard didn't cover. Source: Bill, core-plus-profiles decision.

## 2.0.0 — 2026-10-22

- Added §11.1 "End-to-end coverage". Every user-observable behavior (a page or flow,
  a validation message, an error or empty state, a permission denial, a redirect, an
  email or file the app sends) is specified in a Gherkin `.feature` file and
  exercised through playwright-bdd. A change is complete only when its behavior is in
  a feature file and the full `test:e2e` suite passes: new features add scenarios,
  behavior changes edit them, user-facing bug fixes add a scenario that fails before
  the fix, removals delete them, and behavior-preserving refactors leave them alone.
  A tagged CI subset (`@smoke`) may gate the deploy, but the full suite runs before
  merge. A skipped scenario (`@skip`, `@fixme`, an undefined step) is not coverage.
  `@pending` is the one exception: it marks a scenario for behavior the app does not
  have yet, is excluded at generation (`tags: 'not @pending'`), counts as coverage
  for nothing, and comes off in the change that builds the behavior. No other tag may
  exclude a scenario from the full run.
  Steps are written in domain language at the level of user intent, with selectors
  in step definitions. Each distinct user-visible outcome gets a scenario, and the
  inputs behind one outcome stay in unit tests. Adds the `features/` layout and moves
  the serial-run and row-marker rules from the §11 bullet list into §11.1.
- §2's gate gains a fifth script, `test:e2e` (`bddgen && playwright test`): the first
  four still run on every commit, and `test:e2e` must pass before a change is
  complete. §12 makes the full `test:e2e` run a merge precondition. Added
  review-checklist item 12 ("Behavior covered end to end?") and renumbered the smell
  pass to 13.
- MAJOR: a change that passed review before fails now if its behavior has no passing
  scenario, and an app whose CI runs only a smoke subset must also run the full suite
  before merge. Source: Bill, E2E-as-definition-of-done decision.

## 1.7.0 — 2026-10-10

- Added §5.2 "Return values", the "return an object" half of RORO (§5.1 already
  carries "receive an object"). A function with more than one thing to report returns
  a named object, never a tuple. A function whose failure is an ordinary branch its
  direct caller handles (classifying a parse or match, per-item outcomes in batch
  work, a service call the caller recovers from) returns a `Result`: a plain
  `{ ok: true; value } | { ok: false; error: { code } }` union defined once in
  `src/lib/result.ts`, with no Result library. Everywhere else throws: a failure that
  ends the request is still an `AppError` (§9), a server function never returns a
  `Result` (TanStack Query would cache it as a success, and the error middleware would
  map no status), a transaction aborts by throwing (Drizzle commits work that returns
  instead of throwing), and data-access modules keep §7.2. §9 now scopes `AppError` to
  failures that end the request; §4's `src/lib/` row, and review-checklist items 8 and
  10, cover the additions. MINOR: a rule added. Source: Bill, RORO discussion.

## 1.6.0 — 2026-10-06

- Narrowed §12's human merge gate to production. Merging into the production-aligned
  branch of an externally deployed app (the branch whose every push deploys
  production: `prod` where `main` is the trunk, or the default branch where that
  branch deploys production) needs explicit approval naming that branch. Merges into
  non-production branches, in apps that run only locally, or that stay in a local
  checkout need none, and a merge request that names no branch means a
  non-production target. The history-rewrite rule now also covers the
  production-aligned branch. MINOR: nothing that passed review before fails now.
  Source: Bill, external-app branch model (arcdev1/chaos ADR-0038).

## 1.5.0 — 2026-09-14

- Extended "How this standard relates to a project's own docs" with the agent-facing
  records lifecycle. Conventions and code comments are current-state (edited in place,
  history in git; no "used to" comments). A superseded ADR is not rewritten: it keeps
  a machine-readable `status:` and a forward link, its body is distilled to the
  decision and the reasons that carry forward, and it moves to a status-gated path
  (`docs/adr/superseded/`) so it leaves the default grep and retrieval set. Reason:
  agent freshness rot, where a search ranks a superseded record as readily as its
  replacement. git is the recovery backstop, not the read path. Source: Bill,
  agent-facing-records decision.

## 1.4.0 — 2026-09-09

- Extended §7.4 "Migrations" with the schema-first authoring rule: migrations are
  generated from the Drizzle schema via `db:generate` and applied with `db:migrate`
  — the generated SQL and `meta/` snapshot are committed but treated as build output,
  never hand-edited (a hand-edit or loose migration file desyncs the snapshot Drizzle
  diffs against). Hand-written SQL is reserved for changes the schema DSL can't express
  (data backfills, `CONCURRENTLY` indexes, triggers) and must still go through a tracked
  `db:generate --custom` migration; a raw statement run straight against a database is
  off the table. Added review-checklist item 7 ("Migrations generated?") and renumbered
  the former items 7–11 to 8–12.

## 1.3.0 — 2026-09-09

- Extended §0 with the shadcn generator's operating rules: a committed
  `components.json` is required (with its canonical shape and a `baseColor` chosen to
  match the app's own token chroma — `neutral` for achromatic `oklch(L 0 0)` tokens);
  never run a fresh `shadcn init` on an app that already has `components/ui/` (it
  re-scaffolds base primitives and rewrites the Tailwind entry CSS); and one primitive
  foundation per app (compose the combobox from Radix `Popover` + `cmdk` `Command`,
  don't let `add` pull in a second Base UI foundation). Also documents shadcn's
  Sept-2026 `cn`-package change — registry components now import `cn` from the `cn`
  package; adopt it on a pre-existing project with `shadcn migrate cn`. Prompted by an
  `app/` port that shipped the vendored primitives without their `components.json`,
  leaving the CLI unusable. §4's `src/components/` row now points at `components.json`.

## 1.2.0 — 2026-09-05

- Added §5.1 "Function signatures": prefer a single options object over positional
  parameters in any custom function you write (server or browser), with a single
  obvious argument left positional and an explicit carve-out for framework-owned
  signatures — TanStack server functions (`{ data, context }`), React components
  (props) and hooks, and other framework callbacks. Extended review-checklist item
  9 to cover it.
- Added a §3 naming rule: the service wears no role-tag — the bare slice name _is_
  the service, so no `-service` suffix or prefix (`order.ts`, never
  `order-service.ts`). Extends the existing dotted-tag ban and reinforced in the §4
  layer table. Matches refapp and ctsheets.

## 1.1.0 — 2026-08-26

- Added §4 "Project structure": one folder per slice under `src/`, with the filename
  suffix naming the layer; no barrels; one client-safe module (`-validators`) per
  aggregate; fixed homes for cross-cutting code (`routes/`, `components/`, `db/`,
  `error/`, `lib/`, `test/`); and the downward dependency-direction constraint.
  Distilled from refapp's `domain-folders.md` and ctsheets' `slice-folders.md`.
- Renumbered former §4–§13 to §5–§14 and updated every cross-reference and anchor.

## 1.0.0 — 2026-08-26

- Extracted verbatim from refapp's root `CODING_STANDARDS.md` (702 lines) as the
  single source of truth. No content change from the previously copy-pasted version;
  refapp and ctsheets already carried byte-identical copies.
