---
name: tanstack-start
title: TanStack Start
summary: Full-stack React on TanStack Start, with Drizzle over PostgreSQL, Better Auth, shadcn/ui, Vitest and playwright-bdd.
references: postgres, drizzle, visual-directions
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
The blessed primitive for each concern on this stack:

| Concern               | Use                                                                                                | Not                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Routing               | TanStack Router (file-based)                                                                       | a hand-rolled router or manual history wiring                           |
| Server data & caching | TanStack Query                                                                                     | a bespoke fetch-and-cache layer                                         |
| Forms & field state   | TanStack Form                                                                                      | manual `useState` form wiring                                           |
| Validation            | Zod schemas                                                                                        | ad-hoc `if` checks scattered across handlers                            |
| DB access             | Drizzle                                                                                            | raw SQL strings or a hand-built query builder                           |
| Auth                  | Better Auth                                                                                        | a hand-rolled session/password system                                   |
| Endpoint auth         | framework middleware                                                                               | a guard function called by hand in each handler                         |
| Server-only modules   | Start's `server-only` marker                                                                       | a hand-rolled `import.meta.env.SSR` guard                               |
| UI components         | shadcn/ui over Radix                                                                               | hand-built dialogs, selects, menus                                      |
| Dates and times       | date-fns, with `@date-fns/utc` or `@date-fns/tz` for calendar arithmetic, in `src/lib/datetime.ts` | `toLocaleDateString`, `Intl.DateTimeFormat`, arithmetic on milliseconds |
| Counts and sizes      | `Intl.NumberFormat`, `pretty-bytes`, in `src/lib/numbers.ts`                                       | `toLocaleString`, `toFixed`, a hand-written byte formatter              |
| Permissions           | Better Auth `createAccessControl` ([§8.1](#81-permissions-and-navigation))                         | role names compared in code                                             |

The two wrappers take an optional locale and fall back to the app's default, never the
runtime's, so the server render and the browser agree. Format dates with date-fns's
`intlFormat`, which keeps each locale's own order and words; `format` with a
locale's `PPP` writes ordinals ("November 14th"). A fixed span in milliseconds (a TTL,
a retry window) is not calendar arithmetic and stays a constant where it is used.

Install shadcn components with the generator (`pnpm dlx shadcn@latest add <name>`)
rather than hand-authoring what it emits. **Never hand-edit a file in
`components/ui/`**: the folder holds the generator's output and nothing else, so a
component the app writes (a theme toggle) lives elsewhere in `components/`. Change a
primitive by wrapping it (a `NavMenuButton` that renders `SidebarMenuButton` and
passes its tooltip only where the tooltip shows), by its variants and `className`, or
by the tokens in the entry CSS. Take a newer version with `add --overwrite`.

The generator needs a **committed `components.json`** — a required, checked-in file,
not a scaffolding by-product. Its canonical shape: `style: "new-york"`, `tsx: true`,
`rsc: false`, `tailwind.cssVariables: true`, `tailwind.config: ""` (Tailwind v4 has
no JS config), aliases on the repo's `#/` path (`components`, `ui`,
`utils: "#/lib/utils"`, `lib`, `hooks`), `iconLibrary: "lucide"`, and
`tailwind.baseColor` set to whichever base matches the app's own token chroma —
`neutral` for achromatic `oklch(L 0 0)` tokens, a tinted base (`zinc`, `stone`, …)
only when the tokens carry that base's hue. `baseColor` feeds token generation at
`init` only, so record the honest match even for a hand-tuned palette. Each app owns
its styling; this file states that app's choice, it does not standardize a palette.

**Never run a fresh `shadcn init` on an app that already has `components/ui/`.**
`init` re-scaffolds the base primitives and rewrites the Tailwind entry CSS,
destroying hand-tuned tokens and any brand layer. Hand-write `components.json` instead, then use
`add` only, run from the directory that contains `src/` — the repo root for a flat
app, the app subfolder (e.g. `app/`) for a nested one.

**One primitive foundation per app.** The set sits on Radix (the unified `radix-ui`
package) plus `cmdk` for the command/combobox surface. Don't let `add` pull in a
second foundation: today `shadcn add combobox` resolves to a Base UI
(`@base-ui-components/react`) block — compose the combobox from a Radix `Popover` and
a `cmdk` `Command` instead of adopting a parallel primitive library.

**Expect the `cn` package (shadcn, Sept 2026+).** shadcn extracted `cn` into its own
npm package; registry components now `import { cn } from 'cn'` with no documented
opt-out. On a project that predates this, run `pnpm dlx shadcn@latest migrate cn`
once — it repoints the local combiner so `lib/utils` re-exports `cn` from the package
(the same source `add` output imports), making hand-ported components and new `add`
output share one implementation and removing any per-`add` fixup. Keep `lib/utils`
for any project-specific helpers it also holds.

Why the generator rules: an app ported without its `components.json` can't run the
generator at all, and a later `init` to create one silently reverts every local
component and token.
<!-- /slot -->

<!-- slot: 1 -->
- **`import type` for type-only imports.** With `verbatimModuleSyntax` on, a value
  import used only as a type is a build error. Split a mixed import into a value
  `import { … }` and a separate `import type { … }`.
- **The stable import path is the `#/` alias.** Map `#/*` to `./src/*` with a
  `package.json` subpath import, which the bundler and TypeScript both honor:

  ```jsonc
  // package.json
  { "imports": { "#/*": "./src/*" } }
  ```

  ```jsonc
  // tsconfig.json
  { "compilerOptions": { "paths": { "#/*": ["./src/*"] } } }
  ```

  Then `import { db } from '#/db'` from anywhere.

- **Named exports.** Export named entry points from logic modules; avoid default
  exports outside the files a framework convention requires them in (some route or
  config files).
<!-- /slot -->

<!-- slot: 2 -->
**Prettier** — no semicolons, single quotes, trailing commas everywhere:

```js
// prettier.config.js
export default { semi: false, singleQuote: true, trailingComma: 'all' }
```

**TypeScript** — the strict baseline every module compiles under:

```jsonc
// tsconfig.json → compilerOptions
{
  "strict": true,
  "noUnusedLocals": true,
  "noUnusedParameters": true,
  "noFallthroughCasesInSwitch": true,
  "noUncheckedSideEffectImports": true,
  "verbatimModuleSyntax": true,
}
```

**ESLint** — start from your framework's shared config (for this stack,
`@tanstack/eslint-config`) and add as few deltas as possible. Let the config own
import ordering; don't reintroduce hand-review of it. **Keep `no-use-before-define`
off** (or set `{ functions: false }` if you enable it) so the stepdown module
order in [§5](#5-module-organization) stays legal.

One delta is required: every `<form>` submits through TanStack Form, so the
[§0](#0-first-principle-idiomatic-stack-first) row for forms is checked by the linter rather than
by review. Add it to the block that lints your `.tsx` files (excluding
`src/components/ui/`, which shadcn generates):

```js
'no-restricted-syntax': [
  'error',
  {
    selector:
      "JSXOpeningElement[name.name='form']:not(:has(JSXAttribute[name.name='onSubmit'] CallExpression[callee.property.name='handleSubmit']))",
    message:
      'A <form> is TanStack Form: submit it with form.handleSubmit() from useForm.',
  },
],
```

The rule guards the submit path, not where each field's value lives: a form that
submits through `form.handleSubmit()` but keeps its fields in `useState` passes it,
and review still catches that. Errors a server returns after submit (a taken email)
may live beside the form until the field is next edited; the field values may not.

The wrappers of [§0](#0-first-principle-idiomatic-stack-first) are lint rules too,
ignoring the wrapper modules and tests:

```js
'no-restricted-imports': ['error', { patterns: [{
  group: ['date-fns', 'date-fns/*', '@date-fns/*'],
  message: 'Dates go through #/lib/datetime.',
}] }],
'no-restricted-syntax': ['error',
  { selector: 'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
    message: 'Format through #/lib/datetime or #/lib/numbers.' },
  { selector: "MemberExpression[object.name='Intl'][property.name=/^(DateTimeFormat|RelativeTimeFormat|NumberFormat)$/]",
    message: 'Format through #/lib/datetime or #/lib/numbers.' },
  { selector: "CallExpression[callee.property.name='toFixed']",
    message: 'Format a number for display through #/lib/numbers.' },
],
```

Step code ([§11.1](#111-end-to-end-coverage)) gets a ban on
`waitForLoadState('networkidle')` and `page.waitForTimeout`, as a
`no-restricted-syntax` selector on the `networkidle` literal and the
`waitForTimeout` call.

A suppression with no reason fails lint ([§5.3](#53-comments)). Add
`@eslint-community/eslint-plugin-eslint-comments` for the lint disables, and override
`ban-ts-comment`, because the shared config allows a bare `@ts-expect-error`. Leave out
generated files (`src/routeTree.gen.ts`, `src/components/ui/`):

```js
'@eslint-community/eslint-comments/require-description': [
  'error',
  { ignore: ['eslint-enable'] },
],
'@typescript-eslint/ban-ts-comment': [
  'error',
  { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true },
],
// ✓ eslint-disable-next-line no-console -- the CLI entry prints its result
```

The five steps are package scripts:

| Script      | Runs                                              |
| ----------- | ------------------------------------------------- |
| `check`     | `prettier --check .`                              |
| `lint`      | `eslint`                                          |
| `typecheck` | `tsc --noEmit`                                    |
| `test`      | `vitest`, the unit/integration suite              |
| `test:e2e`  | `bddgen && playwright test`, the end-to-end suite |
<!-- /slot -->

<!-- slot: 3 -->
**Dash names a module; the dot marks structure.**

- **Dash (kebab-case) names a module** — the whole name is one concept:
  `app-error.ts`, `auth-client.ts`, `order-repo.ts`.
- **Dot marks a delimiter a tool or the framework acts on** — file-based route
  segments (`posts.$postId.tsx` → `/posts/$postId`), generated files (`*.gen.ts`),
  and ecosystem suffixes tools glob (`.test`, `.config`, `.d`).
- **No dotted role-tags** (`*.service.ts`, `*.middleware.ts`). Nothing globs them,
  and inside a file-based routes folder a dot already means a route segment — one
  character with two meanings. Rule of thumb: if a tool globs the suffix, use a
  dot; otherwise use a dash.
- **The service file is the bare slice name**: `order.ts` is the `order` service.
  Every other layer carries a dash suffix (`order-repo`, `order-fns`,
  `order-validators`). `order-service.ts` and `service-order.ts` are both redundant,
  and so is `*.service.ts`.
<!-- /slot -->

<!-- slot: 4 -->
Slices live under `src/`, one folder each. Inside a slice, the filename suffix names
the layer:

| File                    | Layer                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `<slice>-validators.ts` | Client-safe Zod schemas and pure field rules ([§8](#8-domain--service-layer-and-validation))     |
| `<slice>.ts`            | The domain service, the slice's only entry point — bare name, no `-service` tag ([§8](#8-domain--service-layer-and-validation)) |
| `<slice>-repo.ts`       | Data access ([§7.2](#72-data-access-modules-repositories))                                        |
| `<slice>-fns.ts`        | The transport edge: server functions over the service ([§6](#6-server--client-boundary))         |
| `<slice>-queries.ts`    | TanStack Query options over the server functions ([§0](#0-first-principle-idiomatic-stack-first)) |

A single aggregate is the worked example — for `order/`: `order-validators.ts`,
`order.ts`, `order-repo.ts`, `order-fns.ts`, `order-queries.ts`, each test beside
its module (`order.test.ts`, `order-validators.test.ts`). Copy its shape for a new
slice.

- **No barrels.** A slice holds server-only modules (`-repo`, the service) beside
  its one client-safe module (`-validators`), so an `index.ts` re-export would pull
  server code into any client importer. A slice folder has no `index.ts`; consumers
  import the specific module ([§6](#6-server--client-boundary)).
- **One client-safe module per aggregate** — the `-validators.ts`. It answers "what
  may the browser import from this slice?" Enumerate the client-safe set in a
  manifest the boundary test reads, so the test enforces the split.

The fixed homes for cross-cutting code:

| Folder            | Holds                                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`     | File-based route tree. Route-only, non-routable helpers go in a `-`-prefixed folder the router ignores (e.g. `-components/`). |
| `src/components/` | Shared components; `components/ui/` is the shadcn primitive set, configured by the committed `components.json` ([§0](#0-first-principle-idiomatic-stack-first)). A feature's own component cluster gets a subfolder. |
| `src/db/`         | Drizzle schema, the client singleton (`index.ts`), generated auth schema.                                                    |
| `src/error/`      | `app-error` and the error middleware.                                                                                        |
| `src/lib/`        | Cross-cutting kernels and infra with no owning slice: id, the query client, theme, the datetime kernel, the `Result` type ([§5.2](#52-return-values)). A large kernel gets its own subfolder (`lib/datetime/`), no barrel. |
| `src/test/`       | Shared test helpers and fixtures.                                                                                            |
| `src/test-support/` | Test-only code that ships in the server build and stays off outside tests: the shared guard and the services behind the `/api/test/` endpoints ([§11.1](#111-end-to-end-coverage)). Production code never imports it; the edge chooses a test seam such as the test clock. |
<!-- /slot -->

<!-- slot: 5 -->
TypeScript hoists `function` declarations, so definition order is a free choice:

```ts
export async function placeOrder(opts: PlaceOrderOptions) {
  const clean = cleanOrder(opts.input)
  return insertOrder({ context: opts.context, query: { input: clean } })
}

function cleanOrder(input: OrderInput): CleanOrder {
  /* … */
}
```

- **Hoist with `function` declarations.** A helper that sits above its first caller
  must be a `function` declaration (hoisted and callable before its own line), not
  a `const` arrow (which lives in a temporal dead zone and throws if called
  before its line runs).
- **`const` data respects the temporal dead zone.** Read a `const` lookup table or
  separator only from inside a function body (deferred to call time), or place it
  above any top-level code that reads it. Types are erased and carry no ordering
  constraint.
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **a single options object**:

```ts
// ✗ positional — the call site is a puzzle: reconcile(order, true, false)
export function reconcile(order: Order, dryRun: boolean, force: boolean) {}

// ✓ one options object — every argument names itself at the call site
export function reconcile(opts: {
  order: Order
  dryRun?: boolean
  force?: boolean
}) {}
```

The framework-owned signatures on this stack:

- **TanStack server functions** take input through `.validator(schema)` and
  hand the handler the framework's `{ data, context }` object. Use it as
  given; translate to your service's shape inside the body.

  ```ts
  export const placeOrderFn = createServerFn({ method: 'POST' })
    .validator(orderCreateSchema)
    .handler(({ data, context }) =>
      placeOrder({ context, input: data }),
    )
  ```
- **React components take props; hooks take their conventional arguments.** A
  component's single `props` object is already the idiom, and a hook keeps its
  ordered arguments (`useThing(id, options)`). Don't reshape either into a
  house options object. Component and hook files keep their own idiom
  throughout ([§5](#5-module-organization), Scope).
- **Any other framework callback** — a route loader, a middleware, an event
  handler — receives the arguments the framework defines. Match them.
<!-- /slot -->

<!-- slot: 5.2 -->
```ts
// ✗ a tuple: the caller has to remember which slot is which
return [order, true]

// ✓ a named object
return { order, operation: 'insert' }
```

Zod's `safeParse` is the model for a `Result`. Define the type once, client-safe,
in `src/lib/result.ts`:

```ts
export type Result<T, E extends { code: string }> =
  | { ok: true; value: T }
  | { ok: false; error: E }
```

Declare the return type and return plain literals; the compiler checks each literal
against the declared type, so no `ok()` or `err()` constructors are needed. Add no
Result library (neverthrow, Effect, and the like): their chaining API (`andThen`,
`ResultAsync`) reads unlike the rest of a TanStack app, and narrowing on `ok` covers
the need.

```ts
export type OrderMatch = Result<
  Order,
  { code: 'NO_MATCH' } | { code: 'AMBIGUOUS'; candidates: Order[] }
>

export async function matchOrder(opts: MatchOrderOptions): Promise<OrderMatch> {
  const candidates = await findByReference({
    context: opts.context,
    query: { reference: opts.reference },
  })
  if (candidates.length === 0) return { ok: false, error: { code: 'NO_MATCH' } }
  if (candidates.length > 1)
    return { ok: false, error: { code: 'AMBIGUOUS', candidates } }
  return { ok: true, value: candidates[0] }
}

// The caller: a rejected row is recorded and the batch continues.
for (const row of rows) {
  const match = await matchOrder({ context, reference: row.reference })
  if (!match.ok) {
    rejected.push({ row, reason: match.error.code })
    continue
  }
  applied.push(await applyPayment({ context, order: match.value, row }))
}
return { applied, rejected }
```

Why the edge rules bite here: TanStack Query caches a server function's
`{ ok: false }` as a successful response, the router's `errorComponent` never sees
it, and the [§9](#9-errors-and-middleware) middleware maps no status; Drizzle rolls
back only when the `inTransaction` callback throws.
<!-- /slot -->

<!-- slot: 6 -->
Only **server-function handler bodies** are stripped from the client bundle. A
top-level singleton like `export const auth = betterAuth(…)` is **not** stripped,
so if any client component imports anything from that file, the whole module —
database credentials, auth secrets — ships to the browser.

- **Split the pairs, and add no barrel.** Keep the server auth instance in one file
  and the browser auth client in another; keep an isomorphic store separate from
  the server functions that read cookies. A barrel that re-exports both sides
  reintroduces the leak.
- **Mark the leaf modules that hold secrets with Start's `server-only` marker.**
  Give the database client and the auth instance a first-line side-effect import of
  `@tanstack/react-start/server-only`. Start's import protection, on by default,
  then denies the file in the client environment wherever the import chain starts.
  A route that reaches the database client through a service and a repository fails
  `vite build`, and the error prints the chain from the route to the marked file.
  In dev, the default behaviour logs the same violation as a terminal warning and
  substitutes a mock module, so the production build is the step that fails on a
  leak. The marker resolves to an empty module, so it does nothing on the server,
  during SSR, or under the test runner.

  ```ts
  // db/index.ts
  import '@tanstack/react-start/server-only'
  // …create and export the Drizzle client
  ```

  Start's default `*.server.*` file-name rule denies the same import by path. This
  standard uses the marker so slice files keep their [§4](#4-project-structure)
  names. A hand-rolled guard that throws when `import.meta.env.SSR` is false
  duplicates this built-in ([§0](#0-first-principle-idiomatic-stack-first)) and
  catches less: the client build passes with it in place, the guarded module ships
  in the client bundle with its secrets, and the error appears only when a browser
  runs the module.

- **Do not put the marker on server-function modules or client-safe modules.**
  Server-function files are imported by client components to make the RPC call (the
  framework strips their bodies); schema, validators, and the browser auth client
  are meant to run in both places. Adding the marker there fails the client build,
  which is the signal that the module was never server-only.
<!-- /slot -->

<!-- slot: 7.1 -->
In Drizzle: a status is a `pgEnum`; the ordinal is
`position: smallint('position').notNull()` plus `unique(parentId, position)`; and a
nullable unique constraint, and the check that ties a timestamp to its status, are

```ts
unique('order_line_uq').on(t.orderId, t.sku, t.variant).nullsNotDistinct()
check('order_refunded_at_ck', sql`${t.refundedAt} IS NULL OR ${t.status} = 'refunded'`)
```
<!-- /slot -->

<!-- slot: 7.2 -->
Data-access modules are server-only `*-repo.ts` files. Resolve the connection through
two shared helpers, `conn(context)` (returning `context?.tx ?? db`) for reads and
single writes and `inTransaction(context, work)` for writers. A by-id lookup uses
`findMany`, not `findFirst`.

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
In Drizzle, the lock column is `version: integer('version').default(0).notNull()`,
and the compare-and-swap is:

```ts
const rows = await tx
  .update(order)
  .set({ ...fields, version: sql`${order.version} + 1` })
  .where(and(eq(order.id, id), eq(order.version, expectedVersion)))
  .returning({ id: order.id })

if (rows.length === 0) {
  // someone else won the race, or the row is gone → CONFLICT (409) / NOT_FOUND
}
```
<!-- /slot -->

<!-- slot: 7.4 -->
The schema lives in `src/db/`, and Drizzle Kit is the migration tool: `db:generate`
writes the timestamped migration together with its snapshot and journal entry, and
`db:migrate` applies the pending files. Commit the generated `.sql` and the `meta/`
snapshot. For SQL the schema DSL can't express, generate an empty, tracked migration
with `pnpm db:generate --custom`. Go through the package scripts (`db:generate`,
`db:migrate`, `db:push`, `db:studio`, …), never the bare CLI, `pnpm exec`, or
`pnpm dlx`.
<!-- /slot -->
<!-- slot: 7.5 -->
Mechanics: [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md) for the pool
module, queries, transactions, and the statement-counting test, and
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md) for the connection
budget and the pooler.

- **`beforeLoad` is serial; `loader` is parallel.** TanStack Router runs each matched
  route's `beforeLoad` in turn, parent first, on every navigation, and starts the
  loaders together only after the last one finishes. A layout's `beforeLoad` makes at
  most **one** server call, a guard function that returns every fact the guard needs
  (session, second factor, account state, terms owed, the viewer's role) in one
  response, read through `queryClient.query(guardQueryOptions())` with a `staleTime`
  of a minute to a few, so a navigation inside the layout reuses it instead of
  calling again. Use `query`, not `ensureQueryData`: `ensureQueryData` is deprecated
  in current TanStack Query 5 and returns cached data however stale or invalidated
  it is. Keep only an admitting answer: the guard removes the query
  before it redirects, and sign-out and a tenant switch remove or invalidate it. The
  layout passes the answer down through route context, so no component reads the
  session again after hydration (`authClient.useSession()` is a second level). A fact
  every server function already checks on the server is not re-checked by the client:
  the call fails with its app error and the auth interrupt redirects
  ([§9](#9-errors-and-middleware)).
- **A route's loader prefetches everything its component reads.** The loader starts
  every query of the screen together (`Promise.all` over `ensureQueryData`, or
  `query` with `staleTime: 'static'`, its replacement) and the
  component reads them with `useSuspenseQuery`, so no query starts after render and
  no second level appears. A query that needs another's result moves into the server
  function that produces the first, so the pair is one call.
- **Each server function call is one HTTP request.** Several reads that each repeat
  the same per-call overhead (a gate transaction, a rate-limit spend, an audit row)
  are one server function returning the screen's data together, which pays the
  overhead once.
- **The after-response register is `afterResponse(work, { onFailure })`** (in
  `src/lib/`): it starts the work without awaiting it and, when the work fails, calls
  `onFailure`, which records a status the user or an operator sees or enqueues a
  retry; the failure is also logged with the request's id. It is the register a test
  drains ([§11](#11-testing)). It runs in the server process, so its work is lost on
  a deploy or a scale-in: mail and best-effort audit rows go through it, and work that
  must not be lost goes through an outbox row written in the request's transaction.
- **Request shape is logged by global middleware** in `src/start.ts`: a request
  middleware records each request's duration, a function middleware names the server
  function, and the Drizzle logger counts statements into an `AsyncLocalStorage`
  store the middleware opens.
<!-- /slot -->

<!-- slot: 8 -->
The shared schema is Zod, with **no `.transform()`**, so the one schema drops into
both the server-function validator and the form's `validators`:

```ts
// The service still owns canonicalization.
const email = z
  .string()
  .refine(
    (v) => z.email().safeParse(v.trim().toLowerCase()).success,
    'Enter a valid email address',
  )
```

The write-type family, with the inferred types carrying the suffix:

```ts
type OrderCreatePayload = z.infer<typeof orderCreateSchema> // untrusted wire input (no ownerId)
type OrderDraft = /* … */ //                                    service clean/fold seam
type OrderLineInsert = /* … */ //                               one-table row insert
type OrderCreateWrite = /* … */ //                              aggregate write-request (root + lines)
type OrderAggregate = /* … */ //                                fully-loaded read model
```
<!-- /slot -->

<!-- slot: 8.1 -->
The matrix is `src/authorization/permissions.ts`, built with Better Auth's
`createAccessControl` (`better-auth/plugins/access`), the code its `admin` and
`organization` plugins check permissions with, whether or not either plugin is
loaded. It imports nothing secret, so the middleware, the services, the route guards,
and the navigation all import it.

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

- **`requirePermission(request)` is a function-middleware factory**
  (`createMiddleware({ type: 'function' })`) that runs the session middleware, reads
  the caller's role, and throws `AppError('FORBIDDEN')` unless `roleAuthorizes`
  grants the request. A server function lists it alone:
  `.middleware([requirePermission({ order: ['refund'] })])`.
- **The census is a Vitest test** that reads every source file declaring
  `createServerFn`, and fails a server function whose `.middleware([...])` names
  neither `requirePermission` nor appears, by export name, in the test's list of
  session-only and public functions with their reasons.
- **The navigation is data.** One module lists the entries (label, route, icon, and
  `requires`, the permission its page needs), and `navFor(role)` keeps the entries
  `roleAuthorizes` grants. The signed-in layout's guard returns the viewer's role in
  route context ([§7.5](#75-round-trips-and-connections)), and the layout renders
  `navFor(role)`. A unit test shows a role with no grant sees no entry.
<!-- /slot -->

<!-- slot: 8.2 -->
A stored status takes its type from the `pgEnum`, and its legal moves are one table that
the transition function reads:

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

The service reads the order, calls `nextStatus`, and passes both `from` and `to` to the
repo's writer, which matches `from` in its `WHERE`.

State in a component is a discriminated union, held in `useReducer` when its moves need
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

- **A `switch` on `status` ends in a `never` check**, or lint runs
  `@typescript-eslint/switch-exhaustiveness-check`, so an unhandled state fails the gate.
- **Most screens need no union of their own.** TanStack Query's `status`, the form's
  `state`, and the router's pending and error components already hold loading, failure,
  and submission. Copying `isPending` into `useState` creates the implicit machine.
- **The library to propose is XState**, for the cases core names.
<!-- /slot -->

<!-- slot: 9 -->
The app error is `AppError`, in `src/error/`. Throw `new AppError(code, message?)`
and wrap an underlying error through `options.cause`:

```ts
export type ErrorCode =
  | 'UNKNOWN' // no more specific reason — the 422 catch-all
  | 'VALIDATION' // well-formed input that breaks a domain rule
  | 'NOT_FOUND'
  | 'NOT_AUTHENTICATED'
  | 'FORBIDDEN' // authenticated, but the role lacks the permission
  | 'CONFLICT'

export class AppError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message?: string, options?: ErrorOptions) {
    super(message ?? code, options)
    this.code = code
    this.name = new.target.name
  }
}
```

- **Request middleware** runs on every server request (routes, SSR, server
  functions). Use it for concerns spanning all requests: CSRF, request logging,
  tracing.
- **Function middleware** wraps only server-function handlers. Use it when you
  must catch or shape what a server function does — mapping a thrown `AppError`
  to a status is function middleware, because a server-function throw is caught
  and serialized by the framework before request middleware ever sees it.
- **Order is outer-to-inner.** Put the error-mapping middleware first in the
  function chain so it wraps everything downstream.
- **Defining your own global-middleware entry point may disable the framework's
  auto-installed CSRF protection.** If it does, re-add CSRF explicitly, scoped to
  server-function calls, so page navigations and OAuth callbacks (legitimately
  cross-site) are left alone.
- **Fallback UI lives on the root route.** Set an app-wide `errorComponent` and
  `notFoundComponent` on the root route; any route may override either for a local
  boundary.
<!-- /slot -->

<!-- slot: 10 -->
### List reordering

- **Array order is the source of truth.** Hold an ordered collection as an array in
  form state; a drag splices that array into its new order. There is no `position`
  property on the in-memory items to keep in sync — the array is the order.
  `position` is only the **persistence encoding**, derived from array index at
  write time and read back with `orderBy(position)` ([§7.1](#71-schema-and-data-modeling)).
  Reordering then needs no schema or wire change: the wholesale-replace update path
  can't tell a reorder from any other edit.
- **Move array elements with the form library's array primitive** (its
  `moveValue(from, to)`), which matches the `arrayMove(items, from, to)` a sortable
  library performs on a plain array. Keeping one representation — the field array —
  means one move updates both the rendered order and what gets submitted.
- **Use a maintained, accessible sortable library** (`@dnd-kit/core` +
  `@dnd-kit/sortable` on this stack); don't hand-roll drag state. Scope each
  sortable group to its own drag context so a drag only reorders within one group.
<!-- /slot -->

<!-- slot: 10.1 -->
- **Tokens are shadcn's semantic variables, mapped through `@theme inline`.** The
  entry CSS defines each value once per theme, on `:root` and on `.dark`, in OKLCH,
  under shadcn's names (`--background`, `--foreground`, `--card`, `--popover`,
  `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`,
  `--input`, `--ring`, `--chart-1` to `--chart-5`, `--sidebar-*`, each with its
  `-foreground` pair, plus `--radius`). An `@theme inline` block maps each one to a
  Tailwind token (`--color-primary: var(--primary)`), so components write
  `bg-primary` and `text-muted-foreground`. A token the app adds (`--success`,
  `--warning`) gets the same pair: a variable on `:root` and `.dark`, and an
  `@theme inline` line. A component never uses an arbitrary value (`bg-[#1f6feb]`),
  a palette step (`text-stone-500`), or an inline `style` color. Derive a
  presentational value that can be derived (a stable accent from a hash of a name)
  rather than storing it.
- **Theme resolves on the server, from a cookie.** Read the light/dark/system
  choice from a first-party cookie plus the client's color-scheme hint, render the
  resolved theme server-side, and add a pre-paint script as the fallback for
  `system`, so there is no flash on load.
- **`/design-system` is a file route** that renders the real components from
  `components/ui/` and reads token values from the CSS variables at run time, so the
  page cannot drift from the code. Its `beforeLoad` reads the server-only flag through
  a server function and throws `notFound()` when the flag is absent, so production
  renders the root `notFoundComponent` with a 404 status. A Vitest test requests the
  route from a server started without the flag and asserts the 404.
- **Check the four views with Playwright**: viewports of 1440×900 and 390×844, each
  with `colorScheme: 'light'` and `'dark'`. Lint the design file with
  `pnpx @google/design.md lint DESIGN.md`.
<!-- /slot -->

<!-- slot: 10.2 -->
| File                                | Holds                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `src/lib/contrast.ts`               | Color parsing (hex, `oklch`), compositing a translucent color, WCAG ratio |
| `src/styles.contrast.test.ts`       | The token pairs, each with what uses it, measured in each theme           |
| `features/steps/a11y.ts`            | The browser check: page tracking, states, themes, widths, exemptions      |
| `a11y-exemptions.json`              | `tokens` and `pages`, each entry with a `reason`                          |

- **The token test reads `src/styles.css` as text** (`readFileSync`): Vitest stubs
  stylesheet imports. It takes `:root` for light and `.dark` over it for dark, and
  `vitest.config.ts` lists `styles.css` in `forceRerunTriggers`, so a token change
  reruns it under a related-files run.
- **The browser check is `@axe-core/playwright`** with
  `.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])`,
  run from an `AfterStep` hook in the shared steps file when the step's
  `keywordType` is `'Outcome'` or the step is the scenario's last. An auto fixture
  tracks every page the scenario opens, wrapping `browser.newContext` to see the
  contexts a step opens and to mark one opened with `javaScriptEnabled: false`, whose
  pages are skipped with a `test.info().annotations` entry. The check switches the
  theme the way the app's toggle does (the theme cookie and the `.dark` class), holds
  transitions still with a constructed stylesheet so no color is read mid-fade, sets
  the viewport to 390×844 for a wider page, and puts the theme, the viewport, and the
  focus back.
<!-- /slot -->

<!-- slot: 11 -->
- **Set Vitest's `maxWorkers` explicitly** in `vitest.config.ts`, at eight or fewer:
  its run-mode default is one less than the machine's cores, and each worker gets its
  own database. Playwright's `workers` takes the same cap.
- **Migrate the worker databases once, in Vitest's `globalSetup`.** It creates and
  migrates the databases for worker ids 1 to `maxWorkers` and hands the list to the
  workers with `project.provide`, read back with `inject`. Vitest 4 starts a process
  for every test file, so a setup file (`setupFiles`) runs once per file: it loads
  only the database driver and the per-file work, and migrates a database only when
  the list lacks it.
- **The default test environment is `node`.** A test file that needs a DOM declares
  `// @vitest-environment jsdom` on its first line, and one that lacks it fails on
  its first run.
- **The setup file pins the transports after it loads the environment.** It calls the
  env loader, then swaps the mail seam's transport for the recording one, so a
  `SMTP_HOST` in `.env.local` never reaches a test. The Playwright config pins each
  app server's mail the same way, in the `webServer.env` it passes, which overrides
  what `.env.local` put in the runner's environment.
<!-- /slot -->

<!-- slot: 11.1 -->
playwright-bdd compiles the feature files into Playwright specs with `bddgen`.

- **Undefined steps fail generation.** Keep playwright-bdd's default
  `missingSteps: 'fail-on-gen'`.
- **Exclude `@pending` at generation**: `defineBddConfig({ tags: 'not @pending', … })`,
  so its undefined steps do not fail `bddgen`.
- **One database and one app server per Playwright worker.** The config derives each
  worker's database name from the worktree and the worker's parallel index, takes its
  port from the run the worktree recorded ([§11](#11-testing)) at the same index,
  provisions the databases before the run, and starts one server per worker, so
  `workers` can be raised without scenarios sharing state. `workers: 1` against one
  shared server is acceptable only while the full suite takes under five minutes.
- **Run against a build, never the dev server.** `vite dev` compiles each page on
  first request, and the suite pays for it on every page.
- **Set `reducedMotion: 'reduce'`** in the Playwright `use` block.
- **Seeded sessions come from the auth library's own sign-in**, called from a
  test-only route under `/api/test/`, which returns the cookies the pages would set.
- **Wait on the response, armed before the action:**

  ```ts
  const saved = page.waitForResponse(
    (r) => r.url().includes('/_serverFn/') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Save' }).click()
  await saved
  ```

  Or assert on what the page shows, which Playwright's `expect` retries. Never
  `waitForLoadState('networkidle')`, which Playwright itself discourages.
- **Test-support code lives in `src/test-support/`**, not `src/test/`: it runs in the
  built server, behind the one guard, while `src/test/` holds code only the test runner
  loads. The route files under `src/routes/api/test/` stay thin and call into it.

| Path                            | Holds                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `features/<capability>.feature` | Gherkin scenarios, one file per user-facing capability |
| `features/steps/`               | Step definitions and the shared BDD fixtures           |
| `.features-gen/`                | `bddgen` output, gitignored                            |
<!-- /slot -->

<!-- slot: 14 -->
1. **TanStack specifics?** Secret-holding leaf modules carry Start's `server-only`
   marker, and no new barrel merges a server/client pair
   ([§6](#6-server--client-boundary)); hoisted helpers written as `function`
   declarations ([§5](#5-module-organization)); the error status set by the
   function middleware ([§9](#9-errors-and-middleware)); migrations through
   `db:generate` and `db:migrate`, custom SQL only via `db:generate --custom`
   ([§7.4](#74-migrations)).
<!-- /slot -->

<!-- slot: 12 -->
- **The package manager is pnpm** (`pnpx`, not `npx`); don't mix in npm or yarn.
<!-- /slot -->

<!-- slot: 12.1 -->
- **CI's database is a PostgreSQL service container** at production's major version,
  named inside the test-database family so the guard in [§11](#11-testing) accepts it.
  CI migrates it with `db:migrate` before `test` and `test:e2e`, and each `test:e2e`
  shard gets a container of its own.
- **Versions live in the repository.** Node in `.nvmrc` and pnpm in `package.json`'s
  `packageManager`; CI reads both files and repeats neither version.
- **`test:e2e` shards share one build.** One CI job builds the app and hands the
  output to the shards, and each shard starts its servers from it. Use the production
  build when the suite needs nothing that build omits. A suite that needs test-only
  code (fault injection, a demo mode, a stub scanner) uses a test build that writes to
  its own output directory, is listed in `.dockerignore`, and fails the deploy's
  health check, so it can never ship as the production image.
- **Two Playwright workers per CI runner** is the starting point on a two-core
  runner. Billed minutes are wall-clock minutes per runner, so a second worker cuts
  the bill only if the runner keeps up: confirm it on the first runs.
<!-- /slot -->
