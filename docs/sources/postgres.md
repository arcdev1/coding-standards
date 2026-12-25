# PostgreSQL evidence and sources

The sources behind [`standard/references/postgres.md`](../../standard/references/postgres.md). The sync
does not vendor this file.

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
