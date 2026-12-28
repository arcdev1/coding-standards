// The tables that people edit as a whole record, and that have no lock column (§7.3).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. Only the app knows which tables people edit, so `edited` in .standards.json
// lists them. schema.sql judges the column itself where a table has one.

const COLUMNS = `
SELECT n.nspname || '.' || c.relname AS name
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'version' AND NOT a.attisdropped
WHERE c.relkind IN ('r', 'p')`

/** One finding for each table of `edited` without a column `version`. */
export async function editedWithoutVersion({ client, edited, existing }) {
  if (!Array.isArray(edited) || edited.some((t) => typeof t !== 'string'))
    throw new Error(
      '.standards.json: `edited` of postgres-schema is a list of table names.',
    )
  if (edited.length === 0) return []
  const names = edited.map((t) => (t.includes('.') ? t : `public.${t}`))
  const unknown = names.find((name) => !existing.has(name))
  if (unknown)
    throw new Error(
      `.standards.json: edited names ${unknown}, which is not in the database. Remove it, or correct the name.`,
    )
  const { rows } = await client.query(COLUMNS)
  const locked = new Set(rows.map((r) => r.name))
  return names
    .filter((name) => !locked.has(name))
    .map((name) => ({
      rule: 'standards/schema-version',
      table_name: name,
      at: `${name}.version`,
      detail: 'is missing, and people edit this table',
    }))
}
