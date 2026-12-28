---
name: drizzle
title: Drizzle ORM on node-postgres
summary: The pool module, eager loading and joins instead of N+1, batched reads and multi-row writes, partial selects, counts, keyset pages, indexes in the schema, transactions with `context.tx`, concurrency limits, and a statement-counting test, with code for drizzle-orm 0.45 on `pg`. Read it when a change writes a query, a data-access module, a transaction, or the database client.
---

# Drizzle ORM on node-postgres

The Drizzle and node-postgres (`pg`) mechanics behind the core's [§7.5 Round trips and
connections](CODING_STANDARDS.md#75-round-trips-and-connections). The PostgreSQL facts
behind the numbers are in
[`CODING_STANDARDS.postgres.md`](CODING_STANDARDS.postgres.md).

The examples target **drizzle-orm 0.45** (relational queries v1) on **pg 8**, the versions
every project that uses this standard runs. drizzle-orm 1.0 (release candidate) changes the
relational query syntax, and §11 lists what changes. [note] A number in brackets is a source in
[`docs/sources/drizzle.md`](https://github.com/arcdev1/coding-standards/blob/main/docs/sources/drizzle.md).

## 1. The database client: one pool, configured

Build **one** `Pool` at module load in the database client module (`src/db/index.ts`,
server-only), and hand it to Drizzle. [check: pool-outside-db, pool-config, pool-options; waiting] Never call `drizzle(connectionString)` in deployed
code. It builds a pool with every `pg` default, including the 10-second idle timeout.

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
  // The pool does not close idle clients below this number (pg-pool 3.14 has `min`).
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

- **Leave `maxLifetimeSeconds` off** unless credentials must be re-checked. [check: pool-options-off]
- **Set `allowExitOnIdle` only in scripts and tests.** [check: pool-options-off]
- **`min` keeps connections once opened.** [note] It does not open them at boot.
- **Behind a pooler, keep the idle timeout under the pooler's `client_idle_timeout`** when an
  operator sets one (PgBouncer leaves it off). [waiting]

**Server-side timeouts** (`statement_timeout`, `lock_timeout`,
`idle_in_transaction_session_timeout`) belong to the database. [check: schema-timeouts] Set them in one tracked migration,
which names no role and no database, so it runs on every host:

```sql
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET statement_timeout = %L', current_database(), '10s');
  EXECUTE format('ALTER DATABASE %I SET lock_timeout = %L', current_database(), '3s');
  EXECUTE format('ALTER DATABASE %I SET idle_in_transaction_session_timeout = %L', current_database(), '15s');
END $$;
```

- **The login that migrates must own the database,** or have its owner's role. [judgment: outside]
- **A connection that is open keeps its old value.** [note] The setting starts with the next connection.
- **The connection that migrates needs longer limits.** [waiting] An index on a large table can take more than
  ten seconds, and an app that waits for an advisory lock at start can wait longer than three. Run
  `SET statement_timeout = 0` and `SET lock_timeout = 0` on it first, and reset both before it goes
  back to the pool.
- **`lock_timeout` also ends a wait for an advisory lock.** [judgment: design] An app that takes one chooses the value with
  that wait in mind.
- **A copy made with `TEMPLATE`, or a restore from a plain dump, does not have the setting.** [note]

`pg` can also send them as pool options. [check: pool-options-off] Use the pool options only on a direct connection,
because `pg` sends them as startup parameters. PgBouncer rejects those unless they are listed
in its `ignore_startup_parameters`, and then ignores them.

**Managed identity (Entra, IAM).** [waiting] `password` takes a function. `pg` calls it in each new
client's connect handshake, so it runs once per new physical connection. Cache the token and
refresh it shortly before it expires:

```ts
const pool = new Pool({
  host, user, database, ssl: true,
  password: () => tokens.current(), // async; cached, refreshed ahead of expiry
  // … the options above …
})
```

**A second pool** (an audit writer with its own small budget): build it the same way, name it
for its role, and count it in the budget. [waiting]

**Tests:** [check: test-pool] build their pool with a small `max` and `allowExitOnIdle: true`. The core caps
workers at eight, and each worker has a pool.

## 2. Related rows: one statement, not N+1

N+1 queries means one query for the parents, then one more per parent row: [note]

```ts
// ✗ one query for the orders, then one per order
const orders = await db.select().from(order).where(eq(order.ownerId, ownerId))
for (const o of orders) {
  o.lines = await db.select().from(orderLine).where(eq(orderLine.orderId, o.id))
}
```

Load the children with the parents. [check: query-per-item, query-in-loop] The relational query API compiles the whole tree to
**a single SQL statement** [1]:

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

Or use a join, when the result is flat and bounded by its parent [2]: [note]

```ts
const lines = await db
  .select({ number: order.number, sku: orderLine.sku, quantity: orderLine.quantity })
  .from(order)
  .innerJoin(orderLine, eq(orderLine.orderId, order.id))
  .where(and(eq(order.id, orderId), ownerClause(scope)))
  .orderBy(asc(orderLine.position))
```

A `limit` on a join counts joined rows, so it leaves out some of the last parent's children. [check: limit-on-join]
To page parents with their children, limit the parents (the relational query above).

When the parents come from elsewhere (another module, an earlier step), fetch the children for
all of them in **one** query by key, and group them in memory: [check: query-per-item, query-in-loop]

```ts
const lines = await db
  .select()
  .from(orderLine)
  .where(inArray(orderLine.orderId, orderIds))
const byOrder = Map.groupBy(lines, (l) => l.orderId)
```

`inArray` with an empty array matches nothing. [waiting] Skip the query when `orderIds` is empty.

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
if (!row) throw new AppError('CONFLICT', 'Someone else changed this order.')
```

To replace an owned collection
([§7.2](CODING_STANDARDS.md#72-data-access-modules-repositories)), use one `DELETE` and one
multi-row `INSERT`, never a statement per child. [waiting]

## 4. Read only what the caller shows

- **Select columns** with `db.select({ … })`, or with `columns: { … }` in a relational query. [waiting; judgment]
  Drizzle selects them in SQL, so the rest never leaves the database [1].
- **Count in SQL** with `db.$count(table, filter)`, which wraps `count(*)` [4], never with
  `(await db.select().from(t)).length`. [check: count-in-sql] It also works as a subquery column, so a list and its
  per-row counts are one statement:

  ```ts
  db.select({
    ...getTableColumns(project),
    openTasks: db.$count(task, and(eq(task.projectId, project.id), eq(task.status, 'open'))),
  }).from(project).orderBy(asc(project.name), asc(project.id)).limit(50)
  ```

- **Test existence** with `limit(1)` on a selected key, or `exists()` in a `where`,
  never by loading the rows. [check: count-in-sql]
- **Filter in SQL.** [waiting] Write a date range, a status, or an owner scope as a `where` clause on an
  indexed column, never as a `.filter()` after a fetch.

## 5. Pages

For a list a person scrolls or pages through, use a cursor over a unique, indexed ordering [6], as below. [check: list-offset, limit-without-order; waiting]
Offset pagination needs an `orderBy` with a unique tie-breaker, and slows as the offset grows [5].

Carry the cursor's timestamp as text, at the column's full precision. [check: cursor-precision] PostgreSQL stores microseconds
and a JavaScript `Date` holds milliseconds, so a `Date` cursor can skip rows from the same
millisecond.

```ts
export function listOrders(opts: {
  context: { scope: OwnerScope; tx?: Transaction }
  query: { after?: { cursorAt: string; id: string }; limit: number }
}) {
  const { after, limit } = opts.query
  return conn(opts.context)
    .select({
      id: order.id,
      number: order.number,
      createdAt: order.createdAt, // for display
      cursorAt: sql<string>`${order.createdAt}::text`, // for the next page's `after`
    })
    .from(order)
    .where(
      and(
        ownerClause(opts.context.scope),
        after
          ? sql`(${order.createdAt}, ${order.id}) < (${after.cursorAt}::timestamptz, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(order.createdAt), desc(order.id))
    .limit(limit)
}
```

## 6. Indexes live in the schema

Give every column a frequent query filters, joins, or sorts on an index in the table definition,
so `db:generate` emits it [7]. [check: schema-fk-index; judgment: outside] **Add the index on a foreign key yourself.** Drizzle emits only the
key's constraint.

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

Build an index on a populated table `CONCURRENTLY`, in a tracked custom migration
([§7.4](CODING_STANDARDS.md#74-migrations)). [waiting]

## 7. Transactions

- **Use one transaction per unit of work.** [check: one-statement-transaction; judgment] The outermost caller opens it and passes it down as
  `context.tx`. A tenant check, a rate-limit spend, and the write they guard share one
  `BEGIN … COMMIT`:

  ```ts
  export async function placeOrder({ context, input }: PlaceOrderArgs) {
    const opened = !context.tx
    const placed = await inTransaction(context, async (tx) => {
      const ctx = { ...context, tx }
      await assertAccountActive(ctx)
      await spendRateLimit(ctx, 'place-order')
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

  When `placeOrder` opened the transaction, `inTransaction` has committed by the time it returns,
  so the send starts after the commit. When `placeOrder` used a caller's transaction, that caller
  schedules the send after its own commit.

- **Never let the callback call anything outside the process.** [check: call-in-transaction] Put no `await mail.send`, no
  `fetch`, and no PDF render inside `db.transaction(…)`. The callback holds a pooled client and
  its locks until it returns. Put the send in one of these places:
  - after the transaction
  - on the after-response register, as above
  - in an outbox row the callback inserts, when the send must happen exactly once with the write
- **Make session settings transaction-local.** [check: session-setting; waiting] Write a row-level security setting as
  `select set_config('app.tenant_id', ${tenantId}, true)`, the first statement in the transaction.
  Never use a session-level `SET` (see the PostgreSQL reference on transaction-mode poolers).
- **Abort with a throw.** [check: transaction-result] `tx.rollback()` throws to roll back. An app error thrown from the
  callback does the same ([§5.2](CODING_STANDARDS.md#52-return-values)). Nested
  `tx.transaction(…)` is a savepoint [8].
- **Use no transaction for a single statement.** [check: one-statement-transaction] `db.transaction` around one `insert` adds a
  `begin` and a `commit`, two round trips. The exception is a transaction-local setting the
  statement depends on (the row-level security tenant id above).

## 8. Concurrency and round trips

- **Outside a transaction, run independent reads together:** [waiting]

  ```ts
  const [account, terms, firstRun] = await Promise.all([
    findAccount(ctx), findTermsState(ctx), findFirstRun(ctx),
  ])
  ```

  Each call checks out its own pool client. This costs one round trip instead of three, and up to
  three connections from the budget.
- **Inside a transaction, reduce the number of statements (§2 to §4).** [judgment: design] A `tx` is one client, and
  `pg` sends one query at a time on a client by default [9]. The statements run in turn, so
  `Promise.all` over `tx` calls saves nothing.
- **Leave pipelining until the statement count is right.** [judgment: outside] It is opt-in from pg 8.23
  (`pipeline: true` on the pool or client), and sends queued queries without waiting for each
  reply [9]. It helps a checked-out client that issues independent statements. It does nothing for
  `pool.query`, and Drizzle 0.45 does not depend on it.
- **`db.batch()` is not available on node-postgres** [10]. [note] The batch API belongs to other drivers.
- **Prepared statements** (`.prepare('name')` with `sql.placeholder`) save Drizzle's query building
  and the server's planning on a complex query that runs often [11]. [note] They are per connection.
  Behind a transaction-mode pooler they need `max_prepared_statements` above 0 (Azure's built-in
  PgBouncer ships 0).

## 9. A test that counts statements

The `statement-counts` check ships a counter. [check: statement-counts; judgment] It counts at the `pg` client, so it sees `begin`,
`commit`, and a raw `pool.query` too. Assert the exact number for each representative request, and list
the request in `.standards.json`:

```ts
import { assertStatementCount } from '../../standards/statement-counts/count.mjs'

it('loads an order page in four statements whatever its line count', async () => {
  const { context, orderId } = await seedOrder({ lines: 25 })

  // begin, set_config(tenant), the order with its lines, commit;
  // a query per line would make 28.
  const page = await assertStatementCount({
    request: 'src/order/order-fns.ts#getOrderFn',
    statements: 4,
    run: () => getOrder({ context, query: { orderId } }),
  })
  expect(page.lines).toHaveLength(25)
})
```

- **Call it with `await` in the test itself.** [check: statement-count-test] A call in a helper, a `try` or an `if` does not count.
- **Seed more than one child row**, so N+1 queries show as a count that grows. [waiting]
- **A lower count fails too.** [check: statement-counts] Lower the number in the test, so the gain is kept.

In production, Drizzle's logger feeds a per-request counter [12]. [waiting] Keep the count in an
`AsyncLocalStorage` store opened by a request middleware, and log it with the request's duration
(core §7.5).

## 10. Gotchas

- **Name the columns a caller needs.** [check: columns-false] `columns: { secret: false }` returns every other column, a
  set that grows.
- **Put a `limit` inside `with` to bound the children too.** [waiting] In a relational query with `with` on a
  one-to-many relation, the outer `limit` limits only the parents.

## 11. drizzle-orm 1.0

The 1.0 release candidate replaces `relations()` with `defineRelations()`, takes
object `where` filters in relational queries (`where: { id: 1 }`), and adds a
`drizzle-orm/postgres` driver with pipelining and `db.batch()` [13]. [note] The rules here
stay the same. The syntax of §2 and §5 changes when a project moves to 1.0.
