import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { differencesFromSnapshot } from '../checks/postgres-schema/from-snapshot.mjs'
import { startPostgres } from './postgres.mjs'
import { ROOT, tempDir, write } from './support.mjs'

// `bare_name` names the schema of the extension in its body, which runs for each new index.
const EXTENSIONS = `CREATE EXTENSION citext;
CREATE EXTENSION unaccent;
CREATE FUNCTION bare_name(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT public.unaccent('public.unaccent', t) $$;`

let postgres
let app
let sql
before(async () => {
  postgres = await startPostgres()
  app = tempDir('snapshot')
  symlinkSync(join(ROOT, 'node_modules'), join(app, 'node_modules'))
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    'drizzle.config.ts': `export default {
  out: './drizzle',
  schema: './schema.ts',
  dialect: 'postgresql',
}
`,
    'schema.ts': `import { sql } from 'drizzle-orm'
import { check, customType, index, integer, pgEnum, pgSchema, pgTable, serial, text, timestamp, unique, uniqueIndex, varchar } from 'drizzle-orm/pg-core'
const citext = customType({ dataType: () => 'citext' })
export const state = pgEnum('state', ['open', 'done'])
export const team = pgTable('team', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  slug: citext('slug'),
}, (t) => [index('team_bare').on(sql\`bare_name(\${t.name})\`), index('team_plain').on(sql\`plain_name(\${t.name})\`), uniqueIndex('team_name').on(sql\`lower(\${t.name})\`)])
export const task = pgTable('task', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  teamId: integer('team_id').notNull().references(() => team.id),
  state: state('state').default('open').notNull(),
  tags: text('tags').array(),
  made: timestamp('made', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index('task_state').on(t.state).concurrently(), index('task_team').on(t.teamId).where(sql\`\${t.state} = 'open'\`), check('id_positive', sql\`\${t.id} > 0\`), unique('u').on(t.teamId, t.id)])
const audit = pgSchema('audit')
export const log = audit.table('log', { id: integer('id').primaryKey(), taskId: integer('task_id').references(() => task.id) })
`,
  })
  execFileSync(
    process.execPath,
    ['node_modules/drizzle-kit/bin.cjs', 'generate'],
    { cwd: app, stdio: 'pipe' },
  )
  const [file] = readdirSync(join(app, 'drizzle')).filter((f) =>
    f.endsWith('.sql'),
  )
  // Drizzle Kit makes no schema that the code does not export, so an app writes it.
  // The same holds for a function that an index calls.
  sql = `CREATE SCHEMA audit;\n${EXTENSIONS}\nCREATE FUNCTION plain_name(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(t) $$;\n${readFileSync(join(app, 'drizzle', file), 'utf8').replace('INDEX CONCURRENTLY', 'INDEX')}`
})
after(() => postgres?.stop())

const find = async (text) => {
  const client = await postgres.database(text)
  const found = await differencesFromSnapshot({ client, app })
  const { rows } = await client.query(
    "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE 'was%'",
  )
  assert.equal(rows[0].n, 0, 'the database is as it was')
  return found.map((r) => r.at)
}
const edited = (from, to) => {
  assert.ok(sql.includes(from), `${from} is not in ${sql}`)
  return sql.replace(from, to)
}

test('the generated SQL passes', async () => {
  assert.deepEqual(await find(sql), [])
})

test("an index that calls a function of the app's own passes", async () => {
  assert.match(sql, /CREATE INDEX "team_plain" ON "team" [^;]*plain_name\(/)
  assert.deepEqual(await find(sql), [])
  // The function is still where the migration put it.
  const client = await postgres.database(sql)
  await differencesFromSnapshot({ client, app })
  const { rows } = await client.query(
    "SELECT pronamespace::regnamespace::text AS at FROM pg_proc WHERE proname = 'plain_name'",
  )
  assert.deepEqual(rows, [{ at: 'public' }])
})

test('a migration that was edited by hand is found', async () => {
  for (const [from, to, at] of [
    ['varchar(80)', 'varchar(90)', 'public.team.name'],
    ["'open', 'done'", "'open', 'done', 'late'", 'public.state'],
    ['"tags" text[],', '', 'public.task.tags'],
    ['"tags" text[],', '"tags" text[], "extra" text,', 'public.task.extra'],
    [
      'CREATE INDEX "task_team"',
      'CREATE INDEX "other"',
      'public.task.task_team',
    ],
  ])
    assert.deepEqual(await find(edited(from, to)), [at])
})

test('SQL that Drizzle has no builder for passes', async () => {
  assert.deepEqual(
    await find(`${sql};
CREATE EXTENSION IF NOT EXISTS hstore;
CREATE TABLE archive (id int);
CREATE INDEX task_by_hand ON task (made) INCLUDE (state);
ALTER TABLE task ALTER CONSTRAINT task_team_id_team_id_fk DEFERRABLE INITIALLY DEFERRED;
DROP INDEX team_name;
CREATE UNIQUE INDEX team_name ON team (lower(name)) NULLS NOT DISTINCT;
CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id int);`),
    [],
  )
})

test('an app without Drizzle Kit is not compared', async () => {
  const client = await postgres.database(sql)
  assert.deepEqual(
    await differencesFromSnapshot({ client, app: tempDir('no-kit') }),
    [],
  )
})

test('the role that owns the database, and no more, can compare', async () => {
  const client = await postgres.database()
  const { rows } = await client.query('SELECT current_database() AS name')
  await client.query(
    `CREATE FUNCTION of_another_role() RETURNS int LANGUAGE sql AS 'SELECT 1'; CREATE ROLE plain; ALTER DATABASE ${rows[0].name} OWNER TO plain; SET ROLE plain; ${sql}`,
  )
  assert.deepEqual(await differencesFromSnapshot({ client, app }), [])
})

test('a table that Drizzle Kit renamed keeps the old name of its key and its sequence', async () => {
  // As if the first migration had made the table under another name.
  const renamed = (more = '') =>
    find(
      `${sql.replaceAll('"team"', '"crew"')}\nALTER TABLE crew RENAME TO team;
ALTER TABLE task RENAME CONSTRAINT task_team_id_crew_id_fk TO task_team_id_team_id_fk;${more}`.replaceAll(
        'task_team_id_team_id_fk" FOREIGN',
        'task_team_id_crew_id_fk" FOREIGN',
      ),
    )
  assert.deepEqual(await renamed(), [])
  assert.deepEqual(
    await renamed(
      'ALTER TABLE team DROP CONSTRAINT crew_pkey, ADD CONSTRAINT crew_pkey PRIMARY KEY (id, name);'.replace(
        'DROP CONSTRAINT crew_pkey,',
        'DROP CONSTRAINT crew_pkey CASCADE,',
      ),
    ),
    ['public.task.task_team_id_team_id_fk', 'public.team.team_pkey'],
  )
  assert.deepEqual(
    await renamed(
      "CREATE SEQUENCE other; ALTER TABLE team ALTER id SET DEFAULT nextval('other');",
    ),
    ['public.team.id'],
  )
})
