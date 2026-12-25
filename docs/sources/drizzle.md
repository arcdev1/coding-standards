# Drizzle sources

The sources behind [`standard/references/drizzle.md`](../../standard/references/drizzle.md). The sync
does not vendor this file.

## Sources

Primary: the Drizzle and node-postgres documentation, and the drizzle-orm source.

1. Drizzle, Relational queries ("a single SQL statement is outputted by Drizzle") —
   https://orm.drizzle.team/docs/rqb
2. Drizzle, Joins — https://orm.drizzle.team/docs/joins
3. Drizzle, Insert (multi-row values, `onConflictDoUpdate`) —
   https://orm.drizzle.team/docs/insert
4. Drizzle, Query utils (`$count`) — https://orm.drizzle.team/docs/query-utils
5. Drizzle, Limit/offset pagination —
   https://orm.drizzle.team/docs/guides/limit-offset-pagination
6. Drizzle, Cursor-based pagination —
   https://orm.drizzle.team/docs/guides/cursor-based-pagination
7. Drizzle, Indexes and constraints —
   https://orm.drizzle.team/docs/indexes-constraints
8. Drizzle, Transactions — https://orm.drizzle.team/docs/transactions
9. node-postgres, Pool API — https://node-postgres.com/apis/pool; Client API —
   https://node-postgres.com/apis/client; Pooling —
   https://node-postgres.com/features/pooling; Transactions —
   https://node-postgres.com/features/transactions; Pipelining —
   https://node-postgres.com/features/pipelining; Connecting (dynamic password) —
   https://node-postgres.com/features/connecting
10. Drizzle, Batch API — https://orm.drizzle.team/docs/batch-api
11. Drizzle, Query performance (prepared statements) —
    https://orm.drizzle.team/docs/perf-queries
12. Drizzle, Logging — https://orm.drizzle.team/docs/goodies; drizzle-orm 0.45
    `node-postgres/session.js`, whose transaction sends `begin`, `commit`, and
    `rollback` through `execute`, and so through the logger.
13. Drizzle, Relations v1 to v2 — https://orm.drizzle.team/docs/relations-v1-v2;
    v1.0.0-rc.6 release notes —
    https://orm.drizzle.team/docs/latest-releases/drizzle-orm-v1rc6
