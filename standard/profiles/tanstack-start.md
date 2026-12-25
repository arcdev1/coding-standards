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
Use this framework primitive for each concern:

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

**The date and number wrappers** (`src/lib/datetime.ts`, `src/lib/numbers.ts`):

- Each takes an optional locale and falls back to the app's default, never the runtime's. The
  server render and the browser then agree.
- Format dates with date-fns's `intlFormat`. `format` with `PPP` writes ordinals
  ("November 14th").
- Keep a fixed span in milliseconds (a TTL, a retry window) as a constant where it is used. It
  is not calendar arithmetic.

**shadcn components:**

- **Install shadcn components with the generator** (`pnpm dlx shadcn@latest add <name>`). Do not write
  by hand what it generates. Take a newer version with `add --overwrite`.
- **Never hand-edit a file in `components/ui/`.** The folder holds the generator's output and
  nothing else. Put a component the app writes (a theme toggle) elsewhere in `components/`.
- **Change a primitive in one of three ways:** wrap it, use its variants and `className`, or
  change the tokens in the entry CSS.
- **Commit `components.json`.** The generator requires it. Set:
  - `style: "new-york"`, `tsx: true`, `rsc: false`, `iconLibrary: "lucide"`
  - `tailwind.cssVariables: true`, and `tailwind.config: ""` (Tailwind v4 has no JS config)
  - `tailwind.baseColor`: the base that matches the app's token hue (`neutral` for achromatic),
    even for a hand-tuned palette
  - aliases on the repo's `#/` path: `components`, `ui`, `utils: "#/lib/utils"`, `lib`, `hooks`
- **Never run a fresh `shadcn init` on an app that already has `components/ui/`.** `init`
  regenerates the base primitives and rewrites the Tailwind entry CSS, which destroys hand-tuned
  tokens and any brand layer. Write `components.json` by hand instead, then use `add` only.
- **Run `add` from the directory that contains `src/`:** the repo root for a flat app, the app
  subfolder (e.g. `app/`) for a nested one.
- **Use one primitive foundation per app.** The shadcn set is built on Radix (the unified
  `radix-ui` package) plus `cmdk`. Where `add` pulls in Base UI (`@base-ui/react`), as `combobox` does, compose the component from Radix and
  `cmdk` instead.
- **Take `cn` from the `cn` package.** On a project that predates it, run
  `pnpm dlx shadcn@latest migrate cn` once. `lib/utils` then re-exports the package's `cn`, and
  `add` output shares it.
<!-- /slot -->

<!-- slot: 1 -->
- **Import through the `#/` alias.** Map `#/*` to `./src/*` in both the `package.json` `imports`
  field and `tsconfig.json` `paths`.
- **Export named entry points from logic modules.** Avoid a default export except in a file where
  a framework convention requires one (some route or config files).
<!-- /slot -->

<!-- slot: 2 -->
**Prettier** sets `{ semi: false, singleQuote: true, trailingComma: 'all' }`.

**TypeScript** compiles with `strict`, `noUnusedLocals`, `noUnusedParameters`,
`noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`, and `verbatimModuleSyntax`.

**ESLint** starts from the framework's shared config (for this stack,
`@tanstack/eslint-config`). Add as few deltas as possible. **Keep `no-use-before-define` off**
(or set `{ functions: false }` if you enable it), so lint allows the module order in
[§5](#5-module-organization).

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

The form rule checks only the submit path. In review, check that no field value is in `useState`.
A server error (a taken email) may be there until the field is next edited.

A suppression with no reason must fail lint ([§5.3](#53-comments)):

- Add `@eslint-community/eslint-plugin-eslint-comments` for the lint disables.
- Override `ban-ts-comment`, because the shared config allows a bare `@ts-expect-error`.
- Leave out generated files (`src/routeTree.gen.ts`, `src/components/ui/`).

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
**Use a dash inside a module's name, and a dot only where a tool reads it.**

- **A dash (kebab-case) names a module.** The whole name is one concept: `app-error.ts`,
  `auth-client.ts`, `order-repo.ts`.
- **A dot marks a delimiter a tool or the framework acts on:**
  - file-based route segments (`posts.$postId.tsx` → `/posts/$postId`)
  - generated files (`*.gen.ts`)
  - ecosystem suffixes tools glob (`.test`, `.config`, `.d`)
- **Never mark a layer with a dot** (`*.service.ts`, `*.middleware.ts`). No tool globs those
  suffixes, and inside a file-based routes folder a dot already means a route segment.
- **To choose:** if a tool globs the suffix, use a dot. Otherwise use a dash.
<!-- /slot -->

<!-- slot: 4 -->
Slices are under `src/`, one folder each. Inside a slice, the filename suffix names the layer:

| File                    | Layer                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `<slice>-validators.ts` | Client-safe Zod schemas and pure field rules ([§8](#8-domain--service-layer-and-validation))     |
| `<slice>.ts`            | The domain service, the slice's only entry point: bare name, no `-service` suffix ([§8](#8-domain--service-layer-and-validation)) |
| `<slice>-repo.ts`       | Data access ([§7.2](#72-data-access-modules-repositories))                                        |
| `<slice>-fns.ts`        | The transport edge: server functions over the service ([§6](#6-server--client-boundary))         |
| `<slice>-queries.ts`    | TanStack Query options over the server functions ([§0](#0-first-principle-idiomatic-stack-first)) |

- **Put no `index.ts` in a slice folder.** Import the specific module instead
  ([§6](#6-server--client-boundary)). A slice holds server-only modules (`-repo`, the service)
  beside its one client-safe module (`-validators`). A barrel (an `index.ts` that re-exports them)
  would pull server code into any client importer.
- **Give each aggregate one client-safe module, the `-validators.ts`.** It is what the browser may
  import from the slice. List the client-safe modules in a manifest the boundary test reads, so
  the test enforces the split.

Cross-cutting code has these fixed homes:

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
TypeScript hoists `function` declarations, so they may be defined in any order.

- **Write a helper that sits below its first caller as a `function` declaration**, never as a
  `const` arrow.
- **Read a `const` table from inside a function body**, or place it above any top-level code that
  reads it. Reading a `const` before its definition runs throws (the temporal dead zone).
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **a single options object**: `reconcile({ order, dryRun: true
})`, never `reconcile(order, true, false)`.

The framework owns these signatures on this stack:

- **TanStack server functions** take input through `.validator(schema)`, and hand the handler the
  framework's `{ data, context }` object. Use it as given, and translate it to your service's
  shape inside the body.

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
The `Result` follows the shape of Zod's `safeParse`. Define the type once, client-safe, in
`src/lib/result.ts`:

```ts
export type Result<T, E extends { code: string }> =
  | { ok: true; value: T }
  | { ok: false; error: E }
```

Declare the return type and return plain literals. The compiler checks each literal against the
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

Follow the core's rules on when to throw. TanStack Query caches `{ ok: false }` as a success, and
the router's `errorComponent` never sees it. Drizzle rolls back only when the `inTransaction`
callback throws.
<!-- /slot -->

<!-- slot: 6 -->
The build strips only **server-function handler bodies** from the client bundle. It does **not**
strip a top-level singleton like `export const auth = betterAuth(…)`. If any client component
imports anything from that file, the whole module ships to the browser, database credentials and
auth secrets included.

- **Keep server and browser code in separate files.** Put the server auth instance in one file and
  the browser auth client in another. Keep a store that runs on both sides separate from the
  server functions that read cookies.
- **Add no barrel.** One that re-exports both sides brings the leak back.
- **Mark the leaf modules that hold secrets with Start's `server-only` marker.** A leaf module is the
  one that creates the client or instance other modules import. Give the database client
  and the auth instance a first-line side-effect import of
  `@tanstack/react-start/server-only`. Start's import protection then fails `vite build` when a
  client file reaches the module, and prints the import chain. In dev it only warns, so the build
  is the step that catches a leak.
- **Do not use `*.server.*` file names**, which break the [§4](#4-project-structure) names.
- **Do not use a guard on `import.meta.env.SSR`.** The client build passes with that guard in place
  and ships the secrets.
<!-- /slot -->

<!-- slot: 7.1 -->
In Drizzle:

- A status is a `pgEnum`.
- The ordinal is `position: smallint('position').notNull()` plus `unique(parentId, position)`.
- A nullable unique constraint, and the check that ties a timestamp to its status, are:

```ts
unique('order_line_uq').on(t.orderId, t.sku, t.variant).nullsNotDistinct()
check('order_refunded_at_ck', sql`${t.refundedAt} IS NULL OR ${t.status} = 'refunded'`)
```
<!-- /slot -->

<!-- slot: 7.2 -->
- **Get the connection from one of two shared helpers.** Use `conn(context)`, which returns
  `context?.tx ?? db`, for reads and single writes. Use `inTransaction(context, work)` for
  writers.
- **Look up by id with `findMany`, not `findFirst`.**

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
compare-and-swap is in [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md) §3. No row back
is `CONFLICT` or `NOT_FOUND`.
<!-- /slot -->

<!-- slot: 7.4 -->
The schema is in `src/db/`, and Drizzle Kit is the migration tool.

- **`db:generate`** writes the timestamped migration together with its snapshot and journal entry.
  Commit the generated `.sql` and the `meta/` snapshot.
- **`db:migrate`** applies the pending files.
- **For SQL the schema DSL can't express**, generate an empty, tracked migration with
  `pnpm db:generate --custom`.
- **Use the package scripts** (`db:generate`, `db:migrate`, `db:push`, `db:studio`, …), never the
  bare CLI, `pnpm exec`, or `pnpm dlx`.
<!-- /slot -->

<!-- slot: 7.5 -->
The mechanics are in two references. [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md)
covers the pool module, queries, transactions, and the statement-counting test.
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md) covers the connection budget and the
pooler.

- **Make at most one server call in a layout's `beforeLoad`.** The router runs each matched
  `beforeLoad` in turn, parent first, on every navigation, then runs every `loader` in parallel.
  - The one call is a guard function. It returns every fact the guard needs: session, second factor,
    account state, terms owed, role.
  - Read it through `queryClient.query(guardQueryOptions())` with a `staleTime` of a minute to a
    few. Never use `ensureQueryData`, which is deprecated and returns invalidated data.
  - Keep only an answer that admits the person. The guard removes the query before it redirects.
    Sign-out and a tenant switch remove or invalidate it.
  - Pass the answer down through route context, so no component calls `authClient.useSession()`.
  - Do not re-check on the client a fact every server function checks. The call fails and the auth
    interrupt redirects.
- **Prefetch in a route's loader everything its component reads.** Use `Promise.all` over
  `queryClient.query` with `staleTime: 'static'`, and read with `useSuspenseQuery`. Move a query
  that needs another's result into the server function that produces the first.
- **Each server function call is one HTTP request.** When several reads each repeat the same
  per-call overhead (a tenant-check transaction, a rate-limit spend, an audit row), merge them into one
  server function that returns the screen's data together and pays the overhead once.
- **The after-response register is `afterResponse(work, { onFailure })`** (in `src/lib/`).
  - `onFailure` is required. The failure is also logged with the request's id.
  - A test drains the register ([§11](#11-testing)).
  - The register runs in the server process, so a deploy or a scale-in loses its work. Send what
    must not be lost through an outbox row.
- **Log each request's shape in global middleware**, in `src/start.ts`:
  - a request middleware records each request's duration
  - a function middleware names the server function
  - the Drizzle logger counts statements into an `AsyncLocalStorage` store the middleware opens
<!-- /slot -->

<!-- slot: 8 -->
The shared schema is Zod, with **no `.transform()`**. The one schema then works in both the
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
The permission matrix is `src/authorization/permissions.ts`. Build it with Better Auth's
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
  (`createMiddleware({ type: 'function' })`). The middleware runs the session middleware, reads the
  caller's role, and throws `AppError('FORBIDDEN')` unless `roleAuthorizes` grants the request. A
  server function lists it alone: `.middleware([requirePermission({ order: ['refund'] })])`.
- **A Vitest test checks that every server function declares its permission.** It reads every source
  file declaring `createServerFn`. It fails a server function unless one of these is true:
  - its `.middleware([...])` names `requirePermission`
  - the test's list of session-only and public functions names it, by export name, with the reason
- **Write the navigation as data.** One module lists the entries (label, route, icon, and
  `requires`, the permission its page needs). `navFor(role)` keeps the entries `roleAuthorizes`
  grants.
  - The signed-in layout's guard returns the viewer's role in route context
    ([§7.5](#75-round-trips-and-connections)), and the layout renders `navFor(role)`.
  - A unit test shows a role with no grant sees no entry.
<!-- /slot -->

<!-- slot: 8.2 -->
Take a stored status's type from the `pgEnum`. Write its legal moves as one table that the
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
the data-access module. The writer matches `from` in its `WHERE`.

Write state in a component as a discriminated union. Hold it in `useReducer` when its moves need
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
  `@typescript-eslint/switch-exhaustiveness-check`. An unhandled state then fails the gate.
- **Most screens need no union.** Query's `status`, the form's `state`, and the router's pending and
  error components already hold loading, failure, and submission.
- **Propose XState as the library**, for the cases the core rule names.
<!-- /slot -->

<!-- slot: 9 -->
The app error is `AppError`, in `src/error/app-error.ts`. It is a subclass of `Error` with a
`readonly code: ErrorCode`, the union of the six codes above. Throw
`new AppError(code, message?, { cause })`. The message defaults to the code.

- **Use request middleware for concerns that cover all requests:** CSRF, request logging, tracing.
  It runs on every server request (routes, SSR, server functions).
- **Use function middleware when you must catch or shape what a server function does.** It wraps
  only server-function handlers. Mapping a thrown `AppError` to a status is function middleware: the
  framework catches and serializes a server-function throw before request middleware sees it.
- **Put the error-mapping middleware first in the function chain.** Order is outer-to-inner, so it
  then wraps everything after it.
- **Add CSRF protection back in your own `src/start.ts`.** Having that file turns off the protection
  the framework installs. Use `createCsrfMiddleware`, scoped to server-function calls. Page
  navigations and OAuth callbacks (legitimately cross-site) are then left alone.
- **Set an app-wide `errorComponent` and `notFoundComponent` on the root route.** Any route may
  override either for a local boundary.
<!-- /slot -->

<!-- slot: 10 -->
### List reordering

- **Array order is the source of truth.** Form state holds the array with no `position` on its items.
  Derive `position` from the index at write time, and read it back with `orderBy(position)`. A
  reorder then needs no wire change.
- **Move elements with the form's `moveValue(from, to)`.** One move then updates the order shown and
  the order submitted.
- **Use a maintained, accessible sortable library** (`@dnd-kit/core` + `@dnd-kit/sortable` on this
  stack). Do not write your own drag state.
- **Give each sortable group its own drag context**, so a drag only reorders within one group.
<!-- /slot -->

<!-- slot: 10.1 -->
- **Tokens are shadcn's semantic variables.** The entry CSS defines each value once per theme, on
  `:root` and on `.dark`, in OKLCH, under shadcn's names. An `@theme inline` block maps each to a
  Tailwind token (`--color-primary: var(--primary)`), so components write `bg-primary`. A token the
  app adds (`--success`) gets the same three lines.
- **Never use these in a component:** an arbitrary value (`bg-[#1f6feb]`), a palette step
  (`text-stone-500`), or an inline `style` color.
- **Derive a presentational value that can be derived** (a stable accent from a hash of a name). Do
  not store it.
- **Resolve the theme on the server, from a cookie.** There is then no flash on load.
  - Read the light/dark/system choice from a first-party cookie plus the client's color-scheme hint.
  - Render the resolved theme on the server.
  - Add a pre-paint script as the fallback for `system`.
- **Make `/design-system` a file route.** It renders the real components from `components/ui/` and
  reads token values from the CSS variables at run time, so the page always matches the code.
  - Its `beforeLoad` reads the server-only flag through a server function, and throws `notFound()`
    when the flag is absent. Production then renders the root `notFoundComponent` with a 404 status.
  - A Vitest test requests the route from a server started without the flag and asserts the 404.
- **Check the four views with Playwright**: viewports of 1440×900 and 390×844, each with
  `colorScheme: 'light'` and `'dark'`.
- **Lint the design file** with `pnpx @google/design.md lint DESIGN.md`.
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
- **Set the worker cap** as Vitest's `maxWorkers` and Playwright's `workers`. How the worker
  databases are migrated once:
  [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
- **The default test environment is `node`.** A test file that needs a DOM declares
  `// @vitest-environment jsdom` on its first line. One that lacks the line fails on its first run.
- **Pin the transports in the setup file after it loads the environment.** The file calls the env
  loader, then replaces the mail module's transport with the recording one. A `SMTP_HOST` in
  `.env.local` then never reaches a test.
- **Pin each app server's mail the same way in the Playwright config**, in the `webServer.env` it
  passes. That overrides what `.env.local` put in the runner's environment.
<!-- /slot -->

<!-- slot: 11.1 -->
playwright-bdd compiles the feature files into Playwright specs with `bddgen`.

- **Exclude `@pending` at generation**: `defineBddConfig({ tags: 'not @pending', … })`. Keep the
  default `missingSteps`.
- **Give each Playwright worker its own database and app server.** One shared server with
  `workers: 1` is acceptable only while the full suite takes under five minutes. The mechanics are
  in [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).
- **Run against a build, never the dev server.** `vite dev` compiles each page on first request,
  which slows the suite on every page.
- **Set `contextOptions: { reducedMotion: 'reduce' }`** in the Playwright `use` block.
- **Create a seeded session with the auth library's own sign-in.** Call it from a test-only route
  under `/api/test/`, which returns the cookies the pages would set.
- **Start waiting for the response before the action:**

  ```ts
  const saved = page.waitForResponse(
    (r) => r.url().includes('/_serverFn/') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Save' }).click()
  await saved
  ```

  Or assert on what the page shows, which Playwright's `expect` retries.
- **Put no logic in the route files under `src/routes/api/test/`.** They only call into `src/test-support/`
  ([§4](#4-project-structure)).

| Path                            | Holds                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `features/<capability>.feature` | Gherkin scenarios, one file per user-facing capability |
| `features/steps/`               | Step definitions and the shared BDD fixtures           |
| `.features-gen/`                | `bddgen` output, gitignored                            |
<!-- /slot -->

<!-- slot: 14 -->
1. **TanStack specifics?** The `server-only` marker is in place ([§6](#6-server--client-boundary)),
   the error status is mapped ([§9](#9-errors-and-middleware)), and the `db:*` scripts are used
   ([§7.4](#74-migrations)).
<!-- /slot -->

<!-- slot: 12 -->
- **The package manager is pnpm** (`pnpx`, not `npx`). Never mix in npm or yarn.
<!-- /slot -->

<!-- slot: 12.1 -->
- **Run CI's database as a PostgreSQL service container** at production's major version. Name it
  inside the test-database family, so the guard in [§11](#11-testing) accepts it.
  - CI migrates it with `db:migrate` before `test` and `test:e2e`.
  - Each `test:e2e` shard gets a container of its own.
- **Keep tool versions in the repository:** Node in `.nvmrc`, and pnpm in `package.json`'s
  `packageManager`. CI reads both files and repeats neither version.
- **Test the production build when the suite needs nothing that build omits.** A suite that needs
  test-only code (fault injection, a demo mode, a stub scanner) uses a test build. The test build can
  never ship as the production image, because it:
  - writes to its own output directory
  - is listed in `.dockerignore`
  - fails the deploy's health check
- **Start with two Playwright workers per CI runner** on a two-core runner. Billed minutes are
  wall-clock minutes per runner, so a second worker cuts the bill only if the runner keeps up. Confirm
  it on the first runs.
<!-- /slot -->
