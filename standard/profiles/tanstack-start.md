---
name: tanstack-start
title: TanStack Start
summary: Full-stack React on TanStack Start, with Drizzle over PostgreSQL, Better Auth, shadcn/ui, Vitest and playwright-bdd.
references: postgres, drizzle, ci, test-harness, tanstack-testing, visual-directions
checks: tanstack-lint, postgres-schema, import-loops, dead-code, copied-code, generated-code, ci-workflows, migrations, permission-census, app-config, indexed-access, text-entries, bdd-coverage, statement-counts, other-owner, owner-scope, test-isolation, signed-in, accessibility-suites, host-rules, client-canary, agent-files, loosening
---

<!-- slot: stack -->
- **Framework:** TanStack Start (full-stack React), TanStack Router (file-based
  routing), React 19, TypeScript, Vite.
- **Server state & forms:** TanStack Query, TanStack Form.
- **Data:** Drizzle ORM over PostgreSQL (`node-postgres`).
- **Auth:** Better Auth.
- **UI:** Tailwind CSS, shadcn/ui over Radix primitives.
- **Validation:** Zod.
- **Tests:** Vitest (unit and integration), Playwright with playwright-bdd (E2E).
- **Tooling:** ESLint, Prettier, pnpm.
<!-- /slot -->

<!-- slot: 0 -->
Use this framework primitive for each concern: [check: second-library, form-submit; waiting]

| Concern               | Use                                                                                                | Not                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Routing               | TanStack Router (file-based)                                                                       | a router of your own or manual history wiring                           |
| Server data & caching | TanStack Query                                                                                     | a fetch-and-cache layer of your own                                     |
| Forms & field state   | TanStack Form                                                                                      | manual `useState` form wiring                                           |
| Validation            | Zod schemas                                                                                        | ad-hoc `if` checks scattered across handlers                            |
| DB access             | Drizzle                                                                                            | raw SQL strings or a hand-built query builder                           |
| Auth                  | Better Auth                                                                                        | a session/password system of your own                                   |
| UI components         | shadcn/ui over Radix                                                                               | hand-built dialogs, selects, menus                                      |
| Dates and times       | date-fns, with `@date-fns/utc` or `@date-fns/tz` for calendar arithmetic, in `src/lib/datetime.ts` | `toLocaleDateString`, `Intl.DateTimeFormat`, arithmetic on milliseconds |
| Counts and sizes      | `Intl.NumberFormat`, `pretty-bytes`, in `src/lib/numbers.ts`                                       | `toLocaleString`, `toFixed`, a hand-written byte formatter              |

**The date and number wrappers** (`src/lib/datetime.ts`, `src/lib/numbers.ts`): [check: date-import, display-format; waiting]

- Each takes an optional locale and falls back to the app's default, never the runtime's. The
  server render and the browser then agree.
- Format dates with date-fns's `intlFormat`. `format` with `PPP` writes ordinals
  ("November 14th").
- Keep a fixed span in milliseconds (a TTL, a retry window) as a constant where it is used. It
  is not calendar arithmetic.

**shadcn components:**

- **Install shadcn components with the generator** (`pnpm dlx shadcn@latest add <name>`). [waiting] Do not write
  by hand what it generates. Take a newer version with `add --overwrite`.
- **Never hand-edit a file in `components/ui/`.** [check: ui-app-code; waiting] The folder holds the generator's output and
  nothing else. Put a component the app writes (a theme toggle) elsewhere in `components/`.
- **Change a primitive in one of three ways:** [judgment: design] wrap it, use its variants and `className`, or
  change the tokens in the entry CSS.
- **Commit `components.json`.** [check: components-json; judgment] The generator requires it. It sets the `new-york` style, TSX without
  RSC, `lucide` icons, CSS variables, an empty `tailwind.config` (Tailwind v4 has no JS config), and
  every alias on the `#/` path, with `utils` as `#/lib/utils`. In review, check that
  `tailwind.baseColor` is the base that matches the app's token hue (`neutral` for achromatic), even
  for a hand-tuned palette.
- **Never run a fresh `shadcn init` on an app that already has `components/ui/`.** [check: agent-deny-shadcn; waiting] `init`
  regenerates the base primitives and rewrites the Tailwind entry CSS, which destroys hand-tuned
  tokens and any brand layer. Write `components.json` by hand instead, then use `add` only.
- **Run `add` from the directory that contains `src/`:** [waiting] the repo root for a flat app, the app
  subfolder (e.g. `app/`) for a nested one.
- **Use one primitive foundation per app.** [check: foundation-import, second-library; waiting] The shadcn set is built on Radix (the unified
  `radix-ui` package) plus `cmdk`. Where `add` pulls in Base UI
  (`@base-ui/react`), as `combobox` does, compose the component from Radix and `cmdk` instead.
- **Take `cn` from the `cn` package.** [check: cn-package] On a project that predates it, run
  `pnpm dlx shadcn@latest migrate cn` once. `lib/utils` then re-exports the package's `cn`, and
  `add` output shares it.
<!-- /slot -->

<!-- slot: 1 -->
- **Import through the `#/` alias.** [check: import-alias; waiting] Map `#/*` to `./src/*` in both the `package.json` `imports`
  field and `tsconfig.json` `paths`.
- **Export named entry points from logic modules.** [check: named-export; waiting] Avoid a default export except in a file where
  a framework convention requires one (some route or config files).
<!-- /slot -->

<!-- slot: 2 -->
**Prettier** sets `{ semi: false, singleQuote: true, trailingComma: 'all' }`. [check: prettier-config]

**TypeScript** compiles with `strict`, `noUnusedLocals`, `noUnusedParameters`,
`noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`, and `verbatimModuleSyntax`. [check: typescript-flags]

**Every `tsconfig` that compiles the app's source or its tests turns on `noUncheckedIndexedAccess`.** [check: index-option]
`rows[0]`, `byKey[key]` and the `row` of `const [row] = rows` may then be `undefined`. Test the row,
then use it:

```ts
const [found] = await findOrderById({ context, query: { id } })
if (!found) throw new AppError('NOT_FOUND', 'This order no longer exists.')
return found
```

**Never write `found!`, or cast the row to its type, in place of the test.** [check: index-assertion; judgment] Each one is a
suppression ([§5.3](#53-comments)). It hides the missing row from the compiler, and a person then gets
a server error where the page should say "not found". No check sees the cast, so in review look for `as`
on a looked-up value and name the line. In a test, `assert(found)` from Vitest is the test of the row.

**ESLint** starts from the framework's shared config (for this stack,
`@tanstack/eslint-config`). [check: framework-rule, stated-value, lint-warnings, floating-promise, misused-promise; waiting; judgment] A rule that the framework's config turns on stays on. `.standards.json`
lists each one that the app lowers, with the reason. Four style rules are off for every app, because
they found no fault: `import/order`, `sort-imports`, `@typescript-eslint/array-type` and
`@typescript-eslint/require-await`. `lint` runs with `--max-warnings 0`. Handle the failure
of every promise. `void` handles nothing: write it only before a call that cannot fail. **Keep `no-use-before-define` off**
(or set `{ functions: false }` if you enable it), so lint allows the module order in
[§5](#5-module-organization).

The sync copies these checks into `standards/`, beside this file: [note]

- **`tanstack-lint`** holds the lint rules this standard needs.
- **`postgres-schema`** is a test that reads the migrated database.
- **`import-loops`** reads every import, and refuses a loop between files, an import up the layers,
  and an import of another slice's repository.
- **`dead-code`** runs knip, and refuses what nothing uses and what only tests use. It loads the config
  files of the app's tools, so one that needs a variable gets a value under `env` in `.standards.json`.
  `entry` there names, with the reason, a file that a tool finds by its name and knip does not know,
  and the owner approves each one.
- **`generated-code`** writes the route tree again, in memory, with the app's own router
  generator, and refuses a committed one that differs.
- **`copied-code`** runs jscpd, and refuses a new copy of a piece of code in `src/`.
- **`ci-workflows`** reads the GitHub and Gitea workflow files.
- **`migrations`** compares the Drizzle migrations with their journal, their snapshots, the schema,
  and the base branch, and refuses `drizzle-kit push`.
- **`permission-census`** finds every server function, route handler, page and test endpoint, and the
  guard each one names.
- **`app-config`** reads the configuration files, the package scripts, and the file names. It runs no
  config except ESLint's, which ESLint resolves. A value that only a run could tell is stated in
  `.standards.json` with its reason.
- **`indexed-access`** reads each `tsconfig` with what it extends and refers to, and finds a `!` on a
  looked-up item.
- **`text-entries`** reads the app's own texts and the step code. Legal text is quoted in the step, no
  text is empty, and every legal text is listed in `.standards.json`.
- **`statement-counts`** ships a counter that a test calls, and refuses a listed request that no test
  counts.
- **`other-owner`** refuses a server function or route handler that takes an id, when no test shows
  that it refuses the record or the account of somebody else, and a schema that names an owner
  without that test. It ships the assertion.
- **`owner-scope`** refuses a query on an owned table that names no owner, and an entry whose input
  nobody checks.
- **`bdd-coverage`** refuses a page that no scenario that runs, and no step, names.
- **`host-rules`** makes a scheduled workflow ask the Git host for its branch rules, and fails when one
  is gone.
- **`client-canary`** builds the app in CI with a marker in each server variable, and looks for the
  markers in the client files.
- **`agent-files`** counts the characters of `AGENTS.md`, `CLAUDE.md` and the rules that an agent
  loads.
- **`loosening`** lists what a change loosens in these guards, and each new exception, for the owner's approval.

You wire in the first two. `standards:check` runs the others itself. [check: standards:check] Every app runs `import-loops`,
`dead-code`, `agent-files` and `loosening`, and never switches one of them off. An app records its old
loops, its old unused code, and how far its agent files are over the limit, in the baseline.

Spread the lint rules last in the config, after the app's own blocks: [waiting]

```js
// eslint.config.js
import standards from './standards/tanstack-lint/index.mjs'

export default [
  ...tanstackConfig,
  // the app's own blocks
  ...standards,
]
```

- **`node scripts/standards-sync.mjs --init` prints what is still to wire in.** [note]
- **`standards:check` fails while a check is not wired in or a rule is turned off.** [check: standards:check] Each
  rule has an ID, such as `standards/form-submit`. `standards/<check>/check.json` lists the rules
  with their sections.
- **`standards-baseline.json` is an exemption file under [§5.3](#53-comments).** [check: standards:check] It holds the
  violations an app had when it adopted a rule.
- **Put an app's own bans for a file in one config block.** [waiting] When two blocks set
  `no-restricted-syntax` for one file, the later block replaces the options of the earlier one. The
  same is true of `no-restricted-imports`. The shipped rules have names of their own, so an app's
  block never switches them off.
- **Keep no field value in `useState`.** [check: field-in-state] A server error (a taken email) may be there until the
  field is next edited.

The five steps are package scripts: `check` runs `prettier --check .`, `lint` runs `eslint`,
`typecheck` runs `tsc --noEmit`, `test` runs `vitest`, and `test:e2e` runs
`bddgen && playwright test`. [check: gate-script]
<!-- /slot -->

<!-- slot: 3 -->
**Use a dash inside a module's name, and a dot only where a tool reads it.**

- **A dash (kebab-case) names a module.** [check: file-name; waiting] The whole name is one concept: `app-error.ts`,
  `auth-client.ts`, `order-repo.ts`.
- **A dot marks a delimiter a tool or the framework acts on:** [check: file-suffix; waiting] a route segment
  (`posts.$postId.tsx` → `/posts/$postId`), a generated file (`*.gen.ts`), or a suffix a tool globs
  (`.test`, `.config`, `.d`).
- **Never mark a layer with a dot** (`*.service.ts`, `*.middleware.ts`). [check: file-suffix; waiting] No tool globs those
  suffixes, and inside a file-based routes folder a dot already means a route segment.
<!-- /slot -->

<!-- slot: 4 -->
Slices are under `src/`, one folder each. [check: file-name; waiting] Inside a slice, the filename suffix names the layer:

| File                    | Layer                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `<slice>-validators.ts` | Client-safe Zod schemas and pure field rules ([§8](#8-domain--service-layer-and-validation))     |
| `<slice>.ts`            | The domain service, the slice's only entry point: bare name, no `-service` suffix ([§8](#8-domain--service-layer-and-validation)) |
| `<slice>-repo.ts`       | Data access ([§7.2](#72-data-access-modules-repositories))                                        |
| `<slice>-fns.ts`        | The transport edge: server functions over the service ([§6](#6-server--client-boundary))         |
| `<slice>-queries.ts`    | TanStack Query options over the server functions ([§0](#0-first-principle-idiomatic-stack-first)) |

- **Call `createServerFn` only in a `-fns.ts` file.** [check: server-fn-file] Every server function is then in a file that names
  the layer.
- **Put no `index.ts` in a slice folder.** [check: slice-barrel; waiting] Import the specific module instead. A barrel (an `index.ts`
  that re-exports the slice's modules) pulls its server-only ones into any client importer
  ([§6](#6-server--client-boundary)).
- **Give each aggregate one client-safe module, the `-validators.ts`.** [check: import-protection; waiting] It is what the browser may
  import from the slice. List the client-safe modules in a manifest the boundary test reads, so
  the test enforces the split.

**No file imports itself back, directly or through other files.** [check: import-loop] In this stack the rule against
loops covers files as well as slices, inside one folder and across folders.

- **What counts:** [note] `import`, `import type`, `import()`, and `export … from`, in tests and scripts
  too. A type-only import in a generated `*.gen.ts` file does not count, because the router's tree
  names the router's type and nobody edits that file.
- **An old loop stays in `standards-baseline.json`, import by import.** [check: import-loop] A file outside the loop may
  still import a file in it. After you rename a file in an old loop, change its name in the baseline
  by hand.
- **The check follows `import.meta.glob` and an `import()` with a built path,** or refuses one that it
  cannot follow. [check: import-loops]

Cross-cutting code has these fixed homes: [check: shared-home-import, test-support-import, ui-app-code; waiting]

| Folder            | Holds                                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`     | File-based route tree. Helpers that only routes use and that are not routes go in a `-`-prefixed folder the router ignores (e.g. `-components/`). |
| `src/components/` | Shared components; `components/ui/` is the shadcn primitive set, configured by the committed `components.json` ([§0](#0-first-principle-idiomatic-stack-first)). A feature's own group of components gets a subfolder. |
| `src/db/`         | Drizzle schema, the client singleton (`index.ts`), generated auth schema.                                                    |
| `src/error/`      | `app-error` and the error middleware.                                                                                        |
| `src/lib/`        | Shared modules and infrastructure with no owning slice: id, the query client, theme, the datetime module, the `Result` type ([§5.2](#52-return-values)). A large shared module gets its own subfolder (`lib/datetime/`), no barrel. |
| `src/test/`       | Shared test helpers and fixtures.                                                                                            |
| `src/test-support/` | Test-only code that ships in the server build and stays off outside tests: the shared guard and the services behind the `/api/test/` endpoints ([§11.1](#111-end-to-end-coverage)). Production code never imports it. The transport edge chooses a test replacement such as the test clock. |
<!-- /slot -->

<!-- slot: 5 -->
TypeScript hoists `function` declarations, so they may be defined in any order. [note]

- **Write a helper that sits below its first caller as a `function` declaration**, never as a
  `const` arrow. [waiting]
- **Read a `const` table from inside a function body**, or place it above any top-level code that
  reads it. [waiting] Reading a `const` before its definition runs throws (the temporal dead zone).
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **a single options object**: `reconcile({ order, dryRun: true
})`, never `reconcile(order, true, false)`. [check: positional-parameters, positional-parameters-inside; waiting]

The framework owns these signatures on this stack: [note]

- **TanStack server functions** take input through `.validator(schema)`, and hand the handler the
  framework's `{ data, context }` object. [judgment] Use it as given, and translate it to your service's
  shape inside the body.

  ```ts
  export const placeOrderFn = createServerFn({ method: 'POST' })
    .validator(orderCreateSchema)
    .handler(({ data, context }) =>
      placeOrder({ context, input: data }),
    )
  ```
- **React components take props; a hook keeps its ordered arguments**
  (`useThing(id, options)`). [note]
<!-- /slot -->

<!-- slot: 5.2 -->
The `Result` follows the shape of Zod's `safeParse`. [check: second-result] Define the type once, client-safe, in
`src/lib/result.ts`:

```ts
export type Result<T, E extends { code: string }> =
  | { ok: true; value: T }
  | { ok: false; error: E }
```

Declare the return type and return plain literals. [check: foundation-import; waiting] The compiler checks each literal against the
declared type, so no `ok()` or `err()` constructors are needed. Add no Result library (neverthrow,
Effect).

```ts
type OrderMatch = Result<
  Order,
  { code: 'NO_MATCH' } | { code: 'AMBIGUOUS'; candidates: Order[] }
>

// The caller: a rejected row is recorded and the batch continues.
const match = await matchOrder({ context, reference: row.reference })
if (!match.ok) {
  rejected.push({ row, reason: match.error.code })
  continue
}
```

Follow the core's rules on when to throw. [judgment] TanStack Query caches `{ ok: false }` as a success, and
the router's `errorComponent` never sees it. Drizzle rolls back only when the `inTransaction`
callback throws.
<!-- /slot -->

<!-- slot: 6 -->
The build strips only **server-function handler bodies** from the client bundle. [note] It does **not**
strip a top-level singleton like `export const auth = betterAuth(…)`. If any client component
imports anything from that file, the whole module ships to the browser, database credentials and
auth secrets included.

- **Keep server and browser code in separate files.** [check: client-canary, server-only-marker; judgment] Put the server auth instance in one file and
  the browser auth client in another. Keep a store that runs on both sides separate from the
  server functions that read cookies.
- **Add no barrel.** [check: slice-barrel, re-export; waiting] One that re-exports both sides brings the leak back.
- **Mark the leaf modules that hold secrets with Start's `server-only` marker.** [check: server-only-marker, secret-marker; waiting] A leaf module is the
  one that creates the client or instance other modules import. Give the database client
  and the auth instance a first-line side-effect import of
  `@tanstack/react-start/server-only`. Start's import protection then fails `vite build` when a
  client file reaches the module, and prints the import chain. In dev it only warns, so the build
  is the step that catches a leak.
- **Build in CI through `standards/client-canary/build.mjs`**, which fails when a server value is in a
  client file. [check: client-canary; waiting] Never deploy that build.
- **Do not use `*.server.*` file names**, which break the [§4](#4-project-structure) names. [check: file-suffix; waiting]
- **Do not use a guard on `import.meta.env.SSR`.** [check: server-only-marker; waiting] The client build passes with that guard in place
  and ships the secrets.
<!-- /slot -->

<!-- slot: 7.1 -->
In Drizzle: [check: schema-state-values, schema-position, schema-nulls-distinct, schema-event-time; waiting]

- A status is a `pgEnum`.
- The ordinal is `position: smallint('position').notNull()` plus `unique(parentId, position)`.
- A nullable unique constraint, and the check that ties a timestamp to its status, are:

```ts
unique('order_line_uq').on(t.orderId, t.sku, t.variant).nullsNotDistinct()
check('order_refunded_at_ck', sql`${t.refundedAt} IS NULL OR ${t.status} = 'refunded'`)
```
<!-- /slot -->

<!-- slot: 7.2 -->
- **Get the connection from one of two shared helpers.** [check: repo-connection] Use `conn(context)`, which returns
  `context?.tx ?? db`, for reads and single writes. Use `inTransaction(context, work)` for
  writers.
- **Look up by id with `findMany`, not `findFirst`.** [check: repo-find-first]
- **Give `sql.raw()` only text written in the code.** [check: sql-raw, script-sql-raw; waiting] Pass a value as a parameter, and a
  name through `sql.identifier()`.
- **Recognize a duplicate value by PostgreSQL's code `23505`.** [check: duplicate-code] Drizzle wraps the driver's error, so
  read the code and the `constraint` name from the error's `cause`.

```ts
type OwnerScope = { kind: 'owner'; ownerId: string } | { kind: 'all' }

export function findByEmail(opts: {
  context: { scope: OwnerScope; tx?: Transaction }
  query: { email: string }
}) {
  /* … WHERE email = :email AND <owner-scope clause> */
}
export function insertOrder(opts: {
  context: { owner: string; tx?: Transaction } // owner stamped here, never the payload
  query: { input: NewOrder } //                   NewOrder carries no ownerId
}) {
  /* … */
}
```

<!-- /slot -->

<!-- slot: 7.3 -->
In Drizzle, the lock column is `version: integer('version').default(0).notNull()`. [check: schema-version, version-increment, version-in-where; waiting] The
compare-and-swap is in [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md) §3. No row back
is `CONFLICT` or `NOT_FOUND`.
<!-- /slot -->

<!-- slot: 7.4 -->
The schema is in `src/db/`, and Drizzle Kit is the migration tool. [check: migration-drift, schema-home; waiting]

- **`db:generate`** writes the timestamped migration together with its snapshot and journal entry. [check: migration-drift, migration-snapshot, migration-journal]
  Commit all three.
- **Never edit or remove a migration that has reached the trunk.** [check: migration-changed] A database that ran it never runs
  it again. An app that replaced all of its migrations with a new first one, before it had data to keep, names that merge in the
  setting `restart` of the check, and the owner approves it.
- **`db:migrate`** applies the pending files. [note]
- **For SQL the schema DSL can't express**, generate an empty, tracked migration with
  `pnpm db:generate --custom`. [check: migration-journal, migration-snapshot]
- **Use the package scripts** (`db:generate`, `db:migrate`, `db:studio`, …), never the bare CLI,
  `pnpm exec`, or `pnpm dlx`. [check: migration-push, ci-drizzle-kit; waiting] No script runs `drizzle-kit push`: `db:migrate` builds a test database,
  so the tests run the migrations.
<!-- /slot -->

<!-- slot: 7.5 -->
The mechanics are in two references. [note] [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md)
covers the pool module, queries, transactions, and the statement-counting test.
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md) covers the connection budget and the
pooler.

- **Make at most one server call in a layout's `beforeLoad`.** [check: guard-calls] The router runs each matched
  `beforeLoad` in turn, parent first, on every navigation, then runs every `loader` in parallel.
  - The one call is a guard function. It returns every fact the guard needs: session, second factor,
    account state, terms owed, role.
  - Read it through `queryClient.query(guardQueryOptions())` with a `staleTime` of a minute to a
    few. Never use `ensureQueryData`.
  - Keep only an answer that admits the person. The guard removes the query before it redirects.
    Sign-out and a tenant switch remove or invalidate it.
  - Pass the answer down through route context, so no component calls `authClient.useSession()`.
  - Do not re-check on the client a fact every server function checks. The call fails and the auth
    interrupt redirects.
- **Prefetch in a route's loader everything its component reads.** [check: ensure-query-data; waiting] Use `Promise.all` over
  `queryClient.query` with `staleTime: 'static'`, and read with `useSuspenseQuery`. Move a query
  that needs another's result into the server function that produces the first.
- **Each server function call is one HTTP request.** [judgment: design] When several reads each repeat the same
  per-call overhead (a tenant-check transaction, a rate-limit spend, an audit row), merge them into one
  server function that returns the screen's data together and pays the overhead once.
- **The after-response register is `afterResponse(work, { onFailure })`** (in `src/lib/`). [waiting]
  - `onFailure` is required. The failure is also logged with the request's id.
  - A test drains the register ([§11](#11-testing)).
  - The register runs in the server process, so a deploy or a scale-in loses its work. Send what
    must not be lost through an outbox row.
- **Log each request's shape in global middleware**, in `src/start.ts`: [waiting]
  - a request middleware records each request's duration
  - a function middleware names the server function
  - the Drizzle logger counts statements into an `AsyncLocalStorage` store the middleware opens
<!-- /slot -->

<!-- slot: 8 -->
Service code never reads the clock or `Math.random()` directly. [check: service-clock, service-random] The
clock module is `src/context/clock.ts`, or the one the `clockModules` setting names.

The shared schema is Zod, with **no `.transform()`**. [check: validator-transform; waiting] The one schema then works in both the
server-function validator and the form's `validators`:

```ts
// The service still does the normalizing.
const email = z
  .string()
  .refine(
    (v) => z.email().safeParse(v.trim().toLowerCase()).success,
    'Enter a valid email address',
  )
```
<!-- /slot -->

<!-- slot: 8.1 -->
The permission matrix is `src/authorization/permissions.ts`. [check: access-control-home] Build it with Better Auth's
`createAccessControl` (`better-auth/plugins/access`), whether or not its `admin` or `organization`
plugin is loaded. Both plugins check permissions with that code. The module imports nothing secret,
so the middleware, the services, the route guards, and the navigation all import it.

```ts
const statement = { order: ['read', 'write', 'refund'] } as const
const ac = createAccessControl(statement)
const roles = {
  owner: ac.newRole({ order: ['read', 'write', 'refund'] }),
  member: ac.newRole({ order: ['read', 'write'] }),
}
export type Permissions = {
  [R in keyof typeof statement]?: Array<(typeof statement)[R][number]>
}

/** An unknown or missing role grants nothing. */
export function roleAuthorizes(role: string | null, request: Permissions): boolean {
  const byName: Record<string, (typeof roles)[keyof typeof roles] | undefined> = roles
  const definition = role ? byName[role] : undefined
  return definition?.authorize(request).success ?? false
}
```

- **`requirePermission(request)` makes a function middleware**
  (`createMiddleware({ type: 'function' })`). [check: edge-guard, edge-permission, guard-test; waiting] The middleware runs the session middleware, reads the
  caller's role, and throws `AppError('FORBIDDEN')` unless `roleAuthorizes` grants the request. A
  server function lists it alone: `.middleware([requirePermission({ order: ['refund'] })])`.
- **`permission-census` checks every edge, page and test endpoint.** [check: permission-census, guard-test] It proves that a guard is there.
  The guard's own test proves that it refuses.
- **Write the navigation as data.** [check: nav-permission] One module lists the entries (label, route, icon, and
  `requires`, the permission its page needs). `navFor(role)` keeps the entries `roleAuthorizes`
  grants.
  - The signed-in layout's guard returns the viewer's role in route context
    ([§7.5](#75-round-trips-and-connections)), and the layout renders `navFor(role)`.
  - A unit test shows a role with no grant sees no entry.
<!-- /slot -->

<!-- slot: 8.2 -->
Take a stored status's type from the `pgEnum`. [waiting] Write its legal moves as one table that the
transition function reads:

```ts
type OrderStatus = (typeof orderStatus.enumValues)[number] // draft | placed | shipped | refunded
type OrderEvent = 'place' | 'ship' | 'refund'

const moves: Record<OrderStatus, Partial<Record<OrderEvent, OrderStatus>>> = {
  draft: { place: 'placed' },
  placed: { ship: 'shipped', refund: 'refunded' },
  shipped: { refund: 'refunded' },
  refunded: {},
}

export function nextStatus(opts: { from: OrderStatus; event: OrderEvent }): OrderStatus {
  const to = moves[opts.from][opts.event]
  if (!to) throw new AppError('CONFLICT', `Cannot ${opts.event} a ${opts.from} order`)
  return to
}
```

The service reads the order, calls `nextStatus`, and passes both `from` and `to` to the writer in
the data-access module. [waiting] The writer matches `from` in its `WHERE`.

Write state in a component as a discriminated union. [judgment: design] Hold it in `useReducer` when its moves need
guarding:

```ts
// ✗ allows isSending with an error, and a url with no finished upload
type Upload = { isSending: boolean; error?: string; url?: string }

// ✓ each state carries only its own data
type Upload =
  | { status: 'idle' }
  | { status: 'sending'; file: File }
  | { status: 'failed'; file: File; message: string }
  | { status: 'done'; url: string }
```

- **End a `switch` on `status` in a `never` check**, or have lint run
  `@typescript-eslint/switch-exhaustiveness-check`. [check: switch-exhaustive; waiting] An unhandled state then fails the gate.
- **Most screens need no union.** [judgment: design] Query's `status`, the form's `state`, and the router's pending and
  error components already hold loading, failure, and submission.
- **Propose XState as the library**, for the cases the core rule names. [judgment: design]
<!-- /slot -->

<!-- slot: 9 -->
The app error is `AppError`, in `src/error/app-error.ts`. [check: error-codes, error-cause, app-error-class; waiting] It is a subclass of `Error` with a
`readonly code: ErrorCode`, the union of the codes above. Throw
`new AppError(code, message?, { cause })`. The message defaults to the code.

- **Use request middleware for concerns that cover all requests:** [check: csrf, global-middleware; waiting] CSRF, request logging, tracing.
  It runs on every server request (routes, SSR, server functions).
- **Use function middleware when you must catch or shape what a server function does.** [judgment: design] It wraps
  only server-function handlers. Mapping a thrown `AppError` to a status is function middleware: the
  framework catches and serializes a server-function throw before request middleware sees it.
- **Put the error-mapping middleware first in the function chain.** [check: error-middleware-first] Order is outer-to-inner, so it
  then wraps everything after it.
- **Add CSRF protection back in your own `src/start.ts`.** [check: csrf; waiting] Having that file turns off the protection
  the framework installs. Use `createCsrfMiddleware`, scoped to server-function calls. Page
  navigations and OAuth callbacks (legitimately cross-site) are then left alone.
- **Set an app-wide `errorComponent` and `notFoundComponent` on the root route.** [check: root-boundary] Any route may
  override either for a local boundary.
<!-- /slot -->

<!-- slot: 10 -->
### List reordering

- **Array order is the source of truth.** [check: position-in-form] Form state holds the array with no `position` on its items.
  Derive `position` from the index at write time, and read it back with `orderBy(position)`. A
  reorder then needs no wire change.
- **Move elements with the form's `moveValue(from, to)`.** [waiting] One move then updates the order shown and
  the order submitted.
- **Use a maintained, accessible sortable library** (`@dnd-kit/core` + `@dnd-kit/sortable` on this
  stack). [check: hand-made-drag] Do not write your own drag state.
- **Give each sortable group its own drag context**, so a drag only reorders within one group. [judgment: design]
<!-- /slot -->

<!-- slot: 10.1 -->
- **Tokens are shadcn's semantic variables.** [check: color-literal; waiting] The entry CSS defines each value once per theme, on
  `:root` and on `.dark`, under shadcn's names. An `@theme inline` block maps each to a
  Tailwind token (`--color-primary: var(--primary)`), so components write `bg-primary`. A token the
  app adds (`--success`) gets the same three lines. A token that no component uses as a utility class
  needs no mapping.
- **Never use these in a component:** [check: color-literal; waiting] an arbitrary value (`bg-[#1f6feb]`), a palette step
  (`text-stone-500`), or an inline `style` color.
- **Derive a presentational value that can be derived** (a stable accent from a hash of a name). [judgment: design] Do
  not store it.
- **Resolve the theme on the server, from a cookie.** [waiting] There is then no flash on load.
  - Read the light/dark/system choice from a first-party cookie plus the client's color-scheme hint.
  - Render the resolved theme on the server.
  - Add a pre-paint script as the fallback for `system`.
- **Make `/design-system` a file route.** [check: design-system-page, design-system-parts; waiting] It renders the real components from `components/ui/` and
  reads token values from the CSS variables at run time, so the page always matches the code.
  - Its `beforeLoad` reads the server-only flag through a server function, and throws `notFound()`
    when the flag is absent. Production then renders the root `notFoundComponent` with a 404 status.
  - A Vitest test requests the route from a server started without the flag and asserts the 404.
- **Check the four views with Playwright**: [waiting; judgment: people] viewports of 1440×900 and 390×844, each with
  `colorScheme: 'light'` and `'dark'`.
- **Lint the design file** with `pnpx @google/design.md lint DESIGN.md`. [waiting]
<!-- /slot -->

<!-- slot: 10.2 -->
These files hold the checks: [check: accessibility-check, accessibility-files]

| File                                | Holds                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `src/test/contrast.ts`              | Color parsing (hex, `oklch`), compositing a translucent color, WCAG ratio |
| `src/styles.contrast.test.ts`       | The token pairs, each with what uses it, measured in each theme           |
| `features/steps/a11y.ts`            | The browser check: page tracking, states, themes, widths, exemptions      |
| `a11y-exemptions.json`              | `tokens` and `pages`, each entry with a `reason`                          |

The mechanics of both checks are in
[`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md). [note]
<!-- /slot -->

<!-- slot: 11 -->
- **What only tests use is in one of these places:** [check: test-only-export] `src/test/`, `src/test-support/`, a folder
  named `__tests__`, `__mocks__` or `__fixtures__`, a test file, or `features/`, `e2e/`, `playwright/`
  or `tests/` beside `src/`. The check counts scripts and config files as production. It leaves types
  out, because a fake needs the type of what it replaces.
- **Mark a hook for tests with `@internal` and the reason, in a doc comment right above the export.** [check: test-only-export, loosening]
  The approval job lists each hook that production does not import, and only the owner accepts it.

  ```ts
  /** @internal A test holds the queue until every request is in it. */
  export function holdQueue() {}
  ```
- **Set the worker cap** as Vitest's `maxWorkers` and Playwright's `workers`. [check: vitest-config, playwright-config] How the worker
  databases are migrated once:
  [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
- **The default test environment is `node`.** [check: vitest-config] A test file that needs a DOM declares
  `// @vitest-environment jsdom` on its first line. One that lacks the line fails on its first run.
- **Pin the transports in the setup file after it loads the environment.** [check: test-outside-host] The file calls the env
  loader, then replaces the mail module's transport with the recording one. A `SMTP_HOST` in
  `.env.local` then never reaches a test.
- **Pin each app server's mail the same way in the Playwright config**, in the `webServer.env` it
  passes. [waiting] That overrides what `.env.local` put in the runner's environment.
<!-- /slot -->

<!-- slot: 11.1 -->
playwright-bdd compiles the feature files into Playwright specs with `bddgen`. [note]

**Every page has a scenario that runs.** [check: bdd-coverage] The check finds a page by its address or by the tag
`@route:/clips/$id`.

- **Exclude `@pending` at generation** (`tags: 'not @pending'`), and keep the default `missingSteps`. [check: bdd-config]
- **Give each Playwright worker its own database and app server.** [waiting] One shared server with
  `workers: 1` is acceptable only while the full suite takes under five minutes. The mechanics are
  in [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
- **Run against a build by default and in CI.** [check: built-server] `vite dev` compiles each page on first request, which
  slows the suite on every page. A variable may switch one local run to the dev server.
- **Set `reducedMotion: 'reduce'` in the Playwright `use` block**, under `contextOptions`, or directly
  in a Playwright version that has the option. [check: playwright-config]
- **Create a seeded session with the auth library's own sign-in.** [check: test-endpoint, session-insert; waiting] Call it from a test-only route
  under `/api/test/`, which returns the cookies the pages would set. A route there is behind the
  guard that `testGuards` in `.standards.json` names.
- **Start waiting for the response before the action:** [check: late-wait]

  ```ts
  const saved = page.waitForResponse(
    (r) => r.url().includes('/_serverFn/') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Save' }).click()
  await saved
  ```

  Or assert on what the page shows, which Playwright's `expect` retries.
- **Put no logic in the route files under `src/routes/api/test/`.** [check: test-route-logic] They only call into `src/test-support/`
  ([§4](#4-project-structure)).

The suite's files have these fixed homes: [check: feature-home]

| Path                            | Holds                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `features/<capability>.feature` | Gherkin scenarios, one file per user-facing capability |
| `features/steps/`               | Step definitions and the shared BDD fixtures           |
| `.features-gen/`                | `bddgen` output, gitignored                            |
<!-- /slot -->

<!-- slot: 14 -->
1. **TanStack specifics?** A module that holds a secret is the leaf with the `server-only` marker
   ([§6](#6-server--client-boundary)). No screen fetches on mount what its route could load
   ([§7.5](#75-round-trips-and-connections)). A new error code has its status
   ([§9](#9-errors-and-middleware)).
<!-- /slot -->

<!-- slot: 12 -->
- **The package manager is pnpm** (`pnpx`, not `npx`). [check: package-manager, dev-engines] Never mix in npm or yarn.
<!-- /slot -->

<!-- slot: 12.1 -->
- **In review, look at what `ci-workflows` cannot read:** [judgment] a script the workflow calls, and the
  pipeline file of any other CI service.
- **Run CI's database as a PostgreSQL service container** at production's major version. [check: ci-image-version; waiting] Name it
  inside the test-database family, so the guard in [§11](#11-testing) accepts it.
  - CI migrates it with `db:migrate` before `test` and `test:e2e`.
  - Each `test:e2e` shard gets a container of its own.
- **Keep tool versions in the repository:** [check: ci-tool-version, tool-versions] Node in `.nvmrc`, and pnpm in `package.json`'s
  `packageManager`. CI reads both files and repeats neither version.
- **Test the production build when the suite needs nothing that build omits.** [check: client-canary-test-build] A suite that needs
  test-only code (fault injection, a demo mode, a stub scanner) uses a test build. The test build can
  never ship as the production image, because it:
  - writes to its own output directory
  - is listed in `.dockerignore`
  - fails the deploy's health check
- **Start with two Playwright workers per CI runner** on a two-core runner. [judgment: outside] Billed minutes are
  wall-clock minutes per runner, so a second worker cuts the bill only if the runner keeps up. Confirm
  it on the first runs.
<!-- /slot -->
