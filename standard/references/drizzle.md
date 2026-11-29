---
name: drizzle
title: Drizzle ORM on node-postgres
summary: The pool module, eager loading and joins instead of N+1, batched reads and multi-row writes, partial selects, counts, keyset pages, indexes in the schema, transactions with `context.tx`, concurrency limits, and a statement-counting test, with code for drizzle-orm 0.45 on `pg`. Read it when a change writes a query, a data-access module, a transaction, or the database client.
---

# Drizzle ORM on node-postgres

The Drizzle and node-postgres (`pg`) mechanics behind the core's
[§7.5 Round trips and connections](CODING_STANDARDS.md#75-round-trips-and-connections).
The PostgreSQL facts the numbers rest on are in
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md). The examples target
**drizzle-orm 0.45** (relational queries v1) on **pg 8**, the line every consumer runs;
drizzle-orm 1.0 (release candidate) changes the relational query syntax, and §11
notes what moves. Sources are listed at the end.

## 1. The database client: one pool, configured

The database client module (`src/db/index.ts`, server-only) builds **one** `Pool` at
module load and hands it to Drizzle. Never call `drizzle(connectionString)` in
deployed code: it builds a pool with every `pg` default, including the 10-second
idle timeout.

```ts
import '@tanstack/react-start/server-only'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from './schema'

const pool = new Pool({
  connectionString: env.databaseUrl,
  // From the connection budget in docs/ops (CODING_STANDARDS.postgres.md §2).
  max: env.dbPoolMax,
  // pg's default is 10 s: a person who reads for 11 s pays a new connection.
  idleTimeoutMillis: 5 * 60_000,
  // Below the pool's floor, idle clients are not closed (pg-pool 3.14 has `min`).
  min: 1,
  // Socket keepalive, under the 4-minute idle drop of cloud load balancers and NAT.
  keepAlive: true,
  keepAliveInitialDelayMillis: 60_000,
  // pg's default is 0, wait forever; fail fast when the pool is exhausted.
  connectionTimeoutMillis: 5_000,
})

// An idle client can still emit an error; without a listener, node crashes.
pool.on('error', (err) => logger.error({ err }, 'idle pg client error'))

export const db = drizzle({ client: pool, schema })
```

| Option                      | `pg` default          | Set to                                   |
| --------------------------- | --------------------- | ---------------------------------------- |
| `max`                       | 10                    | the budget's per-process share           |
| `idleTimeoutMillis`         | 10 000 (10 s)         | 5 to 10 minutes                          |
| `min`                       | 0                     | 1 (keeps one warm connection)            |
| `keepAlive`                 | off                   | `true`, with a delay under 4 minutes     |
| `connectionTimeoutMillis`   | 0 (no timeout)        | a few seconds                            |
| `maxLifetimeSeconds`        | 0 (off)               | off, unless credentials must be re-checked |
| `allowExitOnIdle`           | off                   | scripts and tests only                   |

`min` keeps connections once opened; it does not open them at boot. Behind a pooler,
the idle timeout stays under the pooler's `client_idle_timeout` when an operator sets
one (PgBouncer leaves it off).

**Server-side timeouts** (`statement_timeout`, `lock_timeout`,
`idle_in_transaction_session_timeout`) belong to the app's database role, set once in
a tracked migration (`ALTER ROLE app SET statement_timeout = '10s'`). `pg` can send
them as pool options, but it sends them as startup parameters, which PgBouncer
rejects unless they are listed in its `ignore_startup_parameters`, and then ignores;
use the pool options only on a direct connection.

**Managed identity (Entra, IAM).** `password` takes a function, which `pg` calls in
each new client's connect handshake, so it runs once per new physical connection.
Cache the token and refresh it shortly before it expires:

```ts
const pool = new Pool({
  host, user, database, ssl: true,
  password: () => tokens.current(), // async; cached, refreshed ahead of expiry
  // … the options above …
})
```

**A second pool** (an audit writer with its own small budget) is built the same way,
named for its role, and counted in the budget.

**Tests** build their pool with a small `max` (the core caps workers at eight, and
each worker has a pool) and `allowExitOnIdle: true`.

## 2. Related rows: one statement, not N+1

The N+1 shape is a query per parent row:

```ts
// ✗ one query for the orders, then one per order
const orders = await db.select().from(order).where(eq(order.ownerId, ownerId))
for (const o of orders) {
  o.lines = await db.select().from(orderLine).where(eq(orderLine.orderId, o.id))
}
```

Load the children with the parents. The relational query API compiles the whole
tree to **a single SQL statement** [1]:

```ts
// ✓ one statement
const orders = await db.query.order.findMany({
  columns: { id: true, number: true, status: true },
  where: (o, { eq }) => eq(o.ownerId, ownerId),
  with: { lines: { columns: { sku: true, quantity: true } } },
  orderBy: (o, { desc }) => [desc(o.createdAt), desc(o.id)],
  limit: 50,
})
```

or with a join, when the result is flat and bounded by its parent [2]:

```ts
const lines = await db
  .select({ number: order.number, sku: orderLine.sku, quantity: orderLine.quantity })
  .from(order)
  .innerJoin(orderLine, eq(orderLine.orderId, order.id))
  .where(and(eq(order.id, orderId), ownerClause(scope)))
  .orderBy(asc(orderLine.position))
```

A `limit` on a join counts joined rows, so it cuts the last parent's children short;
to page parents with their children, limit the parents (the relational query above).

When the parents come from elsewhere (another module, an earlier step), fetch the
children for all of them in **one** query by key and group in memory:

```ts
const lines = await db
  .select()
  .from(orderLine)
  .where(inArray(orderLine.orderId, orderIds)) // one statement for every order
const byOrder = Map.groupBy(lines, (l) => l.orderId)
```

`inArray` with an empty array matches nothing; skip the query when `orderIds` is
empty.

## 3. Writes: one statement for many rows

```ts
// ✓ one INSERT … VALUES (…), (…), (…)
await tx.insert(orderLine).values(
  input.lines.map((l, position) => ({ orderId, position, ...l })),
)

// ✓ an upsert in one statement, instead of a select then an insert or update [3]
await tx
  .insert(rateBucket)
  .values({ key, tokens: capacity - 1, refilledAt: now })
  .onConflictDoUpdate({
    target: rateBucket.key,
    set: { tokens: sql`${rateBucket.tokens} - 1` },
  })

// ✓ RETURNING instead of a re-read
const [row] = await tx
  .update(order)
  .set({ ...fields, version: sql`${order.version} + 1` })
  .where(and(eq(order.id, id), eq(order.version, expectedVersion)))
  .returning({ id: order.id, version: order.version })
```

The wholesale replace of an owned collection
([§7.2](CODING_STANDARDS.md#72-data-access-modules-repositories)) is one `DELETE`
and one multi-row `INSERT`, never a statement per child.

## 4. Read only what the caller shows

- **Select columns** with `db.select({ … })` or `columns: { … }` in a relational
  query; Drizzle selects them in SQL, so the rest never leaves the database [1].
- **Count in SQL** with `db.$count(table, filter)`, a wrapper of `count(*)` [4],
  never `(await db.select().from(t)).length`. It also works as a subquery column, so
  a list and its per-row counts are one statement:

  ```ts
  db.select({
    ...getTableColumns(project),
    openTasks: db.$count(task, and(eq(task.projectId, project.id), eq(task.status, 'open'))),
  }).from(project).orderBy(asc(project.name), asc(project.id)).limit(50)
  ```

- **Test existence** with `limit(1)` on a selected key, or `exists()` in a `where`,
  never by loading the rows.
- **Filter in SQL.** A date range, a status, an owner scope: each is a `where`
  clause on an indexed column, never a `.filter()` after a fetch.

## 5. Pages

Offset pagination needs an `orderBy` with a unique tie-breaker and slows as the offset
grows [5]. A list a person scrolls or pages through uses a cursor over a unique,
indexed ordering [6]:

```ts
export function listOrders(opts: {
  context: { scope: OwnerScope; tx?: Transaction }
  query: { after?: { createdAt: Date; id: string }; limit: number }
}) {
  const { after, limit } = opts.query
  return conn(opts.context)
    .select({ id: order.id, number: order.number, createdAt: order.createdAt })
    .from(order)
    .where(
      and(
        ownerClause(opts.context.scope),
        after
          ? or(
              lt(order.createdAt, after.createdAt),
              and(eq(order.createdAt, after.createdAt), lt(order.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(order.createdAt), desc(order.id))
    .limit(limit)
}
```

## 6. Indexes live in the schema

Every column a frequent query filters, joins, or sorts on gets an index in the table
definition, so `db:generate` emits it [7]. **Drizzle emits a foreign key's constraint,
not an index on it**; add the index yourself.

```ts
export const order = pgTable(
  'order',
  {
    id: uuid().primaryKey().defaultRandom(),
    ownerId: uuid().notNull().references(() => party.id),
    status: orderStatus().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_owner_id_idx').on(t.ownerId), // the FK, and the owner-scope clause
    // Serves `ORDER BY created_at DESC, id DESC` too: PostgreSQL scans it backwards.
    index('order_owner_created_idx').on(t.ownerId, t.createdAt, t.id),
  ],
)
```

An index on a populated table is built `CONCURRENTLY` in a tracked custom migration
([§7.4](CODING_STANDARDS.md#74-migrations)).

## 7. Transactions

- **One transaction per unit of work**, opened by the outermost caller that owns the
  work and passed down as `context.tx`. Every data-access function resolves its
  connection with `conn(context)` (`context?.tx ?? db`) and every writer with
  `inTransaction(context, work)`, which enlists in `context.tx` or opens one
  ([§7.2](CODING_STANDARDS.md#72-data-access-modules-repositories)). A gate check, a
  rate-limit spend, and the write they guard then share one `BEGIN … COMMIT`:

  ```ts
  export async function placeOrder({ context, input }: PlaceOrderArgs) {
    // Enlists in a caller's context.tx, or opens the one transaction.
    const opened = !context.tx
    const placed = await inTransaction(context, async (tx) => {
      const ctx = { ...context, tx }
      await assertAccountActive(ctx)          // runs on tx, opens nothing
      await spendRateLimit(ctx, 'place-order') // runs on tx, opens nothing
      return insertOrder({ context: ctx, query: { input } })
    })
    // Only the caller that opened the transaction knows it has committed.
    if (opened)
      afterResponse(() => notifyOrderPlaced({ context, query: { orderId: placed.id } }), {
        onFailure: (err) => markNotificationFailed({ context, query: { orderId: placed.id, err } }),
      })
    return placed
  }
  ```

  When `placeOrder` opened the transaction, `inTransaction` has committed by the time
  it returns, so the send starts after the commit. When it enlisted in a caller's
  transaction, that caller schedules the send after its own commit.

- **Nothing in the callback leaves the process.** No `await mail.send`, no `fetch`,
  no PDF render inside `db.transaction(…)`. The callback holds a pooled client and
  its locks until it returns. The send goes after the transaction, or onto the
  after-response queue as above, or, when it must happen exactly once with the
  write, into an outbox row the callback inserts.
- **Session settings are transaction-local.** A row-level security setting is
  `select set_config('app.tenant_id', ${tenantId}, true)` as the first statement in
  the transaction, never a session-level `SET` (see the PostgreSQL reference on
  transaction-mode poolers).
- **Abort with a throw.** `tx.rollback()` throws to roll back; an app error thrown
  from the callback does the same ([§5.2](CODING_STANDARDS.md#52-return-values)).
  Nested `tx.transaction(…)` is a savepoint [8].
- **A single statement needs no transaction.** `db.transaction` around one `insert`
  adds a `begin` and a `commit`, two round trips. The exception is a transaction-local
  setting the statement depends on (the row-level security tenant id above).

## 8. Concurrency and round trips

- **Outside a transaction, independent reads run together:**

  ```ts
  const [account, terms, firstRun] = await Promise.all([
    findAccount(ctx), findTermsState(ctx), findFirstRun(ctx),
  ])
  ```

  Each call checks out its own pool client, so this costs one round trip instead of
  three, and up to three connections from the budget.
- **Inside a transaction, statements run in turn.** A `tx` is one client, and `pg`
  sends one query at a time on a client by default [9], so `Promise.all` over `tx`
  calls saves nothing. Reduce the number of statements instead (§2 to §4).
- **Pipelining** is opt-in from pg 8.23 (`pipeline: true` on the pool or client) and
  sends queued queries without waiting for each reply [9]. It helps a checked-out
  client issuing independent statements; it does nothing for `pool.query`, and
  Drizzle 0.45 does not depend on it. Treat it as a later optimization, after the
  statement count is right.
- **`db.batch()` is not available on node-postgres** [10]; the batch API belongs to
  other drivers.
- **Prepared statements** (`.prepare('name')` with `sql.placeholder`) save Drizzle's
  query building and the server's planning on a hot, complex query [11]. They are
  per connection, and behind a transaction-mode pooler they need
  `max_prepared_statements` above 0 (Azure's built-in PgBouncer ships 0).

## 9. A test that counts statements

Drizzle's logger sees every statement Drizzle sends, `begin`, `commit`, and
`rollback` included [12]. Count them per test, and assert the budget of each
representative request:

```ts
// src/test/statement-counter.ts
import type { Logger } from 'drizzle-orm/logger'

export class StatementCounter implements Logger {
  statements: string[] = []
  logQuery(query: string) {
    this.statements.push(query)
  }
  reset() {
    this.statements = []
  }
}

// the test database client, built once per worker
export const counter = new StatementCounter()
export const db = drizzle({ client: testPool, schema, logger: counter })
```

```ts
it('loads an order page in four statements whatever its line count', async () => {
  const { context, orderId } = await seedOrder({ lines: 25 })
  await drainAfterResponse() // the seed's after-response work is not this request's
  counter.reset()

  await getOrderPage({ context, query: { orderId } })

  // begin, set_config(tenant), the order with its lines, commit;
  // a query per line would make 28.
  expect(counter.statements).toHaveLength(4)
})
```

Seed more than one child row, so an N+1 shows as a count that grows. The counter is
shared by the worker, so drain the after-response register before `reset()`, or
work a previous step started is counted against this request. A statement
issued outside Drizzle (a raw `pool.query`, a library with its own `pg` client) is
not logged; count those at the `pg` client, or route them through `db.execute`.

In production, the same logger interface feeds a per-request counter: keep the count
in an `AsyncLocalStorage` store opened by a request middleware, and log it with the
request's duration (core §7.5).

## 10. Gotchas

- `findFirst` for a by-id read hides a duplicate; data-access reads use `findMany`
  ([§7.2](CODING_STANDARDS.md#72-data-access-modules-repositories)).
- `columns: { secret: false }` returns every other column, a growing set; name the
  columns a caller needs instead.
- A relational query with `with` on a one-to-many relation and a `limit` limits the
  parents; put a `limit` inside `with` to bound the children too.

## 11. drizzle-orm 1.0

The 1.0 release candidate replaces `relations()` with `defineRelations()`, takes
object `where` filters in relational queries (`where: { id: 1 }`), and adds a
`drizzle-orm/postgres` driver with pipelining and `db.batch()` [13]. The rules here
hold; the syntax of §2 and §5 changes when a project moves.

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
