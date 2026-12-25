# Coding standards

The Arcnovus coding standard, in two layers. The **core** holds the rules that apply
on every stack: how a project's records age, how modules read, how functions take
and return values, how data is modeled, how failures surface, how behavior is tested,
and when a change is done. A **stack profile** holds the mechanics for one stack: its
toolchain, its framework's primitives, its file layout. A project's copy of this file
is generated from the core plus the profiles that project uses, so the copy you are
reading is the whole standard for this project. Every rule states its mechanism and
its reason inline, with an example where one helps.

Where a section carries stack rules, they follow the core rule under the same section
number, so a section number means the same thing in every project.

_Current-state document — edit it in place, and keep it the single source. Record
the reasoning behind a change where your team keeps decisions (an ADR log), not
in this file's prose._

## Contents

<!-- contents -->

## How this standard relates to a project's own docs

This file is the **portable rule set** — copy it into a project and it stands
alone. On top of it a project keeps two current-state companions:
**`docs/conventions/`**, the same rules as worked examples against that app's own
domain (each linking its decision record), and **`docs/adr/`**, short records of
what was decided and why. The standard states the rule, a convention shows it in the
codebase, the ADR says why. A rule only this project needs goes in its **local
profile**, which the sync assembles into this file; a rule every project needs goes
upstream as a change to the canonical standard. Never edit the generated copy. Conventions and code comments are current-state: edit
them in place and let git hold the history. Do not write "used to" or "previously"
into a comment; what changed lives in git and, where it was a decision, in an ADR.

**Superseded records leave the read path, they are not deleted.** An accepted ADR's
decision is not rewritten in place. When a later ADR supersedes it, mark the old one
with a machine-readable `status:` (`superseded by ADR NNNN`) plus a forward link,
distill the body to the decision and the reasons that carry forward (dropping the
implementation detail the successor now owns), and move it under a status-gated path
such as `docs/adr/superseded/` so it leaves the default grep and retrieval set. The
reason is agent freshness rot: a keyword or vector search ranks a superseded record
as readily as its replacement, and higher the longer it has been in the tree, so a
superseded record left on the read path pulls stale guidance into an agent's context
as if it were current. git is the recovery backstop, not the agent's read path.

## The stack these standards assume

This copy is assembled for the stack below. The core rules carry to any stack; the
stack rules under each section are specific to it.

<!-- profile: stack -->

**Reference files.** The mechanics of a technology several stacks share (a
database, a data-access library), and material a rule draws on (the menu of visual
directions), are too detailed for this file, so each one this project uses is
vendored beside it, generated from the same canonical source. Open one when the
change at hand touches it:

<!-- references -->

## How to use this document

- **Writing code:** read [§0](#0-first-principle-idiomatic-stack-first) and the
  sections for the change at hand before you start:

  | When you change…                                        | Read                           |
  | ------------------------------------------------------- | ------------------------------ |
  | a page, component, or user flow                         | §8.1, §10, §10.1, §10.2, §11.1 |
  | a transport edge (server function, handler, command)    | §5.1, §6, §8, §8.1, §9         |
  | a service, rule, or validator                           | §5, §8, §11                    |
  | the schema or a migration                               | §7.1, §7.4                     |
  | a data-access module                                    | §7.2, §7.3, §7.5               |
  | a query, a transaction, a pool, or a route's data loads | §7.5 + reference files         |
  | a test                                                  | §11, §11.1                     |
  | CI, a deploy pipeline, or a secret                      | §12, §12.1                     |
  | anything                                                | §0, §2, §12, §14               |

- **Reviewing code:** run the diff against the [review checklist](#14-review-checklist)
  and the [code-smell baseline](#13-code-smell-baseline), on top of the per-layer
  rules.
- **Skip what tooling enforces.** Formatting, import order, and the compiler
  errors in [§2](#2-formatting-lint-and-types-automated) are caught by the
  automated gate. Spend review attention on the rules a machine can't check.

---

## 0. First principle: idiomatic stack first

Before writing any cross-cutting capability — data fetching, caching, server
state, forms, validation, routing, auth, HTTP calls, serialization, dates, command-line
parsing — use the primitive your framework or your language's established ecosystem
already provides. Reinventing a framework primitive is a defect, not a matter of
taste. An opinionated framework has a canonical way to do each of these; find it and
follow it.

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
  folder. Why: the next generator run overwrites a hand edit without warning, and a
  reader cannot tell a generated file from a fork of it.

<!-- profile: 0 -->

---

## 1. Language and imports

- **The strictest type checking the language offers, always.** The configuration is
  in [§2](#2-formatting-lint-and-types-automated). Code that needs a strictness
  setting switched off is a design smell, not a config problem.
- **Import through a stable path from the project root** instead of deep relative
  chains (`../../..`). Reserve relative imports for siblings inside the same slice.
- **Name your exports.** A module's public entry points are named, so the import
  name is stable and greppable, and the module states which names are its public
  API.

<!-- profile: 1 -->

---

## 2. Formatting, lint, and types (automated)

These are machine-enforced. **Do not flag them in review** — run the command.

**The gate.** Every project wires the same five steps under the same names, so
people, agents, and CI call them the same way on every stack. The first four must
pass on every commit. `test:e2e` takes longer and must pass before a change merges
([§11.1](#111-end-to-end-coverage)). CI runs the first four on every push to a pull
request and the full `test:e2e` on the commit that merges
([§12.1](#121-continuous-integration-and-deploys)).

| Step        | Runs                                  |
| ----------- | ------------------------------------- |
| `check`     | the formatter, in check mode          |
| `lint`      | the linter                            |
| `typecheck` | the type checker or compiler          |
| `test`      | the unit/integration suite            |
| `test:e2e`  | the end-to-end suite                  |

The stack rules below name the tool behind each step and how it is invoked: a
package script, a Gradle task, a cargo or uv command. A step the toolchain folds into
another (a compiler that type-checks as it builds) keeps its name and runs the
folded command.

**A rule a tool can check belongs in the gate.** When review finds the same mechanical
defect twice, add a type, a lint rule, or a test that catches it
([§5.4](#54-agent-instructions)).

<!-- profile: 2 -->

---

## 3. Naming

- **Follow the language's naming conventions** for files, modules, types, and
  functions. The stack rules below state them.
- **The service wears no role-tag — the bare slice name _is_ the service.** Every
  other layer in a slice carries a layer suffix
  ([§4](#4-project-structure)), so the unmarked module is the unambiguous front
  door: the slice's only entry point
  ([§8](#8-domain--service-layer-and-validation)). Add no `service` tag in either
  position; the _absence_ of a suffix is the signal that says "this is the front
  door."
- **Identifiers reveal intent.** A function, variable, or type whose name doesn't
  say what it does or holds is a [Mysterious Name](#13-code-smell-baseline). Rename
  it; if no honest name comes, the design underneath is murky.

<!-- profile: 3 -->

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

<!-- profile: 4 -->

---

## 5. Module organization

**Read top-down: exports first, helpers beneath, leaves last.** Choose the order
that puts a module's purpose before its mechanism.

A module opens with its **exported entry points, highest level first**, then each
helper **directly beneath the function that first calls
it**, down to leaf helpers at the foot. A reader moving top to bottom meets what
the module does before how it does it.

- **Scope.** This governs modules that carry logic (service, data-access, and
  library layers). UI component files keep their framework's component-first idiom,
  which is already top-down. Test files are exempt.

<!-- profile: 5 -->

### 5.1 Function signatures

**Prefer one named-argument form over positional parameters in the code you
write.** A named argument reads at the call site without counting arguments, takes a
new field without reordering every caller, and matches the shapes already in this
standard: the service's `placeOrder({ context, input })`
([§5](#5-module-organization)) and the data-access `{ context, query }`
([§7.2](#72-data-access-modules-repositories)). The form is the language's own: an
options object, keyword-only parameters, or named arguments, as the stack rules
below say. This governs any function you author — service, data-access, library,
and client-side utilities alike. The one exception is a signature a framework
already owns (below).

- **A single, obvious argument stays positional.** One well-named parameter is
  already self-documenting, so wrapping it earns nothing: `cleanOrder(input)` stays
  `cleanOrder(input)`. Reach for the named form at the second parameter — or at the
  first when a boolean or another field is already coming. The data-access layer is
  stricter and always takes the named form, even for a lone criterion
  ([§7.2](#72-data-access-modules-repositories)).
- **A framework-owned signature follows the framework, never this rule.** Where a
  framework hands your function its arguments (a request handler, a component, a
  hook, a route loader, a middleware, an event callback), use the shape it passes;
  the first principle ([§0](#0-first-principle-idiomatic-stack-first)) decides the
  tie. This is not a server/client split; it's about who owns the signature.

Why: one call convention across the code you write means a reader learns argument
shapes once; deferring to the framework where it owns the signature keeps the code
reading as idiomatic for its framework, not a house dialect layered on top.

<!-- profile: 5.1 -->

### 5.2 Return values

**Return a named object when a function has more than one thing to report.** The
caller reads each field by name, and a new field breaks no existing caller. Never
return a tuple or positional array from a function you write. A single obvious
value stays bare: a finder returns its collection, a predicate returns its boolean.
Framework-owned shapes keep their own idiom ([§5.1](#51-function-signatures)).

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
- **Data-access modules keep [§7.2](#72-data-access-modules-repositories).**
  Readers are total and writers throw, so a data-access function never returns a
  `Result`; the service classifies what a reader returned.
- **Unexpected failures still throw.** A dropped connection or a bug propagates as
  a throw. Never wrap arbitrary code in a catch-all to turn every error into a
  `Result`.

In a language without exceptions, "throw" means returning the project's error type
and propagating it unchanged to the edge; the stack rules below say how.

Why: a `Result` makes a failure part of the contract where the caller acts on it,
and throwing everywhere else keeps the app on the error path that its framework and
the error mapping already handle.

<!-- profile: 5.2 -->

### 5.3 Comments

**A comment carries what the code cannot say:** a fact from outside it (a library
default, a platform limit), the reason an obvious alternative fails, or a constraint
the types do not show. Comments are current-state
([above](#how-this-standard-relates-to-a-projects-own-docs)).

- **Never write a comment a reader could deduce from the code, and delete one you
  find.** Why: it doubles the reading, nothing checks it, and it goes stale with the
  next change to the code it restates.
- **Before writing a comment that justifies breaking a rule or deviating from this
  standard, look for a solution that complies.** Why: a compliant solution needs no
  comment, and the justification keeps the deviation in the code.
- **A comment that excuses bad code is a prompt to fix the code.** Bring the code in
  line so the comment can be deleted. Why: the excuse records a known defect and
  leaves it in place.
- **A suppression or an exemption is the same excuse, and a defect until the pull
  request shows that compliant code is not possible and says what was tried.** This
  covers each one a change adds or edits: a lint disable, a type suppression
  (`@ts-expect-error`, `@ts-ignore`, a cast that exists to silence the checker), an
  entry in an allowlist or exemption file, and a "deviations kept" line in a pull
  request. Declaring a deviation does not make it accepted. Why: the declaration records
  the defect and leaves it in place.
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
  and exports leave unclear what it does, and first consider whether a rename or a
  restructure would make it clear. Why: a module that needs a paragraph to explain it
  is often misnamed or does two things ([§13](#13-code-smell-baseline), Mysterious
  Name, Divergent Change), and a rename clears up every call site as well.

### 5.4 Agent instructions

**An instruction file carries what the code, the types, and the gate cannot say.** This
covers `AGENTS.md`, `CLAUDE.md`, editor rules, and skills kept in the repo. Why: an agent
reads the root file on every task, and a sentence that repeats the code goes stale when
the code changes.

- **Delete a line that restates code.** A file list, a type's fields, or a script's flags
  are read from the source. Name the file to open when it is hard to find.
- **Turn a checkable rule into a check.** Use the first that fits: a type that makes the
  mistake impossible, a lint rule, then a test. Show that the check fails on a violation,
  then delete the prose in the same pull request. Keep the reason in the check's failure
  message.
- **Keep a judgment call, and say it briefly.** Include the reason, so a reader can apply
  it to a case it does not name.
- **State each rule in one place.** An instruction file links to this standard, a
  convention, or an ADR, and never copies from it.
- **The root file holds what every task needs.** Anything else goes in a file the root
  names, with the kind of change that calls for it.
- **A repeated mistake gets a check first.** Add prose only when no type, lint rule, or
  test can catch it.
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

<!-- profile: 6 -->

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
  two-valued flag in a temporal column and conflates "hasn't happened" with "time
  unknown", and it inherits every timestamp hazard (see [§7.3](#73-optimistic-locking)).
  A timestamp records _when_ an event happened; _whether_ it happened is state — an
  enum. When both matter, that's two columns, and a `CHECK` constraint stops them
  contradicting each other: the timestamp is null unless the status is one the event
  leads to (`CHECK (deleted_at IS NULL OR status = 'deleted')`). A null timestamp in
  that status still means "time unknown".
- **Ordered owned collections use an ordinal `position`**: a non-null `smallint`
  plus a unique constraint on `(parent_id, position)`. Primary is the lowest
  position; the same column carries display order; no `is_primary` flag. Assign
  `position` from array order at write time — the parent's data-access module owns
  it.
- **Uniqueness spanning nullable columns must be `NULLS NOT DISTINCT`** (Postgres
  15+). By default `null ≠ null`, so two otherwise-identical rows that share a
  `null` both slip through:

  ```sql
  UNIQUE NULLS NOT DISTINCT (order_id, sku, variant)
  ```

<!-- profile: 7.1 -->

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
  - **`query`** holds the call's own parameters, always as one named value: the
    lookup criteria (`{ email }`) or the write payload
    (`{ id, expectedVersion, input }`).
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
- **Server-only.** A data-access module holds the database connection, so it sits
  behind the transport edge and is never imported by client code
  ([§6](#6-server--client-boundary)).
- **No business rules here.** An invariant that can't be a database constraint
  belongs to the service layer above ([§8](#8-domain--service-layer-and-validation)).
  This layer does data, not policy.
- **Reads are total; only writers throw.** A finder returns a collection and never
  throws — no match is an empty collection, not an error. Even a by-id lookup
  returns a collection, so a should-be-impossible duplicate surfaces instead of
  being masked by "take the first". Deletes are idempotent (deleting an absent row
  is a no-op). Writers raise only for structural reasons — an optimistic-lock
  conflict, or not-found when the caller named a specific row to change — as app
  error codes ([§9](#9-errors-and-middleware)).
- **Aggregate writes are transactional**, and on update **replace owned child
  collections wholesale** (delete + re-insert with fresh ordinals) rather than
  reconciling in place. Child rows are value objects with no identity worth
  preserving, and re-inserting sidesteps the in-place-reorder hazard from
  [§7.1](#71-schema-and-data-modeling).

<!-- profile: 7.2 -->

### 7.3 Optimistic locking

Guard full-record updates with a `version` integer and a compare-and-swap, never
with a timestamp.

- **A table that accepts full-record updates carries a lock column:** a non-null
  `integer` `version`, default `0`.
- **The update is a compare-and-swap.** The caller passes the `version` it last
  read; one statement checks it and bumps it:

  ```sql
  UPDATE "order"
  SET <fields>, version = version + 1
  WHERE id = $1 AND version = $2
  RETURNING id
  ```

  No row back means someone else won the race, or the row is gone: `CONFLICT` (409)
  or `NOT_FOUND`. Because the compare and the increment are one statement,
  concurrent updates can't interleave: exactly one racer's `UPDATE` matches.

- **Increment in SQL, never in app code.** A read-modify-write
  (`version: justRead + 1`) reintroduces the race.
- **Never use `updated_at` — or any timestamp — as the lock token.** Postgres
  timestamps store microseconds; a client-side date type that holds less (JavaScript's
  `Date` holds milliseconds) round-trips to a different value, so
  `WHERE updated_at = <the value you read>` matches zero rows and every update
  spuriously conflicts. A monotonic integer has no precision, timezone, or
  round-trip hazard.

<!-- profile: 7.3 -->

### 7.4 Migrations

**Migrations are generated from the schema, never hand-written.** Change the schema
definition, then let the migration tool diff it and emit the SQL. Commit the
generated migration and its metadata, but treat them as build output — do not
hand-edit them. Editing the emitted SQL, or dropping in a loose migration file,
desyncs the snapshot the tool diffs against, so the next generation produces a
corrupt or duplicated diff. The schema is the source of truth; the migration is its
compiled artifact.

**Reach for hand-written SQL only when the schema DSL genuinely can't express the
change** — a data backfill, an index built `CONCURRENTLY`, a constraint or trigger
the schema DSL has no builder for. Even then, keep it inside the ledger: generate an
empty, tracked migration with the tool and write the SQL into that file, so the
journal stays ordered and the migration replays everywhere. A raw statement run
straight against a database, outside a generated migration, is off the table — it
leaves every other environment behind and can't be replayed.

**Run the migration tool only through a named script; never call it directly.** Wrap
every schema operation in a named script (`db:generate`, `db:migrate`, …) and always
go through it. The script name is the stable interface; the command and its flags,
env loading, and ordering behind it are free to change in one place and every caller
(people, agents, CI) picks it up. This applies to agents too.

<!-- profile: 7.4 -->

### 7.5 Round trips and connections

What a user waits for is mostly round trips made one after another, not server CPU:
each sequential hop (browser to server, server to database, server to a third party)
adds its whole latency, and a slow app is usually one that makes too many of them.
These rules keep a user action to few, chunky calls over warm connections. The
mechanics of a specific database and data-access library are in the reference files
listed under [The stack these standards assume](#the-stack-these-standards-assume).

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
    reference file for the database gives the settings. Why: a new connection costs
    a handshake, authentication, and a server process on the next press; an
    exhausted pool should fail fast, not hang; and a pooler hands the next
    transaction a different server connection.
- **Production records the shape of each request.** Each request logs its duration,
  the server function or route it served, and the number of statements it issued,
  and the database keeps a slow-statement log. Why: without per-request numbers a
  slow app can only be diagnosed by rebuilding it locally.

<!-- profile: 7.5 -->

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
  trimmed, lowercased value, but return the raw string. A strict schema over the raw
  value (an email check on `" ada@x.com "`) rejects input a later clean would happily
  accept, leaking a normalization requirement onto the form and the user.
- **Cleaning and normalization live in the service, not the schema.** Trimming,
  empty-to-null, case-folding, and any identity keys your unique indexes compare
  stay in the service — its single home for folding. The overlap between the
  schema's lenient check and the service's clean is deliberate defense-in-depth,
  and it is safe **only because the operations are idempotent**. A non-idempotent
  normalization must never be duplicated across the two layers this way.
- **Stamp the owner from context, never the payload.** The input type carries no
  owner id; the service takes it from the session on `context`. A client can't
  assign ownership by editing its request.
- **`input` is what the client sent; `context` is what the server supplies.** The
  service validates `input` and never trusts it for identity or scope. Middleware at
  the edge fills `context` with two kinds of thing: who is acting (the user, the
  organization, the role), required and taken from the session; and what the service
  may use where production and a test differ: the transaction, the clock, a random
  source for tokens and codes a test must predict, and the outside transports (mail,
  SMS, other services, third-party APIs). Each of the second kind is optional and
  defaults to the real one, so existing call sites do not change.
- **The production random source is cryptographic.** A token or a code (a sign-in
  code, an invite token, a recovery code) is a security value, so the real source
  draws from the platform's cryptographic generator (`crypto.getRandomValues`, or
  `node:crypto`'s `randomBytes` and `randomInt`), never `Math.random()`. Its shape
  fits those callers: random bytes and a bounded integer, not a float in `[0, 1)`.
  Only a test swaps in a seeded source.
- **A service takes those from `context`, never by importing them.** Lint enforces it
  with an import restriction on the named transport modules and a ban on direct
  clock reads and `Math.random()` in service code ([§11](#11-testing)). An id from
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
- **Name a write-type for the boundary it serves.** A write-type family crosses the
  layers above in a fixed progression, and its names say so — the concept leads, a
  boundary suffix states where the type sits, so a reader knows a type's role
  without opening the module:

  **`*Payload` → `*Draft` → `*Write` / `*Insert` → `*Aggregate`**

  `*Payload` is untrusted wire input and carries no owner id or derived column, so a
  leak into the wire shape is obvious on sight; `*Draft` is the service's
  clean-and-fold seam; `*Insert` is one table's row and `*Write` is the whole
  aggregate; `*Aggregate` is the fully loaded read model. Keep schema **values**
  unsuffixed (`orderCreateSchema`); only the types carry the suffix. Form
  (`*FormValues`) and helper types (a projection, the identity fold, query criteria)
  keep their names.

Where each concern lives:

| Concern                                                                | Home                                                          | Authority    |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- | ------------ |
| Shape + format (lenient)                                               | the shared schema, run at the transport edge and the form     | the schema   |
| Cleaning (trim, empty→null, case-normalize)                            | the service                                                   | the service  |
| Identity normalization (the keys unique indexes compare)               | the service (single home for folding)                         | the service  |
| Cross-field domain rule (e.g. "an order needs at least one line item") | the service                                                   | the service  |
| Uniqueness                                                             | service pre-check (friendly error) + DB unique index          | the DB index |

<!-- profile: 8 -->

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

<!-- profile: 8.1 -->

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
  move started from (`WHERE id = $1 AND status = $2`) or the `version` that was read with
  it ([§7.3](#73-optimistic-locking)), and no row back is a `CONFLICT`. On a table with a
  `version`, the write increments it either way. Why: two requests can both read `placed`
  and both pass the transition function, and only the write can refuse the second.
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

<!-- profile: 8.2 -->

---

## 9. Errors and middleware

Deliberate failures that end a request are thrown as a typed app error carrying a
machine-readable code; one global handler maps the code to an HTTP status.

- **Throw the app error with a code for every expected failure that ends the
  request.** A failure the direct caller handles as an ordinary branch is returned
  as a `Result` instead ([§5.2](#52-return-values)). The **code** is the contract —
  the rest of the system branches on `code`; the message is for humans. Wrap an
  underlying error as the app error's cause.

  | Code                | Meaning                                              |
  | ------------------- | ---------------------------------------------------- |
  | `UNKNOWN`           | no more specific reason — the 422 catch-all          |
  | `VALIDATION`        | well-formed input that breaks a domain rule          |
  | `NOT_FOUND`         | the named thing doesn't exist                        |
  | `NOT_AUTHENTICATED` | no valid session                                     |
  | `FORBIDDEN`         | authenticated, but the role lacks the permission     |
  | `CONFLICT`          | the write conflicts with existing state              |

- **An app error is always 4xx.** It means the server worked and is telling the
  caller what was wrong. A 5xx is reserved for any other throw (a real failure),
  which the mapping leaves untouched. Unmapped codes fall back to 422.

  | Code                | Status         |
  | ------------------- | -------------- |
  | `NOT_AUTHENTICATED` | 401            |
  | `FORBIDDEN`         | 403            |
  | `NOT_FOUND`         | 404            |
  | `CONFLICT`          | 409            |
  | `VALIDATION`        | 422            |
  | `UNKNOWN`           | 422 (fallback) |

  Use `VALIDATION` for input that is well-formed but breaks a domain rule the type
  system and schema can't express. Use `CONFLICT` for an optimistic-lock clash, a
  uniqueness violation, or an illegal state move ([§8.2](#82-state-machines)): each is
  the request disagreeing with existing state.

- **Map codes to statuses in one place.** One global error handler at the edge turns
  an app error into its status. Domain code never names an HTTP status, and no
  handler maps errors by hand.
- **Cross-cutting request concerns are global middleware**, registered once at the
  app entry point, not repeated in each handler: CSRF, request logging, tracing,
  error mapping.

<!-- profile: 9 -->

---

## 10. User experience and UI

- **Let the domain and its users decide the experience.** Choose interaction and
  layout patterns from what the app's users expect and find natural, and aim for an
  interface that is intuitive and a pleasure to use. No specific layout is mandated
  here. Whether a record opens in a side sheet, a modal, a split view, or its own
  page is a product decision, made against the domain and validated with its users.
- **Prefer established, accessible patterns.** Reach first for the platform
  conventions and the component-library primitives your users already understand,
  and adopt a novel interaction only where it clearly serves them. Accessibility is
  a requirement: keyboard operation, visible focus, sufficient contrast, and
  labelled controls on every interactive element.

<!-- profile: 10 -->

### 10.1 Visual design

These rules bind every project that ships a user interface. A design skill or a
designer sets the visual direction; these rules keep that direction written down,
checkable in the running app, and owned by a person.

- **Each app gets a direction of its own, taken from its domain and its users.**
  Without a design skill, current models converge on one look: warm off-white paper,
  near-black ink, serif headings, and a single accent. A design skill run several
  times on the same app tends to return the same metaphor each time. A proposed
  visual system that matches that default, or another app's system, goes back for a
  new direction.
- **The project owner judges the design.** The owner accepts or rejects a direction
  and a finished design by looking at it in the running app. A model's score,
  ranking, or review of a design may inform that decision. In the 2026 bake-off that
  set these rules, a blind model jury scored joint first the design the owner judged
  worst.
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
- **The `/design-system` page is non-production and proves it.** Development,
  integration, and preview environments serve it. The route sits behind a flag that
  every environment except production sets, answers not-found when the flag is
  absent, and has an HTTP-level test showing that not-found, built like the seeding
  guard in [§11.1](#111-end-to-end-coverage).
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
  for a direction off the menu. Work waits for the owner's pick. Why: a design skill returns the same metaphor across runs,
  and a model with no skill returns its default look, so the owner gets a real choice
  only when each direction starts from a different named style. A project whose
  profiles do not vendor the menu names `visual-directions` in `.standards.json`.

<!-- profile: 10.1 -->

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
  `Then`, and an `And` or `But` under it) and after a scenario's last step, each open
  page is checked with an automated checker limited to the WCAG 2.2 A and AA rules, in
  each theme, at its own width and, for a desktop page, at 390px. A page state (its
  route pattern, its heading, and the dialogs, menus, and alerts open on it) is checked
  once per test worker. A violation fails the step and names the rule, the element,
  the route, the theme, the width, and the measured value. The check runs inside the
  suite every lane already runs, never as a second suite, and never straight after an
  action, so a `Then` that must catch a passing state (an alert shown before a
  redirect) runs first. Why: the scenarios decide what is checked, so a new page is
  checked by the scenario that specifies it, and each state costs one check.
- **A page whose browser context has scripts turned off is skipped**, and the test
  records the skip. The checker runs inside the page; the same page is checked with
  scripts on in another scenario.
- **Exemptions live in one file, each with its reason, and the file only shrinks.** It
  lists failing token pairs by theme and pair, and page findings by rule, narrowed by
  route, element, theme, or measured color. A listed token pair that passes fails the
  token test, and the change that fixes a page finding deletes its entry. A project
  adopting the check seeds the file with what the first full run finds, so the gate
  starts green and each fix empties it.
- **What a tool cannot check is checked by hand on each change to a page**: keyboard
  operation and focus order, a visible focus indicator that nothing covers, names that
  say what each control does, error messages that say how to fix the field, and reflow
  at 320px. The pull request says the page was walked with the keyboard. Why: an
  automated checker finds roughly half of the defects a person meets.

<!-- profile: 10.2 -->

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
- **Tests never send a message beyond the test run.** The test setup pins every
  outbound transport (mail, text messages, webhooks) to its in-process capture or log
  driver after it loads any environment file, so a file copied from a developer's
  checkout or a deploy cannot route test mail through a relay. Tests read what was
  sent from the capture. A browser suite whose steps read an inbox through an outside
  mail catcher pins the catcher's host to the loopback interface, where nothing
  relays, whatever the environment files say. Why: test runs that inherited a
  developer's environment delivered hundreds of messages a run to the inbox the
  development instance used.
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
  - Code that decides on time (a rate limiter, a window, a response floor, a
    deadline, a token expiry, a retry backoff) takes `now`, and a timer where it
    waits, from its caller's `context`, with the real clock as the default at the
    edge ([§8](#8-domain--service-layer-and-validation)). Below the
    edge nothing reads the clock directly; lint direct reads (`Date.now()`, an
    argument-less `new Date()`, `performance.now()`) in service code where the
    stack's linter can, exempting the clock module and the edge.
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
    repository's clock carries a timer as well as `now`:
    `{ now(), timer(ms, fn) }`, returning a way to cancel it. The test clock runs
    every pending timer whose time `advance(ms)` passes, in order, so a test of
    waiting code moves the clock and never waits on real time. A repository whose
    code never waits keeps the clock to `now` alone.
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
  - Where the repository defines a throttled test run (a slow-machine profile), run
    it before the first push of a change to a test of a limit, a timeout, a queue,
    or a clock. The author of that change runs it once. A gate over several merged
    changes does not repeat it, because the CI runner is already the slow machine.
    The run starts as many test workers as CI does.
- **No test depends on the order tests run in.** Each test builds the state it
  reads, or a `beforeEach` resets what tests change; a `beforeAll` holds only state
  that no test changes. The unit and integration runner shuffles test order on every
  run and prints the seed, so a failure replays with that seed (Vitest
  `sequence.shuffle`, pytest-randomly, JUnit `MethodOrderer.Random`). A suite that
  passes only in file order hides tests that read another test's writes.
- **Isolate parallel work without hardcoding.** Derive the test-database name and the
  port of each app server, dev or test, deterministically from the worktree's identity
  (for example, a hash of its path), so many worktrees or checkouts run at once.
  Never hardcode a port or pass `--port`, and never point a test at the dev
  database. On a Linux runner, keep every port a test binds below 32768, out of the
  kernel's range for outgoing connections (32768 to 60999), or reserve the band
  before anything boots (`sysctl net.ipv4.ip_local_reserved_ports`); a port in that
  range can already be taken by an outgoing connection.
  - **When the derived port is taken, claim the next free one in the project's block**,
    the range of ports the project reserves. Taken means recorded by another live
    worktree or bound by another process. Where each test worker has its own server,
    claim a run of ports, one per worker. Why: two worktree names can hash to the same
    port.
  - **Record the port on the worktree's first start, derived or claimed, and read the
    record on every later start.** Choose it under a lock in the shared git directory,
    so two worktrees starting at once cannot take the same port, and record it in the
    worktree's own git directory, which `git worktree remove` deletes. Why: a worktree
    keeps its port while it is stopped.
  - **When another process holds the recorded port, the start fails and names the
    port.** Why: a server that moves by itself leaves tests and open pages pointing at
    whatever holds the old port.
- **Test databases are reclaimable, and their number is bounded.** Every database a
  worktree or a worker creates is named by one documented scheme that a script can
  parse back to its owner, with the app prefix, the worktree's identity, and the
  worker index in fixed positions (for example `<app>_test[_e2e]_<worktree>[_w<N>]`).
  A one-off database for a gate or an investigation takes a name in the same scheme,
  never a hand-made one.
  - The test setup prunes every family whose worktree is gone **or stale**: no longer
    registered with git, or registered but clean with its work merged into the trunk
    (HEAD reachable from the trunk, or its pull request merged, since a squash merge
    leaves HEAD unreachable). Registered alone is not alive: a finished agent worktree
    stays registered indefinitely, and its databases leak with it. A database with
    live connections is never dropped.
  - Cap the test runner's workers explicitly, at eight or fewer, never the runner's
    CPU-based default. Each worker multiplies the databases a worktree leaves behind
    and the connections the server holds, and the default on a many-core machine
    reaches dozens of both.
  - The in-repo prune runs only when that repository's tests run, so a shared
    development host also runs a host-level reaper keyed on the same scheme. It is a
    backstop for repositories nobody is testing, not a substitute for the prune.

<!-- profile: 11 -->

### 11.1 End-to-end coverage

**Every user-observable behavior is specified in a Gherkin `.feature` file and
exercised end to end through the interface the user touches.** A behavior is
user-observable when a user can see it or cause it through the running app: a page
or flow, a validation message, an error or empty state, a permission denial, a
redirect, an email or file the app sends, a command's output and exit status. The
feature file is the specification of that behavior. The scenario, run against the
real server and an isolated database, is the evidence that it works.

- **A web UI is exercised in a real browser through playwright-bdd.**
- **A command-line tool is exercised by running its built binary**, with the runner
  the stack rules name.
- **A component with no interface of its own** (an internal service, a worker, a
  library) reaches users through an app, so that app's scenarios cover what users
  can observe. The component's own tests follow its stack rules.

**A change is complete only when its behavior is in a feature file and the scenario
passes.** Unit tests, integration tests, and a manual check do not meet this bar on
their own. Each kind of change updates the feature files in the same change set:

- **A new feature** adds the scenarios that describe it.
- **A change to existing behavior** edits the scenarios that describe it.
- **A fix for a bug a user can hit** adds or corrects a scenario that fails before
  the fix and passes after it.
- **A removal** deletes the scenarios for the removed behavior.
- **A refactor** that preserves behavior leaves the feature files as they are, and
  the passing suite is its evidence.

**The full suite passes before a change merges, and CI runs it once, on the commit
that merges.** A change can break a scenario in another feature, so `test:e2e` runs
every scenario on the head commit of a pull request that changes application code,
when that pull request is marked ready to merge
([§12.1](#121-continuous-integration-and-deploys)). That run is the evidence the change
works. Every earlier push runs the scenarios tagged `@smoke`, and the author runs the
scenarios the change touches while working. A deploy may run the same `@smoke` subset
against the deployed app; the full run before merge still applies. Where the trunk
deploys nothing to users, the full run moves to the promotion pull request into the
deploying branch, and each push into the trunk also runs the scenarios of the
features the change touches
([§12.1](#121-continuous-integration-and-deploys)).

**One scenario per distinct thing a user sees; variations go in a faster test.** A
behavior earns its own scenario when it is a distinct screen or flow, a distinct
sentence or state on a distinct screen, or something only the running interface can
show (a leave-page prompt, drag and drop, a dialog, the layout at phone width, a route
that bypasses the usual middleware). A case that differs from an existing scenario
only by input, role, cause, or boundary value is proven by a unit or integration test
instead, and that test asserts the sentence or state the user would see, never only
an error code. Ten refusals that end on one message need one scenario and ten faster
tests.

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
  once the response has landed. Waiting for network quiet (no requests for some
  interval) or for a fixed pause is banned, and lint fails it in step code. Why: one
  long-lived request keeps the network busy and the step times out, and when a read
  moves (into a route loader, say) the quiet arrives with nothing captured and the
  assertion passes on nothing.

**`@smoke` marks the scenarios that run on every push.** Tag the few scenarios that
prove each main journey works from start to finish: one per journey, on its
successful path. The tagged set finishes in two minutes on one runner. A scenario for
a validation message, a refusal, or an edge case does not carry the tag.

**A scenario spends its time on the behavior it names.** The suite stays fast enough
to run in full before every merge when each scenario pays only for what it tests.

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
  for an element to stop moving before it acts, so an entrance animation is paid for
  on every step. Content that is invisible until a script runs is a defect in its own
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

**Write steps in the domain's language, at the level of user intent.** A step
states what the user does and sees in the glossary's vocabulary:
`When the Operator places an order for 3 widgets`, never `When I click "#submit"`.
Selectors, URLs, and waits belong in the step definitions, so a UI redesign changes
the step definitions and leaves the feature file as written.

**Each distinct outcome a user can see gets a scenario, and the inputs behind one
outcome stay in unit tests.** A scenario proves the behavior is wired through the
interface, the transport edge, the service, and the database. One scenario shows
that an invalid email reaches the user as a field error, and the validator's unit
test covers each malformed shape that produces it. Use a `Scenario Outline` when the
variations are themselves visible to the user, such as a different message per
role.

**Run serially when scenarios share state.** Run scenarios one at a time when they
share global state, and tag every record a scenario creates with a recognizable
marker so a teardown step can sweep it from the reused E2E database.

Why: a feature file states what the app does in words a user and a reviewer can
check, and a passing scenario shows the app doing it with every layer wired
together. Making both part of done means the specification is updated in the same
change as the code it describes.

<!-- profile: 11.1 -->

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
- **Every commit leaves the automated gate green.** `check`, `lint`, `typecheck`,
  and `test` pass ([§2](#2-formatting-lint-and-types-automated)). A change is not
  ready to merge until its behavior is in a feature file and the full `test:e2e`
  suite passes on its head commit, or, where the trunk deploys nothing to users, on
  the promotion pull request that carries it ([§11.1](#111-end-to-end-coverage),
  [§12.1](#121-continuous-integration-and-deploys)).
- **A kept deviation blocks the merge when compliant code exists**, often a few lines
  away, unless the owner's recorded decision settles it. The reviewer applies
  [§5.3](#53-comments) to every suppression, exemption entry, and declared deviation in
  the change. Why: the compliant version costs least to write in the change that needs
  it.
- **Record cross-cutting decisions as ADRs** in the repository, so the reasoning is
  durable and these standards and the code stay consistent as the app grows.

<!-- profile: 12 -->

### 12.1 Continuous integration and deploys

CI checks a change before it merges; the deploy pipeline ships the branch that
deploys. Keep the two apart: a pull-request check never deploys and never reads a
secret, and a deploy runs only from the branch that deploys it.

**Each trigger runs a fixed lane.**

| Trigger                                   | Runs                                                                                                                                                         | Wall time | A failure blocks            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------- |
| a push to a pull request into the trunk | a secret scan of its commits, the four per-commit gate steps (`test` on a throwaway database), the production builds, and the `@smoke` scenarios when application code changed | 10 min    | the merge                   |
| a pull request marked ready to merge    | the full `test:e2e` on its head commit, when application code changed                                                                                        | 15 min    | the merge                   |
| the release pull request                  | both lanes above, with the full `test:e2e` always, plus a summary of what changed in the CI, deploy, and test configuration since the last release                           | 15 min    | the release                 |
| a promotion pull request, where the trunk deploys nothing to users¹ | the full `test:e2e` always, and the gates that need the whole suite's output, such as coverage thresholds and change-risk (CRAP) scores | 15 min    | the promotion               |
| a push to a deploying branch              | build, migrate, deploy, then a smoke check of the deployed app                                                                                               | 10 min    | the rest of that deploy     |
| a schedule on the trunk, nightly by default | the full `test:e2e`, report-only measurements such as coverage and slow suites, and a dry run of the deploy path that publishes nothing                                              | no limit  | the next release, while red |

¹ An opt-in variant for a trunk that deploys nothing to users: the full suite runs at
promotion, a pull request into the trunk needs no mark, and its push run also runs the
tests the change touches. See the rule below. Every other repository keeps the full
run once per merge.

- **One required check.** The pull-request workflow's required check comes from one
  job that passes only when every check its run needed passed, and branch protection
  requires that check alone. Adding, splitting, or sharding jobs then leaves the
  protection rules as they are. The lanes below depend on that protection: without it
  a pull request can merge on its push run alone, so the change that adopts the lanes
  also turns it on.
- **The push lane is one job.** GitHub bills each job rounded up to a whole minute,
  and every job repeats the runner start, checkout, and install: split push lanes
  billed 7 to 8 minutes for 2 to 3 minutes of checks, and the same lanes folded into
  one job billed 4. On a self-hosted pool each job also takes a runner slot and waits
  in the queue again, and on a CI service with a single runner every pipeline, the
  deploy included, is one job. The push lane's job runs each check as a named step
  that a failed earlier check does not stop, starts slow setup such as a browser
  install in the background while the fast checks run, and reports the required
  check itself, named by an expression from the first job, with no gate job after it.
  A run adds a job only for work that runs beside it, such as a shard of the full
  suite.
- **The full suite runs once per merge**, except where the trunk deploys nothing to
  users (the next rule). A pull request is marked ready to merge by entering the
  merge queue where the CI service has one, and by a label or a manual trigger where
  it does not. The mark starts the full `test:e2e` on the head commit.
  Only the full run, and a change to documentation alone, reports the required check.
  A push run of a code change reports the same last job under another name (such as
  `push-ok`), green when the push jobs passed, so the pull request waits for the
  required check without a failure on every push, and a red check always means
  something failed. Name the one job by an expression rather than splitting it in
  two: a required job that is skipped counts as passing. GitHub shows a skipped job
  under its raw `name:` expression, which is not the required check's name; this is
  undocumented, so check a push run's check names again after changing them. Mark a
  pull request when its review is done, no further commit is planned, and the push
  run has passed on its head commit: a mark added seconds after a push cancels a push
  run that has already held a runner, and the full run repeats the push run's checks.
  The full run may skip the checks that a passed push run ran on the same merge tree.
  An automated contributor never marks its own pull request: whoever reviews it marks
  it. Where the full suite runs faster on a developer machine than in CI, run it there
  before marking, so the CI run confirms a result instead of finding a failure. While
  the mark is on, every push runs the full suite, so remove the mark before pushing
  more. A pull request that changes documentation alone needs no mark.
- **Where the trunk deploys nothing to users, the full suite runs at promotion.** A
  repository whose trunk deploys nothing to users may run the full `test:e2e` on the
  promotion pull request into a deploying branch, instead of once per merge into the
  trunk. A deploying branch is one promoted from the trunk by pull request, such as
  `beta` or `prod`. A merge into a trunk that deploys nothing breaks no user, and the
  promotion run catches the break before it ships. A repository whose trunk deploys
  users' production keeps the full run once per merge. Under this variant:
  - **A pull request into the trunk needs no ready-to-merge mark.** Its push run
    reports the required check.
  - **The push run into the trunk tests what the change touches:** the unit and
    integration tests related to the changed files, chosen by the test runner's own
    related or changed mode through its import graph; the `@smoke` scenarios; and the
    scenarios of the features the change touches, through a mapping the repository
    keeps from source paths to feature files.
  - **An end-to-end change the mapping cannot place runs the `@smoke` scenarios.** A
    shared module, the app's shell, a dependency file, the schema, or a migration
    names no feature, so the push run runs `@smoke` alone, never the full suite. The
    trunk deploys nothing, and the promotion and nightly full runs catch what `@smoke`
    misses, so a push run into the trunk stays fast.
  - **A change to shared UI also runs the layout checks.** The app's shell, the UI
    primitives, the global stylesheet and theme, and the root and layout routes name
    no feature, yet every page renders through them. A change to any of them adds the
    suite's layout checks (phone width, each theme, the shell's own behavior) to
    `@smoke`, and the repository lists those paths beside its feature mapping. Why: a
    shell change broke the layout checks while every push stayed green, because no
    mapping placed them.
  - **The unit and integration tier falls back to the whole tier.** A changed file
    the import graph cannot scope, such as a dependency file, the schema, a migration,
    or a service the tests call, runs every test of that tier, which is cheap without
    coverage. A change to the pull-request CI's own configuration runs every lane, so
    it tests itself.
  - **Gates that need the whole suite's output run on the promotion pull request and
    the nightly run, never on the push run.** Coverage thresholds and change-risk
    (CRAP) scores are such gates.
  - **Promote on a cadence, and run the nightly full run whenever the trunk has new
    commits.** A red promotion then points at the few merges since the last green
    run. A self-hosted pool that bills no minutes removes the cost reason for a
    weekly run.
- **A label other than the mark starts nothing and cancels nothing.** GitHub cannot
  filter the `labeled` trigger by label name, so any label starts a run, and the pull
  request's cancel-in-progress concurrency group then cancels the run in flight. A run
  for any other label skips every job, by a condition on the first job that reads the
  label's name, and runs in a concurrency group of its own (keyed by its run id). It
  holds no runner, and the pull request keeps the checks of the run before.
- **Decide what runs inside the workflow, never with a trigger's path filter.** A
  required check whose workflow a path filter never starts waits forever. A first job
  compares the change with its base, and later jobs skip by condition, which counts as
  passing. A change to documentation alone (Markdown files, the docs folder, and the
  vendored standard's version stamp, so a standards sync takes this lane) skips the
  `@smoke` scenarios and `test:e2e`; any other change runs them. Where the app serves
  those files to its users, they are not documentation for this rule.
- **A change the app's suite cannot see skips it.** The first job outputs the areas
  the change touches, and each later job runs when its area is touched. A repository
  may list further areas in its CI notes, each with its paths and the reason the app
  suite cannot see a change to them:

  | The change touches only                                  | Runs                                                                                     | Skips                                    |
  | -------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
  | infrastructure as code (`infra/`, the deploy pipeline)    | the secret scan and that infrastructure's build or lint                                  | the app gate, builds, `@smoke`, `test:e2e` |
  | the pull-request CI's own configuration                   | the secret scan and a workflow lint on a push; every lane once, on the mark              | the app gate and `@smoke` on a push      |
  | a separately built service (its own folder and build)     | the secret scan, the service's own build and tests, and `@smoke` on a push; every lane on the mark | nothing on the mark                      |
  | test files alone                                          | the secret scan, format, lint, typecheck, and the tier the changed tests belong to       | production builds that tier does not need |

  A path no listed area claims is application code, and so is a dependency file (the
  lockfile, the package manifest, a Dockerfile, a migration, an environment example).
  A change spanning areas runs the union. A repository with no list keeps the two
  classes above. The scheduled full run and the release pull request ignore areas
  and run everything, so a wrong list shows within a week. A service change never
  narrows to the scenarios thought to call it: that hand-kept map goes stale silently.
  Where the trunk deploys nothing to users, its push run is `@smoke`, as for any
  change the mapping cannot place (the promotion rule above).
- **A push that changes nothing the app ships does not deploy.** The deploy trigger on
  a deploying branch excludes the same documentation files, plus the pull-request CI's
  own configuration, so a documentation change or a standards sync builds and deploys
  nothing. A path filter is right here, because no required check waits on a deploy
  trigger. A release tag always deploys. A push that also changes shipped code deploys
  as usual.
- **Report-only work never runs on a pull request.** A coverage report, or any other
  measurement that cannot fail the check, runs nightly.
- **Meet the time budget with parallel jobs, never by dropping a check.** Shard
  `test:e2e` across runners when one runner overruns, and cancel a pull request's run
  in progress when a new commit arrives. Build what the shards serve once and share it
  only when the build costs more than a job's own setup plus the artifact upload and
  download; otherwise each shard builds it while its browser installs.
- **Fill the dependency caches from the trunk.** Where the CI service scopes caches by
  branch, as GitHub does, a cache that a pull-request run saves serves only that pull
  request, and every pull request can restore the trunk's. A trunk workflow fills the
  caches whenever what their keys hash changes (the lockfile, the build files, the
  workflow), on the same runner labels and architecture as the pull-request jobs so
  the keys match. A pull request's first push then restores the caches instead of
  downloading every dependency and saving a copy no other pull request can read.
- **Size the scheduled full run to its cost.** Nightly is the default, and a scheduled
  run skips when the trunk has no new commit since the last one. Where a full run
  costs enough that a nightly one would rival the month's pull-request checks, run it
  weekly, and record the choice and the figures in the repository's CI notes. A
  repository that runs the full suite at promotion keeps the nightly run.
- **Know what a run costs.** Shards shorten the wait and bill the same total, plus
  each shard's own setup. Record the billed minutes of one push run and one full run in
  the repository's CI notes, and measure again when the suite has grown by half. A full
  run on every push multiplies that figure by every push; the lanes above run it once
  per merge, or once per promotion. Push a branch when its commits are ready to be
  checked, not after each commit: every push bills a run, and a run the next push
  cancels still bills the minutes it used.
  Batch related changes into one pull request, since every merge bills a push run
  and a full run: a note about a change (a handoff, an ADR amendment, a roadmap line)
  goes in the pull request it describes, never in a follow-up of its own.
- **Test thoroughly before the push, and keep CI light and independent.** The local
  gate is the thorough run, because a developer machine is usually faster and answers
  sooner. CI proves the change on a clean machine that no contributor, human or agent,
  can skip or vouch for, so a quick check that runs in both places is intended. The
  full suite runs in the lane this section gives it.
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

**Every deploy ends in a smoke check, and the deploy path runs nightly.** After the
deploy, request the app and one endpoint that reaches its backend, allow for warm-up,
and fail the run on anything but success. The nightly run makes the same builds and
packages a deploy makes and publishes nothing, so a broken deploy path shows within a
day of the change that broke it.

<!-- profile: 12.1 -->

---

## 13. Code-smell baseline

Beyond the rules above, review carries this fixed set of code smells (Martin
Fowler, _Refactoring_, ch. 3). It applies even to code that breaks no explicit
rule in this document. Two rules bind it:

- **A documented standard overrides.** Any rule in this file wins; where it
  endorses something the baseline would flag, suppress the smell.
- **Every smell is a judgement call** — a labelled heuristic ("possible Feature
  Envy"), never a hard violation — and you still skip anything tooling already
  enforces ([§2](#2-formatting-lint-and-types-automated)).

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

1. **Automated gate green?** `check`, `lint`, `typecheck`, and the tests pass.
   Don't hand-review anything these catch ([§2](#2-formatting-lint-and-types-automated)).
2. **Stack-first?** No hand-rolled substitute for a blessed primitive; each shared
   formatting library imported by its one wrapper only, and no hand edit to generated
   code ([§0](#0-first-principle-idiomatic-stack-first)).
3. **Boundary intact?** No server-only code or secret reachable from a client
   ([§6](#6-server--client-boundary)). Every new edge names its permission from the
   one matrix, no code compares a role's name, and a new page sits in the one
   signed-in shell with its navigation entry filtered by the matrix
   ([§8.1](#81-permissions-and-navigation)).
4. **Data and state rules?** No boolean columns, no timestamp-as-flag, a `CHECK` tying a
   timestamp to its status, an ordinal `position` for ordered collections,
   `NULLS NOT DISTINCT` on nullable unique constraints
   ([§7.1](#71-schema-and-data-modeling)). No state the change touches allows a
   combination or a move you can name as invalid; a stored move goes through its
   transition function and is guarded in the write ([§8.2](#82-state-machines)).
5. **Data-access shape?** One `{ context, query }` argument, total non-throwing
   readers, idempotent deletes, transactional aggregate writes, no business rules in
   the layer ([§7.2](#72-data-access-modules-repositories)).
6. **Locking?** A `version` compare-and-swap incremented in SQL; no timestamp lock
   token ([§7.3](#73-optimistic-locking)).
7. **Migrations generated?** The schema change was compiled to a migration through
   the named script; the generated SQL and its metadata are committed but not
   hand-edited; raw SQL only through a tracked custom migration
   ([§7.4](#74-migrations)).
8. **Round trips within budget?** A user action makes one level of server calls,
   independent awaits start together, no query runs in a loop, a list that grows
   with use is paged or capped, a new predicate has an index, one transaction covers the unit of work
   with no call to another system inside it, work the user does not wait on runs
   after the response with a failure handler, and a representative request's
   statement count is asserted in a test. No component fetches on mount what its route
   could load, and the guard's admitting answer is cached on the client. A pool change keeps one pool per process
   and the written connection budget
   ([§7.5](#75-round-trips-and-connections)).
9. **Errors?** Expected failures that end the request are app error codes, always
   4xx, with the status set in one place ([§9](#9-errors-and-middleware)). A `Result`
   appears only where the direct caller branches on the failure, and is never
   returned from a transport edge or a data-access module, nor used to abort a
   transaction ([§5.2](#52-return-values)).
10. **Validation home?** A lenient pure validator shared with the form; cleaning and
    normalization owned by the service; owner from context, not payload
    ([§8](#8-domain--service-layer-and-validation)).
11. **Module order, signatures, returns & comments?** Exports first, then helpers
    stepping down; the named-argument form for any multi-argument function you
    write, deferring to framework-owned signatures; a named object for a multi-value
    return, never a tuple; no comment the code already says, and no comment excusing
    code the change could fix; no `TODO` or `FIXME`; every suppression, exemption entry,
    and kept deviation the change adds is shown to be unavoidable or links the owner's
    decision ([§5](#5-module-organization), [§5.3](#53-comments)). An instruction file
    the change edits restates no code and no rule kept elsewhere, and holds no rule a
    check could enforce ([§5.4](#54-agent-instructions)).
12. **Tests at the right seam?** Behavior through the exported API against an
    isolated test database, not internals, and every new test fails with the
    behavior it names broken: none asserts its own mock, computes its expectation
    with the code under test, or repeats another test. A tier the run skipped says so
    in its summary. Every test gives the same result on a machine five times slower
    and run thirty times: none reads the real clock or races it. The suite passes in shuffled order: no test reads state that
    another test wrote, and no test changes what a `beforeAll` shares. Nothing in the
    change imports a clock, a random source, or a transport that `context` should
    supply, and the test setup pins every outbound transport to its capture
    ([§8](#8-domain--service-layer-and-validation),
    [§11](#11-testing)).
13. **Behavior covered end to end?** Every user-observable behavior the diff adds,
    changes, or fixes appears in a `.feature` scenario written in domain language.
    Removed behavior has had its scenarios deleted, no scenario is skipped, only
    unbuilt behavior carries `@pending`, and the full `test:e2e` suite passes
    on the head commit. `Given` steps seed state through the app's services, and
    `@smoke` sits only on main-journey scenarios. No new scenario repeats an
    existing one or a faster test, a variation by input, role, or cause sits in a
    unit or integration test that asserts the sentence shown, and every `Then` would
    fail with the feature removed. No step waits for network quiet or a fixed pause
    ([§11.1](#111-end-to-end-coverage)).
14. **Design system kept?** A UI change reads semantic tokens only, updates
    `DESIGN.md` and the `/design-system` page with any token or component it adds,
    honors reduced motion, and was checked at 1440px and 390px in light and dark. The
    `/design-system` page answers not-found without its flag, and a test proves it. A
    new visual system or redesign was accepted by the owner after choosing from two or
    three proposed directions, each from a different entry of the visual directions
    menu ([§10.1](#101-visual-design)). The page passes the accessibility check in each
    theme, a new token pairing is in the contrast test, any new exemption carries its
    reason, and the pull request says the page was walked with the keyboard
    ([§10.2](#102-accessibility)).
15. **CI and secrets?** No secret reaches the CI that runs pull-request checks, no
    report-only work runs on a pull request, no path filter starts a required check,
    the full `test:e2e` runs once per merge (or once per promotion, where the trunk
    deploys nothing to users) behind the one check that branch protection requires,
    and every action and runner image is pinned. The push lane is one job, another
    label runs nothing, and the trunk fills the caches. Where the push run selects
    scenarios, a shared-UI change runs the layout checks. A new deploy secret sits in a
    store with a branch check and is read only by the branch that deploys
    ([§12.1](#121-continuous-integration-and-deploys)).
<!-- profile: 14 -->
16. **Smell pass** — walk [§13](#13-code-smell-baseline) and flag findings as
    judgement calls, not hard violations.
