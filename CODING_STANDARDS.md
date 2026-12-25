<!-- Built from standard/core.md + standard/profiles/tanstack-start.md by
     scripts/build.mjs. Edit those files, not this one. -->

# Coding standards

The Arcnovus coding standard. The **core** holds the rules for every stack, and a
**stack profile** holds one stack's mechanics. A project's copy is generated from the
core plus its profiles, so the copy you are reading is the whole standard for this
project. Every rule states its reason inline.

Where a section carries stack rules, they follow the core rule under the same section
number, so a section number means the same thing in every project.

_Edit this file in place. Record why a rule changed in an ADR, not here._

## Contents

- [0. First principle: idiomatic stack first](#0-first-principle-idiomatic-stack-first)
- [1. Language and imports](#1-language-and-imports)
- [2. Formatting, lint, and types (automated)](#2-formatting-lint-and-types-automated)
- [3. Naming](#3-naming)
- [4. Project structure](#4-project-structure)
- [5. Module organization](#5-module-organization) · [5.1 Function signatures](#51-function-signatures) · [5.2 Return values](#52-return-values) · [5.3 Comments](#53-comments) · [5.4 Agent instructions](#54-agent-instructions)
- [6. Server / client boundary](#6-server--client-boundary)
- [7. Data layer](#7-data-layer) · [7.1 Schema and data modeling](#71-schema-and-data-modeling) · [7.2 Data-access modules (repositories)](#72-data-access-modules-repositories) · [7.3 Optimistic locking](#73-optimistic-locking) · [7.4 Migrations](#74-migrations) · [7.5 Round trips and connections](#75-round-trips-and-connections)
- [8. Domain / service layer and validation](#8-domain--service-layer-and-validation) · [8.1 Permissions and navigation](#81-permissions-and-navigation) · [8.2 State machines](#82-state-machines)
- [9. Errors and middleware](#9-errors-and-middleware)
- [10. User experience and UI](#10-user-experience-and-ui) · [List reordering](#list-reordering) · [10.1 Visual design](#101-visual-design) · [10.2 Accessibility](#102-accessibility)
- [11. Testing](#11-testing) · [11.1 End-to-end coverage](#111-end-to-end-coverage)
- [12. Version control and workflow](#12-version-control-and-workflow) · [12.1 Continuous integration and deploys](#121-continuous-integration-and-deploys)
- [13. Code-smell baseline](#13-code-smell-baseline)
- [14. Review checklist](#14-review-checklist)

## How this standard relates to a project's own docs

Beside this file, a project keeps two current-state companions: **`docs/conventions/`**,
the same rules as worked examples against that app's own domain (each linking its
decision record), and **`docs/adr/`**, short records of what was decided and why. A rule
only this project needs goes in its **local profile**, which the sync assembles into
this file; a rule every project needs goes upstream as a change to the canonical
standard. Conventions and code comments are current-state: edit them in place, never
write "used to" or "previously", and let git and the ADRs hold the history.

**Superseded records leave the read path, they are not deleted.** An accepted ADR's
decision is not rewritten in place. When a later ADR supersedes it, give the old one a
machine-readable `status:` (`superseded by ADR NNNN`) and a forward link, cut its body
to the decision and the reasons that carry forward, and move it to a folder outside the
default search path, such as `docs/adr/superseded/`. Why: a search ranks a superseded
record as readily as its replacement, so an agent reads stale guidance as current.

## The stack these standards assume

This copy is assembled for the stack below. The core rules carry to any stack; the
stack rules under each section are specific to it.

- **Framework:** TanStack Start (full-stack React), TanStack Router (file-based
  routing), React 19, TypeScript, Vite.
- **Server state & forms:** TanStack Query, TanStack Form.
- **Data:** Drizzle ORM over PostgreSQL (`node-postgres`).
- **Auth:** Better Auth.
- **UI:** Tailwind CSS, shadcn/ui over Radix primitives.
- **Validation:** Zod.
- **Tests:** Vitest (unit and integration), Playwright with playwright-bdd (E2E).
- **Tooling:** ESLint, Prettier, pnpm.

**Reference files.** Mechanics too detailed for this file (a database, a data-access
library, CI, the test harness, the menu of visual directions) are vendored beside it.
Open one when the change at hand touches it:

- [`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md): **PostgreSQL.** Connection cost, pool sizing against `max_connections`, poolers (PgBouncer, Azure's built-in one) and their transaction-mode limits, managed identity tokens, transactions, indexes, pagination, and how to measure statements. Read it when a change opens a connection, configures a pool, writes a query, or adds a transaction.
- [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md): **Drizzle ORM on node-postgres.** The pool module, eager loading and joins instead of N+1, batched reads and multi-row writes, partial selects, counts, keyset pages, indexes in the schema, transactions with `context.tx`, concurrency limits, and a statement-counting test, with code for drizzle-orm 0.45 on `pg`. Read it when a change writes a query, a data-access module, a transaction, or the database client.
- [`CODING_STANDARDS.ci.md`](CODING_STANDARDS.ci.md): **CI lanes and jobs.** How the push lane fits in one job, how the required check is named so a skipped job cannot pass for it, what an unrelated label does, the areas a change can skip, and how shards share a build and a dependency cache. Read it when a change adds, splits, names, or reorders a CI job, or touches a label, an area, a shard, or a cache.
- [`CODING_STANDARDS.test-harness.md`](CODING_STANDARDS.test-harness.md): **Test ports and test databases.** Which ports a test may bind on Linux, what to do when a worktree's derived port is taken, how the port is recorded, and which test databases the prune and the host reaper remove. Read it when a change touches a test port, a test database, or the script that creates, records, or prunes one.
- [`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md): **Test mechanics on TanStack Start.** How the contrast test reads the stylesheet, how the axe check hooks into playwright-bdd and switches theme and width, how Vitest migrates its worker databases once, and how each Playwright worker gets its own database and server. Read it when a change touches the contrast test, the browser accessibility check, `globalSetup`, or the Playwright config.
- [`CODING_STANDARDS.visual-directions.md`](CODING_STANDARDS.visual-directions.md): **A menu of visual directions.** Sixteen visual directions that differ in concept, type, color, surface, motion, and layout, each with the apps it fits, where it fails, and how it holds up under reduced motion and in dark mode, plus the default looks that are never proposed. Read it when proposing the directions for a new visual system or a redesign (§10.1).

## How to use this document

- **Writing code:** read [§0](#0-first-principle-idiomatic-stack-first) and the
  sections for the change at hand before you start:

  | When you change…                                        | Read                           |
  | ------------------------------------------------------- | ------------------------------ |
  | a page, component, or user flow                         | §8.1, §8.2, §10, §10.1, §10.2, §11.1 |
  | a transport edge (server function, handler, command)    | §5.1, §6, §8, §8.1, §9         |
  | a service, rule, or validator                           | §5, §8, §8.2, §11              |
  | a status, a flag, or a move between states              | §8.2                           |
  | the schema or a migration                               | §7.1, §7.4                     |
  | a data-access module                                    | §7.2, §7.3, §7.5               |
  | a query, a transaction, a pool, or a route's data loads | §7.5 + reference files         |
  | a test                                                  | §11, §11.1                     |
  | a test port, a test database, or the script that creates, records, or prunes one | §11 + the `test-harness` reference |
  | the test runner's setup, the contrast test, or the browser accessibility check | §10.2, §11, §11.1 + the stack's testing reference, where one is listed above |
  | a CI job, step, label, area, shard, or cache            | §12.1 + the `ci` reference     |
  | a deploy pipeline or a secret                           | §12, §12.1                     |
  | a comment, a suppression, or an exemption               | §5.3                           |
  | an agent instruction file                               | §5.4                           |
  | anything                                                | §0, §2, §12, §14               |

- **Reviewing code:** run the diff against the [review checklist](#14-review-checklist)
  and the [code-smell baseline](#13-code-smell-baseline), on top of the per-layer
  rules.

---

## 0. First principle: idiomatic stack first

Before writing any cross-cutting capability — data fetching, caching, server
state, forms, validation, routing, auth, HTTP calls, serialization, dates, command-line
parsing — use the primitive your framework or your language's established ecosystem
already provides. Reinventing a framework primitive is a defect, not a matter of
taste.

If the right library isn't installed, propose adding it rather than hand-rolling a
substitute. If a bespoke mechanism is genuinely needed, state why the idiomatic
one doesn't fit before building it.

Why: one canonical way per concern means every part of the app reads the same, and a
fix in the primitive reaches every caller.

- **A well-known library over a hand-written one, behind one wrapper.** Formatting and
  arithmetic the whole app shares (dates and times, counts, byte sizes, money) use a
  well-known, maintained library or the platform's own formatter, never a hand-written
  calculation. Each such library is imported by exactly one wrapper module the app
  owns, and every other module calls the wrapper. Lint fails an import of the library
  anywhere else, and fails the platform's display formatting outside the wrapper
  (locale-string methods, the built-in date and number formatters, fixed-point
  rounding for display). Why: the wrapper fixes the locale and the time zone once, so
  a server render and a client render print the same text, and replacing the library
  edits one file.
- **Generated code is never hand-edited.** A file a generator writes (the UI
  primitives a component generator adds, a route tree, an API client) changes only
  when the generator runs again. To change how a generated component looks or
  behaves, wrap it or compose it in a module of your own, outside the generator's
  folder. Why: the next generator run overwrites a hand edit without warning.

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

---

## 1. Language and imports

- **The strictest type checking the language offers, always.** The configuration is
  in [§2](#2-formatting-lint-and-types-automated). Code that needs a strictness
  setting switched off is a design smell, not a config problem.
- **Import through a stable path from the project root** instead of deep relative
  chains (`../../..`). Reserve relative imports for siblings inside the same slice.
- **Name your exports.** The import name is then stable and greppable.

- **Import through the `#/` alias.** Map `#/*` to `./src/*` in both the `package.json` `imports`
  field and `tsconfig.json` `paths`.
- **Export named entry points from logic modules.** Avoid a default export except in a file where
  a framework convention requires one (some route or config files).

---

## 2. Formatting, lint, and types (automated)

These are machine-enforced. **Do not flag them in review** — run the command.

**The gate.** Every project wires the same five steps under the same names, so
people, agents, and CI call them the same way on every stack. The first four must
pass on every commit. `test:e2e` must pass before a change merges, in the lane
[§12.1](#121-continuous-integration-and-deploys) gives it.

| Step        | Runs                                  |
| ----------- | ------------------------------------- |
| `check`     | the formatter, in check mode          |
| `lint`      | the linter                            |
| `typecheck` | the type checker or compiler          |
| `test`      | the unit/integration suite            |
| `test:e2e`  | the end-to-end suite                  |

The stack rules below name the tool behind each step. A step the toolchain folds into
another keeps its name and runs the folded command.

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

---

## 3. Naming

- **Follow the language's naming conventions** for files, modules, types, and
  functions. The stack rules below state them.
- **The service wears no role-tag — the bare slice name _is_ the service.** Every other
  layer carries a suffix ([§4](#4-project-structure)), so the unmarked module is the
  slice's only entry point ([§8](#8-domain--service-layer-and-validation)). Add no
  `service` tag in either position.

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

---

## 4. Project structure

**One folder per slice; the name carries the layer.** A slice is one bounded concern
— an aggregate (`order`, `invoice`), a feature or process (`export`, `ingestion`),
or a value concept (`money`). Everything about it lives in its folder (or package,
or module), named for its entity in the singular using the project's own domain
vocabulary — the word the glossary already uses. A slice that names a process, not
an entity, is exempt from the singular rule. Inside a slice, each layer has a fixed
name, so a reader knows what a file is before opening it; the stack rules below give
the layer names.

- **A satellite earns its file.** A pure rule with one consumer folds into that
  consumer, its unit test keeping its own file and importing the host module. Split
  a satellite out only when folding would cost a fast pure test or collapse a
  deliberate boundary.
- **Tests sit beside their module, or mirror its path where the toolchain expects a
  separate test tree**, named after it.
- **Cross-cutting code that no slice owns has fixed homes**, listed in the stack
  rules below. Move a module out of a shared home the moment it gains a single owning
  slice.

**Dependency direction is a design constraint.** Slices depend downward toward
shared kernels; a composition root (the auth singleton) may import the slices it
wires, but slices do not cycle through each other. Two slices importing each other
at runtime means one is misfiled.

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

---

## 5. Module organization

**Read top-down: exports first, helpers beneath, leaves last.** A module opens with its
**exported entry points, highest level first**, then each helper **directly beneath the
function that first calls it**, so a reader meets what the module does before how.

- **Scope.** This governs modules that carry logic (service, data-access, and
  library layers). UI component files keep their framework's component-first idiom,
  which is already top-down. Test files are exempt.

TypeScript hoists `function` declarations, so they may be defined in any order.

- **Write a helper that sits below its first caller as a `function` declaration**, never as a
  `const` arrow.
- **Read a `const` table from inside a function body**, or place it above any top-level code that
  reads it. Reading a `const` before its definition runs throws (the temporal dead zone).

### 5.1 Function signatures

**Prefer one named-argument form over positional parameters in the code you
write.** A named argument reads at the call site without counting, and takes a new field
without reordering every caller. The form is the language's own (an options object,
keyword-only parameters, named arguments). This governs every function you author, on
the server and in the client.

- **A single, obvious argument stays positional.** `cleanOrder(input)` documents itself.
  Use the named form at the second parameter, or at the first when a boolean or another
  field is coming.
- **A framework-owned signature follows the framework, never this rule.** Where a
  framework hands your function its arguments (a request handler, a component, a
  hook, a route loader, a middleware, an event callback), use the shape it passes.

Why: a reader learns one call convention, and framework code still reads as idiomatic.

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

### 5.2 Return values

**Return a named object when a function has more than one thing to report.** The
caller reads each field by name, and a new field breaks no existing caller. Never
return a tuple or positional array from a function you write. A single obvious
value stays bare: a finder returns its collection, a predicate returns its boolean.

**Return a `Result` when failure is an ordinary branch the direct caller handles.**
A thrown failure is invisible in a function's signature. A `Result` puts each
failure in the return type, and the caller narrows on the failure's `code`, so the
data a failure carries is typed where it is handled. Use it for:

- **Classifying functions** that sort an input into one of several expected
  outcomes: a parse, a match, or a lookup whose "no match" or "ambiguous" is a normal
  answer.
- **Batch work** with per-item outcomes, so a rejected item is recorded and the
  batch continues.
- **A service call the caller recovers from** by falling back, retrying with other
  input, or recording the failure and moving on.

The project defines one `Result` shape, `ok` with a value or a failure with a
`code`, and each function declares its own failure union with whatever data the
caller needs to act on. The stack rules below give the shape.

**Everywhere else, throw.** A `Result` stops at the direct caller:

- **A failure that ends the request throws the app error**
  ([§9](#9-errors-and-middleware)). If the caller's only move on a failed `Result`
  would be to throw, throw at the source.
- **A transport edge never returns a `Result`.** A server function, RPC, or HTTP
  handler that receives a failed `Result` throws the app error for it, so the
  client's cache, the router's error boundary, and the error mapping all see a
  failure.
- **A transaction aborts by throwing.** A transaction rolls back only when its
  callback throws, so work inside a transaction that returns a failed `Result`
  commits whatever it already wrote. Throw inside the transaction, and build the
  `Result` outside it when the caller needs one.
- **A data-access function never returns a `Result`**
  ([§7.2](#72-data-access-modules-repositories)). The service classifies what a reader
  returned.
- **Unexpected failures still throw.** A dropped connection or a bug propagates as
  a throw. Never wrap arbitrary code in a catch-all to turn every error into a
  `Result`.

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

### 5.3 Comments

**A comment carries what the code cannot say:** a fact from outside it (a library
default, a platform limit), the reason an obvious alternative fails, or a constraint
the types do not show. Comments are current-state
([above](#how-this-standard-relates-to-a-projects-own-docs)).

- **Never write a comment a reader could deduce from the code, and delete one you
  find.** Why: it doubles the reading, nothing checks it, and it goes stale with the
  next change to the code it restates.
- **A comment that justifies breaking a rule, or excuses bad code, is a prompt to fix
  the code.** Look for a solution that complies before you write one. Why: a compliant
  solution needs no comment, and the excuse leaves a known defect in place.
- **A suppression or an exemption is the same excuse, and a defect until the pull
  request shows that compliant code is not possible and says what was tried.** This
  covers each one a change adds or edits: a lint disable, a type suppression
  (`@ts-expect-error`, `@ts-ignore`, a cast that silences the checker), an entry in an
  allowlist or exemption file, and a "deviations kept" line. Declaring a deviation does
  not make it accepted.
- **Only the project owner's decision settles a deviation that compliant code could
  avoid.** It is recorded in an ADR or the local profile, and the pull request links it.
  Why: the author who declares a deviation is the one asking for it.
- **A `TODO` or `FIXME` never merges.** Open an issue for the work and delete the
  comment. Why: an issue is assigned and closed, and nothing tracks a comment.
- **An entry that excuses code from a rule is an exemption; one that records a fact is
  not.** A census that classifies each table, or a list of the functions that wear a
  given guard, records facts. An entry for a tool's false positive says why the tool is
  wrong and needs no rewrite, since the code already complies.
- **The change that first adopts a check may seed its exemption file with what the first
  run finds.** Every entry added after that change is held to the rules above. Why: the
  check can start guarding new code before the old findings are fixed.
- **A suppression or an exemption entry with no reason fails the gate**, wherever the
  stack's linter, or the test that reads the exemption file, can check it. Why: a
  reviewer can judge a stated reason, and a missing one is easy to overlook.
- **A module doc comment is optional.** Write one only where the module's name, place,
  and exports leave its purpose unclear, and first consider a rename or a restructure.
  Why: a module that needs a paragraph to explain it is often misnamed or does two
  things ([§13](#13-code-smell-baseline)).

### 5.4 Agent instructions

**An instruction file carries what the code, the types, and the gate cannot say.** This
covers `AGENTS.md`, `CLAUDE.md`, editor rules, and skills kept in the repo. Why: an agent
reads the root file on every task, and a sentence that repeats the code goes stale when
the code changes.

- **Delete a line that restates code.** A file list, a type's fields, or a script's flags
  are read from the source. Name the file to open when it is hard to find.
- **Turn a checkable rule into a check.** Use the first that fits: a type that makes the
  mistake impossible, a lint rule, then a test. Show that the check fails on a
  violation, then delete the prose in the same pull request. Keep the reason in the
  check's failure message. When review finds the same mechanical defect in code twice,
  add a check for it the same way.
- **Keep a judgment call, and say it briefly.** Include the reason, so a reader can apply
  it to a case it does not name.
- **State each rule in one place.** An instruction file links to this standard, a
  convention, or an ADR, and never copies from it.
- **The root file holds what every task needs.** Anything else goes in a file the root
  names, with the kind of change that calls for it.
- **Existing files change when they are touched.** A change that edits an instruction
  applies these rules to that instruction.

---

## 6. Server / client boundary

**Server-only code and secrets never reach a client.** A module that holds
credentials, secrets, or a database connection is server-only. It never shares a
file with code a client imports, and it fails loudly if it is ever loaded on the
client, so a misplaced import breaks the build instead of shipping a secret. A
component with no client of its own (an internal service, a CLI) has no such
boundary.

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

---

## 7. Data layer

### 7.1 Schema and data modeling

Model so that invalid states can't be represented. [§8.2](#82-state-machines) applies
the same rule to state in code, and to the moves between states.

- **No boolean columns.** A boolean can't grow a third state and usually flattens
  richer information into yes/no. Reach for:
  - an **enum / status** for a closed set of states — whether something happened or
    what state it's in (deleted, verified, published). Make the state explicit;
    don't infer it. Split enums so no table can hold a value that is meaningless for
    it.
  - an **ordinal `position`** for "which is primary / what order" (below).
  - a **nullable foreign key** for "the chosen one" among children.
- **A nullable timestamp is not a boolean substitute.** `deleted_at IS NULL` hides a
  flag in a temporal column and mixes "hasn't happened" with "time unknown". A timestamp
  records _when_; an enum records _whether_. When both matter, that's two columns, and a
  `CHECK` constraint stops them contradicting each other: the timestamp is null unless
  the status is one the event leads to (`CHECK (deleted_at IS NULL OR status =
  'deleted')`). A null timestamp in that status still means "time unknown".
- **Ordered owned collections use an ordinal `position`**: a non-null `smallint`
  plus a unique constraint on `(parent_id, position)`. Primary is the lowest
  position; the same column carries display order; no `is_primary` flag. Assign
  `position` from array order at write time — the parent's data-access module owns
  it.
- **Uniqueness spanning nullable columns must be `NULLS NOT DISTINCT`** (Postgres
  15+). By default two rows that share a `null` both slip through.

In Drizzle:

- A status is a `pgEnum`.
- The ordinal is `position: smallint('position').notNull()` plus `unique(parentId, position)`.
- A nullable unique constraint, and the check that ties a timestamp to its status, are:

```ts
unique('order_line_uq').on(t.orderId, t.sku, t.variant).nullsNotDistinct()
check('order_refunded_at_ck', sql`${t.refundedAt} IS NULL OR ${t.status} = 'refunded'`)
```

### 7.2 Data-access modules (repositories)

Data access lives in server-only data-access modules: plain functions over the ORM
or driver, free of business rules.

- **One module per aggregate**, exporting plain functions that own the SQL, so
  callers — server functions, route loaders, handlers — never hand-write queries.
- **One argument holding `context` and `query`; no positional params.** Every
  exported function takes a single argument with up to two parts:
  - **`context`** carries cross-cutting concerns. The transaction is its only
    optional field: an enlist-or-open transaction, so several calls compose
    atomically. When the module scopes rows by owner (below), that owner scope is a
    required field of a required `context`; a module with no such scope can leave
    `context` itself optional. The clock and the outside transports a service takes
    from its `context` ([§8](#8-domain--service-layer-and-validation)) never reach a
    data-access module: a query that compares with the time takes `now` in `query`,
    and a stored timestamp otherwise comes from the database's own default.
  - **`query`** holds the call's own parameters, the lookup criteria (`{ email }`) or
    the write payload (`{ id, expectedVersion, input }`).
- **Owner scope is a required, closed value on `context`, and fails closed by
  construction.** When rows belong to owners and a caller may see only its own, the
  scope travels as a required field of a required `context`, typed as a closed union
  with no unset state: `{ kind: 'owner'; ownerId } | { kind: 'all' }`, the `all` case
  reserved for a caller the service has cleared to cross owners. Omitting the scope
  fails the type check, and the `WHERE` clause is exhaustive over the union, so a
  value that defeats the types matches no rows. Every read and write that could cross
  owners applies it, the finders included, so a new query cannot leak across owners
  by forgetting a filter. The scope is a value the service decides from the caller's
  permission; the module applies the clause and never sees a role. Create takes its
  owner from `context` the same way ([§8](#8-domain--service-layer-and-validation)).
- **No business rules here.** An invariant that can't be a database constraint
  belongs to the service layer above ([§8](#8-domain--service-layer-and-validation)).
- **Reads are total; only writers throw.** A finder returns a collection and never
  throws — no match is an empty collection, not an error. Even a by-id lookup
  returns a collection, so a should-be-impossible duplicate surfaces instead of
  being masked by "take the first". Deletes are idempotent (deleting an absent row
  is a no-op). Writers raise only for structural reasons — an optimistic-lock
  conflict, or not-found when the caller named a specific row to change — as app
  error codes ([§9](#9-errors-and-middleware)).
- **Aggregate writes are transactional**, and on update **replace owned child
  collections wholesale** (delete + re-insert with fresh ordinals) rather than
  reconciling in place. Child rows have no identity worth preserving, and re-inserting
  avoids reordering in place under the unique `position`.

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

### 7.3 Optimistic locking

Guard full-record updates with a compare-and-swap on a lock column: a non-null `integer`
`version`, default `0`.

- **The update is a compare-and-swap.** The caller passes the `version` it last
  read; one statement checks it and bumps it:

  ```sql
  UPDATE "order"
  SET <fields>, version = version + 1
  WHERE id = $1 AND version = $2
  RETURNING id
  ```

  No row back means someone else won the race, or the row is gone: `CONFLICT` (409)
  or `NOT_FOUND`.

- **Increment in SQL, never in app code.** A read-modify-write
  (`version: justRead + 1`) reintroduces the race.
- **Never use `updated_at` — or any timestamp — as the lock token.** Postgres stores
  microseconds and a client date type may hold less (JavaScript's `Date` holds
  milliseconds), so the comparison matches zero rows and every update conflicts.

In Drizzle, the lock column is `version: integer('version').default(0).notNull()`. The
compare-and-swap is in [`CODING_STANDARDS.drizzle.md`](CODING_STANDARDS.drizzle.md) §3. No row back
is `CONFLICT` or `NOT_FOUND`.

### 7.4 Migrations

**Migrations are generated from the schema, never hand-written.** Change the schema
definition, then let the migration tool diff it and emit the SQL. Commit the
generated migration and its metadata, but treat them as build output — do not
hand-edit them. Editing the emitted SQL, or dropping in a loose migration file,
desyncs the snapshot the tool diffs against, so the next generation produces a
corrupt or duplicated diff.

**Reach for hand-written SQL only when the schema DSL genuinely can't express the
change** — a data backfill, an index built `CONCURRENTLY`, a constraint or trigger
the schema DSL has no builder for. Even then, keep it inside the ledger: generate an
empty, tracked migration with the tool and write the SQL into that file, so the
journal stays ordered and the migration replays everywhere. A raw statement run
straight against a database, outside a generated migration, is off the table — it
leaves every other environment behind and can't be replayed.

**Run the migration tool only through a named script; never call it directly.** Every
schema operation has one (`db:generate`, `db:migrate`, …). Why: flags, env loading, and
ordering then change in one place for people, agents, and CI.

The schema is in `src/db/`, and Drizzle Kit is the migration tool.

- **`db:generate`** writes the timestamped migration together with its snapshot and journal entry.
  Commit the generated `.sql` and the `meta/` snapshot.
- **`db:migrate`** applies the pending files.
- **For SQL the schema DSL can't express**, generate an empty, tracked migration with
  `pnpm db:generate --custom`.
- **Use the package scripts** (`db:generate`, `db:migrate`, `db:push`, `db:studio`, …), never the
  bare CLI, `pnpm exec`, or `pnpm dlx`.

### 7.5 Round trips and connections

What a user waits for is mostly round trips made one after another, not server CPU.
These rules keep a user action to few calls over warm connections. The mechanics are in
the [reference files](#the-stack-these-standards-assume).

- **A user action makes one level of server calls, and tests hold the budget.** A
  navigation or a press starts every server call it needs at once. A call that needs
  another's output is merged with it into one server call, and a write returns what
  the screen shows after it, so no re-read follows. On the server, the number of
  statements a request issues is a constant that does not grow with the rows it
  touches. Each repository names its representative requests (the main read and the
  main write of each feature); an integration test asserts each one's statement
  count, counted at the driver, and a browser scenario of the main journey asserts
  the server calls each navigation makes. Why: a budget nobody measures is not kept,
  and a count is deterministic where a timing is not ([§11](#11-testing)).
- **Independent awaits start together.** Two calls where neither needs the other's
  result are issued concurrently or merged, never awaited one after the other:
  client-to-server calls, statements outside a transaction, and calls to other
  services alike. Inside one transaction the statements share one connection and run
  in turn, so there the fix is fewer statements. A layout or guard that several
  facts gate (signed in, second factor, account active, terms accepted) gets them
  from one call, and a check the server already enforces on every call is not
  repeated by the client as a call of its own. Why: sequential independent calls cost
  the sum of their latencies where concurrent ones cost the slowest.
- **Nothing a screen shows on arrival is fetched after it renders.** The route's
  loading step starts every read the first view needs, the session included, and the
  server sends the results with the page, so no component fetches on mount what its
  route could have loaded. The guard's answer is kept in the client's query cache for
  a short window (a minute to a few), so a navigation inside the signed-in area
  reuses it. Only an answer that admits the person is kept; a refusal, a sign-out,
  or a change of the active tenant drops it, and every server call still checks the
  session and the permission itself. Why: a read that starts after render waits for the page, its script, and
  hydration before its own round trip begins.
- **No query in a loop.** Related rows load in the same statement (a join, or the
  data-access library's eager load that compiles to one), or in one batched query by
  key (`WHERE id = ANY($1)`) mapped in memory. Many rows are written by one multi-row
  statement or a set-based update, never one statement per row. Why: a statement per
  row makes the request's cost grow with the data, the N+1 shape.
- **The database filters, sorts, counts, and pages; the app reads only what it
  shows.** A predicate, a sort, a count, or an existence check runs in SQL, never as a
  fetch-all followed by filtering in app code, and a query selects the columns its
  caller uses. Why: rows fetched and discarded cost transfer, memory, and time on both
  ends.
- **A list that grows with use is paged or capped.** A query over rows that users or
  the system keep adding carries a limit, and a list a person pages through uses
  keyset pagination on an indexed, unique ordering; an offset is fine only for a list
  that stays short. A collection bounded by its parent (an order's lines) or by a key
  set the caller already limited needs no limit of its own. Why: an unbounded query
  is fast until the table grows, and the database still computes every row an offset
  skips.
- **Every predicate a frequent query filters, joins, or sorts on has an index,**
  foreign-key columns included, and the plan is checked on realistic data before a
  new query on a large or growing table merges. Why: a missing index is invisible on
  a hundred rows and a sequential scan at a million.
- **One transaction per unit of work, not per helper.** The checks a request runs
  (the tenant gate, a rate-limit spend) and the work they guard share the request's
  transaction when they must be consistent with it, through the enlist-or-open
  `context.tx` of [§7.2](#72-data-access-modules-repositories); a helper never opens a
  transaction of its own around one statement. A read that needs no consistency
  across statements runs without an explicit transaction, unless a transaction-local
  setting (a row-level-security tenant id) requires one. Why: each `BEGIN` and
  `COMMIT` is a round trip, and a chain of short transactions loses the atomicity a
  single one would give.
- **No call to another system inside a database transaction.** Mail, HTTP calls,
  rendering on another service (a PDF service), object storage, and queue publishes
  run after the transaction commits, never between `BEGIN` and `COMMIT`. A side
  effect that must happen exactly when the write commits is recorded as an outbox row
  inside the transaction and sent from that row afterwards. Why: an open transaction
  holds a pooled connection and its row locks for as long as the remote call takes,
  and a rollback cannot unsend an email.
- **Work the user does not wait on runs after the response.** An email, a webhook, a
  best-effort audit row, or a cache warm-up runs after the request's own write
  commits, never on the request path. Work that may be lost with the process goes to
  the app's after-response register (the one a test drains, [§11](#11-testing)),
  which takes a failure handler that records a status the user or an operator sees or
  enqueues a retry, never only a log line. Work that must not be lost goes through an
  outbox row or a job. Work whose failure must fail the action (a fail-closed audit
  row, a payment capture) stays on the request path, and a comment says so. Why: the
  user pays for every millisecond the request holds them, and most side effects need
  not be part of it.
- **Connections are pooled, budgeted, and kept warm.**
  - **One pool per process per database role,** created once at module load and
    shared, never a connection or a pool per request. A second pool exists only for a
    separate role or budget (an audit writer).
  - **The connection budget is written down.** The sum over every process that
    connects (replicas, times pools, times each pool's maximum, plus migrations,
    jobs, and admin sessions) stays below the server's connection limit net of its
    reserved slots, and the arithmetic lives in the repository's operations notes.
    Why: a scale-out that exceeds the limit fails new connections under load.
  - **Idle connections outlive a person's think time, acquiring one has a deadline,
    and no session state outlives a transaction when a pooler sits in between.** The
    reference file for the database gives the settings. Why: a new connection costs a
    handshake on the next press, and an exhausted pool should fail fast, not hang.
- **Production records the shape of each request.** Each request logs its duration,
  the server function or route it served, and the number of statements it issued,
  and the database keeps a slow-statement log. Why: without per-request numbers a
  slow app can only be diagnosed by rebuilding it locally.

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

---

## 8. Domain / service layer and validation

The service layer sits between the edge (server functions, handlers, forms) and the
data-access layer, and owns the rules neither of them can.

- **The service is a deep, self-sufficient module.** Callers go through the service
  (`placeOrder`, `updateOrder`), never straight to a data-access function, so its
  rules can't be bypassed. The service alone guarantees a cleaned, normalized,
  rule-checked, owner-stamped result regardless of caller — which is why the
  integration tests call the service, not the HTTP edge ([§11](#11-testing)).
- **Validators are pure, lenient, and shared.** Write one validation schema that
  does not transform its input, so its input and output types coincide and the
  single schema serves both the transport edge's validator and the form. Validate
  the **normalized** form so the schema accepts what a human types — judge the
  trimmed, lowercased value, but return the raw string. A strict check on the raw value
  (an email check on `" ada@x.com "`) rejects input the service's clean would accept.
- **Cleaning and normalization live in the service, not the schema.** Trimming,
  empty-to-null, case-folding, and any identity keys your unique indexes compare
  stay in the service — its single home for folding. The schema's check repeats some of
  this on purpose, which is safe **only because the operations are idempotent**: never
  duplicate one that is not.
- **Stamp the owner from context, never the payload.** The input type carries no
  owner id; the service takes it from the session on `context`. A client can't
  assign ownership by editing its request.
- **`input` is what the client sent; `context` is what the server supplies.** The
  service validates `input` and never trusts it for identity or scope. Middleware at
  the edge fills `context` with two kinds of thing: who is acting (the user, the
  organization, the role), required and taken from the session; and what the service
  may use where production and a test differ: the transaction, the clock, a random
  source for tokens and codes a test must predict, and the outside transports (mail,
  SMS, other services, third-party APIs). Each of the second kind is optional. One shared
  module supplies the real clock, random source, and transports as defaults, so existing
  call sites do not change.
- **The production random source is cryptographic.** A token or a code (a sign-in
  code, an invite token, a recovery code) is a security value, so the real source
  draws from the platform's cryptographic generator (`crypto.getRandomValues`, or
  `node:crypto`'s `randomBytes` and `randomInt`), never `Math.random()`. Its shape
  fits those callers: random bytes and a bounded integer, not a float in `[0, 1)`.
  Only a test swaps in a seeded source.
- **A service takes those from `context`, falls back through that shared module, and
  imports nothing else for them.** Lint enforces it with an import restriction on the
  named transport modules and a ban on direct clock reads and `Math.random()` in service
  code, exempting the shared module ([§11](#11-testing)). An id from
  `crypto.randomUUID()` or the database's default needs no injection. Add an
  injection point only where a production and a test implementation both exist: no
  dependency-injection container, and no rewrite; a module moves when it is next
  changed, or in a pull request of its own when it is causing failures.
- **Where the framework owns the call, one module with a test swap.** An auth
  library's hook, a route handler, or a middleware receives the framework's
  arguments and cannot be handed a `context`. A dependency used there sits behind one
  module a test can replace, and so does a single-instance queue or buffer every
  request shares.
- **A rule that is a computation is a pure function.** An expiry, a state
  transition ([§8.2](#82-state-machines)), a limiter's arithmetic, a retention date:
  each takes its values,
  `now` included, returns its result, and has unit tests. This does not mean
  extracting every decision; a function extracted only to be tested, whose bugs then
  live in its caller, is the wrong split.
- **Environment and configuration are read once, at startup,** into a typed value,
  and reach other code through `context` or as an argument, never by a read inside a
  function.
- **Uniqueness is a service pre-check plus a database index, never an async schema
  refine.** A check-then-insert probe is a time-of-check/time-of-use race; only the
  unique index actually enforces dedup. The pre-check exists for a friendly error;
  the index is the guarantee.
- **Name a write-type for the boundary it serves.** The concept leads and a suffix says
  where the type sits:

  **`*Payload` → `*Draft` → `*Write` / `*Insert` → `*Aggregate`**

  `*Payload` is untrusted wire input and carries no owner id or derived column, so a
  leak into the wire shape is obvious on sight; `*Draft` is the service's
  clean-and-fold seam; `*Insert` is one table's row and `*Write` is the whole
  aggregate; `*Aggregate` is the fully loaded read model. Keep schema **values**
  unsuffixed (`orderCreateSchema`); only the types carry the suffix. Form
  (`*FormValues`) and helper types (a projection, the identity fold, query criteria)
  keep their names.

A rule across fields ("an order needs at least one line item") lives in the service.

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

### 8.1 Permissions and navigation

**One permission matrix decides who may do what.** It is one module, free of secrets
and safe on the client, that maps each stored role onto the resources and actions it
may use, built with the auth library's access-control primitive where the library has
one. The edge guard, a service's own role rules, the route guards, and the navigation
all ask it; no other code compares a role's name. Roles stay where they are stored, and
a role the matrix does not know grants nothing. Why: a grant changes in one place, one
table test (every role against every action) shows the change, and the menu cannot
offer what the server refuses.

- **Every transport edge names the permission it needs.** A server function, RPC, or
  handler that reads or changes protected data declares its permission in its
  middleware, which refuses the call with `FORBIDDEN` before the handler runs. One test
  enumerates every edge and fails one that declares no permission. An edge that only
  needs a signed-in caller (the caller's own sign-in settings) or none (a public read)
  is listed in that test by name, with the reason. Why: a new edge cannot ship guarded
  by sign-in alone because someone forgot.
- **One signed-in shell for every role.** Every signed-in page renders under one
  layout route with one guard and one navigation, whatever the person's role; a role
  sees more or fewer entries, never a different app with its own root. Each navigation
  entry declares the permission its page needs, and the shell shows the entries the
  matrix grants the viewer. A control inside a page asks the matrix the same way.
  Hiding an entry protects nothing: the edge refuses the call whatever the menu shows.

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

### 8.2 State machines

**Replace an implicit state machine that allows an invalid state or an invalid move
with an explicit one.** An implicit state machine is state kept in several fields that
depend on each other (`isSending`, `error`, `result`), or a status that any code can set
to any value. The rule covers state in a row, in memory, and in the UI. Why: each caller
otherwise has to know which combinations and moves are legal, and one that gets it wrong
fails no check.

- **It applies when you can name the invalid state or move.** Name a combination or a
  move that the code allows and the domain forbids: "`isSending` with an `error`", "a
  refunded order goes back to draft". If you cannot name one, leave the code alone.
  Flags that vary independently, and a predicate computed from other state
  (`isOverdue(order)`), are not state machines.
- **An invalid combination becomes one tagged union.** One field names the state, and
  each state carries only the data that exists in it, so the invalid combination does
  not type-check. Code that branches on the state is exhaustive, so a new state fails
  the type check wherever it is not handled.
- **An invalid move gets one transition function as well.** It is pure: it takes the
  current state and the event, and returns the next state or refuses the move. Every
  change of state goes through it, and no other code assigns the state. An illegal move
  is an expected failure, thrown as `CONFLICT` or returned as a `Result` by the rule in
  [§5.2](#52-return-values). Unit tests cover every pair of state and event.
- **A stored state is also guarded in the write.** The `UPDATE` matches the state the
  move started from (`WHERE id = $1 AND status = $2`) or the `version` that was read
  with it ([§7.3](#73-optimistic-locking)), and no row back is a `CONFLICT`, or
  `NOT_FOUND` when the row is gone. On a table with a `version`, the write increments it
  either way. Why: two requests can both read `placed` and both pass the transition
  function, and only the write can refuse the second.
- **A general update never carries the state.** Its payload has no status field; each
  move is a service call of its own (`refundOrder`). Why: a form that saves the whole
  record would otherwise set any status it was sent.
- **Use the state a library already tracks.** A data-fetching, form, or routing library
  publishes its own status. Read it, and never copy it into state of your own
  ([§0](#0-first-principle-idiomatic-stack-first)).
- **A union and a function are enough for most machines.** Propose a state-machine
  library when the states nest or run in parallel, or when delays and cancellation are
  part of the machine.
- **Existing code changes when it is touched.** A change that adds or alters a state, a
  flag, or a move of an implicit machine replaces the machine. A change elsewhere in the
  same file leaves it alone, and no sweep goes looking for others. One that is causing
  bugs gets a pull request of its own.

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

---

## 9. Errors and middleware

- **Throw the app error with a code for every expected failure that ends the
  request.** A failure the direct caller handles as an ordinary branch is returned
  as a `Result` instead ([§5.2](#52-return-values)). The **code** is the contract —
  the rest of the system branches on `code`; the message is for humans. Wrap an
  underlying error as the app error's cause.

  | Code | Status | Meaning |
  | --- | --- | --- |
  | `NOT_AUTHENTICATED` | 401 | no valid session |
  | `FORBIDDEN` | 403 | the role lacks the permission |
  | `NOT_FOUND` | 404 | the named thing doesn't exist |
  | `CONFLICT` | 409 | the request disagrees with existing state |
  | `VALIDATION` | 422 | well-formed input that breaks a domain rule |
  | `UNKNOWN` | 422 | no more specific reason |

- **An app error is always 4xx.** It means the server worked and is telling the
  caller what was wrong. A 5xx is reserved for any other throw (a real failure),
  which the mapping leaves untouched.

  `CONFLICT` covers an optimistic-lock clash, a uniqueness violation, and an illegal
  state move ([§8.2](#82-state-machines)).

- **Map codes to statuses in one place.** One global error handler at the edge turns
  an app error into its status. Domain code never names an HTTP status, and no
  handler maps errors by hand.
- **Cross-cutting request concerns are global middleware**, registered once at the
  app entry point, not repeated in each handler: CSRF, request logging, tracing,
  error mapping.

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

---

## 10. User experience and UI

- **Let the domain and its users decide the experience.** No layout is mandated here:
  whether a record opens in a sheet, a modal, a split view, or its own page is a product
  decision, made against the domain and validated with its users.
- **Prefer established, accessible patterns.** Reach first for the platform
  conventions and the component-library primitives your users already understand,
  and adopt a novel interaction only where it clearly serves them.

### List reordering

- **Array order is the source of truth.** Form state holds the array with no `position` on its items.
  Derive `position` from the index at write time, and read it back with `orderBy(position)`. A
  reorder then needs no wire change.
- **Move elements with the form's `moveValue(from, to)`.** One move then updates the order shown and
  the order submitted.
- **Use a maintained, accessible sortable library** (`@dnd-kit/core` + `@dnd-kit/sortable` on this
  stack). Do not write your own drag state.
- **Give each sortable group its own drag context**, so a drag only reorders within one group.

### 10.1 Visual design

These rules bind every project that ships a user interface. A design skill or a designer
sets the direction.

- **Each app gets a direction of its own, taken from its domain and its users.**
  Models converge on one look (warm paper, serif headings, a single accent), and a
  design skill repeats its metaphor. A system that matches that default, or another
  app's system, goes back for a new direction.
- **The project owner judges the design.** The owner accepts or rejects a direction
  and a finished design by looking at it in the running app. A model's score,
  ranking, or review of a design may inform that decision. Why: a blind model jury once
  scored joint first the design the owner judged worst.
- **The design system is recorded in `DESIGN.md` at the repository root, in the
  Google Stitch format** ([`google-labs-code/design.md`](https://github.com/google-labs-code/design.md)).
  The YAML front matter holds the tokens (colors, typography, rounded, spacing,
  components), and the Markdown body gives the reason for each choice and how the
  dark theme differs. Every value in the file equals the value the code defines for
  that token, so a token change edits the code and `DESIGN.md` in the same commit.
  The file passes `@google/design.md lint`. Why: an agent or a designer reads one
  file to learn the system before touching the UI, and a file that matches the code
  can be trusted without opening the stylesheet.
- **The app presents its system on a `/design-system` page.** The page shows every
  token with its name and value (color, type scale, radius, spacing, shadow, motion)
  and every component the app uses in each of its states (default, hover, focus,
  disabled, invalid, loading), with the theme toggle. A change that adds a token or a
  component adds it to the page. Why: one page shows whether the system holds
  together in both themes, and the owner reviews a direction there.
- **The `/design-system` page is non-production and proves it.** Every environment
  except production sets the flag that serves it. Without the flag the route answers
  not-found, and an HTTP-level test shows it, as for a seeding endpoint
  ([§11.1](#111-end-to-end-coverage)).
- **Components read semantic tokens.** A color, radius, shadow, or font in a
  component comes from a named semantic token (`background`, `primary`, `muted`,
  `border`, `destructive`, and the like), never from a literal value or a raw palette
  step. Brand colors enter the system as the values of semantic tokens. Why: a theme
  change or a redesign edits the token definitions and no component.
- **The author checks the rendered change in four views before review**: 1440px and
  390px wide, each in light and dark. At each one, no page scrolls sideways, no text
  is clipped or overlapped, contrast meets WCAG AA, and the focus ring shows on
  every control. The pull request states that the four were checked and names any
  defect left for later.
- **Motion honors `prefers-reduced-motion`.** Under `reduce`, nothing moves, scales,
  or scrolls by itself; an opacity fade may remain. No content depends on an
  animation finishing to become visible or usable
  ([§11.1](#111-end-to-end-coverage) runs the browser suite this way).
- **Propose directions before building a new visual system.** Before the first
  visual system of an app, or a redesign of an existing one, the author proposes two
  or three directions that differ in concept, typography, and color, each as a short
  written concept, a token sketch, and one representative screen rendered at 1440px.
  Each direction starts from a different entry of the visual directions menu
  ([`CODING_STANDARDS.visual-directions.md`](CODING_STANDARDS.visual-directions.md))
  and names it, and none is drawn from its "Do not propose" entry. The owner may ask
  for a direction off the menu. Work waits for the owner's pick. Why: the owner gets a
  real choice only when each direction starts from a different named style. A project whose
  profiles do not vendor the menu names `visual-directions` in `.standards.json`.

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

### 10.2 Accessibility

**Every page meets WCAG 2.2 Level AA in each theme the app ships, and the test suites
check it.** Every page means each state of each page a user can reach, at every width
from 320px. Level AAA is not a target.

- **Contrast is measured on the design tokens.** A unit test reads the stylesheet the
  app ships and measures, in each theme, every token pair the app sets text or a
  control on: 4.5:1 for text, 3:1 for a control's boundary and its focus indicator. A
  translucent token is measured laid over the surface under it, as the browser paints
  it. Each pair in the test names what uses it, and a new pairing of tokens adds a
  line. Why: a token change that breaks contrast fails before any page opens, and the
  browser check reports text over a translucent layer as undecided rather than failed.
- **The browser suite checks every page it reaches.** After every outcome step (a
  `Then`, or an `And` or `But` under it) and a scenario's last step, each open page is
  checked against the WCAG 2.2 A and AA rules, in each theme, at its own width and, for
  a desktop page, at 390px. A page state (route pattern, heading, open dialogs, menus,
  and alerts) is checked once per test worker. A violation fails the step and names the
  rule, the element, the route, the theme, the width, and the measured value. The check
  runs inside the existing suite, and never straight after an action, so a `Then` that
  must catch a passing state (an alert shown before a redirect) runs first. Why: the
  scenarios decide what is checked, so a new page is checked by the scenario that
  specifies it, and each state costs one check.
- **Exemptions live in one file, each with its reason, and the file only shrinks.** It
  lists failing token pairs by theme and pair, and page findings by rule, narrowed by
  route, element, theme, or measured color. A listed token pair that passes fails the
  token test, and the change that fixes a page finding deletes its entry.
- **What a tool cannot check is checked by hand on each change to a page**: keyboard
  operation and focus order, a visible focus indicator that nothing covers, names that
  say what each control does, error messages that say how to fix the field, and reflow
  at 320px. The pull request says the page was walked with the keyboard. Why: an
  automated checker finds roughly half of the defects a person meets.

| File                                | Holds                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `src/lib/contrast.ts`               | Color parsing (hex, `oklch`), compositing a translucent color, WCAG ratio |
| `src/styles.contrast.test.ts`       | The token pairs, each with what uses it, measured in each theme           |
| `features/steps/a11y.ts`            | The browser check: page tracking, states, themes, widths, exemptions      |
| `a11y-exemptions.json`              | `tokens` and `pages`, each entry with a `reason`                          |

The mechanics of both checks are in
[`CODING_STANDARDS.tanstack-testing.md`](CODING_STANDARDS.tanstack-testing.md).

---

## 11. Testing

- **Test against a disposable, isolated database — never the development
  database.** Provision and migrate a throwaway database per test session (and per
  test-runner worker) so suites run in parallel without colliding. Add a guard that
  throws before any query if the resolved connection string points outside the
  test-database family, so a run can never touch dev data.
- **Never mock the database or substitute an in-memory shim** (such as PGLite or
  SQLite). Run against the same engine you ship on (PostgreSQL), so tests exercise
  real constraints, types, and transactions.
- **A run that skips a test tier says so.** A tier that skips because its database or
  service is not configured prints the tier and the missing setting in the run's
  summary, so a green run with the database-backed tests skipped never reads as a
  full pass. CI configures every tier its lane runs and never runs in that mode.
- **Tests never send a message beyond the test run.** The test setup pins every outbound
  transport (mail, text messages, webhooks) to its in-process capture or log driver
  after it loads any environment file, so a file copied from a developer's checkout or a
  deploy cannot route test mail through a relay. Tests read what was sent from the
  capture. A browser suite that reads an outside mail catcher pins its host to the
  loopback interface, whatever the environment files say. Why: test runs that inherited
  a developer's environment sent hundreds of real messages.
- **Assert external behavior through a module's exported API**, at the highest
  existing seam — the service for an aggregate — never private internals or the
  order of declarations inside a file. A refactor that preserves behavior must not
  require a test change.
- **A test must fail when the behavior it names breaks.** A test that would still
  pass with the code under test deleted, or its result inverted, proves nothing and
  still bills a run on every push. Delete it or rewrite it:
  - a test that asserts what its own mock, stub, or fixture returns;
  - a test whose expected value is computed by the code under test;
  - a test of a constant, a type, or a constraint the compiler or the database
    already enforces;
  - a test whose only check is that nothing threw, where throwing is not the
    behavior;
  - a snapshot that no reviewer reads.

  Prove a new test by breaking the code it covers once and watching it fail. A test
  that repeats another at the same or a faster tier is deleted too.
- **Time is a parameter, and no test depends on how fast the machine is.** A
  developer machine can be several times faster than a CI runner, so a test that
  races the clock passes locally and fails, or flakes, in CI, and each failure bills
  another run.
  - Code that decides on time (a rate limiter, a window, a response floor, a deadline, a
    token expiry, a retry backoff) takes `now`, and a timer where it waits, from its
    caller's `context`, with the real clock as the default from the shared module of
    [§8](#8-domain--service-layer-and-validation). Where the stack's linter can, lint
    fails a direct read (`Date.now()`, an argument-less `new Date()`,
    `performance.now()`) in service code, outside that module and the edge.
  - A test never asserts that work took less than a fixed time, never sleeps to let
    time pass, and never relies on a burst of requests being fast enough to beat a
    refill or slow enough to span a window. It moves the clock, holds a queue, or
    asserts order and counts. A unit test may use the test runner's fake timers; a
    test that drives a built server moves the server's clock through a test-only
    seam, built like a seeding endpoint ([§11.1](#111-end-to-end-coverage)), and
    trips a limit by pre-spending it or advancing the clock, never by racing it.
  - Randomness in a test is seeded, with the seed printed on failure, or drawn from
    a range no other test uses.
  - Where code waits (a response floor, a queue deadline, a retry backoff), the
    repository's clock carries a timer as well as `now`: `{ now(), timer(ms, fn) }`,
    returning a way to cancel it. The test clock's `advance(ms)` runs, in order, every
    pending timer it passes. A repository whose code never waits keeps `now` alone.
  - A service test builds its `context` with one shared helper,
    `testContext(overrides?)` in the repository's test support folder. It returns a
    complete `context` with a test clock (`{ now(), advance(ms) }`), a seeded random
    source, and fake transports that capture what they were sent, on the real test
    database, so a test names only what it varies
    (`testContext({ clock: at('2026-01-01') })`).
  - Work started and not awaited (a mail sent after the response, an audit write)
    goes through one register a test can drain, so a check that nothing happened
    waits for everything that could have.
  - Code that queues or batches has a way to hold and release its work. A test of
    ordering or of a bound holds the queue until every request is in it, never
    relying on concurrent requests arriving together.
  - Where the repository has a throttled test run, the author of a change to a test of a
    limit, a timeout, a queue, or a clock runs it once before the first push, with as
    many workers as CI. A gate over several changes does not repeat it.
- **No test depends on the order tests run in.** Each test builds the state it
  reads, or a `beforeEach` resets what tests change; a `beforeAll` holds only state
  that no test changes. The unit and integration runner shuffles test order on every
  run and prints the seed, so a failure replays with that seed (Vitest
  `sequence.shuffle`, pytest-randomly, JUnit `MethodOrderer.Random`). A suite that
  passes only in file order hides tests that read another test's writes.
- **Isolate parallel work without hardcoding.** Derive the test-database name and the
  port of each app server, dev or test, deterministically from the worktree's identity
  (for example, a hash of its path), so many worktrees or checkouts run at once. Never
  hardcode a port or pass `--port`, and never point a test at the dev database. On a
  Linux runner, keep every port a test binds below 32768, or reserve the band before
  anything boots.
  - A taken port, how a worktree records and keeps its port, and how the prune tells a
    finished worktree from a live one: the [`test-harness`
    reference](CODING_STANDARDS.test-harness.md).
- **Test databases are reclaimable, and their number is bounded.** Every database a
  worktree or a worker creates is named by one documented scheme that a script can
  parse back to its owner, with the app prefix, the worktree's identity, and the
  worker index in fixed positions (for example `<app>_test[_e2e]_<worktree>[_w<N>]`).
  A one-off database for a gate or an investigation takes a name in the same scheme,
  never a hand-made one.
  - The test setup prunes every family whose worktree is gone, or is clean with its work
    merged into the trunk. A database with live connections is never dropped.
  - Cap the test runner's workers explicitly, at eight or fewer, never the runner's
    CPU-based default. Each worker multiplies the databases a worktree leaves behind
    and the connections the server holds, and the default on a many-core machine
    reaches dozens of both.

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

### 11.1 End-to-end coverage

**Every distinct behavior a user can observe is specified in a Gherkin `.feature` file
and exercised end to end through the interface the user touches.** A behavior is
user-observable when a user can see it or cause it through the running app: a page or
flow, a validation message, an error or empty state, a permission denial, a redirect, an
email or file the app sends, a command's output and exit status. Which behaviors are
distinct is the rule "One scenario per distinct thing a user sees" below.

- **A web UI is exercised in a real browser through playwright-bdd.**
- **A command-line tool is exercised by running its built binary**, with the runner
  the stack rules name.
- **A component with no interface of its own** (an internal service, a worker, a
  library) reaches users through an app, so that app's scenarios cover what users
  can observe. The component's own tests follow its stack rules.

**A change is complete only when each distinct behavior it touches is in a feature file
and the scenario passes.** Unit tests, integration tests, and a manual check do not meet
this bar on their own. In the same change set, a new feature adds scenarios, a change
edits them, a removal deletes them, and a fix for a bug a user can hit adds or corrects
one that fails before the fix. A refactor leaves them as they are.

**The full suite passes before a change merges**, because a change can break a scenario
in another feature. [§12.1](#121-continuous-integration-and-deploys) says which run does
it. While working, the author runs the scenarios the change touches.

**One scenario per distinct thing a user sees; variations go in a faster test.** A
behavior earns its own scenario when it is a distinct screen or flow, a different
sentence or state shown to the user, or something only the running interface can show (a
leave-page prompt, drag and drop, a dialog, the layout at phone width, a route that
bypasses the usual middleware). A role or an input that shows the same sentence does not
earn one: a case that differs from an existing scenario only by input, role, cause, or
boundary value is proven by a unit or integration test instead, and that test asserts
the sentence or state the user would see, never only an error code. Ten refusals that
end on one message need one scenario and ten faster tests.

- **A scenario that never opens the interface is in the wrong suite.** A check made
  only by calling an endpoint belongs with the HTTP or integration tests.
- **Before adding a scenario, look for the one it repeats.** Shared machinery (the
  error page, the sign-in redirect, the session-expiry handler, a rate limit) is
  specified once per distinct surface that shows it, however many features reach it.
- **A `Then` step must fail when the feature is removed.** A step that asserts only
  that something is absent first asserts that the right page is on screen, and a step
  compares against the words as written, never against the constant the app renders.
- **A step waits for the response its action causes, never for the network to go
  quiet.** A step that must wait on the server arms a wait for that response (by its
  path and method) before the action that causes it, or waits for what the page shows
  once the response has landed. Waiting for network quiet or for a fixed pause is
  banned, and lint fails it in step code. Why: a long-lived request makes the step time
  out, and a read that moves lets it pass on nothing.

**`@smoke` marks the scenarios that run on every push.** Tag the few scenarios that
prove each main journey works from start to finish: one per journey, on its
successful path. The tagged set finishes in two minutes on one runner.

**A scenario spends its time on the behavior it names.**

- **A `Given` step puts state in place through the app's own services**, called by a
  step helper or a test-only endpoint, never by clicking through the interface. Signing
  up, creating an account, or creating a record through the interface belongs in the
  `When` steps of the one feature that specifies that flow.
- **A scenario that starts signed in reuses a saved session** where the runner
  supports one, and signs in through the interface only in the features that specify
  signing in.
- **A `Then` step still asserts through the interface.** Seeding changes how a
  scenario reaches its starting state and nothing about what it must observe.
- **A seeding endpoint is test-only and proves it.** Each one sits behind one shared
  guard that requires both a flag no deployed environment sets and a database whose
  name is in the test family, creates state by calling the app's own services so
  audit records and tenant scoping hold, and has an HTTP-level test showing it answers
  not-found without the flag. An endpoint that signs a user in still checks their
  credentials.
- **Scenarios run in parallel once the suite takes more than five minutes on one
  worker.** Each worker gets its own throwaway database and its own app process, so
  in-memory state (rate-limit counters, captured mail, a test clock) is isolated with
  the data. A suite that shares one server and one database is serial by construction,
  and its cost grows with every scenario.
- **A browser suite runs with reduced motion, and the app honors it.** A runner waits
  for an element to stop moving before it acts, so an entrance animation is paid for on
  every step. Content that is invisible until a script runs is a defect in its own
  right: render it visible and animate with the stylesheet.
- **Measure before optimizing.** Time one scenario's phases (waiting on the page,
  setup, the steps themselves, reset) before changing the harness. The largest cost is
  rarely the suspected one.

**A skipped scenario covers nothing.** A scenario tagged `@skip` or `@fixme`, or one
with an undefined step, does not count as coverage. A change that skips a scenario
to get the suite green is incomplete. Configure the runner so an undefined step fails
the run.

**`@pending` marks a scenario written ahead of its code.** A scenario for behavior
the app does not have yet may sit in a feature file tagged `@pending`. Exclude the
tag where the runner selects scenarios, so its undefined steps do not fail the run.
A `@pending` scenario is a specification and counts as coverage for nothing. The
change that builds the behavior removes the tag, and that change is complete only
when the scenario runs and passes. A scenario for behavior the app already ships
never carries `@pending`, and no other tag may exclude a scenario from the full run.

**Write steps in the domain's language, at the level of user intent.** A step states
what the user does and sees in the glossary's vocabulary: `When the Operator places an
order for 3 widgets`, never `When I click "#submit"`. Selectors, URLs, and waits belong
in the step definitions, so a UI redesign changes the step definitions and leaves the
feature file as written. Use a `Scenario Outline` when each variation shows the user a
different sentence, such as a different message per role.

**Run scenarios one at a time when they share global state**, such as one database, and
mark every record a scenario creates so a teardown step can sweep it.

Why: a feature file states what the app does in words a user and a reviewer can
check, and a passing scenario shows the app doing it with every layer wired
together. Making both part of done means the specification is updated in the same
change as the code it describes.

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

---

## 12. Version control and workflow

- **One package manager per language, used consistently.** The stack rules below
  name it. Don't mix in another, whose lockfile and install behavior diverge.
- **Work on a feature branch; only the production merge needs a human.** An
  automated contributor may commit and push to its own feature branch without being
  asked. Merging into the **production-aligned branch** of an externally deployed app
  requires explicit human approval that names that branch. The production-aligned
  branch is the one whose every push deploys production: `prod` where the app runs
  `main` as its trunk and `prod` as its release branch, or the default branch itself
  where that branch deploys production. Every other merge needs no approval: into a
  branch that does not deploy production, in an app that runs only locally, or one
  that stays in a local checkout. A request to merge that names no branch means a
  non-production target. Never commit directly to the default branch or the
  production-aligned branch.
- **Never bypass hooks** (`--no-verify`), and never rewrite already-shared history:
  no amend, rebase, or force-push on the default branch, the production-aligned
  branch, or a branch someone else is building on.
- **A kept deviation blocks the merge when compliant code exists**, unless the owner's
  recorded decision settles it ([§5.3](#53-comments)). Why: the compliant version costs
  least in the change that needs it.

- **The package manager is pnpm** (`pnpx`, not `npx`). Never mix in npm or yarn.

### 12.1 Continuous integration and deploys

CI checks a change before it merges; the deploy pipeline ships the branch that
deploys. Keep the two apart: a pull-request check never deploys and never reads a
secret, and a deploy runs only from the branch that deploys it.

Open the [`ci` reference](CODING_STANDARDS.ci.md) when a change adds, splits, names, or
reorders a CI job, or touches a label, an area, a shard, or a cache.

**Each trigger runs a fixed lane.**

| Trigger                                   | Runs                                                                                                                                                         | Wall time | A failure blocks            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------- |
| a push to a pull request into the trunk | a secret scan of its commits, the four per-commit gate steps (`test` on a throwaway database), the production builds, and the `@smoke` scenarios when application code changed | 10 min    | the merge                   |
| a pull request marked ready to merge    | the full `test:e2e` on its head commit, when application code changed                                                                                        | 15 min    | the merge                   |
| the release pull request                  | both lanes above, with the full `test:e2e` always, plus a summary of what changed in the CI, deploy, and test configuration since the last release                           | 15 min    | the release                 |
| a promotion pull request, where the trunk deploys nothing to users¹ | the full `test:e2e` always, and the gates that need the whole suite's output, such as coverage thresholds and change-risk (CRAP) scores | 15 min    | the promotion               |
| a push to a deploying branch              | build, migrate, deploy, then a smoke check of the deployed app                                                                                               | 10 min    | the rest of that deploy     |
| a schedule on the trunk, nightly by default² | the full `test:e2e`, report-only measurements such as coverage and slow suites, and a dry run of the deploy path that publishes nothing                                              | no limit  | the next release, while red |

¹ An opt-in variant; see the rule below.

² Weekly where the repository records why; see "Size the scheduled runs" below.

- **One required check.** The pull-request workflow's required check comes from one
  job that passes only when every check its run needed passed, and branch protection
  requires that check alone. Adding, splitting, or sharding jobs then leaves the
  protection rules as they are. The lanes below depend on that protection: without it
  a pull request can merge on its push run alone, so the change that adopts the lanes
  also turns it on.
- **The push lane is one job by default.** Each job repeats its setup and, on GitHub, bills
  a whole minute. Each check is a named step that an earlier failure does not stop.
  - **A repository may give the browser step a job of its own** on pull requests into the
    trunk, as a trial it records in its CI notes and measures before and after. It goes
    back to one job if the split saves less than about two minutes on a usual pull
    request.
  - **Under the trial, a last job that always runs reports the required check.** It fails
    when either job fails, is cancelled, or is skipped when the change needed it. A
    skipped job never carries the required check's name, because GitHub counts a skipped
    required job as passed. Where only the full run reports the required check (the
    next rule), the last job of a push run reports the push run's own name.
- **The full suite runs once per merge**, except where the trunk deploys nothing to
  users (the next rule). A pull request is marked ready to merge by entering the merge
  queue where the CI service has one, and by a label or a manual trigger where it does
  not. The mark starts the full `test:e2e` on the head commit. Only the full run, and a
  change to documentation alone, reports the required check. A push run of a code change
  reports another name (such as `push-ok`), so a red check always means something
  failed. Where the lane is one job, name it by an expression rather than splitting it
  in two: a required job that is skipped counts as passing. Mark a pull request when its
  review is done, no further commit is planned, and the push run has passed on its head
  commit, because a mark cancels a push run still in progress. An automated contributor
  never marks its own pull request: whoever reviews it marks it. Where the full suite
  runs faster on a developer machine than in CI, run it there before marking, so the CI
  run confirms a result instead of finding a failure. While the mark is on, every push
  runs the full suite, so remove the mark before pushing more. A pull request that
  changes documentation alone needs no mark.
- **Where the trunk deploys nothing to users, the full suite runs at promotion.** Such a
  repository may run the full `test:e2e` on the promotion pull request into a deploying
  branch (`beta`, `prod`) instead of once per merge: a merge into the trunk breaks no
  user, and the promotion run catches the break before it ships. Under this variant:
  - **A pull request into the trunk needs no ready-to-merge mark.** Its push run
    reports the required check.
  - **The push run into the trunk tests what the change touches:** the unit and
    integration tests related to the changed files, chosen by the test runner's own
    related or changed mode through its import graph; the `@smoke` scenarios; and the
    scenarios of the features the change touches, through a mapping the repository
    keeps from source paths to feature files.
  - **An end-to-end change the mapping cannot place runs the `@smoke` scenarios.** A
    shared module, a dependency file, the schema, or a migration names no feature, so
    the push run runs `@smoke` alone, never the full suite. The promotion and scheduled
    full runs catch what `@smoke` misses.
  - **A change to shared UI also runs the layout checks.** A change to the app's shell,
    the UI primitives, the global stylesheet and theme, or the root and layout routes
    adds the suite's layout checks (phone width, each theme, the shell) to `@smoke`, and
    the repository lists those paths beside its mapping. Why: every page renders through
    them, and a shell change once broke the layout while every push stayed green.
  - **The unit and integration tier falls back to the whole tier.** A changed file
    the import graph cannot scope, such as a dependency file, the schema, a migration,
    or a service the tests call, runs every test of that tier, which is cheap without
    coverage. A change to the pull-request CI's own configuration runs every lane, so
    it tests itself.
  - **Gates that need the whole suite's output run on the promotion pull request and
    the scheduled full run, never on the push run.**
  - **Promote on a cadence, and run the scheduled full run whenever the trunk has new
    commits.** A red promotion then points at the few merges since the last green
    run. A self-hosted pool that bills no minutes removes the cost reason for a
    weekly run.
- **A label other than the mark starts nothing and cancels nothing.** Its run skips
  every job and has a concurrency group of its own.
- **Decide what runs inside the workflow, never with a trigger's path filter.** A
  required check whose workflow a path filter never starts waits forever. A first job
  compares the change with its base, and later jobs skip by condition, which counts as
  passing. A change to documentation alone (Markdown files, the docs folder, and the
  vendored standard's version stamp, so a standards sync takes this lane) skips the
  `@smoke` scenarios and `test:e2e`; any other change runs them. Where the app serves
  those files to its users, they are not documentation for this rule.
- **A change the app's suite cannot see skips it.** The first job outputs the areas the
  change touches, and each later job runs when its area is touched. A repository may
  list further areas in its CI notes, each with its paths and the reason the app suite
  cannot see a change to them. The [`ci` reference](CODING_STANDARDS.ci.md) has the
  table for infrastructure, CI configuration, a separate service, and tests alone.

  A path no listed area claims is application code, and so is a dependency file (the
  lockfile, the package manifest, a Dockerfile, a migration, an environment example).
  A change spanning areas runs the union. A repository with no list keeps the two
  classes above. The scheduled full run and the release pull request ignore areas
  and run everything, so a wrong list shows within a week. A service change never
  narrows to the scenarios thought to call it: that hand-kept map goes stale silently.
- **A push that changes nothing the app ships does not deploy.** The deploy trigger on
  a deploying branch excludes the same documentation files, plus the pull-request CI's
  own configuration, so a documentation change or a standards sync builds and deploys
  nothing. A path filter is right here, because no required check waits on a deploy
  trigger. A release tag always deploys. A push that also changes shipped code deploys
  as usual.
- **Report-only work never runs on a pull request.** A coverage report, or any other
  measurement that cannot fail the check, runs on the schedule.
- **Meet the time budget with parallel jobs, never by dropping a check.** Shard
  `test:e2e` across runners when one runner overruns, and cancel a pull request's run
  in progress when a new commit arrives.
- **Fill the dependency caches from the trunk.** Where the CI service scopes caches by
  branch, as GitHub does, a cache saved by a pull-request run serves only that pull
  request, so a trunk workflow fills the caches when what their keys hash changes.
- **Size the scheduled runs to their cost.** The full run and the deploy-path run are
  nightly by default, and a scheduled run skips when the trunk has no new commit since the
  last one. A repository may run them weekly if it records why in its CI notes, with the
  figures when the reason is cost (a nightly full run that would rival the month's
  pull-request checks).
- **Know what a run costs.** Shards shorten the wait and bill the same total, plus each
  shard's own setup. Record the billed minutes of one push run and one full run in the
  repository's CI notes, and measure again when the suite has grown by half. Push a
  branch when its commits are ready to be checked, not after each commit: every push
  bills a run, and a run the next push cancels still bills the minutes it used. Batch
  related changes into one pull request, since every merge bills a push run and a full
  run: a note about a change (a handoff, an ADR amendment, a roadmap line) goes in the
  pull request it describes, never in a follow-up of its own.
- **Test thoroughly before the push, and keep CI light and independent.** The local
  gate is the thorough run, because a developer machine is usually faster and answers
  sooner. CI proves the change on a clean machine that no contributor, human or agent,
  can skip or vouch for, so a quick check that runs in both places is intended.
  - Match the local gate to CI in what changes a result: the runtime version, where
    the database runs, and which environment variables are set. When CI finds a fault
    the local gate could not show, close that difference too.
  - Record how long each part of the local gate takes and what it finds. Drop a part
    only when it is slow and finds nothing.
- **Pin what CI runs.** Pin a runner image to a version, and every action or task to
  its full commit SHA, the CI service's own included. Read tool versions from files in
  the repository (the package manager field, a version file) that CI and a developer
  machine both use.
- **CI may retry a failed scenario once and report it as flaky.** A local run fails on
  the first failure, and a retry never skips a scenario
  ([§11.1](#111-end-to-end-coverage)).

**CI holds no secrets.** A pull-request check runs the code of whatever branch opened
it, so any secret that check can read is readable from every branch.

- **Store no secret in the CI that runs pull-request checks, and pass it none.** Tests
  run on fake credentials written into the configuration and a throwaway database (a
  service container). A check that needs a real credential belongs in the deploy
  pipeline.
- **Give the CI token read access only.** A job that needs more asks for it in its own
  configuration.
- **Scan every pull request's commits for secrets.** A finding fails the check, and a
  known false positive goes in the scanner's ignore file with a comment saying why.

**A deploy secret opens only for the branch that deploys.**

- **Keep each deploy secret in a store that can carry a branch check:** a variable
  group, a secure file, a service connection, or an environment. A plain pipeline
  variable cannot carry one, so it never holds a secret.
- **Give each store a branch check naming the one ref allowed to read it**, the
  production-aligned branch for a production secret, and authorize the store for its
  own pipeline only. The check lives on the store, so a branch that edits the pipeline
  file still cannot read it.
- **Add a step that reads a protected store only to runs of the allowed branch, when
  the pipeline compiles.** A runtime condition leaves the reference in place, and the
  check then fails every other run.
- **Prefer short-lived credentials:** workload identity federation for a cloud deploy
  and an app installation token for repository access. Neither CI nor the deploy
  pipeline holds a personal access token.
- **Map each secret into the one step that uses it.**
- **Prove the boundary after any change to how secrets are wired.** A throwaway branch
  that references a protected store must be refused at its check.
- **Rotate a secret that anything outside its boundary could have read,** even with no
  sign that it did.

**Every deploy ends in a smoke check, and the deploy path runs on the schedule.** After the
deploy, request the app and one endpoint that reaches its backend, allow for warm-up,
and fail the run on anything but success. The scheduled run makes the same builds and
packages a deploy makes and publishes nothing, so a broken deploy path shows within a day
of the change that broke it, or within a week on a weekly schedule.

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

---

## 13. Code-smell baseline

Beyond the rules above, review carries this fixed set of code smells (Martin
Fowler, _Refactoring_, ch. 3). It applies even to code that breaks no explicit
rule in this document. Two rules bind it:

- **A documented standard overrides.** Any rule in this file wins; where it
  endorses something the baseline would flag, suppress the smell.
- **Every smell is a judgement call** — a labelled heuristic ("possible Feature
  Envy"), never a hard violation.

Each reads _what it is_ → _how to fix_:

- **Mysterious Name** — a function, variable, or type whose name doesn't reveal
  what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code** — the same logic shape in more than one place. → extract the
  shared shape, call it from both.
- **Feature Envy** — a function that reaches into another object's data more than
  its own. → move it onto the data it envies.
- **Data Clumps** — the same few fields or params keep travelling together. →
  bundle them into one type, pass that.
- **Primitive Obsession** — a primitive or string standing in for a domain concept
  that deserves its own type. → give the concept its own small type.
- **Repeated Switches** — the same `switch`/`if`-cascade on the same type recurs. →
  replace with polymorphism, or one map both sites share.
- **Shotgun Surgery** — one logical change forces scattered edits across many
  files. → gather what changes together into one module.
- **Divergent Change** — one module is edited for several unrelated reasons. →
  split so each module changes for one reason.
- **Speculative Generality** — abstraction, parameters, or hooks added for needs
  the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains** — long `a.b().c().d()` navigation the caller shouldn't depend
  on. → hide the walk behind one method on the first object.
- **Middle Man** — a class or function that mostly just delegates onward. → cut it,
  call the real target directly.
- **Refused Bequest** — a subclass or implementer that ignores most of what it
  inherits. → drop the inheritance, use composition.

---

## 14. Review checklist

Run the diff against these, in order. The first is automated; spend human and
agent attention on the rest.

1. **Automated gate green?** Don't hand-review what it catches
   ([§2](#2-formatting-lint-and-types-automated)).
2. **Stack-first?** No hand-rolled primitive, no formatting outside its wrapper, no
   edited generated code ([§0](#0-first-principle-idiomatic-stack-first)).
3. **Boundary intact?** No server-only code or secret reachable from a client
   ([§6](#6-server--client-boundary)). Every new edge and navigation entry names its
   permission, and no code compares a role's name
   ([§8.1](#81-permissions-and-navigation)).
4. **Data and state rules?** No boolean or timestamp-as-flag column
   ([§7.1](#71-schema-and-data-modeling)). No invalid state or move you can name, and a
   stored move is guarded in the write ([§8.2](#82-state-machines)).
5. **Data-access shape?** Owner scope on every query that could cross owners, readers
   that never throw, transactional aggregate writes
   ([§7.2](#72-data-access-modules-repositories)).
6. **Locking?** A `version` compare-and-swap in SQL ([§7.3](#73-optimistic-locking)).
7. **Migrations generated?** Compiled through the named script and never hand-edited;
   raw SQL only in a tracked custom migration ([§7.4](#74-migrations)).
8. **Round trips within budget?** One level of server calls, no query in a loop, a
   growing list capped, a new predicate indexed, no outside call inside a transaction,
   and statement counts tested ([§7.5](#75-round-trips-and-connections)).
9. **Errors?** App error codes for a failure that ends the request
   ([§9](#9-errors-and-middleware)); a `Result` only where the direct caller branches on
   it, never to abort a transaction ([§5.2](#52-return-values)).
10. **Validation home?** One lenient shared schema; cleaning in the service; owner from
    context ([§8](#8-domain--service-layer-and-validation)).
11. **Module order, signatures, returns & comments?** As [§5](#5-module-organization)
    says. Every suppression, exemption entry, and kept deviation the change adds is
    shown to be unavoidable or links the owner's decision ([§5.3](#53-comments)). An
    instruction file the change edits restates nothing ([§5.4](#54-agent-instructions)).
12. **Tests at the right seam?** Behavior through the exported API on an isolated
    database. Every new test fails with its behavior broken, repeats no other, passes in
    shuffled order, and gives the same result on a machine five times slower and run
    thirty times ([§11](#11-testing)).
13. **Behavior covered end to end?** Every distinct behavior a user sees that the diff
    adds, changes, fixes, or removes is reflected in a `.feature` file, none skipped,
    only unbuilt behavior tagged `@pending`, none repeating another or a faster test,
    and every `Then` fails with the feature removed ([§11.1](#111-end-to-end-coverage)).
14. **Design system kept?** Semantic tokens only, `DESIGN.md` and `/design-system`
    updated, four views checked, a new direction picked by the owner
    ([§10.1](#101-visual-design)). Any new exemption has its reason, and the page was
    walked with the keyboard ([§10.2](#102-accessibility)).
15. **CI and secrets?** No secret reaches pull-request CI, a new deploy secret opens
    only for the branch that deploys, every action and image is pinned, and the lanes
    keep to [§12.1](#121-continuous-integration-and-deploys). A push lane split in two is a
    recorded trial, and its last job fails closed.
16. **TanStack specifics?** The `server-only` marker is in place ([§6](#6-server--client-boundary)),
   the error status is mapped ([§9](#9-errors-and-middleware)), and the `db:*` scripts are used
   ([§7.4](#74-migrations)).
17. **Smell pass** — walk [§13](#13-code-smell-baseline) and flag findings as
    judgement calls, not hard violations.
