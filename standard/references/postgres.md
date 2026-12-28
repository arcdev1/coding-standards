---
name: postgres
title: PostgreSQL
summary: Connection cost, pool sizing against `max_connections`, poolers (PgBouncer, Azure's built-in one) and their transaction-mode limits, managed identity tokens, transactions, indexes, pagination, and how to measure statements. Read it when a change opens a connection, configures a pool, writes a query, or adds a transaction.
---

# PostgreSQL reference

The PostgreSQL mechanics behind the core's [§7.5 Round trips and
connections](CODING_STANDARDS.md#75-round-trips-and-connections), for any stack that uses
PostgreSQL. The core states each rule and its reason. This file states how to meet the rule on
PostgreSQL, and the reason for each number. A number or a letter in brackets is a source or a project incident in
[`docs/sources/postgres.md`](https://github.com/arcdev1/coding-standards/blob/main/docs/sources/postgres.md).
Driver and ORM mechanics are in their own reference files.

## 1. A connection is a process

**Open a pool once. Never connect per request.** [check: pool-outside-db; waiting] PostgreSQL forks a new backend process for
every connection [1]. Before the first statement runs, a new connection costs a TCP handshake, a
TLS handshake, the authentication exchange, and a process start on the server. On a managed
server reached over the internet or a VNet, that is tens to hundreds of milliseconds. On
2257etc's Azure Flexible Server (Entra token authentication, about 22 ms away), a cold connection
added 45 to 130 ms to the first request after a pause [E1].

- **Every connection costs memory, idle or not.** [note] Some shared structures are sized directly from
  `max_connections` [2]. Each sort or hash in each session may use up to `work_mem` (4 MB by
  default), so "the total memory used could be many times the value of `work_mem`" [3]. Azure says
  each connection, "regardless of whether it's idle or active, consumes a significant amount of
  resources" [10].
- **Short-lived connections use a lot of CPU.** [note] Azure reports high CPU from connections that live
  under 60 seconds [10].
- **Beyond a certain number, more connections lower throughput.** [note] Extra active connections compete
  for CPU, locks, and cache lines [16].
  - A common starting point for the number of *active* connections the server can use well is
    `(cores × 2) + effective spindles` (community wiki, dated) [16].
  - Azure suggests a pooler pool of 2 to 5 connections per vCore [10].

## 2. The connection budget

`max_connections` defaults to 100 and changes only at server start [2]. [note] The server reserves some
of them: `superuser_reserved_connections` (default 3) and `reserved_connections` (default 0) [2].
Azure Flexible Server reserves a further 15 for replication and monitoring, so users get fewer
than `max_connections` [10]:

| Azure SKU | vCores / RAM | `max_connections` | User connections |
| --------- | ------------ | ----------------- | ---------------- |
| B1ms      | 1 / 2 GiB    | 50                | 35               |
| B2s       | 2 / 4 GiB    | 429               | 414              |
| D2s / D2ds| 2 / 8 GiB    | 859               | 844              |
| D4        | 4 / 16 GiB   | 1,718             | 1,703            |

Write the budget in the repository's operations notes as a sum, and name each term: [waiting]

```
user connections (B1ms)                       35
  app replicas (max 2) × main pool max (10)   20
  app replicas (max 2) × audit pool max (2)    4
  migration job                                1
  admin / psql headroom                        3
  total                                       28  ≤ 35 ✓
```

- **Recalculate the sum whenever a replica count, a pool `max`, or the SKU changes.** [waiting]
- **Budget a shared development server too.** [judgment: people] Every preview, worktree, and test worker that opens a
  pool uses some of the same 100 default connections [E2]. This is why the core caps test workers
  ([§11](CODING_STANDARDS.md#11-testing)).
- **Put a pooler in front when you need more connections.** [judgment: outside] Microsoft advises against raising
  `max_connections` above the SKU default [10].

## 3. Poolers and transaction mode

A pooler (PgBouncer, or a managed one) shares a few server connections among many client
connections. Its pool mode decides when a server connection goes back to the pool [5]: [note]

- **session** (PgBouncer's default): when the client disconnects. This is safe for everything, and
  saves nothing for a long-lived app pool.
- **transaction**: when each transaction ends. This is the mode that saves connections, and Azure's
  built-in PgBouncer default [9].
- **statement**: after each statement. Multi-statement transactions are refused.

Transaction mode "breaks a few session-based features", and works only "when the application
cooperates" [6]. [check: session-setting; waiting] Under it, the next transaction may run on a different server connection.
Anything that outlives a transaction is then lost, or leaks to another client. Under transaction
mode, never use any of these [6]:

- `SET` / `RESET` at session level. Use `SET LOCAL`, or `set_config(name, value, true)`, inside the
  transaction. Both last only until the transaction ends [7][8]. Set a row-level security tenant id
  this way:

  ```sql
  BEGIN;
  SELECT set_config('app.tenant_id', $1, true);  -- is_local = true
  -- … the request's statements …
  COMMIT;
  ```

  `SET LOCAL` outside a transaction block only warns and does nothing [7], so under
  autocommit the setting never reaches the next statement.
- Session-level advisory locks (`pg_advisory_lock`). Use the transaction-level form,
  `pg_advisory_xact_lock`.
- `LISTEN`, `WITH HOLD` cursors, SQL-level `PREPARE` / `DEALLOCATE`, and temporary
  tables that outlive the transaction.
- Startup parameters PgBouncer does not track, such as `statement_timeout` sent by a driver at
  connect. PgBouncer refuses the connection unless the parameter is listed in
  `ignore_startup_parameters` (Azure: `pgbouncer.ignore_startup_parameters`), and then ignores
  it [5]. Set such limits on the role instead (§6).

**Prepared statements need `max_prepared_statements` above 0 in transaction mode.** [waiting] This applies to
protocol-level named prepared statements, which a driver sends when it prepares a query. PgBouncer
then re-prepares them on whichever server connection the client gets. The upstream default is 200
since 1.24 [5][12]. **Azure's built-in PgBouncer ships it at 0** [9], so a driver that prepares
statements fails there until it is raised.

**Azure Flexible Server's built-in PgBouncer** listens on port 6432 of the same host. [note] Turn it on
with the server parameter `pgbouncer.enabled` (no restart) [9].

- Its defaults are `pool_mode` transaction, `default_pool_size` 50, `max_client_conn` 5000,
  `server_idle_timeout` 600 s, `query_wait_timeout` 120 s [9]. [note]
- **Burstable SKUs (B1ms, B2s) do not get it** [10]. [note] On those, the app's own pool is the only pool,
  and its budget is the whole of §2.

When the app connects through a pooler, count each app pool's `max` against the pooler's client
limit. [waiting] Count the pooler's `default_pool_size` (per database and user) against `max_connections`.

## 4. Managed identity tokens

With Entra ID (Azure AD) authentication, the access token is the password [11]. [note] A user token lasts
up to an hour, a managed identity's up to 24 hours [11].

**Every new physical connection needs a valid token**, and an open connection is not
re-authenticated. [note] Microsoft does not state when the server checks the token. This is an inference
that holds in practice: authentication happens when a connection starts (secondary: Microsoft
Q&A [S1]).

- **Supply the password as a function the driver calls per new connection.** [waiting] Cache the token until
  shortly before it expires, so a connect never waits on a token fetch it did not need.
- **Keep connections warm (§5).** [check: pool-options, pool-limits; waiting] A token makes a cold connection cost more than a static password
  does.
- **Where the pool offers a maximum connection lifetime, it can be long.** [check: pool-options-off] Keep it under the token's
  lifetime only if something requires re-authentication (revoking a deleted user's access, which
  otherwise lasts until the token expires [11]).

## 5. Keeping connections warm

- **Set a client pool's idle timeout to 5 to 10 minutes.** [check: pool-options, pool-limits; waiting] It is the time a person may read a screen
  before their next press has to wait for a new connection.
- **If an operator sets the pooler's `client_idle_timeout`, keep the app pool's idle timeout below
  it.** [waiting] A pooler closes idle *client* connections only through that setting. It is off by default in
  PgBouncer, and "should be larger than the client-side connection lifetime settings" [5].
  (`server_idle_timeout` closes the pooler's own idle server connections, and does not touch the
  app's.)
- **Turn on TCP keepalive on the client, with an interval under the network path's idle limit.** [check: pool-keepalive]
  - Azure load balancers, public IP outbound paths, and NAT gateways drop an idle TCP flow after 4
    minutes by default. Microsoft recommends keepalives over longer timeouts [13] [14].
  - The server sends its own probes too. Azure Flexible Server defaults to `tcp_keepalives_idle`
    120 s, interval 30 s, count 9 [15]. Upstream leaves them at the OS default [2].
  - With the client side on as well, the client notices a dropped path before the next query.
- **Keep a minimum number of warm connections** where the pool supports one. [check: pool-keepalive] The first press after a
  quiet period then still finds an open connection.
- **Set a deadline of a few seconds for acquiring a connection**, after which the pool throws. [check: pool-options, pool-limits; waiting] Many
  pools wait forever by default (node-postgres does). An exhausted pool then hangs every request
  behind it instead of failing visibly.

## 6. Transactions

- **Every statement outside `BEGIN` is its own transaction** with an implicit commit [17]. [note] A sequence
  of autocommit statements is not atomic. An explicit transaction around one statement adds two round
  trips (`BEGIN`, `COMMIT`) and gains nothing.
- **A long open transaction holds locks and blocks cleanup.** [note] An open transaction "prevents vacuuming
  away recently-dead tuples that may be visible only to this transaction" and "can contribute to table
  bloat" [4]. This is the database's part of the reason for the core's rule against network I/O inside
  a transaction.
- **Set server-side limits on the database**, as a last safeguard: `statement_timeout`,
  `lock_timeout`, and `idle_in_transaction_session_timeout` (all off by default [4]). [check: schema-timeouts; waiting]
  - Set them with `ALTER DATABASE … SET` in a tracked migration. Every role that connects has them, and
    the setting works through a pooler, where a startup parameter does not (§3). A role's own value
    wins over the database's.
  - A value of a few seconds turns a hung request into an error instead of a held lock.

## 7. Fewer round trips per statement

- **Pipelining** sends several statements without waiting for each reply. [note] It saves latency for
  statements that do not depend on one another's results. It does not replace merging them into one
  statement. libpq has had a pipeline API since PostgreSQL 14, on any server that speaks the v3
  extended protocol [18]: "a 100-statement operation run on a server 300 ms round-trip-time away would
  take 30 seconds in network latency alone without pipelining; with pipelining it may spend as little
  as 0.3 s" [18].
- **Use one statement instead of many:** [check: query-per-item, query-in-loop]
  - a join or `WHERE id = ANY($1)` instead of a lookup per id
  - a multi-row `INSERT … VALUES (…), (…)` or `INSERT … SELECT` instead of an insert per row
  - `INSERT … ON CONFLICT … DO UPDATE` instead of a select, then an insert or update
  - `UPDATE … FROM (VALUES …)` for a set-based update
  - a CTE (`WITH … RETURNING`) where one write feeds the next

- **Prepared statements** are per session [19]. [note] They save parse and plan time on a complex query run
  often, and need the pooler support in §3. The plan is custom for the first five executions, then
  generic when that is not much costlier [19].

## 8. Indexes and plans

- An index serves `WHERE` and `JOIN` predicates and the conditions of `UPDATE` and `DELETE` [20]. [note] An
  index whose order matches `ORDER BY … LIMIT` serves a page without a sort.
- **Index foreign-key columns yourself.** [check: schema-fk-index] PostgreSQL does not. The referenced side has its primary key,
  but the referencing column needs an index of its own. With no index, each join and each cascading
  delete scans the child table.
- **Check the plan with `EXPLAIN (ANALYZE, BUFFERS)`** on data of realistic size [21]. [judgment: outside]
  - `ANALYZE` runs the statement, side effects included [22], so wrap a write in `BEGIN … ROLLBACK`.
  - A `Seq Scan` on a large table under a selective predicate means an index is missing.
- **Build an index on a populated table `CONCURRENTLY`**, through a tracked custom migration
  ([§7.4](CODING_STANDARDS.md#74-migrations)), so it does not block writes. [waiting]
- **Uniqueness spanning nullable columns must be `NULLS NOT DISTINCT`** (Postgres 15+). [check: schema-nulls-distinct] By default
  `null ≠ null`, so the database accepts two otherwise-identical rows that share a `null`:

  ```sql
  UNIQUE NULLS NOT DISTINCT (order_id, sku, variant)
  ```

## 9. Pagination

Page through a growing list with a keyset on a unique ordering, served by an index that matches it. [check: list-offset, limit-without-order; waiting]
An offset has two problems:

- "The rows skipped by an OFFSET clause still have to be computed inside the server; therefore a large
  OFFSET might be inefficient" [23].
- Rows inserted or deleted between pages shift an offset page, so a person sees duplicates or misses
  rows [S2].

```sql
CREATE INDEX order_created_id ON "order" (created_at DESC, id DESC);

SELECT id, number, created_at FROM "order"
WHERE (created_at, id) < ($1, $2)          -- the last row of the previous page
ORDER BY created_at DESC, id DESC
LIMIT 50;
```

With a keyset, a person cannot jump to page 7. [judgment: design] Offer "next" and "previous", or search.

## 10. Measuring

- **Per test:** [check: statement-counts; judgment] count statements at the driver for a representative request, and assert the count. The
  driver's reference file shows how. A count is the same on every run, and a timing varies.
- **In production:**
  - **`pg_stat_statements`** tracks each normalized statement's `calls`, `total_exec_time`, and
    `rows` [24]. [judgment: outside] Sort by `calls` to find a statement run per row (N+1 queries), and by
    `total_exec_time` to find the slow one. It needs `shared_preload_libraries` (a restart), and is an
    allow-listed extension on Azure.
  - **`log_min_duration_statement`** logs every statement over a threshold (off by default) [25]. [waiting] A few
    hundred milliseconds is a reasonable start for an app database. `auto_explain` logs their plans
    too [26].
  - **The app logs, per request, its duration and its statement count** (core §7.5), because
    `pg_stat_statements` cannot tell which request a statement served. [waiting]
