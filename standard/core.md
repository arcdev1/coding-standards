# Coding standards

This is the Arcnovus coding standard. The **core** holds the rules for every stack. A
**stack profile** holds the details for one stack. A project's copy is generated from
the core plus its profiles, so the copy you are reading is the whole standard for this
project. Every rule states its reason beside it.

Where a section has stack rules, they follow the core rule under the same section
number. A section number therefore means the same thing in every project.

_Edit this file in place. Record why a rule changed in an ADR, not here._

## Contents

<!-- contents -->

## How this standard relates to a project's own docs

A project keeps two sets of documents beside this file. [note] Both describe the current state:

- **`docs/conventions/`** shows the same rules as worked examples in that app's own
  domain. [note] Each example links its decision record.
- **`docs/adr/`** holds architecture decision records (ADRs): short records of what was
  decided and why. [note]

Put a new rule where it applies: [judgment]

- **A rule only this project needs** goes in its **local profile**. [judgment] The sync assembles
  that profile into this file.
- **A rule every project needs** goes upstream, as a change to the canonical standard. [judgment]

In both places, a check holds the rule, or the rule is a judgment that no tool can make
([§5.4](#54-agent-instructions)). [waiting]

Conventions and code comments describe the current state. [waiting; judgment] Edit them in place, and never
write "used to" or "previously". Git and the ADRs hold the history.

**Move a superseded ADR out of the folders a search covers by default. Do not delete
it.** [check: superseded-adr; waiting] Do not rewrite an accepted ADR's decision in place. When a later ADR supersedes
it:

1. Give the old one a machine-readable `status:` (`superseded by ADR NNNN`) and a link
   to the new one.
2. Cut its body to the decision and the reasons that still apply.
3. Move it to a folder outside the default search path, such as `docs/adr/superseded/`.

Why: a search ranks a superseded record as high as its replacement, so an agent reads
old guidance as current.

## The stack these standards assume

This copy is assembled for the stack below. The core rules apply to any stack. The stack
rules under each section apply only to this one.

<!-- profile: stack -->

**Reference files.** Some details are too long for this file: a database, a data-access
library, CI, the test harness, the menu of visual directions. They are in separate files
beside it. Open one when your change touches its subject:

<!-- references -->

**Checks.** When the stack's profile names any shipped checks, they are vendored in
`standards/`.

## How to use this document

- **Writing code:** before you start, read
  [§0](#0-first-principle-idiomatic-stack-first) and the sections for your change:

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
  | an agent instruction file, or a rule anywhere           | §5.4                           |
  | anything                                                | §0, §2, §12, §14               |

- **Reviewing code:** check the diff against the [review
  checklist](#14-review-checklist) and the [code-smell
  baseline](#13-code-smell-baseline), as well as the rules for each layer.

A label in each rule says what holds it:

| Label | What it means |
| --- | --- |
| `[check: <names>]` | A check fails on a violation. Do not review it again. |
| `[waiting]` | A tool could decide it, and none here does yet. Review it by hand. |
| `[judgment]` | Only a reader can tell what the code or the text means. Name the line that breaks it. |
| `[judgment: design]` | Another solution may be better. Name it. |
| `[judgment: people]` | A person looks, tries or decides. The pull request says who, and the outcome. |
| `[judgment: outside]` | The evidence is outside the repository. The pull request shows it. |
| `[note]` | It explains, and asks for nothing. |

In a label with two parts, the check holds what it can see, and the rest waits or is a
judgment. A list or a table shares the label of the rule above it, unless its lines have
their own. A name is a rule, listed as `standards/<name>` in `standards/<check>/check.json`,
or a whole check. A name that no `check.json` there has holds nothing here. `standards:check`
is the script itself. `loosening` fails nothing: it lists, and the approval job decides.

---

## 0. First principle: idiomatic stack first

Before you write any cross-cutting capability, use the primitive (the ready-made
building block) that your framework or your language's established ecosystem already
provides. [check: second-library; judgment: design] This covers data fetching, caching, server state, forms, validation, routing,
auth, HTTP calls, serialization, dates, and command-line parsing. Writing your own
version of a framework primitive is a defect, not a matter of taste.

- If the right library is not installed, propose adding it. Do not write a substitute.
- If you need a mechanism of your own, first state why the idiomatic one does not fit.
  Then build it.

Why: with one standard way per concern, every part of the app reads the same, and a fix
in the primitive reaches every caller.

- **Use a well-known library behind one wrapper, never a hand-written calculation.** [check: date-import, display-format; waiting]
  This covers formatting and arithmetic the whole app shares: dates and times, counts,
  byte sizes, money.
  - Use a well-known, maintained library or the platform's own formatter.
  - Exactly one wrapper module, which the app owns, imports each such library. Every
    other module calls the wrapper.
  - No other module uses the platform's display formatting: locale-string methods, the
    built-in date and number formatters, and fixed-point rounding for display.
  - Why: the wrapper sets the locale and the time zone once, so a server render and a
    client render print the same text. Replacing the library changes one file.
- **Never edit generated code by hand.** [check: route-tree-current; waiting] A file that a generator writes changes only
  when the generator runs again. Examples are the UI primitives a component generator
  adds, a route tree, and an API client. To change how a generated component looks or
  behaves, wrap it or compose it in a module of your own, outside the generator's
  folder. Why: the next generator run overwrites a hand edit without warning.

<!-- profile: 0 -->

---

## 1. Language and imports

- **Always use the strictest type checking the language offers.** [check: typescript-flags, floating-promise, misused-promise] The configuration is
  in [§2](#2-formatting-lint-and-types-automated). If code needs a strictness setting
  switched off, suspect the design, not the configuration.
- **Import through a stable path from the project root**, not a deep relative chain
  (`../../..`). [check: import-alias, parent-chain, slice-import; waiting] Use relative imports only for siblings inside the same slice.
- **Name your exports.** [check: named-export; waiting] The import name then stays the same everywhere, and a text
  search finds it.

<!-- profile: 1 -->

---

## 2. Formatting, lint, and types (automated)

Tools enforce these rules. [note] Run the command.

**The gate.** [check: gate-script, gate-arguments, source-file, ci-gate-step; waiting] Every project sets up the same five steps under the same names, so people,
agents, and CI call them the same way on every stack. The first four must pass on every
commit. `test:e2e` must pass before a change merges, or at promotion where
[§12.1](#121-continuous-integration-and-deploys) allows it. That section gives its lane.

| Step        | Runs                                  |
| ----------- | ------------------------------------- |
| `check`     | the formatter, in check mode          |
| `lint`      | the linter                            |
| `typecheck` | the type checker or compiler          |
| `test`      | the unit/integration suite            |
| `test:e2e`  | the end-to-end suite                  |

**`standards:check` passes on every commit too, on a developer's machine and in CI.** [check: ci-gate-step; waiting] It
proves that the vendored files are unedited and that each shipped check is in force, and
it runs the checks that need no test or linter.

**Delete what nothing uses:** a file, an export, a type, or a package. [check: unused-file, unused-export, unused-dependency]
Where its own file still uses an export, delete only the word `export`. What a framework
or a tool finds by its name is used, and the project's settings name it where the check
does not know that tool. Why: every reader has to understand it and every change has to
keep it working, for nobody.

The stack rules below name the tool behind each step. [check: gate-script] If the toolchain combines a step
with another, the step keeps its name and runs the combined command.

<!-- profile: 2 -->

---

## 3. Naming

- **Follow the language's naming conventions** for files, modules, types, and functions. [check: file-name, naming; waiting]
  The stack rules below state them.
- **The service has no layer tag: the slice name alone is the service.** [check: file-name; waiting] Every other
  layer has a suffix ([§4](#4-project-structure)). The module without one is therefore
  the slice's only entry point ([§8](#8-domain--service-layer-and-validation)). Do not
  add a `service` tag before or after the name.

<!-- profile: 3 -->

---

## 4. Project structure

**Use one folder per slice, and show the layer in the name.** [waiting; judgment: design] A slice is one bounded
concern:

- an aggregate (`order`, `invoice`)
- a feature or process (`export`, `ingestion`)
- a value concept (`money`)

Everything about a slice is in its folder, package, or module. [judgment] Name it for its entity,
in the singular, with the word the project's glossary already uses. A slice that names a
process, not an entity, does not have to be singular. Inside a slice, each layer has a
fixed name, so a reader knows what a file is before opening it. The stack rules below
give the layer names.

- **Put a pure rule with one consumer in that consumer's file.** [judgment: design] Its unit test keeps its
  own file and imports the host module. Split the rule into its own module only when
  keeping it there would cost a fast pure test or remove a deliberate boundary.
- **Name a test after its module and put it beside the module.** [waiting] Where the toolchain
  expects a separate test tree, mirror the module's path instead.
- **Put cross-cutting code that no slice owns in its fixed home.** [check: general-folder; waiting; judgment: design] The stack rules below
  list the homes. As soon as one slice owns such a module, move it out of the shared
  home.

**Slices depend downward, toward shared modules, and never on each other in a loop.** [check: import-loop, indirect-loop, slice-loop, computed-import] A
loop is a chain of imports that leads back to the slice it started from, directly or
through other slices. Every import counts, including one that brings in only a type, one
that runs late, and one that re-exports a name. Why: slices in a loop can only be
understood, tested, and moved together, and each new import makes the group larger.

- **Imports also point down between the layers.** [check: shared-home-import, repo-layer-import, slice-logic-import; waiting]
  - A shared home imports no slice.
  - A data-access module imports no transport edge, component, hook or route.
  - A slice's logic imports no component, hook or route.
- **To remove a loop, move what both slices need into a module below them.** [judgment: design] Where that
  does not fit, pass it in as an argument.
- **A module that wires slices together may import the slices it wires.** [check: shared-home-import, import-loop, slice-loop] This is the
  composition root, here the auth singleton. The slices it wires never import it back.
  The project's settings name each one.
- **A slice enters another slice through its service, never through its data access.** [check: slice-repo-import, renamed-service-repo-import; judgment: design]
  A type may come from there.
  - A slice with only a data-access module has no service to call, so the logic of the
    others calls that module. A service that only passed the calls on would hide nothing
    ([§5](#5-module-organization)). From the day the slice has a service, they call that.
  - An import of any other file of another slice is a judgment. Look at what the caller
    has to know to use it, and name the function of the service that should do it instead.

<!-- profile: 4 -->

---

## 5. Module organization

**Order a module from the top down.** [waiting] Put the **exported entry points first, highest
level first**. Put each helper **directly beneath the function that first calls it**. A
reader then meets what the module does before how it does it.

- **Scope.** [note] This applies to modules that carry logic: the service, data-access, and
  library layers. UI component files keep their framework's component-first order, which
  already runs from the top down. Test files are exempt.

**A module hides more than its callers have to know to use it.** [judgment: design] Review looks at each module,
exported function, and interface that the diff adds:

- **What does it hide?** [judgment: design] Imagine it deleted. When its work comes back in several callers, it
  earns its place. When nothing comes back, delete it. The reviewer writes in one line what
  each new module hides from its callers.
- **Does it only pass its arguments on?** [judgment: design] Then its name has to tell the caller something that
  the call inside does not: `formatCount` hides a library and its settings. The layers that
  this standard asks for are thin on purpose. The reviewer names what the name adds, or
  the call to write in its place.
- **Does its interface have two real implementations?** [judgment: design] With one, it is a guess about the
  future: call the code directly. A test's fake is the second only when the test needs it,
  because the real one is slow, random, or outside the process, such as a clock or a mail
  server. The reviewer names both, or the test that cannot run without the fake.
- **Does a caller need all that it offers?** [judgment: design] Look at an entry point with many functions. The
  reviewer names the ones that no other slice, route or script calls, and the ones that
  every caller calls together. The first go inside, and the second become one.

**Write a piece of code once.** [check: copied-code; judgment: design] Move what two places need into one
function, in a place that both may import ([§4](#4-project-structure)). Why: a fault that is
fixed in one copy stays in the other.

- The check finds a copy of 100 tokens or more, about ten lines. Tests, generated files, the
  schema and the design system may repeat. [note]
- It does not see a copy with other names, or a rule that is written again in other words.
  Look for both. [judgment: design]
- Two pieces that only look alike today, and change for different reasons, stay apart. The
  owner accepts that where the check finds them ([§5.3](#53-comments)). [judgment: design]

<!-- profile: 5 -->

### 5.1 Function signatures

**In the code you write, prefer one named-argument form over positional parameters.** [check: positional-parameters, positional-parameters-inside; waiting]
Use the language's own form: an options object, keyword-only parameters, or named
arguments. This applies to every function you write, on the server and in the client. A
named argument is clear at the call site without counting. A new field does not reorder
every caller.

- **A single, obvious argument stays positional.** [check: positional-parameters; judgment] `cleanOrder(input)` documents itself.
  Use the named form at the second parameter, or at the first when a boolean or another
  field is coming. An exported function takes at most two positional parameters, and never
  a boolean beside another.
- **A signature the framework owns follows the framework, never this rule.** [note] Where a
  framework passes your function its arguments, use the shape it passes. Examples are a
  request handler, a component, a hook, a route loader, a middleware, and an event
  callback.

Why: a reader learns one call convention, and framework code still looks idiomatic.

<!-- profile: 5.1 -->

### 5.2 Return values

**Return a named object when a function has more than one thing to report.** [check: tuple-return; waiting] The caller
reads each field by name, and a new field breaks no existing caller. Never return a
tuple or positional array from a function you write. Return a single obvious value bare:
a finder returns its collection, a predicate returns its boolean.

**Return a `Result` when failure is an ordinary branch that the direct caller handles.** [judgment]
A function's signature does not show that it throws. A `Result` puts each failure in the
return type. The caller narrows on the failure's `code`, so the data a failure carries
is typed where it is handled. Use a `Result` for:

- **A function that classifies input** into one of several expected outcomes. [judgment] Examples
  are a parse, a match, or a lookup where "no match" or "ambiguous" is a normal answer.
- **Batch work** with an outcome per item, so a rejected item is recorded and the batch
  continues. [judgment]
- **A service call the caller recovers from** by falling back, by retrying with other
  input, or by recording the failure and moving on. [judgment]

The project defines one `Result` shape: `ok` with a value, or a failure with a `code`. [check: second-result]
Each function declares its own union of failures, with the data the caller needs to act
on. The stack rules below give the shape.

**Everywhere else, throw.** [judgment] A `Result` stops at the direct caller:

- **A failure that ends the request throws the app error**
  ([§9](#9-errors-and-middleware)). [waiting] If the caller could only throw on a failed `Result`,
  throw at the source.
- **A transport edge never returns a `Result`.** [waiting] A server function, RPC, or HTTP handler
  that receives a failed `Result` throws the app error for it. The client's cache, the
  router's error boundary, and the error mapping then all see a failure.
- **Throw to abort a transaction.** [check: transaction-result] A transaction rolls back only when its callback
  throws. If work inside it returns a failed `Result`, whatever it already wrote is
  committed. Throw inside the transaction, and build the `Result` outside it when the
  caller needs one.
- **A data-access function never returns a `Result`**
  ([§7.2](#72-data-access-modules-repositories)). [check: repo-result; waiting] The service classifies what a finder
  returned.
- **Unexpected failures still throw.** [check: unused-caught-error, catch-all-result] Let a dropped connection or a bug propagate as a
  throw. Never wrap arbitrary code in a catch-all that turns every error into a
  `Result`.

<!-- profile: 5.2 -->

### 5.3 Comments

**Write a comment only for what the code cannot say.** [judgment] That is a fact from outside the
code (a library default, a platform limit), the reason an obvious alternative fails, or
a constraint the types do not show. Comments describe the current state
([above](#how-this-standard-relates-to-a-projects-own-docs)).

- **Never write a comment that a reader could work out from the code. Delete one you
  find.** [judgment] Why: it doubles the reading, nothing checks it, and it goes out of date with
  the next change to the code it repeats.
- **A comment that justifies breaking a rule, or excuses bad code, means the code needs
  fixing.** [judgment] Fix the code. Look for a solution that complies before you write such a
  comment. Why: a compliant solution needs no comment, and the excuse leaves a known
  defect in place.
- **A suppression or an exemption is the same kind of excuse.** [check: loosening; judgment] It is a defect until the
  pull request shows that compliant code is not possible, or that the check is wrong, and
  says what was tried. This applies to each one a change adds or edits:
  - a lint disable
  - a type suppression (`@ts-expect-error`, `@ts-ignore`, a cast that silences the
    checker)
  - a comment that hides code from another tool, such as the formatter, the coverage or
    the secret scan
  - an entry in an allowlist, an ignore list or an exemption file
  - a hook that is there for the tests ([§11](#11-testing))
  - a "deviations kept" line
- **Only the project owner accepts an exception, for every check and every rule.** [check: loosening; judgment: people]
  The author gives the reason and says what was tried. The reviewer checks that the reason
  is true, and accepts nothing. The approval job asks for the owner's yes
  ([§12](#12-local-gate)). Record a decision about an exception that no tool lists in an
  ADR or the local profile, and link it from the pull request. Why: the author who declares
  a deviation is the one asking for it.
- **An approval stands.** [check: loosening; judgment] The owner is not asked twice about the same rule, the same code
  and the same reason. The approval ends when the code changes in meaning or the reason
  changes. When the rule finds nothing there any more, delete the comment or the entry.
- **The reason in a comment, or in an entry of `standards-baseline.json`, starts with its
  kind.** [check: loosening; judgment] The reviewer checks the kind too. Why: the count of each kind shows which
  check is wrong too often.
  - `false alarm:` the code follows the rule, and the check is wrong.
  - `accepted:` the code breaks the rule, and the owner takes that.
- **Never merge a `TODO` or `FIXME`.** [check: no-todo; waiting] Open an issue for the work and delete the
  comment. Why: an issue is assigned and closed, and nothing tracks a comment.
- **An entry that excuses code from a rule is an exemption. An entry that records a fact
  is not.** [judgment] A list that classifies each table, or a list of the functions that use a
  given guard, records facts. An entry for a false alarm says why the check is wrong. The
  code needs no rewrite, since it already complies.
- **The change that first adopts a check may fill its exemption file with what the first
  run finds.** [check: standards:check; waiting] Every entry added after that change must meet the rules above. Why: the
  check can start guarding new code before the old findings are fixed.
- **`standards-baseline.json` is the exemption file of the shipped checks.** [check: standards:check] Its seeded
  entries only shrink, and each `exempt` entry gives its reason.
- **A suppression or an exemption entry with no reason fails the gate**, wherever the
  stack's linter, or the test that reads the exemption file, can check it. [check: suppression-reason, standards:check] Why: the
  owner can judge a stated reason, and a missing one is easy to overlook.
- **A module doc comment is optional.** [judgment] Write one only where the module's name, place,
  and exports leave its purpose unclear. First consider a rename or a restructure. Why:
  a module that needs a paragraph to explain it often has the wrong name or does two
  things ([§13](#13-code-smell-baseline)).

### 5.4 Agent instructions

**An instruction file holds only what the code, the types, and the gate cannot say.** [judgment]
This covers `AGENTS.md`, `CLAUDE.md`, editor rules, and skills kept in the repo. Why: an
agent reads the root file on every task, and a sentence that repeats the code goes out
of date when the code changes.

- **Delete a line that restates code.** [judgment] An agent can read a file list, a type's fields,
  or a script's flags from the source. Name the file to open when it is hard to find.
- **Every rule is a check, a judgment, or deleted.** [waiting] This holds for each rule of this
  standard and for each rule of the project's own, wherever it is written.
  1. **A check,** when a tool can decide the rule reliably. [judgment] "Reliably" means that the
     check is seldom wrong on ordinary code. "It rarely happens" and "it is too much
     work" are no reasons to leave the check out. When review finds a defect that a tool
     can find, add the check then, also for a rule that waits. Do not wait for a second
     finding.
  2. **A judgment,** only when no tool can decide the rule reliably. [judgment] The rule says what
     the reviewer looks at and what evidence they give, and the pull request says why no
     tool can decide it. State the rule briefly, with the reason for it, so that a reader
     can apply it to a case it does not name.
  3. **Deleted,** with the owner's yes, when a tool could decide the rule and it is not
     worth a check. [judgment: people] The pull request links the owner's decision.

  When a tool can decide a part of the rule, that part gets a check. The rest stays a
  judgment. Why: a check reads every change, and a sentence works only when somebody
  remembers it.
- **A false alarm is a fault of the check.** [judgment: people] It becomes an example in that check's tests,
  without names from an app. A rule with two false alarms is fixed, narrowed, or made a
  judgment before the next release adds a check.
- **A new rule complies from its first day.** [waiting] An existing rule without a check waits,
  and no rule joins those that wait. In this standard the label `[waiting]` marks each
  one, and a project keeps no list of its own. A change that moves a waiting rule, or
  rewords it with the same meaning, leaves it waiting. A change to what it asks makes it
  a new rule.
- **Choose the tool by where the evidence of a violation is:** [judgment: design]

  | The evidence is in | Use |
  | --- | --- |
  | a value or a state that should not exist | a type or a database constraint |
  | one code file | a lint rule |
  | several files, or the configuration | `standards:check`; for a project's own rule, a test that reads the files |
  | how the app behaves | a test or a browser scenario |
  | the migrated database | a test on its catalog |
  | the change compared with the base branch | `standards:check` on the pull request; for a project's own rule, a script that the gate runs there |
  | the settings of the Git host | a rule on the host, and a check that it is on |
  | what an agent did, which the code does not show | a hook in the agent's own tooling |
  | someone's opinion | a judgment, with its evidence |

  When several fit, take what the language, the framework or a tool already has. After
  that, take the one that finds the violation earliest. The check always runs on the pull
  request too, because a local step can be skipped.
- **Show that the check fails on a violation.** [waiting] When the rule stands in an instruction
  file, delete there the prose that the check now holds, in the same pull request, and
  keep the reason in the check's failure message. The part that stays a judgment keeps
  its prose.
- **State each rule in one place.** [judgment] An instruction file links to this standard, a
  convention, or an ADR, and never copies from it.
- **`AGENTS.md` and `CLAUDE.md` load at most 5,000 characters at the start of a
  session.** [check: agent-file-size; judgment] The two root files count together, with a `CLAUDE.local.md` that is in git,
  with the rules in `.claude/rules/` that have no `paths`, and with every file that these
  import. Those of another folder have the same limit on their own. The folder of a
  skill, `skills/<name>/`, has no limit. A rule with `paths` has none either, because it
  loads only for the files it names.
  - The root file holds what every task needs, and a table that says which page to read
    for which work. Details go on those pages, which an agent reads only when it needs
    them.
  - Finished work adds to those pages or to the developer guide, never to this file. Why:
    every session pays for this file, and it would grow with each ticket.
- **Existing files change when they are edited.** [judgment] A change that edits an instruction
  applies these rules to that instruction. A rule in it that waits is new only when the
  change alters what it asks.

---

## 6. Server / client boundary

**Server-only code and secrets never reach a client.** [check: client-canary, server-only-marker; judgment] A module that holds credentials,
secrets, or a database connection is server-only:

- It never shares a file with code a client imports.
- It fails loudly if it is ever loaded on the client. A misplaced import then breaks the
  build instead of shipping a secret.

A component with no client of its own (an internal service, a CLI) has no such boundary. [judgment]

<!-- profile: 6 -->

---

## 7. Data layer

### 7.1 Schema and data modeling

Design the schema so that it cannot store an invalid state. [judgment: design] [§8.2](#82-state-machines)
applies the same rule to state in code, and to the moves between states.

- **No boolean columns.** [check: schema-boolean; judgment: design] A boolean cannot gain a third state, and it usually reduces
  richer information to yes or no. Use one of these instead:
  - an **enum / status** for a closed set of states: whether something happened, or what
    state it is in (deleted, verified, published). Make the state explicit. Do not infer
    it. Split enums so that no table can hold a value that is meaningless for it.
  - an **ordinal `position`** for "which is primary / what order" (below).
  - a **nullable foreign key** for "the chosen one" among children.
- **Do not use a nullable timestamp in place of a boolean.** [check: schema-event-time, schema-state-values; judgment] `deleted_at IS NULL` hides
  a flag in a time column, and it mixes "has not happened" with "time unknown". A
  timestamp records _when_. An enum records _whether_. When both matter, use two columns
  and a `CHECK` constraint that stops them contradicting each other. The timestamp is
  null unless the status is one the event leads to (`CHECK (deleted_at IS NULL OR status
  = 'deleted')`). A null timestamp in that status still means "time unknown".
  - A nullable timestamp named for an event (`deleted_at`, `archived_at`, `revoked_at`,
    `published_at`) sits beside a column that holds a closed set of values, and a `CHECK`
    names both.
  - A text column named `status`, `state`, `kind`, `role`, `phase` or `stage` has an enum
    type or a `CHECK` that lists its values.
- **An ordered collection that a parent owns uses an ordinal `position`.** [check: schema-position; judgment: design] This is a
  non-null `smallint` plus a unique constraint on `(parent_id, position)`.
  - The lowest position is the primary one. Add no `is_primary` flag.
  - The same column gives the display order.
  - Assign `position` from array order at write time. The parent's data-access module
    does this.
- **Uniqueness that spans nullable columns must be `NULLS NOT DISTINCT`** (Postgres
  15+). [check: schema-nulls-distinct] By default, two rows that share a `null` are both accepted.

<!-- profile: 7.1 -->

### 7.2 Data-access modules (repositories)

Data access is in server-only data-access modules: plain functions over the ORM or
driver, with no business rules. [check: query-outside-repo; judgment]

- **Write one module per aggregate.** [check: query-outside-repo, query-other-handle; judgment: design] It exports plain functions that own the SQL.
  Callers (server functions, route loaders, handlers) never write queries by hand.
- **Take one argument holding `context` and `query`, and no positional parameters.** [check: repo-one-argument, repo-argument-names]
  Every exported function takes a single argument with up to two parts:
  - **`context`** carries cross-cutting concerns. [check: optional-scope; waiting]
    - Its only optional field is the transaction. The transaction is enlist-or-open: the
      function uses the caller's transaction, or opens one. Several calls can then run
      as one atomic unit.
    - When the module limits rows by owner (below), the owner scope is a required field
      of a required `context`. A module with no such scope may leave `context` itself
      optional.
    - The clock and the outside transports that a service takes from its `context`
      ([§8](#8-domain--service-layer-and-validation)) never reach a data-access module.
      A query that compares with the time takes `now` in `query`. Otherwise a stored
      timestamp comes from the database's own default.
  - **`query`** holds the call's own parameters: the lookup criteria (`{ email }`) or
    the write payload (`{ id, expectedVersion, input }`). [waiting]
- **Make owner scope a required, closed value on `context`, so that a missing scope
  fails closed.** [check: repo-permission, optional-scope, missing-scope] This applies when rows belong to owners and a caller may see only its
  own.
  - Type the scope as a closed union with no unset state: `{ kind: 'owner'; ownerId } |
    { kind: 'all' }`. The `all` case is only for a caller the service has cleared to
    cross owners.
  - Leaving out the scope fails the type check. The `WHERE` clause is exhaustive over
    the union, so a value that defeats the types matches no rows.
  - Every read and write that could cross owners applies the scope, finders included. A
    new query then cannot leak across owners because someone forgot a filter.
  - The service decides the scope from the caller's permission. The module applies the
    clause and never sees a role.
  - Create takes its owner from `context` the same way
    ([§8](#8-domain--service-layer-and-validation)).
- **Put no business rules here.** [check: repo-permission, repo-error-code; judgment] An invariant that cannot be a database constraint
  belongs in the service layer ([§8](#8-domain--service-layer-and-validation)).
- **A read never throws. Only a writer throws.** [check: repo-read-throws, repo-find-first, repo-delete-throws, repo-error-code; waiting]
  - A finder returns a collection: no match is an empty collection, not an error.
  - A lookup by id also returns a collection. A duplicate that should be impossible is
    then visible, where "take the first" would hide it.
  - Deletes are idempotent: deleting an absent row does nothing.
  - A writer throws only for a structural reason, as an app error code
    ([§9](#9-errors-and-middleware)). The reasons are:
    - an optimistic-lock conflict
    - not-found, when the caller named a specific row to change
    - a duplicate value that a unique index refuses. The writer turns the database's error
      into a `CONFLICT` whose message says which value is taken, and keeps the database's
      error as the cause. A service that needs other wording catches the `CONFLICT` and
      throws its own. Why: only this layer then knows the database's error codes and
      constraint names.
- **Write an aggregate in one transaction.** [check: writes-apart] On update, **replace the child collections
  it owns completely**: delete the rows and insert them again with new ordinals. Do not
  reconcile them in place. Child rows have no identity worth keeping, and inserting them
  again avoids reordering in place under the unique `position`.

<!-- profile: 7.2 -->

### 7.3 Optimistic locking

Guard full-record updates with a compare-and-swap on a lock column. [check: schema-version; waiting] The column is a
non-null `integer` named `version`, default `0`.

- **The update is a compare-and-swap.** [check: version-in-where] The caller passes the `version` it last read.
  One statement checks it and increments it:

  ```sql
  UPDATE "order"
  SET <fields>, version = version + 1
  WHERE id = $1 AND version = $2
  RETURNING id
  ```

  If no row comes back, another writer changed the row first, or the row is gone. The
  error is `CONFLICT` (409) or `NOT_FOUND`.

- **Increment in SQL, never in app code.** [check: version-increment, version-from-code; waiting] With a read-modify-write (`version: justRead +
  1`), two writers can again overwrite each other.
- **Never use `updated_at`, or any timestamp, as the lock token.** [check: timestamp-lock, timestamp-lock-type] Postgres stores
  microseconds, and a client date type may hold less (JavaScript's `Date` holds
  milliseconds). The comparison then matches zero rows, and every update conflicts.

<!-- profile: 7.3 -->

### 7.4 Migrations

**Generate migrations from the schema. Never write them by hand.** [check: migrations, schema-hand-edited] Change the schema
definition, then let the migration tool compare it and emit the SQL. Commit the
generated migration and its metadata, but treat them as build output and do not edit
them by hand. Why: the tool compares the schema with a snapshot. Editing the emitted
SQL, or adding a loose migration file, puts that snapshot out of step, so the next
generation produces a corrupt or duplicated diff.

**Write SQL by hand only when the schema DSL cannot express the change.** [check: migration-journal; judgment: design] Examples are a
data backfill, an index built `CONCURRENTLY`, and a constraint or trigger the DSL has no
builder for. Even then:

- Generate an empty, tracked migration with the tool, and write the SQL into that file.
  The tool's journal then stays in order, and the migration replays everywhere.
- Never run a raw statement straight against a database, outside a generated migration.
  It leaves every other environment behind and cannot be replayed.

**No script pushes the schema to a database.** [check: migration-push] The migrations build a test database too.
Why: a push skips the migrations, so no test would run them.

**Run the migration tool only through a named script. Never call it directly.** [waiting] Every
schema operation has a script (`db:generate`, `db:migrate`, …). Why: flags, env loading,
and ordering then change in one place for people, agents, and CI.

<!-- profile: 7.4 -->

### 7.5 Round trips and connections

A user waits mostly for round trips made one after another, not for server CPU. [note] These
rules keep a user action to few calls over connections that are already open. The
details are in the [reference files](#the-stack-these-standards-assume).

- **A user action makes one level of server calls, and tests enforce the budget.** [check: statement-counts; waiting]
  - A navigation or a press starts every server call it needs at once.
  - If a call needs another's output, merge the two into one server call.
  - A write returns what the screen shows after it, so no second read follows.
  - On the server, the number of statements a request issues is a constant. It does not
    grow with the rows the request touches.
  - Each repository names its representative requests: the main read and the main write
    of each feature. An integration test asserts the statement count of each one,
    counted at the driver. The project lists these requests, so one with no test shows.
  - A browser scenario of the main journey asserts the server calls each navigation
    makes.

  Why: a budget nobody measures is not kept. A count is the same on every run, and a
  timing is not ([§11](#11-testing)).
- **Start independent awaits together.** [waiting] When neither of two calls needs the other's
  result, issue them concurrently or merge them. Never await one after the other.
  - This covers client-to-server calls, statements outside a transaction, and calls to
    other services.
  - Statements inside one transaction share one connection and run in turn, so there the
    fix is fewer statements.
  - A layout or guard that depends on several facts (signed in, second factor, account
    active, terms accepted) gets them from one call.
  - If the server already enforces a check on every call, the client does not repeat it
    as a call of its own.

  Why: independent calls made in sequence cost the sum of their latencies. Concurrent
  ones cost only the slowest.
- **Never fetch after render what a screen shows on arrival.** [check: use-session; waiting]
  - The route's loading step starts every read the first view needs, the session
    included. The server sends the results with the page. No component fetches on mount
    what its route could have loaded.
  - Keep the guard's answer in the client's query cache for a short window (a minute to
    a few), so a navigation inside the signed-in area reuses it.
  - Keep only an answer that admits the person. A refusal, a sign-out, or a change of
    the active tenant drops it.
  - Every server call still checks the session and the permission itself.

  Why: a read that starts after render first waits for the page, its script, and
  hydration. Only then does its own round trip begin.
- **Never run a query in a loop.** [check: query-per-item, query-in-loop] Load related rows in the same statement (a join, or
  the data-access library's eager load that compiles to one). Or load them in one
  batched query by key (`WHERE id = ANY($1)`) and map them in memory. Write many rows
  with one multi-row statement or a set-based update, never one statement per row. Why:
  with a statement per row, the request's cost grows with the data (N+1 queries).
- **The database filters, sorts, counts, and pages. The app reads only what it shows.** [check: count-in-sql, columns-false, limit-on-join; waiting]
  Run a predicate, a sort, a count, or an existence check in SQL. Never fetch all rows
  and filter them in app code. A query selects the columns its caller uses. Why: rows
  that are fetched and discarded cost transfer, memory, and time on both ends.
- **Page or cap a list that grows with use.** [check: list-limit, list-offset, limit-without-order, cursor-precision; waiting]
  - A query over rows that users or the system keep adding carries a limit.
  - A list a person pages through uses keyset pagination on an indexed, unique ordering.
    Use an offset only for a list that stays short.
  - A data-access function whose name starts with `list`, `search` or `page` sets a limit,
    or has an exemption that names what bounds the list. An offset needs an exemption that
    says why the list stays short.
  - A collection needs no limit of its own when its parent bounds it (an order's lines),
    or when it is read by a key set the caller already limited.

  Why: an unbounded query is fast until the table grows, and the database still computes
  every row an offset skips.
- **Index every predicate that a frequent query filters, joins, or sorts on,**
  foreign-key columns included. [check: schema-fk-index; judgment: outside] Check the plan on realistic data before a new query on a
  large or growing table merges. Why: a missing index does not show at a hundred rows,
  and it is a sequential scan at a million.
- **Use one transaction per unit of work, not one per helper.** [check: session-setting, one-statement-transaction; judgment]
  - The checks a request runs (the tenant check, spending from a rate limit) and the
    work they guard share the request's transaction when they must be consistent with
    it. They share it through the enlist-or-open `context.tx` of
    [§7.2](#72-data-access-modules-repositories).
  - A helper never opens a transaction of its own around one statement.
  - A read that needs no consistency across statements runs without an explicit
    transaction, unless a transaction-local setting (a row-level-security tenant id)
    requires one. Such a setting is never one of the session.

  Why: each `BEGIN` and `COMMIT` is a round trip, and a chain of short transactions is
  not atomic where a single one would be.
- **Never call another system inside a database transaction.** [check: call-in-transaction] Mail, HTTP calls,
  rendering on another service (a PDF service), object storage, and queue publishes run
  after the transaction commits, never between `BEGIN` and `COMMIT`. When a side effect
  must happen exactly when the write commits, record it as an outbox row inside the
  transaction. Send it from that row afterwards. Why: an open transaction holds a pooled
  connection and its row locks for as long as the remote call takes, and a rollback
  cannot unsend an email.
- **Run work the user does not wait on after the response.** [judgment] An email, a webhook, a
  best-effort audit row, or a cache warm-up runs after the request's own write commits,
  never on the request path.

  | If the work… | Then |
  | --- | --- |
  | may be lost with the process | Give it to the app's after-response register, the one a test drains ([§11](#11-testing)). The register takes a failure handler that records a status the user or an operator sees, or enqueues a retry. A log line alone is never enough. |
  | must not be lost | Send it through an outbox row or a job. |
  | must fail the action when it fails (a fail-closed audit row, a payment capture) | Keep it on the request path, and say so in a comment. |

  Why: the user waits for every millisecond the request holds them, and most side
  effects do not need to be part of it.
- **Pool connections, budget them, and keep them open.**
  - **Use one pool per process per database role,** created once at module load and
    shared. [check: pool-outside-db; waiting] Never open a connection or a pool per request. A second pool exists only for
    a separate role or budget (an audit writer).
  - **Write down the connection budget.** [waiting] Add up every process that connects: replicas,
    times pools, times each pool's maximum, plus migrations, jobs, and admin sessions.
    The sum stays below the server's connection limit minus its reserved slots. Keep the
    calculation in the repository's operations notes. Why: a scale-out that exceeds the
    limit makes new connections fail under load.
  - **Set the pool's limits.** [check: pool-options, pool-config, pool-limits, pool-options-off, pool-keepalive, test-pool; waiting; judgment: outside] An idle connection outlives the time a person spends
    thinking between actions. Acquiring a connection has a deadline. No session state
    outlives a transaction when a pooler sits in between. The reference file for the
    database gives the settings. Why: a new connection costs a handshake on the next
    press, and an exhausted pool should fail fast, not hang.
- **Set server-side timeouts on the database.** [check: schema-timeouts] `statement_timeout`, `lock_timeout` and
  `idle_in_transaction_session_timeout` are set in a tracked migration, with
  `ALTER DATABASE`. Every role that connects then has them. Why: a hung statement or a
  forgotten transaction ends with an error, and does not hold its locks.
- **Record the shape of each request in production.** [waiting] Each request logs its duration,
  the server function or route it served, and the number of statements it issued. The
  database keeps a slow-statement log. Why: without numbers per request, the only way to
  diagnose a slow app is to rebuild it locally.

<!-- profile: 7.5 -->

---

## 8. Domain / service layer and validation

The service layer is between the transport edge (server functions, handlers, forms) and
the data-access layer. [note] It owns the rules that neither of them can.

- **Go through the service, never straight to a data-access function.** [check: edge-repo-import, slice-repo-import; waiting] Callers use
  `placeOrder` or `updateOrder`, so nothing bypasses the service's rules. The service
  alone guarantees a cleaned, normalized, rule-checked, owner-stamped result, whoever
  calls it. That is why the integration tests call the service, not the HTTP edge
  ([§11](#11-testing)).
- **Validators are pure, lenient, and shared.** [check: validator-transform; judgment] Write one validation schema that does
  not transform its input. Its input and output types are then the same, and one schema
  serves both the transport edge's validator and the form. Validate the **normalized**
  form, so the schema accepts what a person types: judge the trimmed, lowercased value,
  but return the raw string. A strict check on the raw value (an email check on `"
  ada@x.com "`) rejects input the service's cleaning would accept.
- **Clean and normalize in the service, not in the schema.** [judgment] Trimming, empty-to-null,
  case-folding, and any identity keys your unique indexes compare stay in the service,
  which is their one home. The schema's check repeats some of this on purpose. That is
  safe **only because the operations are idempotent**, so never duplicate one that is
  not.
- **Take the owner from `context`, never from the payload.** [check: owner-from-request, owner-in-input; judgment] The input
  type carries no owner id. The service takes it from the session on `context`, so a client
  cannot assign ownership by editing its request.
  - The lint rule finds a value from the request that goes into the `context` of a call. It
    does not see an owner that goes on as a plain argument or in `query`.
  - An administrator, or a member of several organizations, may pick another account. The
    input type then names it, and the service checks that this caller may pick it, before
    it uses the id.
  - The lint rule reports that account too, because it cannot tell whether the right was
    checked. Check the right, then disable the rule on that line. The reason is
    `false alarm:` and where the right is checked. Only the owner approves such a comment
    ([§5.3](#53-comments)). One without a reason is refused.
  - An input type looks the same with that check and without it. The reviewer finds the
    check for each account id that an input type holds, and looks that each such reason is
    true. A test with the account of somebody else shows it ([§11](#11-testing)).
- **`input` is what the client sent. `context` is what the server supplies.** [check: owner-from-request, unvalidated-input] The
  service validates `input` and never trusts it for identity or scope. Middleware at the
  edge fills `context` with two kinds of thing:
  - **Who is acting:** [check: optional-actor] the user, the organization, the role. These are required and come
    from the session.
  - **What the service may use where production and a test differ:** [waiting] the transaction,
    the clock, a random source for tokens and codes a test must predict, and the outside
    transports (mail, SMS, other services, third-party APIs). Each of these is optional.

  One shared module supplies the real clock, random source, and transports as defaults,
  so existing call sites do not change.
- **The production random source is cryptographic.** [check: service-random, random-source; waiting] A token or a code (a sign-in code,
  an invite token, a recovery code) is a security value. The real source draws from the
  platform's cryptographic generator (`crypto.getRandomValues`, or `node:crypto`'s
  `randomBytes` and `randomInt`), never `Math.random()`. It returns what those callers
  need: random bytes and a bounded integer, not a float in `[0, 1)`. Only a test swaps
  in a seeded source.
- **A service takes the clock, random source, and transports from `context`.** [check: service-clock, service-random, transport-import; waiting; judgment: design] It falls
  back to that shared module, and imports nothing else for them.
  - Lint enforces this in service code, exempting the shared module
    ([§11](#11-testing)): an import restriction on the named transport modules, and a
    ban on direct clock reads and `Math.random()`.
  - An id from `crypto.randomUUID()` or the database's default needs no injection.
  - Add an injection point only where a production and a test implementation both exist.
  - Use no dependency-injection container, and do not rewrite for this. Move a module
    when it is next changed, or in a pull request of its own when it is causing
    failures.
- **Where the framework owns the call, put the dependency behind one module a test can
  replace.** [judgment: design] An auth library's hook, a route handler, or a middleware receives the
  framework's arguments and cannot be handed a `context`. The same applies to a
  single-instance queue or buffer that every request shares.
- **A rule that is a computation is a pure function.** [judgment: design] Examples are an expiry, a state
  transition ([§8.2](#82-state-machines)), a limiter's arithmetic, and a retention date.
  Each takes its values, `now` included, returns its result, and has unit tests. This
  rule does not ask you to extract every decision. A function extracted only to be
  tested, whose bugs are then in its caller, is the wrong split.
- **Read environment and configuration once, at startup,** into a typed value. [check: env-in-function; waiting] They
  reach other code through `context` or as an argument, never by a read inside a
  function.
- **Enforce uniqueness with a service pre-check plus a database index, never an async
  schema refine.** [check: async-refine, unique-key] Between a check and the insert that follows it, another request can
  insert the same value. Only the unique index prevents duplicates. The pre-check exists
  to give a friendly error.
- **Name a write type for the boundary it serves.** [check: schema-suffix; judgment] The concept comes first, and a
  suffix says where the type belongs:

  **`*Payload` → `*Draft` → `*Write` / `*Insert` → `*Aggregate`** [judgment]

  | Suffix | What it is |
  | --- | --- |
  | `*Payload` | untrusted input received over the wire; it carries no owner id or derived column, so one that leaks into it is obvious on sight. An account that the caller may pick is the exception |
  | `*Draft` | the cleaned and normalized value inside the service |
  | `*Insert` | one table's row |
  | `*Write` | the whole aggregate |
  | `*Aggregate` | the fully loaded read model |

  Only types carry the suffix. Keep schema **values** without one (`orderCreateSchema`).
  Form types (`*FormValues`) and helper types (a projection, the normalized identity
  keys, query criteria) keep their names.

A rule across fields ("an order needs at least one line item") belongs in the service. [judgment: design]

<!-- profile: 8 -->

### 8.1 Permissions and navigation

**One permission matrix decides who may do what.** [check: role-literal; judgment: design] It maps each stored role to the
resources and actions that role may use.

- The matrix is one module, free of secrets and safe on the client. Build it with the
  auth library's access-control primitive where the library has one.
- The edge guard, a service's own role rules, the route guards, and the navigation all
  ask the matrix. No other code compares a role's name.
- Roles stay where they are stored. A role the matrix does not know grants nothing.

Why: a grant changes in one place, and one table test (every role against every action)
shows the change. The menu cannot offer what the server refuses.

- **Every transport edge names the permission it needs.** [check: edge-guard, edge-permission, guard-source, hidden-edge; judgment] A server function, RPC, or
  handler that reads or changes protected data declares its permission in its
  middleware. The middleware refuses the call with `FORBIDDEN` before the handler runs.
  An edge that needs only a signed-in caller (the caller's own sign-in settings), or not
  even that (a public read), is listed by name with the reason.
- **Every page has a guard on its own route or on a parent route.** [check: page-guard, browser-guard; waiting] A page with none is
  listed by name with its reason, as a public edge is. The guard runs on the server. Why:
  a page that checks the session only in the browser is sent to anyone.
- **Use one signed-in shell for every role.** [check: second-shell, nav-permission] Every signed-in page renders under one
  layout route with one guard and one navigation, whatever the person's role. A role
  sees more or fewer entries, never a different app with its own root.
  - Each navigation entry declares the permission its page needs. The shell shows the
    entries the matrix grants the viewer.
  - A control inside a page asks the matrix the same way.
  - Hiding an entry protects nothing. The edge refuses the call whatever the menu shows.

<!-- profile: 8.1 -->

### 8.2 State machines

**Replace an implicit state machine that allows an invalid state or an invalid move with
an explicit one.** [judgment] An implicit state machine is state kept in several fields that depend
on each other (`isSending`, `error`, `result`), or a status that any code can set to any
value. The rule covers state in a row, in memory, and in the UI. Why: with an implicit
one, each caller has to know which combinations and moves are legal, and a caller that
gets it wrong fails no check.

- **Apply this when you can name the invalid state or move.** [judgment] Name a combination or a
  move that the code allows and the domain forbids: "`isSending` with an `error`", "a
  refunded order goes back to draft". If you cannot name one, leave the code alone.
  Flags that vary independently are not state machines. Neither is a predicate computed
  from other state (`isOverdue(order)`).
- **Replace an invalid combination with one tagged union.** [check: switch-exhaustive; waiting; judgment: design] One field names the state.
  Each state carries only the data that exists in it, so the invalid combination does
  not type-check. Code that branches on the state is exhaustive, so a new state fails
  the type check wherever it is not handled.
- **For an invalid move, also write one transition function.** [waiting; judgment: design] It is pure: it takes the
  current state and the event, and returns the next state or refuses the move.
  - Every change of state goes through it, and no other code assigns the state.
  - An illegal move is an expected failure. Throw it as `CONFLICT` or return it as a
    `Result`, by the rule in [§5.2](#52-return-values).
  - Unit tests cover every pair of state and event.
- **Also guard a stored state in the write.** [waiting] The `UPDATE` matches the state the move
  started from (`WHERE id = $1 AND status = $2`), or the `version` that was read with it
  ([§7.3](#73-optimistic-locking)). If no row comes back, the error is `CONFLICT`, or
  `NOT_FOUND` when the row is gone. On a table with a `version`, the write increments it
  either way. Why: two requests can both read `placed` and both pass the transition
  function, and only the write can refuse the second.
- **A general update never carries the state.** [check: state-in-update] Its payload has no status field. Each
  move is a service call of its own (`refundOrder`). Why: a form that saves the whole
  record would otherwise set any status it was sent.
- **Use the state a library already tracks.** [waiting] A data-fetching, form, or routing library
  publishes its own status. Read it, and never copy it into state of your own
  ([§0](#0-first-principle-idiomatic-stack-first)).
- **A union and a function are enough for most machines.** [judgment: design] Propose a state-machine
  library when the states nest or run in parallel, or when delays and cancellation are
  part of the machine.
- **Existing code changes when it is edited.** [judgment] A change that adds or alters a state, a
  flag, or a move of an implicit machine replaces the machine. A change elsewhere in the
  same file leaves it alone. Do not search the code for others to replace. One that is
  causing bugs gets a pull request of its own.

<!-- profile: 8.2 -->

---

## 9. Errors and middleware

- **Throw the app error with a code for every expected failure that ends the request.** [check: error-codes, error-message-branch, error-cause; waiting]
  If the direct caller handles the failure as an ordinary branch, return a `Result`
  instead ([§5.2](#52-return-values)). The rest of the system branches on the error's
  **code**. The message is for people. Wrap an underlying error as the app error's
  cause.

  | Code | Status | Meaning |
  | --- | --- | --- |
  | `NOT_AUTHENTICATED` | 401 | no valid session |
  | `REAUTH_REQUIRED` | 403 | the person must sign in again before this action |
  | `FORBIDDEN` | 403 | the role lacks the permission |
  | `NOT_FOUND` | 404 | the named thing doesn't exist |
  | `CONFLICT` | 409 | the request disagrees with existing state |
  | `VALIDATION` | 422 | well-formed input that breaks a domain rule |
  | `RATE_LIMITED` | 429 | too many tries in too short a time |
  | `UNKNOWN` | 422 | no more specific reason |

  An app uses these eight codes and no other. It may leave out one that it never throws.

  `CONFLICT` covers an optimistic-lock clash, a uniqueness violation, and an illegal
  state move ([§8.2](#82-state-machines)).

- **An app error is always 4xx.** [waiting] It means the server worked and is telling the caller
  what was wrong. A 5xx is only for any other throw (a real failure), which the mapping
  leaves untouched.
- **Map codes to statuses in one place.** [check: status-setter, status-in-domain; waiting] One global error handler at the edge turns an
  app error into its status. Domain code never names an HTTP status, and no handler maps
  errors by hand.
- **Cross-cutting request concerns are global middleware.** [check: csrf, global-middleware; waiting] Register each one once, at
  the app entry point, and do not repeat it in each handler. These concerns are CSRF,
  request logging, tracing, and error mapping.

<!-- profile: 9 -->

---

## 10. User experience and UI

**This standard sets no layout.** [note] Whether a record opens in a sheet, a modal, a split view,
or its own page is a product decision, made with the people who use the app.

<!-- profile: 10 -->

### 10.1 Visual design

These rules bind every project that ships a user interface. [note] A design skill or a designer
sets the direction.

- **Give each app a direction of its own, taken from its domain and its users.** [judgment: people] Models
  converge on one look (warm paper, serif headings, a single accent), and a design skill
  repeats its metaphor. If a system matches that default, or another app's system, send
  it back for a new direction.
- **The project owner judges the design.** [judgment: people] The owner accepts or rejects a direction and
  a finished design by looking at it in the running app. A model's score, ranking, or
  review of a design may inform that decision. Why: a blind model jury once scored joint
  first the design the owner judged worst.
- **Record the design system in `DESIGN.md` at the repository root, in the Google Stitch
  format**
  ([`google-labs-code/design.md`](https://github.com/google-labs-code/design.md)). [check: design-file; waiting]
  - The YAML front matter holds the tokens (colors, typography, rounded, spacing,
    components).
  - The Markdown body gives the reason for each choice and how the dark theme differs.
  - Every value in the file equals the value the code defines for that token. A token
    change therefore edits the code and `DESIGN.md` in the same commit.
  - The file passes `@google/design.md lint`.

  Why: an agent or a designer reads one file to learn the system before changing the UI.
  A file that matches the code can be trusted without opening the stylesheet.
- **Show the design system on a `/design-system` page in the app.** [waiting] The page has the
  theme toggle and shows:
  - every token with its name and value (color, type scale, radius, spacing, shadow,
    motion)
  - every component the app uses, in each of its states (default, hover, focus,
    disabled, invalid, loading)

  A change that adds a token or a component adds it to the page. Why: one page shows
  whether the system is consistent in both themes, and the owner reviews a direction
  there.
- **Keep the `/design-system` page out of production, and prove it.** [check: design-system-page; waiting] Every environment
  except production sets the flag that serves it. Without the flag the route answers
  not-found. An HTTP-level test shows that, as for a seeding endpoint
  ([§11.1](#111-end-to-end-coverage)).
- **Components read semantic tokens.** [check: color-literal; waiting] A color, radius, shadow, or font in a component
  comes from a token named for its use (`background`, `primary`, `muted`, `border`,
  `destructive`, and the like). It never comes from a literal value or a raw palette
  step. Brand colors enter the system as the values of semantic tokens. Why: a theme
  change or a redesign edits the token definitions and no component.
- **The author checks the rendered change in four views before review**: [waiting; judgment: people] 1440px and
  390px wide, each in light and dark. In each view:
  - no page scrolls sideways
  - no text is clipped or overlapped
  - contrast meets WCAG AA
  - the focus ring shows on every control

  The pull request states that the four were checked and names any defect left for
  later.
- **Motion honors `prefers-reduced-motion`.** [waiting] Under `reduce`, nothing moves, scales, or
  scrolls by itself. An opacity fade may remain. No content depends on an animation
  finishing to become visible or usable ([§11.1](#111-end-to-end-coverage) runs the
  browser suite this way).
- **Propose directions before you build a new visual system.** [judgment: people] This applies before an
  app's first visual system and before a redesign of an existing one.
  - The author proposes two or three directions that differ in concept, typography, and
    color. Each is a short written concept, a token sketch, and one representative
    screen rendered at 1440px.
  - Each direction starts from a different entry of the visual directions menu
    ([`CODING_STANDARDS.visual-directions.md`](CODING_STANDARDS.visual-directions.md))
    and names it. None is drawn from the menu's "Do not propose" entry. The owner may
    ask for a direction that is not on the menu.
  - Work waits for the owner's pick.
  - A project whose profiles do not vendor the menu names `visual-directions` in
    `.standards.json`.

  Why: the owner gets a real choice only when each direction starts from a different
  named style.

<!-- profile: 10.1 -->

### 10.2 Accessibility

**Every page meets WCAG 2.2 Level AA in each theme the app ships, and the test suites
check it.** [check: accessibility-check, accessibility-themes, accessibility-token-pairs, accessibility-browser-run; waiting; judgment: people] "Every page" means each state of each page a user can reach, at every width
from 320px. Level AAA is not a target.

- **Measure contrast on the design tokens.** [check: accessibility-check, accessibility-token-pairs, accessibility-token-test, stylesheet-rerun; waiting] A unit test reads the stylesheet the app
  ships. In each theme, it measures every token pair the app sets text or a control on.
  - Text needs 4.5:1. A control's boundary and its focus indicator need 3:1.
  - Measure a translucent token laid over the surface under it, as the browser paints
    it.
  - Each pair in the test names what uses it. A new pairing of tokens adds a line.

  Why: a token change that breaks contrast fails before any page opens. The browser
  check reports text over a translucent layer as undecided, not as failed.
- **The browser suite checks every page it reaches.** [check: accessibility-check, accessibility-browser-run, accessibility-themes, accessibility-axe, accessibility-opened-pages, accessibility-page-state, accessibility-no-script; waiting]
  - It checks after every outcome step (a `Then`, or an `And` or `But` under it) and
    after a scenario's last step.
  - It checks each open page against the WCAG 2.2 A and AA rules, in each theme, at the
    page's own width and, for a desktop page, at 390px.
  - It checks a page state once per test worker. A page state is the route pattern, the
    heading, and the open dialogs, menus, and alerts.
  - A violation fails the step. It names the rule, the element, the route, the theme,
    the width, and the measured value.
  - The check runs inside the existing suite, and never straight after an action. A
    `Then` that must catch a passing state (an alert shown before a redirect) therefore
    runs first.

  Why: the scenarios decide what is checked, so the scenario that specifies a new page
  also checks it, and each state costs one check.
- **Keep exemptions in one file, each with its reason. The file only shrinks.** [check: accessibility-exemptions, loosening; waiting] It lists
  failing token pairs by theme and pair. It lists page findings by rule, narrowed by
  route, element, theme, or measured color. A listed token pair that passes fails the
  token test. The change that fixes a page finding deletes its entry.
- **Check by hand what a tool cannot, on each change to a page:** [judgment: people]
  - keyboard operation and focus order
  - a visible focus indicator that nothing covers
  - names that say what each control does
  - error messages that say how to fix the field
  - reflow at 320px

  The pull request says that someone went through the page with the keyboard. Why: an
  automated checker finds roughly half of the defects a person meets.

<!-- profile: 10.2 -->

---

## 11. Testing

- **Test against a disposable, isolated database, never the development database.** [check: test-database-guard]
  Provision and migrate a throwaway database per test session, and per test-runner
  worker, so suites run in parallel without colliding. Add a guard that throws before
  any query if the resolved connection string points outside the test-database family
  (the databases your test naming scheme covers). A run can then never touch dev data.
- **Never mock the database or substitute an in-memory shim** (such as PGLite or
  SQLite). [check: db-mock; waiting] Run against the same engine you ship on (PostgreSQL), so tests exercise real
  constraints, types, and transactions.
- **Each entry that takes the id of a record, an account or a person has a test with
  somebody else's.** [check: other-record, other-account; judgment] The test signs in as one person, sends the id of a record of another,
  and expects a refusal or "not found". Where the entry also takes an account, a second
  test sends the account of another. Both run on the test database. Why: a query without
  the owner's scope answers the right person correctly, so no other test fails.
  - The record exists, and the owner gets an answer to the same call. A test with an id
    that nobody has proves nothing about the scope.
  - A test of the service counts, where the entry only passes the input on to it.
  - Public data, data that all users share, an entry for the operator, and a token from an
    email need no such test. The app names each such entry with its reason, and the owner
    approves it ([§5.3](#53-comments)).
  - The reviewer looks whether the record in the test belongs to somebody else, and whether
    the test calls the entry that it names.
- **A run that skips a test tier says so.** [waiting] When a tier skips because its database or
  service is not configured, the run's summary prints the tier and the missing setting.
  A green run that skipped the database tests then never looks like a full pass. CI
  configures every tier its lane runs and never runs in that mode.
- **Tests never send a message beyond the test run.** [check: test-outside-host] The test setup sets every outbound
  transport (mail, text messages, webhooks) to its in-process capture or log driver. It
  does this after it loads any environment file, so a file copied from a developer's
  checkout or a deploy cannot route test mail through a relay. Tests read what was sent
  from the capture. A browser suite that reads an outside mail catcher sets its host to
  the loopback interface, whatever the environment files say. Why: test runs that
  inherited a developer's environment sent hundreds of real messages.
- **Assert external behavior through a module's exported API**, at the highest level
  that already has an exported API: for an aggregate, the service. [judgment] Never assert private
  internals or the order of declarations inside a file. A refactor that preserves
  behavior must not require a test change.
- **Nothing in the app is there for the tests alone.** [check: test-only-export; judgment] Delete a function that only tests
  call, together with those tests. An export that its own file uses is not one of these: its
  test may import it ([§4](#4-project-structure)). What helps the tests is with the tests,
  in the folders that the stack rules name. Pass in what a test has to control, such as a
  clock, through `context`. Where that is not possible, a hook in the code says why in its
  marker, and only the owner accepts it ([§5.3](#53-comments)).
- **A test must fail when the behavior it names breaks.** [check: require-assertions, forbid-only; judgment] Suppose you delete the code
  under test, or invert its result. A test that still passes proves nothing, and it
  still bills a run on every push. Delete it or rewrite it:
  - a test that asserts what its own mock, stub, or fixture returns
  - a test whose expected value is computed by the code under test
  - a test of a constant, a type, or a constraint the compiler or the database already
    enforces
  - a test whose only check is that nothing threw, where throwing is not the behavior
  - a snapshot that no reviewer reads

  Prove a new test by breaking the code it covers once and watching it fail. Also delete
  a test that repeats another at the same or a faster tier.
- **Time is a parameter, and no test depends on how fast the machine is.** [judgment] A developer
  machine can be several times faster than a CI runner. A test that races the clock
  passes locally and fails, or flakes, in CI, and each failure bills another run.
  - **Pass the time in.** [check: service-clock; judgment] Code that decides on time takes `now`, and a timer where it
    waits, from its caller's `context`. The real clock is the default, from the shared
    module of [§8](#8-domain--service-layer-and-validation). Such code includes a rate
    limiter, a window, a response floor (a minimum response time), a deadline, a token
    expiry, and a retry backoff. Outside that module and the edge, service code never reads
    the clock directly (`Date.now()`, an argument-less `new Date()`, `performance.now()`).
  - **Never race the clock.** [check: test-sleep, test-elapsed-time; judgment] A test never asserts that work took less than a fixed time
    and never sleeps to let time pass. It never relies on a burst of requests being fast
    enough to beat a refill or slow enough to span a window. It moves the clock, holds a
    queue, or asserts order and counts. A delay of 0 and a sleep on a test clock are fine.
  - **Move the clock.** [judgment: design] A unit test may use the test runner's fake timers. A test that
    drives a built server moves the server's clock through a test-only entry point,
    built like a seeding endpoint ([§11.1](#111-end-to-end-coverage)). It trips a limit
    by spending it in advance or by advancing the clock, never by racing it.
  - **Seed randomness.** [check: test-random; waiting] Randomness in a test is seeded, with the seed printed on
    failure, or drawn from a range no other test uses.
  - **Add a timer where code waits** (a response floor, a queue deadline, a retry
    backoff). [judgment: design] The repository's clock then carries a timer as well as `now`: `{ now(),
    timer(ms, fn) }`, returning a way to cancel it. The test clock's `advance(ms)` runs,
    in order, every pending timer it passes. A repository whose code never waits keeps
    `now` alone.
  - **Build a service test's `context` with one shared helper**,
    `testContext(overrides?)`, in the repository's test support folder. [check: hand-made-context] It returns a
    complete `context`: a test clock (`{ now(), advance(ms) }`), a seeded random source,
    and fake transports that capture what they were sent, on the real test database. A
    test then names only what it varies (`testContext({ clock: at('2026-01-01') })`).
  - **Register work that is started and not awaited** (a mail sent after the response,
    an audit write). [check: floating-promise, void-promise; waiting] It goes through one register a test can drain, so a check that
    nothing happened waits for everything that could have.
  - **Let a test hold a queue.** [judgment: design] Code that queues or batches has a way to hold and
    release its work. A test of ordering or of a bound holds the queue until every
    request is in it. It never relies on concurrent requests arriving together.
  - **Do not add a slowed-down test run,** one that holds back the processor or the
    workers to imitate a slower machine, and remove one that exists. [waiting; judgment] CI and the
    development sandboxes are modest machines, so the normal run already shows a test
    that depends on speed. Fix such a test by the rules above.
- **No test depends on the order tests run in.** [check: vitest-config, write-in-before-all; waiting] Each test builds the state it reads, or
  a `beforeEach` resets what tests change. A `beforeAll` holds only state that no test
  changes. The unit and integration runner shuffles test order on every run and prints
  the seed (Vitest `sequence.shuffle`, pytest-randomly, JUnit `MethodOrderer.Random`).
  The seed replays the order of the tests inside a file only. Files run in parallel, so
  which of them overlap can differ. Why: a suite that passes only in file order hides
  tests that read another test's writes.
- **Isolate parallel work without hardcoding.** [check: literal-port, strict-port; waiting] Derive the test-database name and the
  port of each app server, dev or test, deterministically from the worktree's identity
  (for example, a hash of its path). Many worktrees or checkouts can then run at once.
  - Never write a port in a script, a test config or browser test code. A port that is
    not set stops the run: it has no default. One shared PostgreSQL, Redis or Mailpit
    keeps its usual port. Why: a default reaches whatever listens there, which can be
    another worktree.
  - Never point a test at the dev database.
  - On a Linux runner, keep every port a test binds below 32768, or reserve the band
    before anything boots.
  - The [`test-harness` reference](CODING_STANDARDS.test-harness.md) covers a taken
    port, how a worktree records and keeps its port, and how the prune tells a finished
    worktree from a live one.
- **Make test databases easy to delete, and limit their number.** [check: vitest-config, playwright-config, drop-live-database, migrate-once; waiting] One documented scheme
  names every database a worktree or a worker creates, and a script can parse the name
  back to its owner. The app prefix, the worktree's identity, and the worker index are
  in fixed positions (for example `<app>_test[_e2e]_<worktree>[_w<N>]`). A one-off
  database for a gate or an investigation takes a name in the same scheme, never a
  hand-made one.
  - The test setup prunes (deletes) every family whose worktree is gone, or is clean
    with its work merged into the trunk. Never drop a database with live connections.
  - Cap the test runner's workers explicitly, at eight or fewer, never the runner's
    CPU-based default. Why: the worker count multiplies the databases a worktree leaves
    behind and the connections the server holds. On a many-core machine the default
    reaches dozens of both.

<!-- profile: 11 -->

### 11.1 End-to-end coverage

**Specify every distinct behavior a user can observe in a Gherkin `.feature` file, and
exercise it end to end through the interface the user touches.** [check: bdd-coverage; judgment] A behavior is
user-observable when a user can see it or cause it through the running app: a page or
flow, a validation message, an error or empty state, a permission denial, a redirect, an
email or file the app sends, a command's output and exit status. The rule "One scenario
per distinct thing a user sees" below says which behaviors are distinct.

- **Exercise a web UI in a real browser through playwright-bdd.** [check: bdd-config, scenario-in-gherkin; waiting]
- **Exercise a command-line tool by running its built binary**, with the runner the
  stack rules name. [waiting]
- **A component with no interface of its own** (an internal service, a worker, a
  library) reaches users through an app. [judgment] That app's scenarios cover what users can
  observe. The component's own tests follow its stack rules.

**A change is complete only when each distinct behavior it touches is in a feature file
and the scenario passes.** [waiting; judgment] Unit tests, integration tests, and a manual check are not
enough on their own. Update the scenarios in the same change set:

| The change | The scenarios |
| --- | --- |
| adds behavior | add them |
| changes behavior | edit them |
| removes behavior | delete them |
| fixes a bug a user can hit | add or correct one that fails before the fix |
| refactors | leave them as they are |

**The full suite passes before a change merges**, or at promotion where
[§12.1](#121-continuous-integration-and-deploys) allows it. [check: host-rules-run; waiting] Why: a change can break a
scenario in another feature. §12.1 says which run does it. While working, the author
runs the scenarios the change touches.

**One scenario per distinct thing a user sees; variations go in a faster test.** [judgment] A
behavior needs its own scenario when it is one of these:

- a distinct screen or flow
- a different sentence or state shown to the user
- something only the running interface can show (a leave-page prompt, drag and drop, a
  dialog, the layout at phone width, a route that bypasses the usual middleware)

A role or an input that shows the same sentence does not need one. [judgment] When a case differs
from an existing scenario only by input, role, cause, or boundary value, prove it with a
unit or integration test instead. That test asserts the sentence or state the user would
see, never only an error code. For example, ten refusals that end on one message need
one scenario and ten faster tests.

- **A scenario that never opens the interface is in the wrong suite.** [waiting] A check made only
  by calling an endpoint belongs with the HTTP or integration tests.
- **Before you add a scenario, look for the one it repeats.** [judgment] Several features can share
  one mechanism: the error page, the sign-in redirect, the session-expiry handler, a
  rate limit. Specify it once per distinct surface that shows it, however many features
  reach it.
- **A `Then` step must fail when the feature is removed.** [check: text-entries, absence-only; waiting; judgment] A step that asserts only that
  something is absent first asserts that the right page is on screen. A step may
  find and assert by the app's own text entry. Legal text is the exception: the step or
  the scenario quotes it word for word. No text entry is empty. Why: a changed label
  should break no scenario, and a changed legal text should break one.
- **A step waits for the response its action causes, never for the network to go
  quiet.** [check: fixed-wait, late-wait; waiting] A step that must wait on the server does one of two things. It starts waiting
  for that response (by its path and method) before the action that causes it, or it
  waits for what the page shows once the response has landed. Never wait for network
  quiet or for a fixed pause. Why: a long-lived request makes the step time out, and a
  read that moves lets the step pass without testing anything.

**`@smoke` marks the scenarios that run on every push.** [check: smoke-limit; waiting; judgment] Tag the few scenarios that
prove each main journey works from start to finish: one per journey, on its successful
path. The tagged set finishes in two minutes on one runner.

**A scenario spends its time on the behavior it names.**

- **A `Given` step puts state in place through the app's own services.** [check: given-by-click] A step helper
  or a test-only endpoint calls them. Never click through the interface to do it.
  Signing up, creating an account, or creating a record through the interface belongs in
  the `When` steps of the one feature that specifies that flow.
- **A scenario that starts signed in reuses a saved session** where the runner supports
  one. [waiting] It signs in through the interface only in the features that specify signing in.
- **A `Then` step still asserts through the interface.** [check: step-database-import; waiting] Seeding changes how a scenario
  reaches its starting state. It does not change what the scenario must observe. Code in
  `features/` never imports the database client, the schema or a data-access file.
- **A seeding endpoint is test-only and proves it.** [check: test-endpoint, test-endpoint-proof, test-endpoint-sign-in; waiting]
  - Each one is behind one shared guard. The guard requires both a flag that no deployed
    environment sets and a database whose name is in the test family.
  - It creates state by calling the app's own services, so audit records and tenant
    scoping still apply.
  - It has an HTTP-level test showing that it answers not-found without the flag.
  - An endpoint that signs a user in still checks their credentials.
- **Run scenarios in parallel once the suite takes more than five minutes on one
  worker.** [waiting] Each worker gets its own throwaway database and its own app process.
  In-memory state (rate-limit counters, captured mail, a test clock) is then isolated
  with the data. A suite that shares one server and one database can only run serially,
  and its cost grows with every scenario.
- **Run a browser suite with reduced motion, and make the app honor it.** [check: playwright-config; waiting] A runner waits
  for an element to stop moving before it acts, so every step waits for an entrance
  animation. Content that is invisible until a script runs is itself a defect: render it
  visible and animate it with the stylesheet.
- **Measure before you optimize.** [judgment: outside] Time one scenario's phases (waiting on the page,
  setup, the steps themselves, reset) before you change the harness. The largest cost is
  rarely the suspected one.

**A skipped scenario covers nothing.** [check: skip-tag, bdd-config] A scenario tagged `@skip` or `@fixme`, or one
with an undefined step, does not count as coverage. A change that skips a scenario to
get the suite green is incomplete. Configure the runner so that an undefined step fails
the run.

**`@pending` marks a scenario written ahead of its code.** [check: bdd-config; judgment] A scenario for behavior the
app does not have yet may be in a feature file, tagged `@pending`.

- Exclude the tag where the runner selects scenarios, so its undefined steps do not fail
  the run.
- A `@pending` scenario is a specification and counts as coverage for nothing.
- The change that builds the behavior removes the tag. That change is complete only when
  the scenario runs and passes.
- A scenario for behavior the app already ships never carries `@pending`.
- No other tag may exclude a scenario from the full run.

**Write steps in the domain's language, at the level of user intent.** [waiting; judgment] A step states
what the user does and sees, in the glossary's vocabulary: `When the Operator places an
order for 3 widgets`, never `When I click "#submit"`. Selectors, URLs, and waits belong
in the step definitions, so a UI redesign changes those and leaves the feature file as
written. Use a `Scenario Outline` when each variation shows the user a different
sentence, such as a different message per role.

**Run scenarios one at a time when they share global state**, such as one database. [waiting] Mark
every record a scenario creates, so a teardown step can find and delete it.

Why: a feature file states what the app does in words a user and a reviewer can check. A
passing scenario shows the app doing it with every layer wired together. Making both
part of done means the specification changes in the same change as the code it
describes.

<!-- profile: 11.1 -->

---

## 12. Version control and workflow

- **Use one package manager per language, everywhere.** [check: package-manager, dev-engines; waiting] The stack rules below name it.
  Do not mix in another. Its lockfile and install behavior would differ.
- **Work on a feature branch. Only the production merge needs a human.** [check: host-rules-run; waiting]
  - An automated contributor may commit and push to its own feature branch without being
    asked.
  - Merging into the **production-aligned branch** of an externally deployed app
    requires explicit human approval that names that branch. The Git host reserves the
    branch for the owner. The production-aligned
    branch is the one whose every push deploys production. It is `prod` where the app
    runs `main` as its trunk and `prod` as its release branch. It is the default branch
    where that branch itself deploys production.
  - Every other merge needs no approval: into a branch that does not deploy production,
    in an app that runs only locally, or one that stays in a local checkout.
  - A request to merge that names no branch means a non-production target.
  - Never commit directly to the default branch or the production-aligned branch.
- **Never bypass hooks** (`--no-verify`). [check: agent-deny; waiting]
- **Never rewrite history that is already shared.** [check: host-rules-run, agent-deny; waiting] Do not amend, rebase, or force-push
  on the default branch, the production-aligned branch, or a branch someone else is
  building on.
- **Only the owner approves a loosened guard.** [check: loosening, agent-deny; waiting] A guard is loosened by more allowed
  violations, a check that is off or gone, a new exemption or setting, a new comment or
  list entry that hides a finding from a tool, a changed gate
  script, or a changed rule of the CI job. A change to the checks or references that a
  profile lists, or to the folder that it covers, needs the owner too: it decides which
  rules say `waiting` and are reviewed by hand. Making a guard tighter in another way needs
  nobody. No agent ever submits a review with the owner's account. Why: a guard that its
  own author can loosen guards nothing.
- **A kept deviation blocks the merge until the owner accepts it** ([§5.3](#53-comments)). [judgment] Why:
  the compliant version costs least in the change that needs it.

<!-- profile: 12 -->

### 12.1 Continuous integration and deploys

CI checks a change before it merges. [check: ci-secret, ci-secret-detour, ci-deploy-on-pull-request; waiting] The deploy pipeline ships the branch that deploys.
Keep the two apart: a pull-request check never deploys and never reads a secret, and a
deploy runs only from the branch that deploys it.

Open the [`ci` reference](CODING_STANDARDS.ci.md) when a change adds, splits, names, or
reorders a CI job, or touches a label, an area, a shard, or a cache. [note]

**Each trigger runs a fixed lane** (a fixed set of steps). [check: ci-gate-step, ci-secret-scan, ci-smoke-check; waiting]

| Trigger                                   | Runs                                                                                                                                                         | Wall time | A failure blocks            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------- |
| a push to a pull request into the trunk | a secret scan of its commits, the four per-commit gate steps (`test` on a throwaway database), the production builds, and the `@smoke` scenarios when application code changed | 10 min    | the merge                   |
| a pull request marked ready to merge    | the full `test:e2e` on its head commit, when application code changed                                                                                        | 15 min    | the merge                   |
| the release pull request                  | both lanes above, with the full `test:e2e` always, plus a summary of what changed in the CI, deploy, and test configuration since the last release                           | 15 min    | the release                 |
| a promotion pull request, where the trunk deploys nothing to users¹ | the full `test:e2e` always, and the gates that need the whole suite's output, such as coverage thresholds and change-risk (CRAP) scores | 15 min    | the promotion               |
| a push to a deploying branch              | build, migrate, deploy, then a smoke check of the deployed app                                                                                               | 10 min    | the rest of that deploy     |
| a schedule on the trunk, nightly by default² | the full `test:e2e`, report-only measurements such as coverage and slow suites, and a dry run of the deploy path that publishes nothing                                              | no limit  | the next release, while red |

¹ A variant a repository may choose; see the rule below. [note]

² Weekly where the repository records why; see "Size the scheduled runs" below. [note]

- **Require one check.** [check: host-rules-run, ci-last-job; waiting] One job reports the pull-request workflow's required check. It
  passes only when every check its run needed passed. Branch protection requires that
  check alone. You can then add, split, or shard jobs and leave the protection rules as
  they are. The lanes below depend on that protection, because without it a pull request
  can merge on its push run alone. A scheduled run asks the host whether the protection
  still holds.
- **The push lane is one job by default.** [check: ci-stopped-check; waiting] Each job repeats its setup and, on GitHub,
  bills a whole minute. Each check is a named step that an earlier failure does not
  stop.
  - **A repository may give the browser step a job of its own** on pull requests into
    the trunk. [waiting; judgment: outside] This is a trial. Record it in the repository's CI notes, and measure
    before and after. Go back to one job if the split saves less than about two minutes
    on a usual pull request.
  - **Under the trial, a last job that always runs reports the required check.** [check: ci-last-job; waiting] It
    fails when either job fails, is cancelled, or is skipped when the change needed it.
    A skipped job never carries the required check's name, because GitHub counts a
    skipped required job as passed. Where only the full run reports the required check
    (the next rule), the last job of a push run reports the push run's own name.
- **The full suite runs once per merge**, except where the trunk deploys nothing to
  users (the next rule). [waiting]
  - **The mark.** [waiting] A pull request is marked ready to merge by entering the merge queue,
    where the CI service has one. Where it does not, a label or a manual trigger is the
    mark. The mark starts the full `test:e2e` on the head commit.
  - **The names.** [check: ci-ready-mark; waiting] Only the full run, and a change to documentation alone, reports the
    required check. A push run of a code change reports another name (such as
    `push-ok`), so a red check always means something failed. Where the lane is one job,
    name it by an expression. Do not split it in two: a required job that is skipped
    counts as passing.
  - **When to mark.** [waiting] Mark a pull request when its review is done, no further commit is
    planned, and the push run has passed on its head commit. Why: a mark cancels a push
    run still in progress.
  - **Who marks.** [check: ci-ready-mark; waiting] An author never marks their own pull request. Whoever reviews it marks
    it. A step in the workflow compares the two accounts. Where both are the owner's account,
    it says that the mark rests on trust, and passes.
  - **Before marking.** [judgment: people] Where the full suite runs faster on a developer machine than in
    CI, run it there before you mark. The CI run then confirms a result instead of
    finding a failure.
  - **A new commit takes the mark off.** [check: ci-ready-mark; waiting] The same step does that, because nobody has
    reviewed the new commit.
  - A pull request that changes documentation alone needs no mark.
- **Where the trunk deploys nothing to users, the full suite runs at promotion.** [waiting] Such a
  repository may run the full `test:e2e` on the promotion pull request into a deploying
  branch (`beta`, `prod`) instead of once per merge. Why: a merge into the trunk breaks
  no user, and the promotion run catches the break before it ships. Under this variant:
  - **A pull request into the trunk needs no ready-to-merge mark.** [waiting] Its push run reports
    the required check.
  - **The push run into the trunk tests what the change touches:** [waiting]
    - the unit and integration tests related to the changed files, chosen by the test
      runner's own related or changed mode through its import graph
    - the `@smoke` scenarios
    - the scenarios of the features the change touches, through a mapping the repository
      keeps from source paths to feature files
  - **An end-to-end change the mapping cannot place runs the `@smoke` scenarios.** [waiting] A
    shared module, a dependency file, the schema, or a migration names no feature, so
    the push run runs `@smoke` alone, never the full suite. The promotion and scheduled
    full runs catch what `@smoke` misses.
  - **A change to shared UI also runs the layout checks.** [waiting] Shared UI is the app's shell,
    the UI primitives, the global stylesheet and theme, and the root and layout routes.
    A change to any of them adds the suite's layout checks (phone width, each theme, the
    shell) to `@smoke`. The repository lists those paths beside its mapping. Why: every
    page renders through them, and a shell change once broke the layout while every push
    stayed green.
  - **The unit and integration tier falls back to the whole tier.** [waiting] A changed file the
    import graph cannot scope, such as a dependency file, the schema, a migration, or a
    service the tests call, runs every test of that tier. That is cheap without
    coverage. A change to the pull-request CI's own configuration runs every lane, so it
    tests itself.
  - **Gates that need the whole suite's output run on the promotion pull request and the
    scheduled full run, never on the push run.** [check: ci-coverage; waiting]
  - **Promote at regular intervals, and run the scheduled full run whenever the trunk
    has new commits.** [check: ci-schedule; waiting; judgment: people] A red promotion then points at the few merges since the last
    green run. A self-hosted pool that bills no minutes removes the cost reason for a
    weekly run.
- **A label other than the mark starts nothing and cancels nothing.** [check: ci-other-label; waiting] Its run skips
  every job and has a concurrency group of its own.
- **Decide what runs inside the workflow, never with a trigger's path filter.** [check: ci-path-filter; waiting] If a
  path filter never starts the workflow of a required check, that check waits forever. A
  first job compares the change with its base. Later jobs skip by condition, which
  counts as passing.
  - A change to documentation alone skips the `@smoke` scenarios and `test:e2e`. Any
    other change runs them.
  - Documentation is Markdown files, the docs folder, and the vendored standard's
    version stamp, so a standards sync that changes text alone takes this lane. A sync
    that changes the `standards/` folder or `scripts/standards-sync.mjs` is a code
    change and runs the full gate. Files the app serves to its users are not
    documentation for this rule.
- **A change the app's suite cannot see skips it.** [waiting] The first job outputs the areas the
  change touches, and each later job runs when its area is touched.
  - A repository may list further areas in its CI notes, each with its paths and the
    reason the app suite cannot see a change to them. The [`ci`
    reference](CODING_STANDARDS.ci.md) has the table for infrastructure, CI
    configuration, a separate service, and tests alone.
  - A path no listed area claims is application code. So is a dependency file (the
    lockfile, the package manifest, a Dockerfile, a migration, an environment example).
  - A change that spans areas runs the checks of all of them.
  - A repository with no list keeps the two classes above.
  - The scheduled full run and the release pull request ignore areas and run everything,
    so a wrong list shows within a day, or within a week on a weekly schedule.
  - A service change never narrows to the scenarios thought to call it. That map is kept
    by hand and goes out of date without warning.
- **A push that changes nothing the app ships does not deploy.** [check: ci-deploy-paths] The deploy trigger on a
  deploying branch excludes the same documentation files, plus the pull-request CI's own
  configuration. A documentation change or a text-only standards sync then builds and
  deploys nothing. A path filter is right here, because no required check waits on a
  deploy trigger. A release tag always deploys. A push that also changes shipped code
  deploys as usual.
- **Report-only work never runs on a pull request.** [check: ci-report-only] A coverage report, or any other
  measurement that cannot fail the check, runs on the schedule.
- **Meet the time budget with parallel jobs, never by dropping a check.** [check: ci-concurrency, ci-timeout; judgment: people] Shard
  `test:e2e` across runners when one runner overruns. Cancel a pull request's run in
  progress when a new commit arrives.
- **Fill the dependency caches from the trunk.** [waiting] Where the CI service scopes caches by
  branch, as GitHub does, a cache saved by a pull-request run serves only that pull
  request. A trunk workflow therefore fills the caches when what their keys hash
  changes.
- **Size the scheduled runs to their cost.** [waiting] The full run and the deploy-path run are
  nightly by default. A scheduled run skips when the trunk has no new commit since the
  last one. A repository may run them weekly if it records why in its CI notes. When the
  reason is cost, include the figures (a nightly full run that would rival the month's
  pull-request checks).
- **Know what a run costs.** [judgment: people] Shards shorten the wait and bill the same total, plus each
  shard's own setup.
  - Push a branch when its commits are ready to be checked, not after each commit. Every
    push bills a run, and a run the next push cancels still bills the minutes it used.
  - Batch related changes into one pull request, since every merge bills a push run and
    a full run. A note about a change (a handoff, an ADR amendment, a roadmap line) goes
    in the pull request it describes, never in a follow-up of its own.
- **Test before the push, and keep CI light and independent.** [waiting; judgment: people] The local gate runs the
  per-commit gate steps and the scenarios that the change touches. A fault found there
  costs no CI run, so this holds on a machine no faster than CI. CI proves the change on a
  clean machine that no contributor, human or agent, can skip or vouch for. A quick check
  that runs in both places is therefore intended.
  - Match the local gate to CI in what changes a result: the runtime version, where the
    database runs, and which environment variables are set. When CI finds a fault the
    local gate could not show, close that difference too.
- **Pin what CI runs.** [check: ci-action-pin, ci-runner-version, ci-tool-version, ci-tool-range, ci-image-version, tool-versions, ci-setup-version; waiting] Pin a runner image to a version. Pin every action or task to its
  full commit SHA, the CI service's own included. Read tool versions from files in the
  repository (the package manager field, a version file) that CI and a developer machine
  both use.
- **CI may retry a failed scenario once and report it as flaky.** [check: scenario-retries] A local run fails on
  the first failure, and a retry never skips a scenario
  ([§11.1](#111-end-to-end-coverage)).

**CI holds no secrets.** [check: ci-secret, ci-secret-detour, host-rules-run] A pull-request check runs the code of whatever branch opened
it, so every branch can read any secret that check can read.

- **Store no secret in the CI that runs pull-request checks, and pass it none.** [check: ci-secret, ci-secret-detour, ci-pull-request-target, host-rules-run] Tests
  run on fake credentials written into the configuration and a throwaway database (a
  service container). A check that needs a real credential belongs in the deploy
  pipeline.
- **Give the CI token read access only.** [check: ci-permissions, ci-job-permissions; judgment] A job that needs more asks for it in its own
  configuration.
- **Scan every pull request's commits for secrets.** [check: ci-secret-scan, ci-ignore-reason; waiting] A finding fails the check. A known
  false positive goes in the scanner's ignore file with a comment saying why.

**A deploy secret opens only for the branch that deploys.**

- **Keep each deploy secret in a store that can carry a branch check:** [check: ci-workflow-audit, host-rules-run; waiting] a variable
  group, a secure file, a service connection, or an environment. A plain pipeline
  variable cannot carry one, so it never holds a secret.
- **Give each store a branch check naming the one ref allowed to read it**, the
  production-aligned branch for a production secret. [check: ci-protected-store, host-rules-run; waiting] Authorize the store for its own
  pipeline only. The check is on the store, so a branch that edits the pipeline file
  still cannot read it.
- **Add a step that reads a protected store only to runs of the allowed branch, when the
  pipeline compiles.** [waiting] A runtime condition leaves the reference in place, and the check
  then fails every other run.
- **Prefer short-lived credentials:** [check: ci-long-lived-credential; judgment: outside] workload identity federation for a cloud deploy
  and an app installation token for repository access. Neither CI nor the deploy
  pipeline holds a personal access token.
- **Map each secret into the one step that uses it.** [check: ci-secret-outside-step, ci-workflow-audit]
- **Prove the boundary after any change to how secrets are wired.** [judgment: outside] A throwaway branch
  that references a protected store must be refused at its check.
- **Rotate a secret that anything outside its boundary could have read,** even with no
  sign that it did. [judgment: people]

**Every deploy ends in a smoke check, and the deploy path runs on the schedule.** [check: ci-smoke-check; waiting] After
the deploy, request the app and one endpoint that reaches its backend, allow for
warm-up, and fail the run on anything but success. This is the last step of every deploy
job, and its name is `Smoke check`. The scheduled run makes the same
builds and packages a deploy makes and publishes nothing. A broken deploy path then
shows within a day of the change that broke it, or within a week on a weekly schedule.

<!-- profile: 12.1 -->

---

## 13. Code-smell baseline

Review also looks for the code smells of Martin Fowler's _Refactoring_ (ch. 3), such as
feature envy, long functions and data clumps. Each one is a judgment call, never a
violation, and any rule in this file wins over it. Five of his smells are rules here. Dead
code fails the gate ([§2](#2-formatting-lint-and-types-automated)). Duplicated code, a lazy
element, a middle man and speculative generality break [§5](#5-module-organization).

---

## 14. Review checklist

The gate holds the rules that have a check. This list is what it does not see: the
judgments, and the waiting rules that matter most. Spend your attention here. Where an item
says that a check sees something, and the rule's label here names no check, look for that
too. Then read the diff against the other rules labelled `[waiting]` in the sections that it
touches.

1. **Gate green, and its exceptions true?** Do not review again what it catches
   ([§2](#2-formatting-lint-and-types-automated)). For every exemption, suppression,
   setting and test hook that the change adds, check that the reason and its kind are true.
   You accept none. Only the owner does ([§5.3](#53-comments)).
2. **Stack-first?** No hand-written version of a framework primitive, and no edited
   generated code ([§0](#0-first-principle-idiomatic-stack-first)).
3. **Right permission?** A check sees that a guard is there. You see whether it asks for
   the right permission. A new navigation entry names its permission, and no code compares
   a role's name
   ([§8.1](#81-permissions-and-navigation)).
4. **No secret in the wrong place?** None reaches a client
   ([§6](#6-server--client-boundary)) or pull-request CI. A new deploy secret opens only for the branch that deploys
   ([§12.1](#121-continuous-integration-and-deploys)).
5. **States and moves?** No invalid state or move that you can name, and the write guards
   a stored move ([§8.2](#82-state-machines)).
6. **Data access?** Every query that could cross owners has the owner's scope. Writes that
   belong together share a transaction. A duplicate value comes out as `CONFLICT`
   ([§7.2](#72-data-access-modules-repositories)). A stale version is refused
   ([§7.3](#73-optimistic-locking)).
7. **Migration generated?** Hand-written SQL is only in a tracked custom migration, for
   what the schema definition cannot say ([§7.4](#74-migrations)).
8. **Round trips?** One level of server calls, no awaits in sequence that could run
   together, no query in a loop, and no outside call inside a transaction. A new filter,
   join or sort on a table that grows has an index. A feature's main read and main write
   are on the list of counted requests
   ([§7.5](#75-round-trips-and-connections)).
9. **Failures?** An app error code for a failure that ends the request
   ([§9](#9-errors-and-middleware)). A `Result` only where the direct caller branches on
   it, and never to abort a transaction ([§5.2](#52-return-values)).
10. **Input?** One lenient shared schema, cleaning in the service, owner from context. For
    an account id in an input type, the service checks that this caller may pick it
    ([§8](#8-domain--service-layer-and-validation)).
11. **Order and comments?** A module reads from the top down
    ([§5](#5-module-organization)). A comment says only what the code cannot
    ([§5.3](#53-comments)). An instruction file restates nothing
    ([§5.4](#54-agent-instructions)).
12. **A rule added, changed or removed?** For each rule that the diff adds, or whose
    meaning it changes, wherever the rule is written, ask what holds it. It is a check,
    or it is a judgment: the rule says what the reviewer looks at and what evidence they
    give, and the pull request says why no tool can decide it. A waiting rule that the diff
    only moves or rewords still waits. A rule that the diff removes has a check that now
    holds it, or the owner's yes, linked from the pull request
    ([§5.4](#54-agent-instructions)).
13. **Would each new test fail?** Break the behavior in your mind, or in the code. A test
    that still passes proves nothing. Each one tests through the exported API, repeats no
    other, and gives the same result on a slow machine ([§11](#11-testing)).
14. **Behavior covered end to end?** A check sees that a scenario opens a page. You see
    whether a scenario shows each distinct behavior that the diff adds, changes, fixes, or
    removes, and whether its `Then` steps fail with the feature removed. None repeats
    another or a faster test, and only unbuilt behavior is `@pending`
    ([§11.1](#111-end-to-end-coverage)).
15. **Looked at?** The author checked four views and went through the page with the
    keyboard. `DESIGN.md` and `/design-system` show what is new, and the owner picked a
    new direction ([§10.1](#101-visual-design), [§10.2](#102-accessibility)).
16. **CI still proves it?** No lane lost a check. A push lane split in two is a recorded
    trial, and its last job fails closed
    ([§12.1](#121-continuous-integration-and-deploys)).
17. **Does each new module earn its place?** Write what each one hides from its callers.
    Name the two implementations of each new interface, or the test that needs the fake.
    Look for a function that only passes its arguments on, and for an entry point that
    offers what no caller outside needs ([§5](#5-module-organization)). Look at each new
    import of another slice's inner file ([§4](#4-project-structure)).
<!-- profile: 14 -->
18. **Code smells?** Go through [§13](#13-code-smell-baseline) and flag findings as
    judgment calls, not hard violations.
