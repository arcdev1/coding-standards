---
name: postgres
title: PostgreSQL
summary: Connection cost, pool sizing against `max_connections`, poolers (PgBouncer, Azure's built-in one) and their transaction-mode limits, managed identity tokens, transactions, indexes, pagination, and how to measure statements. Read it when a change opens a connection, configures a pool, writes a query, or adds a transaction.
---

# PostgreSQL reference

The PostgreSQL mechanics behind the core's
[§7.5 Round trips and connections](CODING_STANDARDS.md#75-round-trips-and-connections),
for any stack that talks to PostgreSQL. The core states the rule and its reason; this
file states how the rule is met on PostgreSQL, and why the numbers are what they are.
Each section cites its sources at the end of the file. Driver and ORM mechanics live in
their own reference files.

## 1. A connection is a process

PostgreSQL forks a new backend process for every connection [1]. A new connection
therefore costs a TCP handshake, a TLS handshake, the authentication exchange, and a
process start on the server, before the first statement runs. On a managed server
reached over the internet or a VNet, that is tens to hundreds of milliseconds: on
2257etc's Azure Flexible Server (Entra token authentication, about 22 ms away), a
cold connection added 45 to 130 ms to the first request after a pause [E1].

- **Every connection costs memory, idle or not.** Some shared structures are sized
  directly from `max_connections` [2], and each sort or hash in each session may use
  up to `work_mem` (4 MB by default), so "the total memory used could be many times
  the value of `work_mem`" [3]. Azure states it plainly: each connection,
  "regardless of whether it's idle or active, consumes a significant amount of
  resources" [10].
- **Short-lived connections burn CPU.** Azure reports high CPU from connections that
  live under 60 seconds [10]. Open a pool once; never connect per request.
- **More connections is not more throughput.** Past a point, extra active
  connections contend for CPU, locks, and cache lines, and throughput falls [16]. A
  common starting point for the number of *active* connections the server can use
  well is `(cores × 2) + effective spindles` (community wiki, dated) [16]; Azure
  suggests a pooler pool of 2 to 5 connections per vCore [10].

## 2. The connection budget

`max_connections` defaults to 100 and changes only at server start [2]. Some slots are
held back: `superuser_reserved_connections` (default 3) and `reserved_connections`
(default 0) [2]. On Azure Flexible Server a further 15 are reserved for replication
and monitoring, so the user limit is lower than the headline [10]:

| Azure SKU | vCores / RAM | `max_connections` | User connections |
| --------- | ------------ | ----------------- | ---------------- |
| B1ms      | 1 / 2 GiB    | 50                | 35               |
| B2s       | 2 / 4 GiB    | 429               | 414              |
| D2s / D2ds| 2 / 8 GiB    | 859               | 844              |
| D4        | 4 / 16 GiB   | 1,718             | 1,703            |

Write the budget in the repository's operations notes as a sum, with each term named:

```
user connections (B1ms)                       35
  app replicas (max 2) × main pool max (10)   20
  app replicas (max 2) × audit pool max (2)    4
  migration job                                1
  admin / psql headroom                        3
  total                                       28  ≤ 35 ✓
```

Re-run the sum whenever a replica count, a pool `max`, or the SKU changes. A shared
development server is a budget too: every preview, worktree, and test worker that
opens a pool draws from the same 100 default connections [E2], which is why the core
caps test workers ([§11](CODING_STANDARDS.md#11-testing)).

Microsoft advises against raising `max_connections` above the SKU default; put a
pooler in front instead [10].

## 3. Poolers and transaction mode

A pooler (PgBouncer, or a managed one) multiplexes many client connections onto few
server connections. Its pool mode decides when a server connection goes back to the
pool [5]:

- **session** (PgBouncer's default): when the client disconnects. Safe for
  everything, saves nothing for a long-lived app pool.
- **transaction**: when each transaction ends. The mode that saves connections, and
  Azure's built-in PgBouncer default [9].
- **statement**: after each statement; multi-statement transactions are refused.

Transaction mode "breaks a few session-based features", and works only "when the
application cooperates" [6]. Under it, the next transaction may run on a different
server connection, so anything that outlives a transaction is lost or leaks to
another client. Never, under transaction mode [6]:

- `SET` / `RESET` at session level. Use `SET LOCAL`, or
  `set_config(name, value, true)`, inside the transaction. Both last only until the
  transaction ends [7][8]. A row-level security tenant id is set this way:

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
- Startup parameters PgBouncer does not track, such as `statement_timeout` sent by a
  driver at connect: PgBouncer refuses the connection unless the parameter is listed
  in `ignore_startup_parameters` (Azure: `pgbouncer.ignore_startup_parameters`), and
  then ignores it [5]. Set such limits on the role instead (§6).

Protocol-level named prepared statements (what a driver sends when it prepares a
query) work in transaction mode only when `max_prepared_statements` is above 0:
PgBouncer then re-prepares them on whichever server connection the client gets. The
upstream default is 200 since 1.24 [5][12]; **Azure's built-in PgBouncer ships it at
0** [9], so a driver that prepares statements fails there until it is raised.

**Azure Flexible Server's built-in PgBouncer** listens on port 6432 of the same host,
turned on with the server parameter `pgbouncer.enabled` (no restart) [9]. Its
defaults: `pool_mode` transaction, `default_pool_size` 50, `max_client_conn` 5000,
`server_idle_timeout` 600 s, `query_wait_timeout` 120 s [9]. **Burstable SKUs (B1ms,
B2s) do not get it** [10]; on those, the app's own pool is the only pool, and its
budget is the whole of §2.

When the app talks through a pooler, each app pool's `max` counts against the
pooler's client limit, and the pooler's `default_pool_size` (per database and user)
counts against `max_connections`.

## 4. Managed identity tokens

With Entra ID (Azure AD) authentication, the access token is the password [11]. A
user token lives up to an hour, a managed identity's up to 24 hours [11]. Microsoft
does not state when the server checks the token; the inference that holds in
practice is that authentication happens when a connection starts, so **every new
physical connection needs a valid token**, and an open connection is not
re-authenticated (secondary: Microsoft Q&A [S1]).

- Supply the password as a function the driver calls per new connection, and cache
  the token until shortly before it expires, so a connect never waits on a token
  fetch it did not need.
- This makes a cold connection more expensive than with a static password, which is
  one more reason to keep connections warm (§5).
- Where the pool offers a maximum connection lifetime, keep it under the token's
  lifetime only if something requires re-authentication (revoking a deleted user's
  access, which otherwise lasts until the token expires [11]); otherwise the lifetime
  can be long.

## 5. Keeping connections warm

- **Idle timeout in minutes.** A client pool's idle timeout is the time a person may
  read a screen before their next press pays for a new connection. Set it to 5 to 10
  minutes. A pooler closes idle *client* connections only through
  `client_idle_timeout`, off by default in PgBouncer, which "should be larger than
  the client-side connection lifetime settings" [5]; if an operator sets it, keep the
  app pool's idle timeout below it. (`server_idle_timeout` closes the pooler's own
  idle server connections, and does not touch the app's.)
- **TCP keepalive on, with an interval under the path's idle limit.** Azure load
  balancers, public IP outbound paths, and NAT gateways drop an idle TCP flow after 4
  minutes by default, and Microsoft recommends keepalives over longer timeouts [13]
  [14]. The server sends its own probes too: Azure Flexible Server defaults to
  `tcp_keepalives_idle` 120 s, interval 30 s, count 9 [15], where upstream leaves
  them at the OS default [2]. Enable the client side as well, so a dropped path is
  noticed by the client rather than at the next query.
- **A floor of warm connections** where the pool supports one, so the first press
  after a quiet spell still finds an open connection.
- **Acquiring a connection has a deadline** of a few seconds, after which the pool
  throws. Many pools wait forever by default (node-postgres does), so an exhausted
  pool hangs every request behind it instead of failing visibly.

## 6. Transactions

- **Every statement outside `BEGIN` is its own transaction** with an implicit commit
  [17]. A sequence of autocommit statements is not atomic, and an explicit
  transaction around one statement adds two round trips (`BEGIN`, `COMMIT`) and buys
  nothing.
- **A long open transaction holds locks and blocks cleanup.** An open transaction
  "prevents vacuuming away recently-dead tuples that may be visible only to this
  transaction" and "can contribute to table bloat" [4]. This is the database half of
  the core's no-network-I/O-inside-a-transaction rule.
- **Set server-side limits** as a backstop on the app's role:
  `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout`
  (all off by default [4]), with `ALTER ROLE app SET …` in a tracked migration. A
  value of a few seconds turns a hung request into an error instead of a held lock,
  and a role setting works through a pooler where a startup parameter does not
  (§3).

## 7. Fewer round trips per statement

- **Pipelining** sends several statements without waiting for each reply. libpq has
  had a pipeline API since PostgreSQL 14, on any server that speaks the v3 extended
  protocol [18]: "a 100-statement operation run on a server 300 ms round-trip-time
  away would take 30 seconds in network latency alone without pipelining; with
  pipelining it may spend as little as 0.3 s" [18]. Pipelining saves latency for
  statements that do not depend on one another's results; it does not replace
  merging them into one statement.
- **One statement over many:** a join or `WHERE id = ANY($1)` instead of a lookup
  per id; a multi-row `INSERT … VALUES (…), (…)` or `INSERT … SELECT` instead of an
  insert per row; `INSERT … ON CONFLICT … DO UPDATE` instead of a select then an
  insert or update; `UPDATE … FROM (VALUES …)` for a set-based update; a CTE
  (`WITH … RETURNING`) where one write feeds the next.
- **Prepared statements** are per session [19]. They save parse and plan time on a
  complex query run often, and need the pooler support in §3. The plan is custom for
  the first five executions, then generic when that is not much costlier [19].

## 8. Indexes and plans

- An index serves `WHERE` and `JOIN` predicates and the conditions of `UPDATE` and
  `DELETE` [20], and an index whose order matches `ORDER BY … LIMIT` serves a page
  without a sort.
- **PostgreSQL does not index foreign-key columns for you.** The referenced side has
  its primary key; the referencing column needs an index of its own, or each join
  and each cascading delete scans the child table.
- **Check the plan with `EXPLAIN (ANALYZE, BUFFERS)`** on data of realistic size
  [21]. `ANALYZE` runs the statement, side effects included [22], so wrap a write in
  `BEGIN … ROLLBACK`. A `Seq Scan` on a large table under a selective predicate is
  the missing index.
- **Build an index on a populated table `CONCURRENTLY`**, through a tracked custom
  migration ([§7.4](CODING_STANDARDS.md#74-migrations)), so it does not block writes.

## 9. Pagination

"The rows skipped by an OFFSET clause still have to be computed inside the server;
therefore a large OFFSET might be inefficient" [23]. Rows inserted or deleted between
pages also shift an offset page, so a person sees duplicates or misses rows [S2]. Page
through a growing list with a keyset on a unique ordering, served by an index that
matches it:

```sql
CREATE INDEX order_created_id ON "order" (created_at DESC, id DESC);

SELECT id, number, created_at FROM "order"
WHERE (created_at, id) < ($1, $2)          -- the last row of the previous page
ORDER BY created_at DESC, id DESC
LIMIT 50;
```

The cost of a keyset is that a person cannot jump to page 7; offer "next" and
"previous", or search.

## 10. Measuring

- **Per test:** count statements at the driver for a representative request (the
  driver's reference file shows how), and assert the count. A count is
  deterministic; a timing is not.
- **In production:**
  - `pg_stat_statements` tracks each normalized statement's `calls`,
    `total_exec_time`, and `rows` [24]. It needs `shared_preload_libraries` (a
    restart) and is an allow-listed extension on Azure. Sort by `calls` to find a
    statement run per row (the N+1 signature), and by `total_exec_time` to find the
    slow one.
  - `log_min_duration_statement` logs every statement over a threshold (off by
    default) [25]; `auto_explain` logs their plans too [26]. A few hundred
    milliseconds is a reasonable start for an app database.
  - The app logs, per request, its duration and its statement count (core §7.5),
    because `pg_stat_statements` cannot tell which request a statement served.

## Evidence

- **[E1] 2257etc, 2026-11-29.** Every navigation made four sequential gate server
  calls before its loaders; each read issued 14 overhead statements (gate transaction,
  rate-limit spend, read-audit insert) around 4 to 10 of real work; the pools kept
  node-postgres's 10 s idle default, so a person reading for 15 s returned to a cold
  TLS plus Entra connection on two pools; an invite email was sent inside the request.
  The database server's hourly CPU peaked at 25 % with every credit left, and the app
  used 0.075 of its 0.5 cores: the cost was round trips. Navigations took 140 to 480
  ms warm and up to 780 ms after a pause; running the gate calls concurrently cut
  modeled navigations to 150 to 255 ms.
- **[E2] Studio preview hosts.** The shared development Postgres's 100 default
  connections, not memory, is the binding limit on concurrent previews, so each
  preview's pool is capped.
- **[E3] dance-rehearsal.** Its local rules ban per-item queries in loops and
  in-memory time-range filtering, both repeated review findings.

## Sources

Primary unless marked. PostgreSQL pages are the current (19) manual.

1. PostgreSQL, How Connections Are Established —
   https://www.postgresql.org/docs/current/connect-estab.html
2. PostgreSQL, Connections and Authentication (`max_connections`, reserved slots,
   `tcp_keepalives_*`) —
   https://www.postgresql.org/docs/current/runtime-config-connection.html
3. PostgreSQL, Resource Consumption (`work_mem`) —
   https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-WORK-MEM
4. PostgreSQL, Client Connection Defaults (`idle_in_transaction_session_timeout`,
   `statement_timeout`, `lock_timeout`) —
   https://www.postgresql.org/docs/current/runtime-config-client.html
5. PgBouncer, Configuration (`pool_mode`, `max_prepared_statements`,
   `server_idle_timeout`) — https://www.pgbouncer.org/config.html
6. PgBouncer, Features (what each pool mode supports) —
   https://www.pgbouncer.org/features.html
7. PostgreSQL, `SET` — https://www.postgresql.org/docs/current/sql-set.html
8. PostgreSQL, Configuration Settings Functions (`set_config`) —
   https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADMIN-SET
9. Microsoft, PgBouncer in Azure Database for PostgreSQL —
   https://learn.microsoft.com/en-us/azure/postgresql/connectivity/concepts-pgbouncer
10. Microsoft, Limits in Azure Database for PostgreSQL (maximum connections) —
    https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-limits#maximum-connections;
    and Connection pooling best practices —
    https://learn.microsoft.com/en-us/azure/postgresql/connectivity/concepts-connection-pooling-best-practices
11. Microsoft, Microsoft Entra authentication with Azure Database for PostgreSQL —
    https://learn.microsoft.com/en-us/azure/postgresql/security/security-entra-concepts
12. PgBouncer, Changelog (1.21 adds protocol-level prepared statements; 1.24 default
    200) — https://www.pgbouncer.org/changelog.html
13. Microsoft, Load Balancer TCP reset and idle timeout —
    https://learn.microsoft.com/en-us/azure/load-balancer/load-balancer-tcp-reset
14. Microsoft, NAT gateway resource (TCP idle timeout) —
    https://learn.microsoft.com/en-us/azure/nat-gateway/nat-gateway-resource
15. Microsoft, TCP settings server parameters —
    https://learn.microsoft.com/en-us/azure/postgresql/parameters/parameters-connections-authentication-tcp-settings
16. PostgreSQL wiki (community, last edited 2014), Number Of Database Connections —
    https://wiki.postgresql.org/wiki/Number_Of_Database_Connections
17. PostgreSQL, `BEGIN` (autocommit) —
    https://www.postgresql.org/docs/current/sql-begin.html
18. PostgreSQL, libpq Pipeline Mode —
    https://www.postgresql.org/docs/current/libpq-pipeline-mode.html
19. PostgreSQL, `PREPARE` — https://www.postgresql.org/docs/current/sql-prepare.html
20. PostgreSQL, Indexes: Introduction —
    https://www.postgresql.org/docs/current/indexes-intro.html
21. PostgreSQL, Using EXPLAIN — https://www.postgresql.org/docs/current/using-explain.html
22. PostgreSQL, `EXPLAIN` — https://www.postgresql.org/docs/current/sql-explain.html
23. PostgreSQL, LIMIT and OFFSET —
    https://www.postgresql.org/docs/current/queries-limit.html
24. PostgreSQL, pg_stat_statements —
    https://www.postgresql.org/docs/current/pgstatstatements.html
25. PostgreSQL, Error Reporting and Logging (`log_min_duration_statement`) —
    https://www.postgresql.org/docs/current/runtime-config-logging.html#GUC-LOG-MIN-DURATION-STATEMENT
26. PostgreSQL, auto_explain — https://www.postgresql.org/docs/current/auto-explain.html

- S1. *Secondary:* Microsoft Q&A, handling Azure access-token rotation for
  PostgreSQL connections —
  https://learn.microsoft.com/en-us/answers/questions/5672223/how-can-we-handle-azure-access-token-rotation-refr
- S2. *Secondary:* Markus Winand, "No Offset" — https://use-the-index-luke.com/no-offset
