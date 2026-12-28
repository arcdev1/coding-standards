import assert from 'node:assert/strict'
import { test } from 'node:test'

import { missingUniqueKeys } from '../checks/tanstack-lint/unique-key.mjs'
import { linter } from './data-rules.mjs'

const TABLES = `import { integer, pgTable, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
export const plain = pgTable('plain', { id: integer('id').primaryKey(), email: text('email_address'), size: integer('size') })
export const column = pgTable('column', { id: integer('id').primaryKey(), email: text('email').unique() })
export const index = pgTable('index', { id: integer('id').primaryKey(), email: text('email') },
  (t) => [uniqueIndex('i').on(sql\`lower(\${t.email})\`)])
export const pair = pgTable('pair', { id: integer('id').primaryKey(), team: integer('team'), email: text('email') },
  (t) => [unique('p').on(t.team, t.email)])
`
const repo = (
  table,
  where = `eq(${table}.email, query.email)`,
) => `import { and, eq, gt } from 'drizzle-orm'
import { ${table} } from './keys'
import { db } from './tables'
export const findTaken = ({ query }: { query: { email: string } }) =>
  db.select().from(${table}).where(${where})
export const insertOne = ({ query }: { query: { email: string } }) =>
  db.insert(${table}).values({ id: 1, email: query.email })
export const deleteOne = ({ query }: { query: { email: string } }) =>
  db.delete(${table}).where(eq(${table}.email, query.email))
`
const service = ({ name, test = 'taken.length > 0', then = 'insertOne' }) =>
  `import { deleteOne, findTaken, insertOne } from './${name}-repo'
class AppError extends Error { constructor(public code: string, message: string) { super(message) } }
export async function add(query: { email: string }) {
  const taken = await findTaken({ query })
  if (${test}) throw new AppError('CONFLICT', 'This address is taken.')
  await ${then}({ query })
}
void [deleteOne, insertOne]
`
let made = 0
const run = async ({ table, where, files = {}, ...rest }) => {
  const name = `r${++made}`
  const count = linter(missingUniqueKeys)
  return count(service({ name, ...rest }), {
    'src/keys.ts': TABLES,
    [`src/${name}-repo.ts`]: repo(table, where),
    ...files,
  })
}

test('a pre-check with no unique key behind it is reported', async () => {
  assert.equal(await run({ table: 'plain' }), 1)
  assert.equal(await run({ table: 'plain', test: 'taken[0]' }), 1)
  assert.equal(await run({ table: 'plain', test: 'taken.length' }), 1)
})

test('a unique key in the schema or in a migration passes', async () => {
  for (const table of ['column', 'index', 'pair'])
    assert.equal(await run({ table }), 0, table)
  const files = {
    'drizzle/0001_key.sql':
      'CREATE UNIQUE INDEX CONCURRENTLY k ON "plain" (lower("email_address"));',
  }
  assert.equal(await run({ table: 'plain', files }), 0)
})

test('a conflict that is no duplicate passes', async () => {
  for (const other of [
    { then: 'deleteOne' },
    { test: 'taken.length >= 3' },
    { test: 'taken.length === 0' },
    { where: 'and(eq(plain.email, query.email), gt(plain.size, 1))' },
  ])
    assert.equal(await run({ table: 'plain', ...other }), 0)
})
