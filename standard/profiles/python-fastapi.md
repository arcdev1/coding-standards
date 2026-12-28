---
name: python-fastapi
title: Python on FastAPI
summary: A Python HTTP backend on FastAPI and PostgreSQL (psycopg 3), with pydantic, a Drizzle-owned schema, pytest, ruff, pyright and uv. Usually the server half of an app whose UI is a separate frontend.
references: postgres, ci, test-harness
checks: ci-workflows, agent-files, loosening
---

<!-- slot: stack -->
- **Framework.** FastAPI on Python 3.12 or later, served by uvicorn. It is usually the
  server half of an app whose UI is a separate frontend calling it over HTTP.
- **Data.** PostgreSQL through psycopg 3 and `psycopg_pool`, with parameterized SQL. A
  Drizzle package beside the backend (`db/`) owns the schema and the migrations.
- **Tooling.** pydantic, pytest with `TestClient` over httpx2, uv, hatchling, ruff, pyright,
  import-linter.
<!-- /slot -->

<!-- slot: 0 -->
Use this framework primitive for each concern: [waiting]

| Concern                     | Use                                                               | Not                                                     |
| --------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------- |
| HTTP API                    | one `APIRouter` per slice, included once in `main.py`             | routes declared on `app` across modules                 |
| Request and response shape  | pydantic models on the handler signature and as its return type   | `await request.json()` by hand; a `dict[str, Any]` body |
| Per-request context         | a `Depends` dependency (session, owner scope, an external client) | a module global; a guard called in each handler         |
| DB access                   | psycopg 3 through the shared `psycopg_pool.ConnectionPool`        | a connection per call; a second driver or an ORM        |
| Schema and migrations       | the Drizzle package in `db/` ([§7.4](#74-migrations))             | DDL issued from Python; Alembic beside Drizzle          |
| Outbound HTTP               | httpx2, the httpx successor Starlette's `TestClient` runs on      | `urllib.request`; the deprecated `httpx`                |
<!-- /slot -->

<!-- slot: 1 -->
- **Open each module with `from __future__ import annotations`.** [waiting] A signature can then name a
  type defined further down ([§5](#5-module-organization)).
- **List the public API in `__all__`.** [waiting] Prefix every other name the module defines with `_`.
  pyright strict stops other modules from importing a `_` name.
- **Give a package whose internals change often an `api.py` module.** [judgment: design] Its `__all__` is the
  contract.
<!-- /slot -->

<!-- slot: 2 -->
**ruff** lints and formats at line length 100. [waiting] It selects `E`, `F`, `I`, `UP`, `B` and these:

- `ANN` for missing annotations (ignored under `tests/`)
- `TID252` with `ban-relative-imports = "parents"`
- `S608` for SQL built from strings

**pyright** checks in strict mode. [waiting] It checks `tests/` in standard mode, because pytest injects
fixtures by name. Install it with `uv add --dev "pyright[nodejs]"`, which locks its Node runtime
as a wheel.

**import-linter** checks the import rule ([§4](#4-project-structure)). [waiting] It uses an `independence`
contract over the slices and a `forbidden` contract from `app.core` to each slice.

**The sync copies three checks into `standards/`, beside this file.** [check: standards:check] `standards:check` runs them, and
they need Node and the `yaml` package.

- **`ci-workflows`** reads the GitHub and Gitea workflow files
  ([§12.1](#121-continuous-integration-and-deploys)). [note]
- **`agent-files`** counts the characters of `AGENTS.md`, `CLAUDE.md` and the rules that an agent
  loads ([§5.4](#54-agent-instructions)). [check: standards:check] No app switches it off.
- **`loosening`** lists what a change loosens in these guards, and each new exception, for the owner's approval
  ([§12](#12-version-control-and-workflow)). [check: standards:check] No app switches it off.

The five steps are these commands: [waiting]

| Step        | Command, from the backend root                                                      |
| ----------- | ----------------------------------------------------------------------------------- |
| `check`     | `uv run ruff format --check .`                                                      |
| `lint`      | `uv run ruff check . && uv run lint-imports`                                        |
| `typecheck` | `uv run pyright`                                                                    |
| `test`      | `uv run pytest`                                                                     |
| `test:e2e`  | the frontend's `test:e2e`, booting this backend ([§11.1](#111-end-to-end-coverage)) |
<!-- /slot -->

<!-- slot: 3 -->
Names follow PEP 8: [waiting]

- `snake_case` modules, functions and variables
- `PascalCase` classes
- `UPPER_SNAKE` constants
- a leading `_` for anything private to its module

The service is the bare slice name (`order/order.py`). [waiting] Every other layer takes an underscore
suffix.
<!-- /slot -->

<!-- slot: 4 -->
Slices are packages under `app/`, on top of a small `app.core`. [waiting; judgment] The module suffix names the
layer, and keeps module names unique, so a traceback names the layer:

| Module | Layer |
| --- | --- |
| `<slice>_schemas.py` | the pydantic models |
| `<slice>.py` | the service ([§8](#8-domain--service-layer-and-validation)) |
| `<slice>_repo.py` | data access ([§7.2](#72-data-access-modules-repositories)) |
| `<slice>_router.py` | the slice's `APIRouter` |

- **The import rule: imports go one way.** [waiting] Slices import `app.core`. Slices never import each other, and
  `app.core` imports no slice. Move code two slices need into `app.core`.
- **Only `app/main.py` imports every slice's router.** [waiting] It is the module that wires the slices
  together.
- **Fixed homes.** [waiting] `app/core/` holds the pool and `connection()` (`db.py`), `AppError`,
  `Result`, and shared modules no slice owns. `e2e/` holds the test-only entrypoint.
- **Mirror the package tree in the tests.** [waiting] `tests/order/test_order_repo.py` tests
  `app/order/order_repo.py`, under pytest's `--import-mode=importlib`.
<!-- /slot -->

<!-- slot: 5 -->
Python resolves a global name when the line that reads it runs. [note] A function body runs at call
time, so a helper may sit below its caller.

- **Put a name read at import time above its first use.** [waiting] That covers:
  - a constant another top-level statement reads
  - a default argument value
  - a decorator argument
  - a base class
  - an `Annotated` alias
- **Put pydantic models above the handlers that name them.** [waiting] FastAPI resolves a handler's
  annotations when its decorator runs. It reads a body model defined below as a query parameter,
  and the route then answers every request with 422.
<!-- /slot -->

<!-- slot: 5.1 -->
The named-argument form is **keyword-only parameters after a bare `*`**:
`def reconcile(*, order: Order, dry_run: bool = False) -> Report`, called as
`reconcile(order=order, dry_run=True)`. [waiting] A single obvious argument may stay positional ahead of
the `*`: `run_worker(argv, *, cwd=None, env=None)`.

FastAPI owns the signatures of route handlers, exception handlers, middleware and `lifespan`.
pytest owns those of tests and fixtures. [note]
<!-- /slot -->

<!-- slot: 5.2 -->
**Return several values as a frozen dataclass** (`@dataclass(frozen=True, slots=True)`). [waiting] A
`NamedTuple` unpacks by position, so this rule counts it as a tuple. A homogeneous
`tuple[str, ...]` is one value and is allowed.

`app/core/result.py` defines `Ok[T]` (a `value`) and `Err[E]` (an `error`) as frozen dataclasses,
and `type Result[T, E] = Ok[T] | Err[E]`. [waiting] Each failure is a frozen dataclass with a `Literal`
`code`. The caller narrows with `match`, and pyright checks each arm:

```python
match match_order(context=context, reference=row.reference):  # Result[Order, NoMatch | Ambiguous]
    case Ok(value=order):
        applied.append(apply_payment(context=context, order=order, row=row))
    case Err(error=failure):
        rejected.append(Rejection(row=row, reason=failure.code))
```

- **Add no Result library** (`returns`, `result`). [waiting]
- **Never return an `Err` from a router.** [waiting] FastAPI would send it as a 200.
- **Returning an `Err` from inside a `with conn.transaction()` block commits what it wrote.** [waiting] The
  block rolls back only on an exception.
<!-- /slot -->

<!-- slot: 6 -->
The whole backend is server-only, and the frontend reaches it only over HTTP. [waiting; judgment] Never let a secret,
credential, or DSN leave in a response body, an error, or the OpenAPI schema.
<!-- /slot -->

<!-- slot: 7.2 -->
A data-access module is the slice's `<slice>_repo.py`. [waiting] Its functions take keyword-only `context`
and `query`, each a frozen dataclass. `context` carries the owner scope and, when the caller
holds a transaction, its connection. `connection(context)` in `app/core/db.py` yields that
connection, or a pooled one when none is set, so several calls can share a transaction.

```python
def find_by_id(*, context: Context, query: OrderIdQuery) -> list[Order]:
    with connection(context) as conn, conn.cursor(row_factory=class_row(Order)) as cur:
        cur.execute("SELECT id, status, version FROM orders WHERE id = %s", (query.id,))
        return cur.fetchall()  # a list even by id, so a duplicate shows
```

- **Pass every value through a placeholder.** [waiting] Pass a varying identifier through `psycopg.sql`.
- **Map rows into frozen dataclasses with `class_row`.** [waiting] A row read by position (`row[3]`)
  returns the wrong column once the `SELECT` list is reordered.
- **Run a write that spans statements inside `with conn.transaction()`.** [waiting] The pool hands out
  autocommit connections, so each statement outside that block commits on its own.
- **Make owner scope a closed union.** [waiting] The clause builder matches `OwnerOnly | AllOwners` and
  ends in `case _: assert_never(scope)`, so pyright fails an unhandled case.
<!-- /slot -->

<!-- slot: 7.3 -->
The `version` column is in the Drizzle schema. [waiting] Run the core's `UPDATE … RETURNING id` through
`conn.execute(...).fetchone()`. A `None` back is `CONFLICT` or `NOT_FOUND`.
<!-- /slot -->

<!-- slot: 7.4 -->
- **The Drizzle package in `db/` owns the schema.** [waiting] The core rule applies as written, through the
  package's scripts (`pnpm --dir db generate`, `pnpm --dir db migrate`).
- **Issue no DDL from Python.** [waiting]
- **Roll back with a new generated forward migration.** [waiting] Drizzle Kit generates no down migrations,
  and a hand-written one breaks the rule above.
<!-- /slot -->
<!-- slot: 7.5 -->
PostgreSQL mechanics: [note] [`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md).

- **Use one `psycopg_pool.ConnectionPool` per process,** in `app/core/db.py`. [waiting]
  - Open it in the FastAPI lifespan (`open=False`, then `pool.open()` and `pool.wait()`), and
    close it there. A bad configuration then fails at boot.
  - Its defaults already keep connections warm (`min_size=4`, `max_idle=600` s,
    `max_lifetime=3600` s).
  - Set `max_size` from the connection budget and `timeout` to a few seconds (default 30).
  - Set `check=ConnectionPool.check_connection`, because the pool does not test a connection
    before handing it out.
- **Set TCP keepalive in the conninfo:** [waiting] `keepalives=1 keepalives_idle=60
  keepalives_interval=10`. This is under the 4 minutes after which cloud network paths drop an
  idle connection.
- **Behind a transaction-mode pooler, set `prepare_threshold=None`,** unless the pooler is
  PgBouncer 1.22 or later with `max_prepared_statements` above 0 and libpq is 17 or later. [judgment: outside]
- **Independent statements in one transaction can share a round trip** with
  `with conn.pipeline():` (psycopg 3.1+, libpq 14+). [judgment: design] First try to merge them into one statement.
- **Run after-response work that may be lost with the process as a `BackgroundTasks` task.** [waiting]
  FastAPI only logs a task's exception, so the task records its own failure (a status row or a
  retry).
- **Count statements in the statement-count test with a counting `Cursor` subclass.** [waiting] Set it as
  the `cursor_factory` of the test pool's connections, because psycopg has no built-in counter.
  Assert the count of each representative request.
<!-- /slot -->

<!-- slot: 8 -->
The shared schema is the pydantic request model. [waiting] It validates at the transport edge, and FastAPI
publishes it at `/openapi.json` for the frontend's types and form rules.

- **A validator judges the normalized value and returns the raw one.** [waiting; judgment]
- **No model config rewrites input** (`str_strip_whitespace`, `str_to_lower`). [waiting]

```python
def _check_email(value: str) -> str:
    if not _EMAIL.fullmatch(value.strip().lower()):
        raise ValueError("Enter a valid email address")
    return value  # judged normalized, returned raw: the service cleans

Email = Annotated[str, AfterValidator(_check_email)]
```

The `*Payload` is the pydantic model. `*Draft`, `*Write`, `*Insert` and `*Aggregate` are frozen
dataclasses. [waiting] The owner comes from the `Depends` context and has no payload field.
<!-- /slot -->

<!-- slot: 9 -->
`AppError` is in `app/core/app_error.py`. `ErrorCode` is a `Literal` of the core's codes.
`raise AppError("CONFLICT", "...") from exc` wraps an underlying error as its cause.
`main.py` installs the one handler: [waiting]

```python
class AppError(Exception):  # app/core/app_error.py
    def __init__(self, code: ErrorCode, message: str | None = None) -> None:
        super().__init__(message or code)
        self.code = code

@app.exception_handler(AppError)  # app/main.py
async def _app_error(_request: Request, exc: AppError) -> JSONResponse:
    status = STATUS_BY_CODE.get(exc.code, 422)  # 401, 403, 404, 409; 422 otherwise
    return JSONResponse({"code": exc.code, "detail": str(exc)}, status_code=status)
```

- **Never raise `HTTPException` in a router for a domain failure.** [waiting] A router names no status
  code. FastAPI's own 422 for a request that fails its model stays as it is.
- **Never subclass a built-in for a domain error.** [waiting] An `except KeyError` around a dict lookup, or
  an `except ValueError` around a parse, would catch it by accident.
<!-- /slot -->

<!-- slot: 10 -->
This backend renders no UI, so §10 binds its frontend. [judgment] A message the backend puts on an
`AppError` must be one a user can act on, because the frontend shows it.
<!-- /slot -->

<!-- slot: 11 -->
- **Run pytest against real PostgreSQL.** [waiting] `conftest.py` derives the worktree's database name
  (`<app>_test_<hash>`), and creates the database from a migrated template when it is absent.
- **A DB test that can't reach its database fails and never skips.** [waiting] `pytest_sessionstart`
  connects once. It raises `pytest.UsageError` when the database is unreachable or its name is
  outside the test family (an allow-list with no override). A `skipif` on a missing DSN reports
  green with the data layer untested.
- **Truncate the app's tables before each DB test, in an autouse fixture.** [waiting] The code under test
  takes its own pooled connections, which a per-test rollback can't reach.
- **Never monkeypatch the pool, a connection, or a data-access function.** [waiting] Fake only the true
  external boundary (a process, a network service, hardware), through
  `app.dependency_overrides` or `monkeypatch.setitem` on an adapter registry.
- **Call the service in integration tests ([§8](#8-domain--service-layer-and-validation)).** [judgment] A
  `TestClient` test covers what only the transport edge owns: the route, the model's 422, and the
  status each `AppError` maps to.
<!-- /slot -->

<!-- slot: 11.1 -->
This backend has no interface of its own. [waiting] Its `test:e2e` is the frontend's playwright-bdd suite,
whose `webServer` boots the backend with `uv run python -m e2e.serve`. `e2e/serve.py`:

- refuses a database outside the end-to-end family
- applies the migrations
- installs doubles at the external boundary only
- adds a `POST /__e2e/reset` route
- serves `app.main:app`

Production never imports `e2e/`. [waiting]
<!-- /slot -->

<!-- slot: 12 -->
- **The Python package manager is uv.** [waiting] Never use pip, pip-tools or Poetry.
  - Add a package with `uv add` (`--dev` for tools), and commit `uv.lock`.
  - Run through `uv run`.
  - Install in CI with `uv sync --locked`, which fails on an out-of-date lock.
<!-- /slot -->

<!-- slot: 14 -->
1. **FastAPI specifics?** Multi-statement writes run inside `conn.transaction()`
    ([§7.2](#72-data-access-modules-repositories)). No `HTTPException` is raised for a domain
    failure ([§9](#9-errors-and-middleware)). No DB test has a `skipif` ([§11](#11-testing)).
<!-- /slot -->
