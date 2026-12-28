// Checks a migrated PostgreSQL database against the schema rules of the Arcnovus
// coding standard (schema.sql beside this file).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The app calls assertSchemaStandard() from one test, which any test
// runner can run, and names the tables it does not own in .standards.json.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { editedWithoutVersion } from './edited.mjs'
import { differencesFromSnapshot } from './from-snapshot.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
// This file is <app>/standards/postgres-schema/index.mjs.
const APP = resolve(HERE, '../..')
const readJson = (file) =>
  existsSync(join(APP, file))
    ? JSON.parse(readFileSync(join(APP, file), 'utf8'))
    : {}

const FIXES = {
  'standards/schema-boolean':
    'No boolean columns: use an enum, an ordinal `position`, or a nullable foreign key (§7.1).',
  'standards/schema-position':
    'An ordinal `position` is a non-null smallint in a unique key with its parent (§7.1).',
  'standards/schema-nulls-distinct':
    'Two rows that share a null both pass this unique key: declare it NULLS NOT DISTINCT, or add WHERE <column> IS NOT NULL when a row without the value is outside the rule (§7.1).',
  'standards/schema-version':
    'A lock column is `version integer NOT NULL DEFAULT 0` (§7.3).',
  'standards/schema-hand-edited':
    'The SQL of a migration differs from what Drizzle Kit generates. Correct it with a new migration that `pnpm db:generate --custom` starts (§7.4).',
  'standards/schema-fk-index':
    'Add an index that starts with the foreign key columns, or with those of them that are unique in the parent table (§7.5).',
  'standards/schema-state-values':
    'A text column with this name takes any word. Give it an enum type, or a CHECK that lists its values (§7.1).',
  'standards/schema-event-time':
    "A null in this column has to mean both 'has not happened' and 'time unknown'. Keep the state in a status column (an enum, or text with a CHECK that lists its values), and add a CHECK that names both, such as CHECK (deleted_at IS NULL OR status = 'deleted') (§7.1).",
  'standards/schema-timeouts': `Without these limits one stuck statement can hold a connection or a lock for good. Set each on the database, in a migration that \`pnpm db:generate --custom\` makes. It reaches every role and names none (§7.5):
  DO $$ BEGIN ${[
    ['statement_timeout', '10s'],
    ['lock_timeout', '3s'],
    ['idle_in_transaction_session_timeout', '15s'],
  ]
    .map(
      ([name, value]) =>
        `EXECUTE format('ALTER DATABASE %I SET ${name} = %L', current_database(), '${value}');`,
    )
    .join(' ')} END $$;
  A test database that is copied with TEMPLATE, or loaded from a plain dump, loses them: build it with the migrations.`,
}

/**
 * The tables .standards.json says another tool owns, as `schema.table`. Throws on
 * an entry with no reason, or a table the database does not have.
 */
function notOwnedTables(existing) {
  const entries =
    readJson('.standards.json').checks?.['postgres-schema']?.notOwned ?? []
  const names = new Set()
  for (const { tables, reason } of entries) {
    if (!Array.isArray(tables) || !reason?.trim())
      throw new Error(
        '.standards.json: each notOwned entry of postgres-schema needs `tables` and a `reason`.',
      )
    for (const table of tables) {
      const name = table.includes('.') ? table : `public.${table}`
      if (!existing.has(name))
        throw new Error(
          `.standards.json: notOwned names ${name}, which is not in the database. Remove it.`,
        )
      names.add(name)
    }
  }
  return names
}

/** { rule: Set(at) }: the violations standards-baseline.json allows. */
function allowedByRule() {
  const { seeded = {}, exempt = [] } = readJson('standards-baseline.json')
  const allowed = {}
  for (const rule of Object.keys(FIXES))
    allowed[rule] = new Set([
      ...Object.keys(seeded[rule] ?? {}),
      ...exempt.filter((e) => e.rule === rule).map((e) => e.at),
    ])
  return allowed
}

export async function assertSchemaStandard({ client }) {
  const sql = readFileSync(join(HERE, 'schema.sql'), 'utf8')
  const { rows } = await client.query(sql)
  const tables = new Set(
    rows.filter((r) => r.rule === 'table').map((r) => r.table_name),
  )
  if (tables.size === 0)
    throw new Error(
      'The database has no tables: run this test against the migrated test database.',
    )
  const notOwned = notOwnedTables(tables)
  const { checks = {} } = readJson('.standards.json')
  const more = [
    ...(await editedWithoutVersion({
      client,
      edited: checks['postgres-schema']?.edited ?? [],
      existing: tables,
    })),
    ...(await differencesFromSnapshot({
      client,
      app: APP,
      settings: checks.migrations ?? {},
    })),
  ]
  const found = [...rows, ...more].filter(
    (r) => r.rule !== 'table' && !notOwned.has(r.table_name),
  )

  // `standards-sync.mjs --baseline` runs this test to collect what it finds.
  if (process.env.STANDARDS_FINDINGS) {
    writeFileSync(
      process.env.STANDARDS_FINDINGS,
      JSON.stringify(found.map(({ rule, at }) => ({ rule, at }))),
    )
    return
  }

  const allowed = allowedByRule()
  const problems = Object.entries(FIXES).flatMap(([rule, fix]) => {
    const here = found.filter((r) => r.rule === rule)
    const fresh = here.filter((r) => !allowed[rule].has(r.at))
    const stale = [...allowed[rule]].filter(
      (at) => !here.some((r) => r.at === at),
    )
    return [
      ...(fresh.length ? [`${rule}: ${fix}`] : []),
      ...fresh.map((r) => `  ${r.at}${r.detail ? ` (${r.detail})` : ''}`),
      ...stale.map(
        (at) =>
          `${rule}: standards-baseline.json lists ${at}, which now complies. Run \`node scripts/standards-sync.mjs --baseline\`.`,
      ),
    ]
  })
  if (problems.length > 0)
    throw new Error(
      `The schema breaks the coding standard:\n${problems.join('\n')}`,
    )
}
