-- The schema rules of the Arcnovus coding standard, read from a migrated
-- database's catalog. PostgreSQL 15 or later.
--
-- Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
-- hand edit. One statement and no parameters, so any stack's driver can run it.
--
-- Returns (rule, table_name, at, detail). A row with rule 'table' lists a table that
-- was read; every other row is a violation, and `at` names it in the baseline.

WITH tables AS (
  SELECT c.oid, n.nspname || '.' || c.relname AS name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p')
    AND NOT c.relispartition
    AND n.nspname <> 'information_schema'
    AND n.nspname NOT LIKE 'pg\_%'
    -- A table an extension owns is not the app's.
    AND NOT EXISTS (
      SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
    )
),
columns AS (
  SELECT t.oid, t.name, a.attnum, a.attname, a.attnotnull,
    -- A domain counts as the type under it.
    coalesce(nullif(y.typbasetype, 0), a.atttypid)::regtype AS type,
    pg_get_expr(d.adbin, d.adrelid) AS default_value
  FROM tables t
  JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
  JOIN pg_type y ON y.oid = a.atttypid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
),
indexes AS (
  SELECT i.indrelid AS oid, i.indexrelid::regclass::text AS name, i.indisunique,
    i.indnullsnotdistinct, m.amname,
    -- The key columns in order, INCLUDE columns left out; 0 is an expression. indkey
    -- counts from 0, and the slice taken here counts from 1.
    (i.indkey::int2[])[0:i.indnkeyatts - 1] AS keys,
    pg_get_expr(i.indpred, i.indrelid) AS predicate
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_am m ON m.oid = c.relam
  WHERE i.indisvalid
)
SELECT 'table' AS rule, name AS table_name, name AS at, '' AS detail
FROM tables

UNION ALL
SELECT 'standards/schema-boolean', name, name || '.' || attname, ''
FROM columns
WHERE type IN ('boolean'::regtype, 'boolean[]'::regtype)

UNION ALL
SELECT 'standards/schema-position', c.name, c.name || '.' || c.attname,
  concat_ws(', ',
    CASE WHEN c.type <> 'smallint'::regtype THEN 'is ' || c.type END,
    CASE WHEN NOT c.attnotnull THEN 'is nullable' END,
    CASE WHEN NOT u.found THEN 'is in no unique key' END)
FROM columns c
CROSS JOIN LATERAL (
  SELECT EXISTS (
    SELECT 1 FROM indexes i
    WHERE i.oid = c.oid AND i.indisunique AND i.predicate IS NULL
      AND c.attnum = ANY (i.keys)
  ) AS found
) u
WHERE c.attname = 'position'
  -- A text `position` is a job title, and a point is a place.
  AND c.type IN ('smallint'::regtype, 'integer'::regtype, 'bigint'::regtype, 'numeric'::regtype)
  AND NOT (c.type = 'smallint'::regtype AND c.attnotnull AND u.found)

UNION ALL
SELECT 'standards/schema-version', name, name || '.' || attname,
  concat_ws(', ',
    CASE WHEN type <> 'integer'::regtype THEN 'is ' || type END,
    CASE WHEN NOT attnotnull THEN 'is nullable' END,
    CASE WHEN default_value IS DISTINCT FROM '0'
      THEN 'has default ' || coalesce(default_value, 'none') END)
FROM columns
WHERE attname = 'version'
  -- A text `version` names a document's edition and locks nothing.
  AND type IN ('smallint'::regtype, 'integer'::regtype, 'bigint'::regtype, 'numeric'::regtype)
  AND NOT (type = 'integer'::regtype AND attnotnull AND default_value IS NOT DISTINCT FROM '0')
  -- Nor does a number in a unique key: it says which revision a row is.
  AND NOT EXISTS (
    SELECT 1 FROM indexes i
    WHERE i.oid = columns.oid AND i.indisunique AND columns.attnum = ANY (i.keys)
  )

UNION ALL
SELECT 'standards/schema-nulls-distinct', t.name, t.name || ' ' || i.name,
  'nullable: ' || n.names
FROM tables t
JOIN indexes i ON i.oid = t.oid
CROSS JOIN LATERAL (
  SELECT string_agg(c.attname, ', ' ORDER BY c.attnum) AS names
  FROM columns c
  WHERE c.oid = t.oid AND c.attnum = ANY (i.keys) AND NOT c.attnotnull
    -- `WHERE col IS NOT NULL` says a row without the value is outside the rule.
    AND NOT coalesce(
      strpos(i.predicate, '(' || quote_ident(c.attname) || ' IS NOT NULL)') > 0
        AND strpos(i.predicate, ' OR ') = 0,
      false)
) n
WHERE i.indisunique AND NOT i.indnullsnotdistinct
  AND cardinality(i.keys) > 1 AND n.names IS NOT NULL

UNION ALL
SELECT 'standards/schema-fk-index', t.name, t.name || '(' || k.names || ')', con.conname
FROM tables t
JOIN pg_constraint con ON con.conrelid = t.oid AND con.contype = 'f'
CROSS JOIN LATERAL (
  SELECT string_agg(c.attname, ', ' ORDER BY array_position(con.conkey, c.attnum)) AS names,
    array_agg('(' || quote_ident(c.attname) || ' IS NOT NULL)') AS not_null
  FROM columns c
  WHERE c.oid = t.oid AND c.attnum = ANY (con.conkey)
) k
WHERE NOT EXISTS (
  SELECT 1 FROM indexes i
  JOIN indexes parent
    ON parent.oid = con.confrelid AND parent.indisunique AND parent.predicate IS NULL
  CROSS JOIN generate_series(1, cardinality(con.conkey)) AS n
  WHERE i.oid = t.oid AND i.amname IN ('btree', 'hash')
    -- The index starts with n of the key's columns, in any order, and those point at a
    -- unique key of the parent. So (order_id, tenant_id) is served by an index on
    -- order_id when an order's id is unique by itself.
    AND n <= cardinality(i.keys)
    AND i.keys[1:n] <@ con.conkey
    AND parent.keys <@ (
      SELECT array_agg(con.confkey[array_position(con.conkey, key)])
      FROM unnest(i.keys[1:n]) AS key
    )
    -- A partial index serves the key only when it leaves out nothing but nulls.
    AND (i.predicate IS NULL OR i.predicate = ANY (k.not_null))
)
ORDER BY 1, 3
