import assert from 'node:assert/strict'
import { test } from 'node:test'

import { timestampLocks } from '../checks/tanstack-lint/timestamp-lock.mjs'
import { linter } from './data-rules.mjs'

const count = linter(timestampLocks)
const save = (values, where) =>
  `export const save = (q: { id: number; at: Date; day: string; version: number }) =>
  db.update(order).set(${values}).where(${where}).returning({ id: order.id })\n`

test('an update that compares and sets a timestamp of any name is reported', async () => {
  const where = 'and(eq(order.id, q.id), eq(order.touched, q.at))'
  assert.equal(await count(save('{ touched: new Date() }', where)), 1)
  assert.equal(await count(save('{ touched: sql`now()` }', where)), 1)
})

test('a version, a key, a date and a limit in time are no timestamp lock', async () => {
  for (const [values, where] of [
    [
      '{ version: sql`${order.version} + 1`, touched: new Date() }',
      'and(eq(order.id, q.id), eq(order.version, q.version))',
    ],
    ["{ title: 'a' }", 'eq(order.touched, q.at)'],
    ['{ day: q.day }', 'eq(order.day, q.day)'],
    ['{ touched: q.at }', 'lt(order.touched, q.at)'],
  ])
    assert.equal(await count(save(values, where)), 0, `${values} ${where}`)
})
