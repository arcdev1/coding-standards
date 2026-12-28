import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { editedWithoutVersion } from '../checks/postgres-schema/edited.mjs'
import { startPostgres } from './postgres.mjs'

let postgres
before(async () => (postgres = await startPostgres()))
after(() => postgres?.stop())

const existing = new Set(['public.order', 'public.note'])
const find = async (edited) =>
  (
    await editedWithoutVersion({
      client: await postgres.database(
        'CREATE TABLE "order" (id int, version int NOT NULL DEFAULT 0); CREATE TABLE note (id int)',
      ),
      edited,
      existing,
    })
  ).map((r) => r.at)

test('a table that people edit needs a lock column', async () => {
  assert.deepEqual(await find(['order', 'public.note']), [
    'public.note.version',
  ])
})

test('a table with one passes, and so does a table that nobody lists', async () => {
  assert.deepEqual(await find(['order']), [])
  assert.deepEqual(await find([]), [])
})

test('a name that is no table is an error', async () => {
  await assert.rejects(find(['ordr']), /public\.ordr, which is not in/)
})
