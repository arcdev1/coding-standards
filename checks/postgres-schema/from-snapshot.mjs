// Compares the database that the migrations made with the one that Drizzle Kit's newest
// snapshot describes, so a migration whose SQL was edited by hand is found (§7.4).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The `migrations` check compares the snapshot with the schema in the code.
//
// Both are read in one round trip that is rolled back: the app's schemas get another name,
// Drizzle Kit's SQL for the snapshot builds new ones beside them, and nothing stays.
//
// SQL that Drizzle has no builder for is written by hand and allowed, so these pass: an
// index, constraint, trigger or table that only the database has, and DEFERRABLE, INCLUDE,
// NOT VALID, storage settings, and NULLS NOT DISTINCT on an index.

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const CONFIGS = ['ts', 'mts', 'js', 'mjs'].map((e) => `drizzle.config.${e}`)

/** The newest snapshot of the app's migrations, or undefined without Drizzle Kit. */
function newestSnapshot({ app, settings }) {
  const config =
    settings.config ?? CONFIGS.find((file) => existsSync(join(app, file)))
  if (!config || !existsSync(join(app, config))) return undefined
  const text = readFileSync(join(app, config), 'utf8')
  const out =
    settings.out ?? text.match(/^\s*out:\s*['"`]([^'"`$]+)['"`]/m)?.[1]
  const meta = join(app, dirname(config), out ?? 'drizzle', 'meta')
  if (!existsSync(join(meta, '_journal.json'))) return undefined
  const { entries } = JSON.parse(
    readFileSync(join(meta, '_journal.json'), 'utf8'),
  )
  const last = entries.at(-1)
  const file =
    last && join(meta, `${last.tag.match(/^\d+/)?.[0]}_snapshot.json`)
  return file && existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : undefined
}

const OWN = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
  AND n.nspname NOT LIKE 'was\\_%'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')`

/**
 * Every part of the schemas, as (side, kind, table_name, at, is, key). `key` is there for a
 * part that is the same under another name. When a table gets a new name, its primary key
 * and the sequence of a serial column keep their old ones, and Drizzle Kit renames neither.
 */
const parts = (side) => `
SELECT '${side}' AS side, 'column' AS kind, n.nspname || '.' || c.relname AS table_name,
  a.attname AS at,
  concat_ws(' ', format_type(a.atttypid, a.atttypmod),
    CASE WHEN a.attnotnull THEN 'not null' END,
    CASE WHEN a.attidentity <> '' THEN 'identity ' || a.attidentity::text END,
    CASE WHEN a.attgenerated <> '' THEN 'generated' END,
    'default ' || CASE WHEN o.is_own THEN 'its own sequence'
      ELSE pg_get_expr(d.adbin, d.adrelid) END) AS is,
  '' AS key
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
CROSS JOIN LATERAL (SELECT EXISTS (
  SELECT 1 FROM pg_depend s JOIN pg_class q ON q.oid = s.objid AND q.relkind = 'S'
  WHERE s.classid = 'pg_class'::regclass AND s.refclassid = 'pg_class'::regclass
    AND s.refobjid = c.oid AND s.refobjsubid = a.attnum AND s.deptype = 'a'
    AND pg_get_expr(d.adbin, d.adrelid) = format('nextval(%L::regclass)', q.oid::regclass)
) AS is_own) o
WHERE c.relkind IN ('r', 'p') AND ${OWN}
UNION ALL
SELECT '${side}', 'constraint', n.nspname || '.' || c.relname, k.conname,
  pg_get_constraintdef(k.oid), CASE WHEN k.contype = 'p' THEN 'primary key' END
FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE k.contype IN ('p', 'u', 'f', 'c') AND ${OWN}
UNION ALL
SELECT '${side}', 'index', n.nspname || '.' || c.relname, x.relname, pg_get_indexdef(x.oid), ''
FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_class x ON x.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE ${OWN} AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.oid AND k.conrelid = c.oid)
UNION ALL
SELECT '${side}', 'enum', n.nspname || '.' || c.typname, '',
  (SELECT string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = c.oid), ''
FROM pg_type c JOIN pg_namespace n ON n.oid = c.typnamespace
WHERE c.typtype = 'e' AND ${OWN};`

/** An extension's types and operators stay in sight, whatever schema holds them now. */
const PATH = `
SELECT set_config('search_path', concat_ws(', ', 'public', (
  SELECT string_agg(DISTINCT quote_ident(n.nspname), ', ')
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'public'
)), true);`

/**
 * The app's own functions and the extensions move along: Drizzle does not make them, an index
 * can call a function, and its body can name `public.unaccent`. An extension that cannot
 * move, or whose functions another role owns, stays on the search path. The new schema
 * then gets a function for each of its functions, which calls it, and its dictionaries.
 */
const RENAME = `
DO $standards$ DECLARE name text; routine text; extension text; BEGIN
  FOR name IN SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
  LOOP
    EXECUTE format('ALTER SCHEMA %I RENAME TO %I', name, 'was_' || name);
    EXECUTE format('CREATE SCHEMA %I', name);
    FOR extension IN SELECT e.extname FROM pg_extension e
      WHERE e.extnamespace = quote_ident('was_' || name)::regnamespace
    LOOP
      BEGIN
        EXECUTE format('ALTER EXTENSION %I SET SCHEMA %I', extension, name);
      EXCEPTION WHEN feature_not_supported OR insufficient_privilege THEN
        FOR routine IN SELECT format(
            'CREATE FUNCTION %I.%I(%s) RETURNS %s LANGUAGE sql %s AS $call$ SELECT %s(%s) $call$',
            name, p.proname, oidvectortypes(p.proargtypes), format_type(p.prorettype, NULL),
            CASE p.provolatile WHEN 'i' THEN 'IMMUTABLE' WHEN 's' THEN 'STABLE' ELSE 'VOLATILE' END,
            p.oid::regproc,
            (SELECT string_agg('$' || n, ', ') FROM generate_series(1, p.pronargs) n))
          FROM pg_proc p JOIN pg_depend d ON d.classid = 'pg_proc'::regclass
            AND d.objid = p.oid AND d.deptype = 'e'
          JOIN pg_extension e ON d.refclassid = 'pg_extension'::regclass AND d.refobjid = e.oid
          WHERE e.extname = extension AND p.prokind = 'f' AND NOT p.proretset
            AND NOT EXISTS (SELECT 1 FROM pg_type t WHERE t.typtype = 'p'
              AND (t.oid = p.prorettype OR t.oid = ANY (p.proargtypes)))
          UNION ALL
          SELECT format('CREATE TEXT SEARCH DICTIONARY %I.%I (%s)', name, t.dictname,
            concat_ws(', ', format('TEMPLATE = %s.%I', m.tmplnamespace::regnamespace, m.tmplname), t.dictinitoption))
          FROM pg_ts_dict t JOIN pg_ts_template m ON m.oid = t.dicttemplate
          JOIN pg_depend d ON d.classid = 'pg_ts_dict'::regclass
            AND d.objid = t.oid AND d.deptype = 'e'
          JOIN pg_extension e ON d.refclassid = 'pg_extension'::regclass AND d.refobjid = e.oid
          WHERE e.extname = extension
        LOOP EXECUTE routine; END LOOP;
      END;
    END LOOP;
    FOR routine IN SELECT p.oid::regprocedure::text FROM pg_proc p
      WHERE p.pronamespace = quote_ident('was_' || name)::regnamespace
        AND pg_has_role(p.proowner, 'USAGE') AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    LOOP
      EXECUTE format('ALTER ROUTINE %s SET SCHEMA %I', routine, name);
    END LOOP;
  END LOOP;
END $standards$;`

/** What Drizzle can say of a part: the words it has no builder for are left out. */
function expressible({ kind, is }) {
  if (kind === 'column' || kind === 'enum') return is
  const text = is
    .replace(/ (NOT )?DEFERRABLE| INITIALLY (DEFERRED|IMMEDIATE)/g, '')
    .replace(/ NOT VALID$/, '')
    .replace(/ INCLUDE \([^)]*\)/, '')
    .replace(/ WITH \([^)]*\)/, '')
    .replace(' ON ONLY ', ' ON ')
  return kind === 'index' ? text.replace(' NULLS NOT DISTINCT', '') : text
}

/** One finding for each part that the migrations made otherwise than the snapshot says. */
export async function differencesFromSnapshot({ client, app, settings = {} }) {
  const snapshot = newestSnapshot({ app, settings })
  if (snapshot?.dialect !== 'postgresql') return []
  const kit = createRequire(join(app, 'package.json'))('drizzle-kit/api')
  const statements = await kit.generateMigration(
    kit.generateDrizzleJson({}),
    snapshot,
  )
  // A role belongs to the server, where it already is.
  const build = statements
    .filter((s) => !/^\s*(CREATE|ALTER) ROLE/i.test(s))
    .map((s) =>
      s
        .replace(/^\s*CREATE SCHEMA (?!IF)/, 'CREATE SCHEMA IF NOT EXISTS ')
        // Not possible in a transaction, and the index is the same without it.
        .replace(/^(\s*CREATE (?:UNIQUE )?INDEX) CONCURRENTLY/i, '$1'),
    )
  // One text is one transaction, on one connection of a pool, also when a statement fails.
  const results = await client.query(
    [
      PATH,
      parts('migrations'),
      RENAME,
      PATH,
      ...build.map((s) => `${s.trim().replace(/;$/, '')};`),
      parts('snapshot'),
      'ROLLBACK;',
    ].join('\n'),
  )
  const rows = [results].flat().flatMap((r) => r.rows ?? [])
  const side = (name) =>
    new Map(
      rows
        .filter((r) => r.side === name)
        .map((r) => [`${r.kind} ${r.table_name} ${r.key || r.at}`, r]),
    )
  const made = side('migrations')
  const wanted = side('snapshot')
  const tables = new Set([...wanted.values()].map((r) => r.table_name))
  const finding = (row, detail) => ({
    rule: 'standards/schema-hand-edited',
    table_name: row.table_name,
    at: [row.table_name, row.at].filter(Boolean).join('.'),
    detail,
  })
  return [
    ...[...wanted].flatMap(([key, row]) => {
      const here = made.get(key)
      if (!here) return [finding(row, `no migration makes this ${row.kind}`)]
      if (expressible(here) === expressible(row)) return []
      return [
        finding(row, `the migrations make ${here.is}, the schema ${row.is}`),
      ]
    }),
    ...[...made]
      .filter(
        ([key, row]) =>
          row.kind === 'column' &&
          tables.has(row.table_name) &&
          !wanted.has(key),
      )
      .map(([, row]) =>
        finding(row, 'a migration makes this column, and the schema has none'),
      ),
  ]
}
