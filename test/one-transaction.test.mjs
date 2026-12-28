import assert from 'node:assert/strict'
import { test } from 'node:test'

import { writesApart } from '../checks/tanstack-lint/one-transaction.mjs'
import { linter } from './data-rules.mjs'

const count = linter(writesApart)
const writer = (body, context = '{ tx?: Tx }') =>
  `export async function save({ context, query }: { context: ${context}; query: { id: number } }) {
  ${body}\n}\n`
const two = (handle) =>
  `await ${handle}.insert(order).values({} as any)
  await ${handle}.insert(line).values({ id: query.id })`

test('two writes on a handle that opens no transaction are reported', async () => {
  for (const body of [
    two('db'),
    two('conn(context)'),
    `const q = conn(context)\n  ${two('q')}`,
    `const q = context.tx ?? db\n  ${two('q')}`,
    `await db.delete(line).where(eq(line.orderId, query.id))
     await db.insert(line).values({ id: 1 })`,
    `if (query.id) await db.delete(line).where(eq(line.id, 1))
     return db.update(order).set({ title: '' }).where(eq(order.id, 1))`,
  ])
    assert.equal(await count(writer(body)), 1, body)
})

test('a transaction, one statement and writes that exclude each other pass', async () => {
  for (const body of [
    `return inTransaction(context, async (tx) => { ${two('tx')} })`,
    `return db.transaction(async (tx) => { ${two('conn({ tx })')} })`,
    'await db.insert(line).values({ id: 1 })',
    `if (query.id) { await db.insert(line).values({ id: 1 }); return }
     await db.update(line).set({ id: 2 }).where(eq(line.id, 1))`,
    `if (query.id) return db.insert(line).values({ id: 1 })
     return db.update(line).set({ id: 2 }).where(eq(line.id, 1))`,
    `if (query.id) await db.insert(line).values({ id: 1 })
     else await db.update(line).set({ id: 2 }).where(eq(line.id, 1))`,
    `await db.delete(line).where(eq(line.id, 1))
     await db.delete(order).where(eq(order.id, 1))`,
    `const seen = new Map<number, number>()
     seen.delete(1)
     await db.insert(line).values({ id: 1 })`,
  ])
    assert.equal(await count(writer(body)), 0, body)
  assert.equal(await count(writer(two('conn(context)'), '{ tx: Tx }')), 0)
  assert.equal(await count(writer(two('context.tx'), '{ tx: Tx }')), 0)
})
