// The two rules of owner-scope, on throwaway apps.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/owner-scope/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const SCHEMA = `import { pgTable, text, uuid } from 'drizzle-orm/pg-core'
const owned = { ownerId: text('owner_id').notNull() }
export const order = pgTable('order', { id: uuid('id').primaryKey(), note: text('note'), token: text('token'), ...owned })
export const country = pgTable('country', { code: text('code').primaryKey() })
`
const REPO = `import { and, eq } from 'drizzle-orm'
import { conn } from '#/db'
import { country, order } from '#/db/schema'
const ownedBy = (context) => eq(order.ownerId, context.scope.ownerId)
export async function listOrders({ context }) {
  return conn(context).select().from(order).where(ownedBy(context))
}
`
const FNS = `import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { placeOrder } from './order'
const orderSchema = z.object({ note: z.string() })
`
const SERVICE = `export async function placeOrder({ context, input }) { return input.note }\n`

function findingsIn(files, settings = {}) {
  const app = tempDir('owner-scope')
  write(app, {
    'package.json': {},
    'tsconfig.json': { compilerOptions: { paths: { '#/*': ['./src/*'] } } },
    'src/db/index.ts': `export const conn = (context) => context.tx ?? db\n`,
    'src/db/schema.ts': SCHEMA,
    'src/order/order-repo.ts': REPO,
    'src/order/order.ts': SERVICE,
    ...files,
  })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const { findings, explain } = run({ app, settings })
  return {
    listed: findings.map(({ rule, at }) => [rule.split('/')[1], at]),
    messages: explain(findings),
  }
}
const repo = (code, settings) =>
  findingsIn({ 'src/order/order-repo.ts': REPO + code }, settings)
const fns = (code, more) =>
  findingsIn({ 'src/order/order-fns.ts': FNS + code, ...more })

test('a query that names the owner passes, however the owner gets there', () => {
  for (const code of [
    `export const findOrder = async ({ context, query }) => conn(context).select().from(order).where(and(eq(order.id, query.id), ownedBy(context)))`,
    `export async function findOrder({ context: { scope, tx }, query }) { return conn({ tx }).query.order.findMany({ where: eq(order.ownerId, scope.ownerId) }) }`,
    `export async function findOrder({ context, query }) { const { scope } = context; return conn(context).delete(order).where(limit(scope)) }`,
    // Whoever has the token may see the row.
    `export async function findByToken({ context, query }) { return conn(context).select().from(order).where(eq(order.token, query.token)) }`,
    // It belongs to nobody.
    `export async function listCountries({ context }) { return conn(context).select().from(country) }`,
    // It asks another finder of the module.
    `export async function findFirst({ context }) { const rows = await listOrders({ context }); return rows[0] }`,
    // Only the module itself can call it.
    `async function load(id) { return db.select().from(order).where(eq(order.id, id)) }`,
  ])
    assert.deepEqual(repo(code).listed, [], code)
})

test('a query on an owned table that names no owner is reported', () => {
  for (const code of [
    `export async function findOrder({ context, query }) { return conn(context).select().from(order).where(eq(order.id, query.id)) }`,
    `export const findOrder = async ({ query }) => db.query.order.findFirst({ where: eq(order.id, query.id) })`,
    `export async function findOrder({ context, query }) { await conn(context).delete(order).where(eq(order.id, query.id)) }`,
    // It selects the owner, and limits nothing by it.
    `export async function findOrder({ context: { tx }, query }) { return tx.select({ ownerId: order.ownerId }).from(order).where(eq(order.id, query.id)) }`,
  ]) {
    const { listed, messages } = repo(code)
    assert.deepEqual(
      listed,
      [['missing-scope', 'src/order/order-repo.ts#findOrder']],
      code,
    )
    assert.match(messages[0], /order-repo\.ts:8 findOrder .*`order`.*§7\.2/)
  }
})

test('a table that nobody limits yet counts once the settings name it', () => {
  const files = {
    'src/order/order-repo.ts': `import { order } from '#/db/schema'
export async function listOrders({ context }) { return context.tx.select().from(order) }\n`,
  }
  assert.deepEqual(findingsIn(files).listed, [])
  assert.deepEqual(findingsIn(files, { owned: ['order'] }).listed, [
    ['missing-scope', 'src/order/order-repo.ts#listOrders'],
  ])
  assert.throws(() => findingsIn(files, { own: [] }), /no setting "own"/)
})

const HANDLER = `.handler(({ data, context }) => placeOrder({ context, input: data }))\n`

test('an entry whose input somebody checks passes', () => {
  for (const validator of [
    `.validator(orderSchema)`,
    `.validator((data) => orderSchema.parse(data))`,
    `.validator((id: string) => { if (!id) throw new Error('no id'); return id })`,
  ])
    assert.deepEqual(
      fns(`export const placeOrderFn = createServerFn()${validator}${HANDLER}`)
        .listed,
      [],
      validator,
    )
  // It takes no input.
  assert.deepEqual(
    fns(
      `export const listFn = createServerFn().handler(({ context }) => list(context))\n`,
    ).listed,
    [],
  )
  // The service checks it.
  assert.deepEqual(
    fns(
      `export const placeOrderFn = createServerFn().validator((data: Order) => data)${HANDLER}`,
      {
        'src/order/order.ts': `import { z } from 'zod'
export async function placeOrder({ context, input }) { return z.object({ note: z.string() }).parse(input) }\n`,
      },
    ).listed,
    [],
  )
})

test('an entry whose input nobody checks is reported', () => {
  for (const [chain, why] of [
    [`.validator((data: Order) => data)`, /only gives its argument back/],
    [`.validator((data) => data as Order)`, /only gives its argument back/],
    [``, /has no validator/],
  ]) {
    const { listed, messages } = fns(
      `export const placeOrderFn = createServerFn()${chain}${HANDLER}`,
    )
    assert.deepEqual(
      listed,
      [['unvalidated-input', 'src/order/order-fns.ts#placeOrderFn']],
      chain,
    )
    assert.match(messages[0], why)
  }
})

test('a check by hand in the service counts, and a rule of the domain does not', () => {
  const service = (check) =>
    fns(
      `export const placeOrderFn = createServerFn().validator((data: Order) => data)${HANDLER}`,
      {
        'src/order/order.ts': `export async function placeOrder({ context, input }) { assertOrder(input); return input }
function assertOrder(input) { if (${check}) throw new Error('no') }\n`,
      },
    ).listed.length
  assert.equal(service(`typeof input.note !== 'string'`), 0)
  assert.equal(service(`!input.lines.length`), 1)
})

test('a route handler that hands the body on needs a check too', () => {
  const route = (handler) => ({
    'src/routes/api/orders.ts': `import { createFileRoute } from '@tanstack/react-router'
import { placeOrder } from '#/order/order'
import { orderSchema } from '#/order/order-schema'
export const Route = createFileRoute('/api/orders')({ server: { handlers: { POST: async ({ request }) => ${handler} } } })\n`,
  })
  assert.deepEqual(
    findingsIn(
      route(`placeOrder({ context: {}, input: await request.json() })`),
    ).listed,
    [['unvalidated-input', 'src/routes/api/orders.ts#POST']],
  )
  for (const handler of [
    `placeOrder({ context: {}, input: orderSchema.parse(await request.json()) })`,
    `auth.handler(request)`,
  ])
    assert.deepEqual(findingsIn(route(handler)).listed, [], handler)
})
