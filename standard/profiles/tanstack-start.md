---
name: tanstack-start
title: TanStack Start
summary: Full-stack React on TanStack Start, with Drizzle over PostgreSQL, Better Auth, shadcn/ui, Vitest and playwright-bdd.
references: postgres, drizzle, ci, test-harness, tanstack-testing, visual-directions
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
| UI components         | shadcn/ui over Radix                                                                               | hand-built dialogs, selects, menus                                      |
| Dates and times       | date-fns, with `@date-fns/utc` or `@date-fns/tz` for calendar arithmetic, in `src/lib/datetime.ts` | `toLocaleDateString`, `Intl.DateTimeFormat`, arithmetic on milliseconds |
| Counts and sizes      | `Intl.NumberFormat`, `pretty-bytes`, in `src/lib/numbers.ts`                                       | `toLocaleString`, `toFixed`, a hand-written byte formatter              |

The two wrappers take an optional locale and fall back to the app's default, never the
runtime's, so the server render and the browser agree. Format dates with date-fns's
`intlFormat`: `format` with `PPP` writes ordinals ("November 14th"). A fixed span in
milliseconds (a TTL, a retry window) is not calendar arithmetic and stays a constant
where it is used.

Install shadcn components with the generator (`pnpm dlx shadcn@latest add <name>`)
rather than hand-authoring what it emits. **Never hand-edit a file in
`components/ui/`**: the folder holds the generator's output and nothing else, so a
component the app writes (a theme toggle) lives elsewhere in `components/`. Change a
primitive by wrapping it, by its variants and `className`, or by the tokens in the entry
CSS. Take a newer version with `add --overwrite`.

The generator needs a **committed `components.json`** — a required, checked-in file, not
a scaffolding by-product. Its canonical shape: `style: "new-york"`, `tsx: true`, `rsc:
false`, `tailwind.cssVariables: true`, `tailwind.config: ""` (Tailwind v4 has no JS
config), aliases on the repo's `#/` path (`components`, `ui`, `utils: "#/lib/utils"`,
`lib`, `hooks`), `iconLibrary: "lucide"`, and `tailwind.baseColor` set to the base that
matches the app's token hue (`neutral` for achromatic), even for a hand-tuned palette.

**Never run a fresh `shadcn init` on an app that already has `components/ui/`.**
`init` re-scaffolds the base primitives and rewrites the Tailwind entry CSS,
destroying hand-tuned tokens and any brand layer. Hand-write `components.json` instead, then use
`add` only, run from the directory that contains `src/` — the repo root for a flat
app, the app subfolder (e.g. `app/`) for a nested one.

**One primitive foundation per app.** The set sits on Radix (the unified `radix-ui`
package) plus `cmdk`. Where `add` pulls in Base UI (`@base-ui/react`), as `combobox`
does, compose the component from Radix and `cmdk` instead.

**`cn` comes from the `cn` package.** On a project that predates it, run
`pnpm dlx shadcn@latest migrate cn` once, so `lib/utils` re-exports the package's `cn` and
`add` output shares it.
<!-- /slot -->

<!-- slot: 1 -->
- **The stable import path is the `#/` alias.** Map `#/*` to `./src/*` in both the
  `package.json` `imports` field and `tsconfig.json` `paths`.
- **Named exports.** Export named entry points from logic modules; avoid default
  exports outside the files a framework convention requires them in (some route or
  config files).
<!-- /slot -->

<!-- slot: 2 -->
**Prettier** sets `{ semi: false, singleQuote: true, trailingComma: 'all' }`.

**TypeScript** compiles with `strict`, `noUnusedLocals`, `noUnusedParameters`,
`noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`, and `verbatimModuleSyntax`.

**ESLint** — start from your framework's shared config (for this stack,
`@tanstack/eslint-config`) and add as few deltas as possible. **Keep `no-use-before-define`
off** (or set `{ functions: false }` if you enable it) so the stepdown module
order in [§5](#5-module-organization) stays legal.

Two groups of deltas are required. Every `<form>` submits through TanStack Form, so the
[§0](#0-first-principle-idiomatic-stack-first) row for forms is checked by the linter
rather than by review, and the wrappers of the same section are lint rules too. Step code
([§11.1](#111-end-to-end-coverage)) gets a ban on network quiet and fixed pauses.

**Give each ban a rule name of its own.** In flat config, a later block that sets
`no-restricted-syntax` for a file replaces the options an earlier block set, so two bans
under that one name leave only the last. The service-code bans of
[§8](#8-domain--service-layer-and-validation) take names here too.

```js
// eslint.config.js
import { builtinRules } from 'eslint/use-at-your-own-risk'

const bans = {
  rules: {
    'form-submit': builtinRules.get('no-restricted-syntax'),
    'display-format': builtinRules.get('no-restricted-syntax'),
    'page-wait': builtinRules.get('no-restricted-syntax'),
    'date-import': builtinRules.get('no-restricted-imports'),
  },
}
const formatMessage = 'Format through #/lib/datetime or #/lib/numbers.'
const waitMessage = 'Wait for the response the action causes, or for what the page shows.'

export default [
  ...tanstackConfig,
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'], // shadcn generates these
    plugins: { bans },
    rules: {
      'bans/form-submit': ['error', {
        selector:
          "JSXOpeningElement[name.name='form']:not(:has(JSXAttribute[name.name='onSubmit'] CallExpression[callee.property.name='handleSubmit']))",
        message: 'Submit a <form> with form.handleSubmit() from useForm.',
      }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/datetime.ts', 'src/lib/numbers.ts', 'src/**/*.test.{ts,tsx}'],
    plugins: { bans },
    rules: {
      'bans/date-import': ['error', { patterns: [{
        group: ['date-fns', 'date-fns/*', '@date-fns/*'],
        message: 'Dates go through #/lib/datetime.',
      }] }],
      'bans/display-format': ['error',
        { selector: 'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
          message: formatMessage },
        { selector: "MemberExpression[object.name='Intl'][property.name=/^(DateTimeFormat|RelativeTimeFormat|NumberFormat)$/]",
          message: formatMessage },
        { selector: "CallExpression[callee.property.name='toFixed']",
          message: formatMessage },
      ],
    },
  },
  {
    files: ['features/**/*.ts'],
    plugins: { bans },
    rules: {
      'bans/page-wait': ['error',
        { selector: "Literal[value='networkidle']", message: waitMessage },
        { selector: "CallExpression[callee.property.name='waitForTimeout']",
          message: waitMessage },
      ],
    },
  },
]
```

The form rule checks only the submit path. Review checks that no field value lives in
`useState`; a server error (a taken email) may, until the field is next edited.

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
TypeScript hoists `function` declarations, so definition order is a free choice.

- **Hoist with `function` declarations.** A helper that sits below its first caller is a
  `function` declaration, never a `const` arrow.
- **`const` data respects the temporal dead zone.** Read a `const` table from inside a
  function body, or place it above any top-level code that reads it.
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **a single options object**: `reconcile({ order, dryRun: true
})`, never `reconcile(order, true, false)`.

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
- **React components take props; a hook keeps its ordered arguments**
  (`useThing(id, options)`).
<!-- /slot -->

<!-- slot: 5.2 -->
Zod's `safeParse` is the model for a `Result`. Define the type once, client-safe,
in `src/lib/result.ts`:

```ts
export type Result<T, E extends { code: string }> =
  | { ok: true; value: T }
  | { ok: false; error: E }
```

Declare the return type and return plain literals; the compiler checks each literal
against the declared type, so no `ok()` or `err()` constructors are needed. Add no
Result library (neverthrow, Effect).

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

Why the core's throwing rules matter here: TanStack Query caches `{ ok: false }` as a
success, the router's `errorComponent` never sees it, and Drizzle rolls back only when the
`inTransaction` callback throws.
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
- **Mark the leaf modules that hold secrets with Start's `server-only` marker.** Give
  the database client and the auth instance a first-line side-effect import of
  `@tanstack/react-start/server-only`. Start's import protection then fails `vite build`
  when a client file reaches it, and prints the import chain. In dev it only warns, so
  the build is the step that catches a leak.

  Do not use `*.server.*` file names, which break the [§4](#4-project-structure) names, or
  a guard on `import.meta.env.SSR`: the client build passes with that guard in place and
  ships the secrets.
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
Resolve the connection through two shared helpers, `conn(context)` (returning
`context?.tx ?? db`) for reads and single writes and `inTransaction(context, work)` for
writers. A by-id lookup uses `findMany`, not `findFirst`.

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
In Drizzle, the lock column is `version: integer('version').default(0).notNull()`. The
compare-and-swap is in [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md) §3; no
row back is `CONFLICT` or `NOT_FOUND`.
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

- **`beforeLoad` is serial; `loader` is parallel.** The router runs each matched
  `beforeLoad` in turn, parent first, on every navigation, then starts the loaders
  together. A layout's `beforeLoad` makes at most **one** server call, a guard function
  that returns every fact the guard needs (session, second factor, account state, terms
  owed, role), read through `queryClient.query(guardQueryOptions())` with a `staleTime`
  of a minute to a few. Never `ensureQueryData`, which is deprecated and returns
  invalidated data. Keep only an admitting answer: the guard removes the query before it
  redirects, and sign-out and a tenant switch remove or invalidate it. Pass the answer
  down through route context, so no component calls `authClient.useSession()`. The
  client does not re-check a fact every server function checks: the call fails and the
  auth interrupt redirects.
- **A route's loader prefetches everything its component reads:** `Promise.all` over
  `queryClient.query` with `staleTime: 'static'`, read with `useSuspenseQuery`. A query that
  needs another's result moves into the server function that produces the first.
- **Each server function call is one HTTP request.** Several reads that each repeat
  the same per-call overhead (a gate transaction, a rate-limit spend, an audit row)
  are one server function returning the screen's data together, which pays the
  overhead once.
- **The after-response register is `afterResponse(work, { onFailure })`** (in `src/lib/`).
  `onFailure` is required, the failure is also logged with the request's id, and a test
  drains the register ([§11](#11-testing)). It runs in the server process, so a deploy or a
  scale-in loses its work: what must not be lost goes through an outbox row.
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
- **Most screens need no union.** Query's `status`, the form's `state`, and the router's
  pending and error components already hold loading, failure, and submission.
- **The library to propose is XState**, for the cases core names.
<!-- /slot -->

<!-- slot: 9 -->
The app error is `AppError`, in `src/error/app-error.ts`: a subclass of `Error` with a
`readonly code: ErrorCode`, the union of the six codes above. Throw `new AppError(code,
message?, { cause })`; the message defaults to the code.

- **Request middleware** runs on every server request (routes, SSR, server
  functions). Use it for concerns spanning all requests: CSRF, request logging,
  tracing.
- **Function middleware** wraps only server-function handlers. Use it when you
  must catch or shape what a server function does — mapping a thrown `AppError`
  to a status is function middleware, because a server-function throw is caught
  and serialized by the framework before request middleware ever sees it.
- **Order is outer-to-inner.** Put the error-mapping middleware first in the
  function chain so it wraps everything downstream.
- **Your own `src/start.ts` turns off the CSRF protection the framework installs.**
  Re-add it there with `createCsrfMiddleware`, scoped to server-function calls, so page
  navigations and OAuth callbacks (legitimately cross-site) are left alone.
- **Fallback UI lives on the root route.** Set an app-wide `errorComponent` and
  `notFoundComponent` on the root route; any route may override either for a local
  boundary.
<!-- /slot -->

<!-- slot: 10 -->
### List reordering

- **Array order is the source of truth.** Form state holds the array with no `position` on
  its items. `position` is derived from the index at write time and read back with
  `orderBy(position)`, so a reorder needs no wire change.
- **Move elements with the form's `moveValue(from, to)`,** so one move updates the order
  shown and the order submitted.
- **Use a maintained, accessible sortable library** (`@dnd-kit/core` +
  `@dnd-kit/sortable` on this stack); don't hand-roll drag state. Scope each
  sortable group to its own drag context so a drag only reorders within one group.
<!-- /slot -->

<!-- slot: 10.1 -->
- **Tokens are shadcn's semantic variables.** The entry CSS defines each value once per
  theme, on `:root` and on `.dark`, in OKLCH, under shadcn's names. An `@theme inline`
  block maps each to a Tailwind token (`--color-primary: var(--primary)`), so components
  write `bg-primary`. A token the app adds (`--success`) gets the same three lines. A
  component never uses an arbitrary value (`bg-[#1f6feb]`), a palette step
  (`text-stone-500`), or an inline `style` color. Derive a presentational value that can
  be derived (a stable accent from a hash of a name) rather than storing it.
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

The mechanics of both checks are in
[`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
<!-- /slot -->

<!-- slot: 11 -->
- **Set the worker cap** as Vitest's `maxWorkers` and Playwright's `workers`. How the
  worker databases are migrated once:
  [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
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

- **Exclude `@pending` at generation**: `defineBddConfig({ tags: 'not @pending', … })`,
  and keep the default `missingSteps`.
- **One database and one app server per Playwright worker.** One shared server with
  `workers: 1` is acceptable only while the full suite takes under five minutes. The
  mechanics are in
  [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
- **Run against a build, never the dev server.** `vite dev` compiles each page on
  first request, and the suite pays for it on every page.
- **Set `contextOptions: { reducedMotion: 'reduce' }`** in the Playwright `use` block.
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

  Or assert on what the page shows, which Playwright's `expect` retries.
- **The route files under `src/routes/api/test/` stay thin** and call into
  `src/test-support/` ([§4](#4-project-structure)).

| Path                            | Holds                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `features/<capability>.feature` | Gherkin scenarios, one file per user-facing capability |
| `features/steps/`               | Step definitions and the shared BDD fixtures           |
| `.features-gen/`                | `bddgen` output, gitignored                            |
<!-- /slot -->

<!-- slot: 14 -->
1. **TanStack specifics?** The `server-only` marker ([§6](#6-server--client-boundary)), the
   error status ([§9](#9-errors-and-middleware)), and the `db:*` scripts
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
- **Test the production build.** Use the production build when the suite needs nothing
  that build omits. A suite that needs test-only code (fault injection, a demo mode, a
  stub scanner) uses a test build that writes to its own output directory, is listed in
  `.dockerignore`, and fails the deploy's health check, so it can never ship as the
  production image.
- **Two Playwright workers per CI runner** is the starting point on a two-core
  runner. Billed minutes are wall-clock minutes per runner, so a second worker cuts
  the bill only if the runner keeps up: confirm it on the first runs.
<!-- /slot -->
