---
name: capacitor-pwa
title: Offline-first PWA with Capacitor
summary: The client of an offline-first app: a Vite React SPA on TanStack Router, installable as a PWA, wrapped by Capacitor, with domain data on the device in Dexie and an optional small server API.
references: ci, test-harness, visual-directions
checks: import-loops, dead-code, copied-code, ci-workflows, migrations, indexed-access, agent-files, loosening
---

<!-- slot: stack -->
The app has two parts. The client is the app and runs offline with no account. A server adds to it
and never blocks it.

- **Client:** Vite, React 19, TypeScript, TanStack Router (file-based, SPA mode: no TanStack
  Start, no SSR), Tailwind CSS v4, Zod. vite-plugin-pwa makes it installable, and Capacitor
  wraps it as the iOS and Android apps.
- **On-device data:** Dexie over IndexedDB is the source of truth. Preferences are in `localStorage`.
- **Server (optional):** a small API on the same origin at `/api/*`. Its own stack rules or
  the app's local profile cover its secrets, tables, migrations, and status mapping.
- **Tests and tooling:** Vitest on `fake-indexeddb`, Playwright with playwright-bdd;
  Prettier, oxlint, `tsc -b`, pnpm.
<!-- /slot -->

<!-- slot: 0 -->
Use this framework primitive for each concern: [waiting]

| Concern                    | Use                                                                                                   | Not                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Routing                    | TanStack Router file routes in `src/routes/`, SPA mode                                                | TanStack Start or SSR loaders; history handling you wrote yourself                        |
| Domain data                | Dexie tables in `src/db/db.ts`, written only through `src/db/repository.ts`, read with `useLiveQuery` | raw IndexedDB; `localStorage` for domain data; a copy held in React state |
| Preferences                | `safeStorage` (`src/lib/safe-storage.ts`), a `localStorage` wrapper that never throws                 | bare `localStorage`, which throws in private mode and sandboxed frames    |
| State shared outside React | a subscribable snapshot (`createStore`, `src/lib/store.ts`) read with `useSyncExternalStore`          | React context for cross-module state; a state library                     |
| Network                    | `fetch` to a same-origin `/api/...` path from a headless `src/lib` module                             | `fetch` in a component; TanStack Query (the device is the cache)          |
| Validation                 | Zod schemas with no `.transform()`, imported from `zod/mini` to keep the bundle small                 | `if` checks scattered across components and parsers; hand-written parsers |
| Offline and updates        | vite-plugin-pwa, `registerType: 'prompt'`, `registerSW` started from `src/main.tsx`                   | a hand-written service worker; `autoUpdate`                               |
| Randomness                 | an injected `Rng` from `src/domain/rng.ts` (Web Crypto by default)                                    | `Math.random` in app logic                                                |
| Analytics                  | `capture(event)` from `src/lib/analytics.ts`, the one module that imports the SDK                     | the analytics SDK imported anywhere else                                  |
| Styling                    | Tailwind v4 semantic tokens from `@theme` in `src/styles.css`                                         | palette utilities (`stone-500`); a hex value in a component               |

**The service worker:**

- **Run it in `prompt` mode.** [waiting] `autoUpdate` reloads every open tab on a deploy and loses what the
  user typed.
- **Check for an update on each return to the foreground**, at most hourly. [waiting]
- **Set `workbox.navigateFallbackDenylist: [/^\/api\//]`.** [waiting] A tapped sign-in link is a navigation,
  and the fallback would answer it with the cached `index.html`.
- **Add no Workbox runtime route for `/api`**, so each call reaches the network. [waiting]

**Capacitor builds.** [note] The website and the native shell are two builds of one source.

- **Write the native build to its own folder.** [waiting] `build:capacitor` runs
  `tsc -b && vite build --mode capacitor` into `dist-capacitor/`, the `webDir` in
  `capacitor.config.ts`. Run `cap sync` only after it, so the web `dist/` never ships in the shell.
- **Put no service worker in the native build.** [waiting] The shell serves its assets from the device, so the
  config sets `VitePWA({ disable: mode === 'capacitor' })`.
- **Separate the bundles with one literal `define`, `__CAPACITOR__`.** [waiting] Declare it in
  `src/vite-env.d.ts`. The bundler evaluates it at build time, so each build drops the other's
  branch.
- **Never change the `appId` once it is published.** [waiting] A new one is a different app, and its users'
  on-device data stays behind in the old one.
<!-- /slot -->

<!-- slot: 1 -->
- **Import through the `#/` alias.** [waiting] It maps to `./src/*` in both the `package.json` `imports` field
  and `tsconfig.json` `paths`.
- **Export named entry points.** [waiting] Use a default export only where a tool requires one
  (`vite.config.ts`, `capacitor.config.ts`, `playwright.config.ts`).
<!-- /slot -->

<!-- slot: 2 -->
**Prettier is the formatter.** [waiting] `prettier.config.js` sets
`{ semi: false, singleQuote: true, trailingComma: 'all' }`.

**TypeScript compiles through project references.** [waiting] One `tsc -b` checks `src/`, the
Node-side configs, and any server package. Every `tsconfig` declares `strict`,
`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`,
`noUncheckedSideEffectImports`, `verbatimModuleSyntax`, and `erasableSyntaxOnly`.

**Every `tsconfig` that compiles the app's source or its tests turns on `noUncheckedIndexedAccess`.** [check: index-option]
`rows[0]`, `byKey[key]` and the `row` of `const [row] = rows` may then be `undefined`. Test the row,
then use it:

```ts
const [latest] = await db.projects.orderBy('updatedAt').reverse().limit(1).toArray()
if (!latest) return null // the page shows its empty state
return latest.name
```

**Never write `latest!`, or cast the row to its type, in place of the test.** [check: index-assertion; judgment] Each one is a
suppression ([§5.3](#53-comments)). It hides the missing row from the compiler, and the screen then
crashes. No check sees the cast, so in review look for `as` on a looked-up value and name the line. In a
test, `assert(latest)` from Vitest is the test of the row.

**oxlint runs the `react`, `typescript`, and `oxc` plugins.** [waiting]

- `react/rules-of-hooks` is an error. [waiting]
- `no-use-before-define` stays off, so lint allows the [§5](#5-module-organization) order. [waiting]
- `typescript/ban-ts-comment` is an error with `'ts-expect-error': 'allow-with-description'`. [waiting] A bare
  `@ts-expect-error` then fails lint ([§5.3](#53-comments)).
- A lint disable gives its reason. [waiting] oxlint has no built-in rule for it.

The five steps are these scripts: [waiting]

| Script      | Runs                                                              |
| ----------- | ----------------------------------------------------------------- |
| `check`     | `prettier --check .`                                              |
| `lint`      | `oxlint --deny-warnings`                                          |
| `typecheck` | `tsc -b`                                                          |
| `test`      | `vitest run`                                                      |
| `test:e2e`  | `pnpm build && bddgen && playwright test`, against `vite preview` |

`test:e2e` builds first because `vite preview` serves whatever `dist/` holds. [note] An out-of-date build
passes scenarios against old code.

**The sync copies eight checks into `standards/`, beside this file.** [check: standards:check] `standards:check` runs them, and
`node scripts/standards-sync.mjs --init` prints what is still to do.

- **`import-loops`** reads every import, and refuses a loop between files
  ([§4](#4-project-structure)). [check: standards:check] A workspace lists its package folders in `.standards.json`. Every app
  runs this check. An app records its old loops in the baseline and never switches the check off.
- **`dead-code`** runs knip, and refuses what nothing uses
  ([§2](#2-formatting-lint-and-types-automated)) and what only tests use ([§11](#11-testing)). [check: standards:check] It
  loads the config files of the app's tools, so one that needs a variable gets a value under `env` in
  `.standards.json`. `entry` there names, with the reason, a file that a tool finds by its name and
  knip does not know, and the owner approves each one. An app records its old findings in the baseline
  and never switches the check off.
- **`copied-code`** runs jscpd, and refuses a new copy of a piece of code in `src/`
  ([§5](#5-module-organization)). [check: standards:check]
- **`ci-workflows`** reads the GitHub and Gitea workflow files
  ([§12.1](#121-continuous-integration-and-deploys)). [note]
- **`migrations`** compares the server's Drizzle migrations with their journal, their snapshots, the
  schema, and the base branch ([§7.4](#74-migrations)). [check: standards:check] An app with no Drizzle server switches it off
  with that reason.
- **`indexed-access`** reads each `tsconfig` with what it extends and refers to, and finds a `!` on a
  looked-up item. [note]
- **`agent-files`** counts the characters of `AGENTS.md`, `CLAUDE.md` and the rules that an agent
  loads ([§5.4](#54-agent-instructions)). [check: standards:check] No app switches it off.
- **`loosening`** lists what a change loosens in these guards, and each new exception, for the owner's approval
  ([§12](#12-version-control-and-workflow)). [check: standards:check] No app switches it off.
<!-- /slot -->

<!-- slot: 3 -->
- **Name a module with dashes (kebab-case), and a component file in PascalCase.** [waiting] The module is
  `safe-storage.ts`. `AccountCard.tsx` holds the one component it is named for.
- **Use a dot only as a tool's delimiter:** [waiting] `__root.tsx`, `routeTree.gen.ts` (never edited),
  `.test.ts`.
- **Use these suffixes only with their fixed meaning:** [waiting]
  - `-controller` is a UI flow with no rendering: a factory returning
    `{ subscribe, getSnapshot, … }`
  - `-store` is a module-singleton subscribable
  - `-pref` is one device preference
- **Reserve `use*` for React hooks.** [waiting]
- **Start every storage key with the app's prefix.** [waiting] `<app>:theme` never collides with a library's
  key on the same origin, and one search finds every key the app owns.
<!-- /slot -->

<!-- slot: 4 -->
The top-level folders are the rings of [§6](#6-server--client-boundary). [judgment: design] A slice is a file named for
its concept in each ring it touches (`src/domain/project.ts`).

| Folder                                         | Holds                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/domain/`                                  | The pure core: domain types, rules, schemas, `rng.ts`, `result.ts`, `app-error.ts`   |
| `src/db/`                                      | `db.ts` (the Dexie schema and version chain), `repository.ts` (the only writer)      |
| `src/lib/`                                     | Headless modules: the shared store module, controllers, prefs, network modules, the backup  |
| `src/hooks/`, `src/components/`, `src/routes/` | Unowned hooks; one component per file; file routes                                   |
| `src/main.tsx`                                 | Wires the modules together: router, service worker, analytics, sync, native wiring         |

- **Import only toward the pure core.** [waiting] `domain` ← `db` ← `lib` ← `hooks` ← `components` ← `routes` ←
  `main`. `db` may import the analytics module, which imports nothing from `db`.
- **No file imports itself back, directly or through other files.** [check: import-loop, indirect-loop, computed-import] This holds
  inside one ring as well as between rings. `import type`, `import()`, and `export … from` count. Old
  loops stay in `standards-baseline.json`, import by import. The check follows
  `import.meta.glob` and an `import()` with a built path, or refuses one that it cannot follow.
- **Never import `db` in a component.** [waiting] Every write then goes through the repository.
- **Add no barrels** (an `index.ts` that re-exports other modules). [waiting]
- **The client and a server package never import each other.** [waiting] The wire contract is JSON at `/api/*`.
<!-- /slot -->

<!-- slot: 5.2 -->
`Result` is `{ ok: true; value: T } | { ok: false; error: E }` with `E extends { code: string }`. [waiting]

- **Define it once, in `src/domain/result.ts`.** [waiting] That is the innermost ring, so every ring can import
  it.
- **Return plain literals**, and add no Result library. [waiting]
- **A network module may return a `Result`.** [note] An offline device or a refused request is an ordinary
  branch for its controller.
- **Throw inside a Dexie `rw` transaction.** [waiting] It rolls back only when its callback throws or rejects.
<!-- /slot -->

<!-- slot: 6 -->
The server-only rule above binds the optional server. [note] The client has four rings. Each ring is a group
of modules with a strict rule about what it may touch.

**1. The pure core (`src/domain/`).** [waiting] It uses no DOM, no Dexie, no React, no `import.meta.env`, and no
import from another `src/` folder. Its one platform API is Web Crypto, which browsers and Node both
have. Randomness arrives as an injected `Rng`. Why: the core is unit-tested with no database or
browser, and moves to another shell unchanged.

**2. The device (`src/db/`, `src/lib/`).** [waiting] It uses Dexie, `safeStorage`, and browser APIs behind guards,
because Vitest imports these modules under Node:

- A module-load side effect checks `typeof window !== 'undefined'`. [waiting]
- A read of `matchMedia`, `navigator.onLine`, or `document` is in a `try`/`catch` with a safe default. [waiting]

**3. The network (the `src/lib/` modules the app lists).** [waiting] Only these call `fetch`:

- **Never await them in the app's core flows.** [waiting] A sync push is debounced and returns at once, and
  `capture()` never throws. Only a request the user starts (a contact form) awaits.
- **Turn a failure into state and a message.** [waiting; judgment] Nothing throws into React. An unsent sync marks itself
  dirty in `safeStorage`, so after a reload it is still sent on reconnect.
- **Never import them below `lib`.** [waiting] Account state never blocks a Dexie write.
- **Resolve the base URL and credentials in one transport module.** [waiting]
  - The web uses a relative `/api/...` with `credentials: 'include'`.
  - The native page's origin is `capacitor://localhost` or `https://localhost`. There the module
    returns the absolute origin from `.env.capacitor` and a bearer token from native secure storage.

**4. The server (optional, its own package).** [waiting] Secrets exist only here. Its stack rules cover its
boundary, including CORS for the native origins.

Two rules apply to every bundle: [note]

- **Each bundle carries only its own platform's code.** [waiting] Load a module that imports a Capacitor plugin
  through a dynamic `import()` under `if (__CAPACITOR__)`. Put the service worker registration under
  `!__CAPACITOR__`.
- **Every `VITE_*` variable is public.** [waiting] Vite inlines each one the code reads (all of them when code
  passes `import.meta.env` whole).
<!-- /slot -->

<!-- slot: 7.1 -->
On the device the store holds documents: [note]

- **The domain type is the schema.** [waiting; judgment: design] A record is a whole aggregate document that embeds its owned
  values. Its id is a `crypto.randomUUID()`, so records from two devices merge.
- **Store a state as a string union in a `status` field.** [waiting] IndexedDB cannot index a boolean. A
  timestamp records when (`archivedAt`). The status records whether (`'active' | 'archived'`).
- **Store an ordered owned collection as an array in its document.** [judgment: design] The array order is the order.
- **Make an indexed unique field required.** [waiting] A unique index skips a record that lacks the field, so
  `&email` never rejects two records that both omit `email`.
- **Index only what a query filters or sorts on.** [waiting; judgment]
- **Make a new embedded field optional.** [waiting] All code that reads it tolerates its absence,
  because older documents and backups lack it.
- **Store timestamps as epoch milliseconds.** [waiting]
- **Keep preferences in `safeStorage`**, out of the backup. [waiting]

**The backup is the guarantee against data loss**, because the data is on one device. [note]

- **Export every domain table.** [waiting] `buildBackup` writes them to a versioned JSON file.
- **Validate the whole file before any write.** [waiting] `parseBackup` does this with Zod.
- **Import as a merge by id in one `rw` transaction.** [waiting] It computes the union in memory (the newer
  `updatedAt` wins), then clears and bulk-writes. A failed import leaves the device as it was.
- **Every backup ever exported still imports.** [waiting] The import code that converts old backups checks
  each document's shape.
<!-- /slot -->

<!-- slot: 7.2 -->
On the device one module does data access: `src/db/repository.ts`. [waiting] It is the only code that writes
Dexie. Every write rule is then in one file, and one search finds every writer.

```ts
export async function renameProject(opts: { id: string; name: string }) {
  await db.transaction('rw', db.projects, async () => {
    const project = await db.projects.get(opts.id)
    if (!project) throw new AppError('NOT_FOUND', PROJECT_MISSING_MESSAGE)
    await db.projects.put(stampUpdated({ ...project, name: cleanName(opts.name) }))
  })
}
```

- **Re-read inside a `rw` transaction on every write**, and write the whole document back. [waiting] A fast
  double tap between a render and its write then loses nothing.
- **Take no `context` argument.** [note] The device has one user, so no owner scope is passed. Dexie joins a
  nested `db.transaction()` to the open one, so no transaction handle is passed.
- **A finder never throws.** [waiting] `table.get(id)` may return `undefined`, because IndexedDB enforces a
  primary key's uniqueness. Any other lookup returns an array, so a duplicate shows.
- **Run guards here even when the UI prevents the state.** [judgment] An import can produce any state.
- **Stamp `updatedAt` on every write, except the backup merge-write.** [waiting] That repository function keeps
  each record's own value for the merge to compare.
<!-- /slot -->

<!-- slot: 7.3 -->
A device document carries no `version`. [waiting] IndexedDB never runs two `rw` transactions on the same table
at once, even across tabs. The re-read inside the transaction is therefore the compare-and-swap.
`updatedAt` orders copies in a backup merge and is never a lock token.
<!-- /slot -->

<!-- slot: 7.4 -->
Dexie has no migration generator. [note] The version chain in `src/db/db.ts` is the record of migrations, and
Dexie runs it on open.

- **Only append versions.** [waiting] Each table or index change is a new `db.version(n)`. Never edit a shipped
  version, because a device that ran it never runs it again.
- **Make each `.upgrade()` idempotent.** [waiting] It guards on the document's shape, so a fresh install skips
  it.
- **Test each `.upgrade()` from the old version.** [waiting] The test writes old-shaped documents through a
  throwaway `Dexie` that declares the chain only up to the old version, then opens the real `db`.
- **Update `parseBackup` in the same change as a shape change.** [waiting] An old backup is the second way into
  the store.
<!-- /slot -->

<!-- slot: 8 -->
- **Write an app action as a repository function.** [judgment: design] It re-runs the schema the form ran, cleans the
  input, applies the rule, and writes. It is the only place where a rule and Dexie meet.
- **Write a UI flow with phases as a `-controller` factory in `src/lib/`.** [judgment: design] Its dependencies are
  injected, so its decisions are unit-tested under Node. A component subscribes and renders.
<!-- /slot -->

<!-- slot: 9 -->
The client has no HTTP edge, so a thrown error ends at the user. [note] It is shown in one place.

- **`AppError` is in `src/domain/app-error.ts`.** [waiting] A rule, the repository, and a `lib` module throw
  `new AppError(code, message, { cause })`. The message is user-facing copy from an exported constant.
- **`messageFor(error)` picks the copy.** [waiting] It returns an `AppError`'s message, and one generic line for
  any other throw.
- **Show the message in an inline banner**, a dismissible `role="alert"` at the top of the page. [waiting] It
  clears on navigation. An error never opens a modal.
- **Catch at the call site when an action is started without `await`.** [waiting]
  `void save().catch((e) => setError(messageFor(e)))` shows the banner, and the rest of the screen
  keeps working.
- **Set `errorComponent` and `notFoundComponent` on the root route.** [waiting] The error component says the
  on-device data is safe and offers a reload.
<!-- /slot -->

<!-- slot: 10 -->
- **Design for a phone first, at 390px.** [waiting; judgment: people] Tap targets are at least 48×48px.
- **Respect the safe areas.** [waiting] The shell and an installed PWA draw under the status bar. `index.html`
  therefore sets `viewport-fit=cover`, and fixed bars pad with `env(safe-area-inset-*)`.
- **Apply the theme before first paint.** [waiting] An inline script in `index.html` stamps the stored choice as
  `data-theme` on `<html>`. Put dark tokens under both `prefers-color-scheme: dark` and
  `[data-theme="dark"]`. The native status bar follows the theme.
- **Android's hardware back button goes back through the router history.** [judgment: people] At the first entry it exits
  the app.
<!-- /slot -->

<!-- slot: 10.2 -->
- **Skip a page whose browser context has scripts turned off**, and have the test record the skip. [waiting] The
  checker runs inside the page. Another scenario checks the same page with scripts on.
<!-- /slot -->

<!-- slot: 11 -->
- **What only tests use is in one of these places:** [check: test-only-export] `src/test/`, a folder named `__tests__`,
  `__mocks__` or `__fixtures__`, a test file, or `e2e/`, `features/`, `playwright/` or `tests/` beside
  `src/`. The check counts scripts and config files as production, and leaves types out.
- **Mark a hook for tests with `@internal` and the reason, in a doc comment right above the export.** [check: test-only-export, loosening]
  The approval job lists each hook that production does not import, and only the owner accepts it.
- **Run device modules on `fake-indexeddb`**, because the shipping engine on the device is IndexedDB. [waiting]
  - It implements the IndexedDB spec under Node, and Dexie runs its real code over it. A unit test
    then exercises real indexes, transactions, and upgrades. The E2E suite runs the browser's own
    IndexedDB.
  - A file starts with `import 'fake-indexeddb/auto'` and clears its tables in `beforeEach`.
  - Never mock Dexie or the repository.
- **The core's PostgreSQL rule binds the optional server.** [note]
- **Run the pure core on a scripted `Rng`.** [waiting] `seqRng([0, 0.5])` sets each draw.
- **Guard the backup with a round-trip test.** [waiting] It fills every table, exports, clears, imports, and
  deep-equals. A fixture file from each shipped backup version still imports.
- **Fake only the true boundary.** [waiting] A sync factory gets a fake `fetch` and reads the real Dexie. Use
  `vi.mock` only for the analytics module.
- **Import one port module in both Vite and Playwright** ([§11](#11-testing)). `vite.config.ts` takes
  `server.port` and `preview.port` from it, with `strictPort: true`. [waiting]
<!-- /slot -->

<!-- slot: 11.1 -->
- **Use `e2e/phone.ts` in every phone project.** [waiting] It sets Chromium at 390×844, `deviceScaleFactor: 2`,
  `isMobile`, and `hasTouch`. It sets them after spreading the device descriptor, because Playwright
  merges a project's `use` key by key.
- **Run scenarios against `vite preview`.** [waiting] The config's `webServer` starts it, so the service worker
  is real. An offline scenario (`context.setOffline(true)` once `navigator.serviceWorker.ready`
  resolves) then tests the real cache. Each scenario's fresh browser context starts with an empty
  IndexedDB.
- **Locate by role and accessible name.** [waiting] `getByRole('button', { name: 'Save' })` also proves the
  control is labelled.
- **Exclude `@pending` at generation.** [waiting] Set `defineBddConfig({ tags: 'not @pending', … })`, and keep the
  default `missingSteps: 'fail-on-gen'`.
- **Stub `/api` in the browser when a scenario must not reach a server.** [waiting] `vite preview` inherits
  `server.proxy`, so a call let through can write to a local server's database.
  - A `Before` hook's `context.route('/api/**', …)` aborts and records each call.
  - An `After` hook fails the scenario on any record.
  - A step answers an endpoint with `page.route()`, which Playwright tries first.
- **Native-only behavior has no Playwright run.** [waiting] Write its decision as a pure function under unit test.
  The app's local profile lists each such behavior as uncovered.

Paths: `e2e/features/<capability>.feature`, `e2e/steps/` (with the `/api` guard), `e2e/fixtures/`, and
the gitignored `bddgen` output in `.features-gen/`. [waiting]
<!-- /slot -->

<!-- slot: 12 -->
- **The package manager is pnpm.** [waiting] Use `pnpx` for one-off binaries.
- **Pin every `@capacitor/*` package to one exact version, and move them together.** [waiting] The native projects
  and the JavaScript bridge must agree.
- **Commit `android/` and `ios/`.** [waiting] They hold signing, permissions, and the icons `@capacitor/assets`
  generates. Gitignore their build output and the assets `cap sync` copies in.
<!-- /slot -->

<!-- slot: 12.1 -->
- **Make a separate build for `test:e2e` to serve.** [waiting] A release build includes production-only `VITE_*`
  values, such as a beta gate flag and analytics or bot-check keys. The e2e build sets each one to an
  empty string. The scenarios then run the ungated app and report to no production service. An empty
  process value still overrides the env file, which an unset one does not.
- **Give a build-time flag its own suite.** [judgment: design] Behavior a build flag switches on, such as a gated beta, runs
  in a second Playwright config that builds and serves its own bundle with the flag set.
- **Build every shipped bundle in pull-request checks, without a signing key.** [waiting] The website, the
  Capacitor web layer, and the over-the-air package's build guard run in a check mode. Only the deploy
  pipeline signs and publishes.
<!-- /slot -->

<!-- slot: 14 -->
1. **Offline-first specifics?** The code respects the four rings and `__CAPACITOR__`
   ([§6](#6-server--client-boundary)). Writes go through the repository
   ([§7.2](#72-data-access-modules-repositories)). A new `db.version` leaves every older backup still
   importing ([§7.4](#74-migrations)).
<!-- /slot -->
