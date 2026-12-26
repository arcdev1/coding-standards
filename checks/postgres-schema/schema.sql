-- The schema rules of the Arcnovus coding standard, read from a migrated
-- database's catalog. PostgreSQL 15 or later.
--
-- Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
-- hand edit. One statement and no parameters, so any stack's driver can run it.
--
-- Returns (rule, table_name, at, detail). A row with rule 'table' lists a table that
-- was read; every other row is a violation, and `at` names it in the baseline. The
-- three timeouts belong to the database, so their rows name no table.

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
    b.oid::regtype AS type, b.typcategory AS category,
    pg_get_expr(d.adbin, d.adrelid) AS default_value,
    -- The type itself limits the values: an enum, or a domain with a CHECK.
    b.typtype = 'e' OR EXISTS (
      SELECT 1 FROM pg_constraint c WHERE c.contypid = y.oid AND c.contype = 'c'
    ) AS closed_type
  FROM tables t
  JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
  JOIN pg_type y ON y.oid = a.atttypid
  JOIN pg_type b ON b.oid = coalesce(nullif(y.typbasetype, 0), y.oid)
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
),
checks AS (
  SELECT conrelid AS oid, conkey AS keys, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
  WHERE contype = 'c'
),
-- The columns that hold one of a closed set of values. PostgreSQL writes a CHECK with
-- IN as `(status = ANY (...`, and casts a varchar first: `((status)::text = ANY (...`.
states AS (
  SELECT c.oid, c.attnum, c.attname
  FROM columns c
  WHERE c.closed_type OR (c.category = 'S' AND EXISTS (
    SELECT 1 FROM checks k
    CROSS JOIN unnest(ARRAY[
      '(' || quote_ident(c.attname) || ' = ',
      '((' || quote_ident(c.attname) || ')::text = '
    ]) AS start
    CROSS JOIN unnest(ARRAY['ANY (', '''']) AS value
    WHERE k.oid = c.oid AND strpos(k.definition, start || value) > 0
  ))
),
limits AS (
  SELECT split_part(c, '=', 1) AS name, split_part(c, '=', 2) AS value
  FROM pg_db_role_setting s
  JOIN pg_database d ON d.oid = s.setdatabase AND d.datname = current_database()
  CROSS JOIN unnest(s.setconfig) AS c
  -- setrole 0 is every role. A test's role is not the live one, so a role's own value says nothing.
  WHERE s.setrole = 0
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

UNION ALL
SELECT 'standards/schema-state-values', c.name, c.name || '.' || c.attname, 'is ' || c.type
FROM columns c
WHERE c.attname IN ('status', 'state', 'kind', 'role', 'phase', 'stage')
  AND c.category = 'S'
  AND NOT EXISTS (SELECT 1 FROM states s WHERE s.oid = c.oid AND s.attnum = c.attnum)
  -- A foreign key takes its values from the other table.
  AND NOT EXISTS (
    SELECT 1 FROM pg_constraint f
    WHERE f.conrelid = c.oid AND f.contype = 'f' AND c.attnum = ANY (f.conkey)
  )

UNION ALL
SELECT 'standards/schema-event-time', c.name, c.name || '.' || c.attname,
  coalesce('no CHECK names it with ' || (
    SELECT string_agg(s.attname, ' or ' ORDER BY s.attnum) FROM states s
    -- A kind or a role is a closed set too, and says nothing about an event.
    WHERE s.oid = c.oid AND s.attname ~ '(^|_)(status|state|outcome|phase|stage)$'
  ), 'no status column')
FROM columns c
WHERE c.category = 'D' AND NOT c.attnotnull
  -- The names of an event that a row has or has not had. A time of another name, such
  -- as expires_at or last_seen_at, says when and hides no yes or no.
  AND c.attname ~ ('^(abandoned|accepted|activated|answered|approved|archived|banned|blocked'
    '|cancell?ed|claimed|closed|completed|confirmed|consumed|deactivated|decided|declined'
    '|deleted|delivered|disabled|dismissed|ended|expired|failed|finished|locked|merged'
    '|opened|paid|processed|published|read|redeemed|refunded|rejected|released|removed'
    '|resolved|retired|reviewed|revoked|seen|sent|settled|shipped|signed|started|stopped'
    '|submitted|suspended|used|verified|voided|withdrawn)_at$')
  AND NOT EXISTS (
    SELECT 1 FROM checks k
    JOIN states s ON s.oid = k.oid AND s.attnum = ANY (k.keys)
    WHERE k.oid = c.oid AND c.attnum = ANY (k.keys)
  )

UNION ALL
SELECT 'standards/schema-timeouts', '', n, coalesce('is ' || l.value || ', which is no limit', 'not set')
FROM unnest(ARRAY[
  'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout'
]) AS n
LEFT JOIN limits l ON l.name = n
WHERE l.value IS NULL OR l.value ~ '^\s*0*(\.0*)?\s*[a-z]*\s*$'
ORDER BY 1, 3
