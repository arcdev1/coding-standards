---
name: rust-cli
title: Rust command-line tool
summary: A Rust binary that people and agents run from a shell, on Cargo and std, with cargo-deny, rustfmt, clippy, cargo test and Gherkin features run against the built binary.
references: ci, test-harness
checks: agent-files
---

<!-- slot: stack -->
- **Language and build:** Rust, edition 2024, using std before any crate; Cargo, with
  `Cargo.lock` committed.
- **Tooling:** rustfmt and clippy at their defaults; cargo-deny and a publish-age cooldown.
- **Data:** PostgreSQL through `psql`, `createdb` and `dropdb`; state in flat files.
- **Tests:** `cargo test` (inline unit tests, integration tests against the built binary)
  and Gherkin features run by an in-repo step runner.
- **Interface:** binaries that people and agents run from a shell.
<!-- /slot -->

<!-- slot: 0 -->
**Use std first.** [waiting; judgment: people] Use a crate only for a concern std has no primitive for. A crate's build
script and proc macros run on the build machine with an install script's privileges. Every
crate, dev-dependencies included, must therefore meet all of these:

- It passes `cargo deny check`: named in `deny.toml`'s `[bans] allow` list, no build script,
  crates.io as the only source.
- It resolves under cargo's 3-day cooldown (`[registry] global-min-publish-age = "3 days"`).
- Its source is read before it is added.
- It is added in one commit with its allow-list entry and an ADR.

**Where std has no primitive, use the established crate.** [judgment: design] The ADR names the concern, the
crate, what it pulls in, and the std-only alternative. An ADR that chooses code
written in the project over the crate says why the crate does not fit.

- **Subprocesses** run through `std::process::Command`, with each argument its own `arg`. [waiting]
- **File locks** use `std::fs::File::lock` (Rust 1.89). [waiting]
- **Arguments** go through one parser, chosen by ADR, that returns a typed request per command. [waiting]
<!-- /slot -->

<!-- slot: 1 -->
- **Set `rust-version` to the oldest toolchain the code builds on.** [waiting] Clippy's
  `incompatible_msrv` lint flags any std API stabilized after it.
- **Silence a lint only with `#[expect(lint, reason = "...")]`**, on the narrowest item.
  `expect` fails once the lint stops firing, so a suppression cannot outlast its cause. [waiting]
- **Set `allow_attributes_without_reason = "deny"`** under `[lints.clippy]` in `Cargo.toml`. [waiting] It
  fails an attribute with no reason ([§5.3](#53-comments)).
- **Give every `unsafe` block a `// SAFETY:` comment** that states why it is sound. [waiting]
- **Import through `crate::` paths.** [waiting] The one glob import is `use super::*` in `mod tests`.
- **Keep an item private until another module calls it.** [waiting] The `pub` items are then the module's
  API.
<!-- /slot -->

<!-- slot: 2 -->
- **Add no `rustfmt.toml`.** [waiting] rustfmt's defaults are the project's style.
- **Put in `clippy.toml` only the limit of a lint that needs one** (`too_many_arguments`,
  `fn_params_excessive_bools`). [waiting]

The five steps are cargo commands: [waiting]

| Step        | Runs                                                                          |
| ----------- | ----------------------------------------------------------------------------- |
| `check`     | `cargo fmt --check`                                                           |
| `lint`      | `cargo clippy --locked --all-targets -- -D warnings`, then `cargo deny check` |
| `typecheck` | the `lint` clippy command, which type-checks every target as it builds        |
| `test`      | `cargo test --locked`, the unit and integration suite                         |
| `test:e2e`  | `cargo test --locked --test e2e`, the Gherkin suite                           |

`.githooks/pre-commit` runs `check`, `lint` and `test` in that order. [waiting; judgment: people] Enable it in each clone
with `git config core.hooksPath .githooks`. With no CI, the hook is the gate, and whoever
merges runs `test:e2e` first.

**The sync copies one check into `standards/`, beside this file.** [check: standards:check] `standards:check` runs it, and it
needs Node and git alone. **`agent-files`** counts the characters of `AGENTS.md`, `CLAUDE.md` and the
rules that an agent loads ([§5.4](#54-agent-instructions)). No app switches it off.
<!-- /slot -->

<!-- slot: 3 -->
A slice's entry point is the bare module (`src/preview.rs`). [waiting; judgment] Its layers are child modules named
for the layer (`preview::db`).
<!-- /slot -->

<!-- slot: 4 -->
Each part has a fixed home: [waiting]

| Path                               | Holds                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `src/main.rs`, `src/bin/<name>.rs` | One binary each: `main` calls the library and returns its `ExitCode`        |
| `src/cli.rs`                       | Dispatch, and the one mapping from error to exit status ([§9](#9-errors-and-middleware)) |
| `src/cmd/<command>.rs`             | The transport edge, one per subcommand: parse arguments into a typed request, call the slice, print |
| `src/<slice>.rs` + `src/<slice>/`  | A slice: the bare module is the entry point. Its layers are private child modules (`store.rs`, `db.rs`), so the compiler makes callers use the entry point |
| `src/<program>.rs`                 | A wrapper over one external program no slice owns (`git.rs`, `process.rs`) |

- **A command module never calls another command module.** [waiting] Put a step two commands share
  (a teardown) in the slice.
- **Put unit tests inline**, in a `#[cfg(test)] mod tests` at the end of their module. [waiting]
- **Put integration tests in `tests/`**, where cargo looks for them. [waiting]
<!-- /slot -->

<!-- slot: 5 -->
Order a module like this: [waiting]

1. its `use` lines
2. the public types and functions, highest level first, with each `impl` beneath its type and
   each private helper beneath its first caller
3. `mod tests`
<!-- /slot -->

<!-- slot: 5.1 -->
Rust has no named arguments, so two parameters may stay positional here, where the core names
the second. [note]

- **Take a params struct once a function has more than two parameters.** [waiting] `self` does not count.
  A struct literal names every field at the call site.
- **Make every `bool` parameter an enum.** [waiting] A variant says what `true` meant.

```rust
// ✗ the call site does not say what `true` means: kill(&pids, true)
pub fn kill(pids: &[Pid], force: bool)
// ✓ kill(&pids, Signal::Kill); with more than two: start_app(StartApp { run, port, log })
pub fn kill(pids: &[Pid], signal: Signal)
```
<!-- /slot -->

<!-- slot: 5.2 -->
- **Pass a multi-part value between functions as a named struct.** [waiting] `parse_band(..) -> (u16, u16)` becomes
  `-> Band { lo, hi }`.
- **Use std's `Result`.** [waiting] The failure type is an enum per function, with one variant per code
  that holds the data the caller acts on. The caller narrows it with `match`. Add no Result or
  error crate.
- **Return `Option` from a lookup whose miss is a normal answer.** [waiting; judgment] The type checker then makes
  every caller handle the miss. A sentinel (`""`, `0`) hides it.
- **"Throw" is `?` on the app error.** [judgment] A failure that ends the command propagates unchanged as
  `Err(AppError)` up to `cli::run` ([§9](#9-errors-and-middleware)). When a classifying
  function fails and the caller's only move is to fail, the caller converts the failure with a
  `From` impl or `map_err`.
- **Use `panic!`, `unwrap` and `expect` for bugs only**: [waiting; judgment] a broken invariant the code itself
  guarantees. Input, I/O and subprocess failures return `Err`. Tests may unwrap.
- **Return `Result` from a function that runs another program.** [waiting] Its error carries the program,
  the exit status and the captured stderr. `db::exists` returning `Result<bool, CmdError>`
  therefore tells a broken connection from a missing database.
- **Discard a failure ignored on purpose with `let _ =`.** [waiting]
<!-- /slot -->

<!-- slot: 6 -->
**Does not apply.** [note] A CLI ships no client bundle, and the core rule exempts it.
<!-- /slot -->

<!-- slot: 7.1 -->
**Treat a state file as a schema.** [judgment: design] Parse it into a typed struct when you read it:

- an enum for each closed set (`Flavor::Built`, `Flavor::Dev`)
- integers for ports, pids and epochs
- `Option` for a key that may be absent

One function renders the struct back. [judgment: design] Write a two-state choice as an enum value (`mode=spa`), so
a third state needs no format change.
<!-- /slot -->

<!-- slot: 7.2 -->
Put SQL in the slice's `db` module. [waiting] **Never insert a value into SQL text.** Pass each value as a
psql variable, referenced as `:'name'` (a quoted literal) or `:"name"` (a quoted identifier).
Send the statement on stdin. psql replaces variables in SQL it reads from stdin or a file, and
sends a `-c` string as written:

```rust
// ✗ the value becomes SQL text
.args(["-tAc", &format!("select 1 from pg_database where datname='{name}'")])
// ✓ the value travels as a variable; stdin: select 1 ... where datname = :'name';
.args(["-tA", "-v", "ON_ERROR_STOP=1", "-v"]).arg(format!("name={name}"))
```

`createdb` and `dropdb` take the name as an argument and quote it themselves. [note]

A finder returns `Result<Vec<T>, CmdError>`. [waiting] No rows is `Ok(vec![])`. A psql that fails to start
or exits non-zero is `Err`. An `Err` here is this stack's throw ([§5.2](#52-return-values)), so it
is not the `Result` that core §5.2 forbids a data-access function to return.
<!-- /slot -->

<!-- slot: 7.3 -->
**Lock a state file that two runs may rewrite across the whole read-modify-write.** [waiting] A file has
no compare-and-swap. Take an exclusive `File::lock` on a lock file beside it, and hold the lock
from the read through a temp-file write and `fs::rename`.

A concurrent run waits, and a run that only reads sees the old file or the new one. [note] The lock
releases when its `File` drops, early `?` returns included.
<!-- /slot -->

<!-- slot: 8 -->
**Does not apply.** [note] A CLI has no form, no session owner and no wire payload. Each command parses
its arguments into a typed request once ([§4](#4-project-structure)).
<!-- /slot -->

<!-- slot: 9 -->
The app error is `AppError` in `src/error.rs`. [waiting] It holds a `code: Code`, a `message` for humans and
a `source: Option<Box<dyn Error + Send + Sync>>`. Write its `Display` and `Error` by hand. `Code`
adds `Usage` to the core's codes, for a malformed command line (an unknown command or flag, a
missing or unparseable value).

**`cli::run` is the one place that maps a code to an exit status.** [waiting] It prints
`<tool>: <message>` on stderr, and `main` returns the status as `std::process::ExitCode`.

| Status | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 0      | success                                                                     |
| 1      | any app error except `Usage` (the fallback)                                 |
| 2      | `Usage`                                                                     |
| 101    | a panic, which is a bug (Rust's own status)                                 |
| 141    | stdout closed by its reader (`tool ls \| head`), as a shell reports SIGPIPE |

- **A command never picks a status.** [waiting] Give a code its own status only when a caller branches on
  it. Add a row for it here and in the tool's help.
- **Write the result to stdout, and progress and diagnostics to stderr.** [waiting; judgment] An agent can then
  parse stdout as it is.
- **Treat output text, exit statuses and state-file formats as contracts.** [waiting; judgment] Changing one needs
  its scenario ([§11.1](#111-end-to-end-coverage)).
- **Write stdout through one macro that exits 141 on a broken pipe**, because Rust ignores
  SIGPIPE and `println!` panics. [waiting] The macro is the one caller of `std::process::exit`, which
  skips destructors.
<!-- /slot -->

<!-- slot: 10 -->
**Does not apply.** [note] A CLI has no UI layer. Its help, output and exit statuses are behavior,
covered by [§9](#9-errors-and-middleware) and [§11.1](#111-end-to-end-coverage).
<!-- /slot -->

<!-- slot: 11 -->
- **Run the built binary in integration tests** (`env!("CARGO_BIN_EXE_<name>")`), with
  `env_clear()` and an explicit environment. [waiting] Nothing from the developer's shell (a
  `DATABASE_URL`, a real token) then reaches the run.
- **Give each scenario a throwaway Postgres cluster.** [waiting]
  - Copy it from a cached `initdb` template, and stop it on `Drop`.
  - It listens only on a unix socket in a per-run directory.
  - `PGHOST` points at that socket, or at an empty directory when the scenario starts none.
  - That environment is the guard §11 requires, since no run can reach the development server.
- **Stub only programs that leave the machine, never return or are random** (`gh`, `tail -F`,
  `openssl rand`). [waiting; judgment] Write each stub as a shell script, first on `PATH`. psql, git and the tool's
  own modules run for real, with no mock crate and no trait-object fake.
- **Take test ports from a band derived from a hash of `CARGO_MANIFEST_DIR`**, so two
  worktrees' suites run at once. [waiting] Scenarios sharing a band or stub hold one static `Mutex`.
- **Call only the module's `pub` API from an inline `mod tests`.** [waiting]
<!-- /slot -->

<!-- slot: 11.1 -->
**Run scenarios with an in-repo Gherkin step runner built on the integration test harness**, so
the suite adds no crate. [waiting] The `cucumber` crate cannot pass the allow-list in
[§0](#0-first-principle-idiomatic-stack-first): its `gherkin` parser has a build script, and it
pulls in proc-macro crates.

Features are in `features/<capability>.feature`, the runner in `tests/e2e/main.rs`, and its step
definitions in `tests/e2e/steps.rs`: [waiting]

```toml
[[test]]
name = "e2e"
path = "tests/e2e/main.rs"
harness = false # the runner's own main reports each scenario
test = false    # `cargo test` skips it; `cargo test --test e2e` runs it
```

- **The parser accepts a fixed Gherkin subset:** [waiting] `Feature`, `Background`, `Scenario`,
  `Scenario Outline` with `Examples`, step keywords, tags, doc strings, comments. Any other line
  fails the run, so no feature file is half read.
- **A step definition is a pattern with `{string}` and `{int}` placeholders.** [waiting] A step that
  matches no definition, or more than one, fails the run.
- **`@pending` is the one tag the runner excludes.** [waiting] `-- --tags @smoke` selects the smoke subset.
  The runner ignores every other tag, `@skip` included.
- **Give each scenario a fresh cluster and stubs** ([§11](#11-testing)). [waiting] This replaces the
  core's teardown step.
- **Assert stdout, stderr, the exit status and the files the tool writes in `Then` steps.** [judgment]
  Normalize pids, ports and times to placeholders.
- **Put the argv in the step definition.** [judgment] Where the command line is the behavior under test,
  the step quotes it: `When the operator runs "preview help"`.
<!-- /slot -->

<!-- slot: 12 -->
- **The package manager is cargo.** [waiting] Commit `Cargo.lock`, which pins what the binary ships.
- **Pass `--locked` to every command that builds** (`build`, `test`, `clippy`, `run`,
  `install`). [waiting] A build that would change the lockfile then fails.
- **Change the lockfile only with `cargo add` and `cargo update`**, under the cooldown, and
  review its diff. [waiting; judgment: people]
- **Commit the cooldown in the repo's `.cargo/config.toml`** as well as the machine's, so any
  clone resolves under it. [waiting] A cargo that warns it is ignoring `global-min-publish-age` enforces
  nothing. Resolve with one that honors it.
- **A same-day security fix may bypass the cooldown for one command** with
  `CARGO_RESOLVER_INCOMPATIBLE_PUBLISH_AGE=allow`. [waiting; judgment: people] Its commit message says why.
<!-- /slot -->

<!-- slot: 14 -->
1. **Rust CLI specifics?** A new crate has an ADR
   ([§0](#0-first-principle-idiomatic-stack-first)). No function has a `bool` parameter, a tuple
   return or a sentinel ([§5.1](#51-function-signatures), [§5.2](#52-return-values)). No value
   is inserted into SQL text ([§7.2](#72-data-access-modules-repositories)).
<!-- /slot -->
