import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { startPostgres } from './postgres.mjs'
import {
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

const PARENT = 'CREATE TABLE parent (id int PRIMARY KEY);'

const TIMEOUTS = [
  'statement_timeout',
  'lock_timeout',
  'idle_in_transaction_session_timeout',
]

/** The migration an app writes, which names no role and no database. */
const limits = (names = TIMEOUTS, value = '10s') =>
  `DO $$ BEGIN ${names
    .map(
      (name) =>
        `EXECUTE format('ALTER DATABASE %I SET ${name} = %L', current_database(), '${value}');`,
    )
    .join(' ')} END $$;`

/** A new database with the three limits set, so an example breaks its own rule only. */
const migrated = (sql) => postgres.database(`${limits()} ${sql}`)

const LIFE = "CREATE TYPE life AS ENUM ('active', 'deleted');"

/** rule → { pass, fail }: schemas it accepts, and [schema, the entry it reports]. */
const examples = {
  'schema-boolean': {
    pass: ["CREATE TYPE state AS ENUM ('on', 'off'); CREATE TABLE a (s state)"],
    fail: [
      ['CREATE TABLE a (paid boolean NOT NULL)', 'public.a.paid'],
      ['CREATE TABLE a (flags boolean[])', 'public.a.flags'],
      [
        'CREATE DOMAIN yes AS boolean; CREATE TABLE a (paid yes)',
        'public.a.paid',
      ],
      ['CREATE SCHEMA app; CREATE TABLE app.a (paid boolean)', 'app.a.paid'],
    ],
  },
  'schema-position': {
    pass: [
      `${PARENT} CREATE TABLE a (parent_id int NOT NULL, position smallint NOT NULL, UNIQUE (parent_id, position))`,
      'CREATE TABLE person (position text)',
    ],
    fail: [
      [
        'CREATE TABLE a (p int, position smallint NOT NULL)',
        'public.a.position',
      ],
      [
        'CREATE TABLE a (p int NOT NULL, position int NOT NULL, UNIQUE (p, position))',
        'public.a.position',
      ],
      [
        'CREATE TABLE a (p int NOT NULL, position smallint, UNIQUE NULLS NOT DISTINCT (p, position))',
        'public.a.position',
      ],
    ],
  },
  'schema-nulls-distinct': {
    pass: [
      'CREATE TABLE a (x int NOT NULL, y int, UNIQUE NULLS NOT DISTINCT (x, y))',
      'CREATE TABLE a (x int NOT NULL, y int NOT NULL, UNIQUE (x, y))',
      'CREATE TABLE a (x int UNIQUE)',
      'CREATE TABLE a (x int NOT NULL, y int); CREATE UNIQUE INDEX u ON a (x, y) WHERE y IS NOT NULL',
      'CREATE TABLE a (x int NOT NULL, "Y" int, z int); CREATE UNIQUE INDEX u ON a (x, "Y", z) WHERE "Y" IS NOT NULL AND z IS NOT NULL',
      "CREATE TABLE a (x int NOT NULL, y text); CREATE UNIQUE INDEX u ON a (x, coalesce(y, ''))",
      // A column an index only carries is not part of its key.
      'CREATE TABLE a (x int NOT NULL, y int); CREATE UNIQUE INDEX u ON a (x) INCLUDE (y)',
    ],
    fail: [
      [
        'CREATE TABLE a (x int NOT NULL, y int, CONSTRAINT u UNIQUE (x, y))',
        'public.a u',
      ],
      [
        'CREATE TABLE a (x int NOT NULL, y int, z int); CREATE UNIQUE INDEX u ON a (x, y, z) WHERE y IS NOT NULL',
        'public.a u',
      ],
      [
        'CREATE TABLE a (x int NOT NULL, y int); CREATE UNIQUE INDEX u ON a (x, y) WHERE y IS NOT NULL OR x > 1',
        'public.a u',
      ],
    ],
  },
  'schema-version': {
    pass: [
      'CREATE TABLE a (version integer NOT NULL DEFAULT 0)',
      'CREATE TABLE terms (version text NOT NULL)',
      // A number in a unique key names a revision; it locks nothing (2257etc).
      'CREATE TABLE revision (doc int NOT NULL, version integer NOT NULL, UNIQUE (doc, version))',
    ],
    fail: [
      ['CREATE TABLE a (version integer DEFAULT 0)', 'public.a.version'],
      ['CREATE TABLE a (version integer NOT NULL)', 'public.a.version'],
      [
        'CREATE TABLE a (version bigint NOT NULL DEFAULT 0)',
        'public.a.version',
      ],
      [
        'CREATE TABLE a (version integer NOT NULL DEFAULT 1)',
        'public.a.version',
      ],
    ],
  },
  'schema-fk-index': {
    pass: [
      `${PARENT} CREATE TABLE a (p int REFERENCES parent); CREATE INDEX ON a (p)`,
      `${PARENT} CREATE TABLE a (p int REFERENCES parent, x int); CREATE INDEX ON a (p, x)`,
      `${PARENT} CREATE TABLE a (p int REFERENCES parent); CREATE INDEX ON a (p) WHERE p IS NOT NULL`,
      `CREATE TABLE q (a int, b int, PRIMARY KEY (a, b));
       CREATE TABLE a (x int NOT NULL, y int NOT NULL, FOREIGN KEY (x, y) REFERENCES q); CREATE INDEX ON a (y, x)`,
      // The parent's id is unique by itself, so an index on it finds the rows
      // (2257etc: a key that also carries the tenant or the kind).
      `CREATE TABLE q (id int PRIMARY KEY, tenant int NOT NULL, UNIQUE (id, tenant));
       CREATE TABLE a (q_id int NOT NULL, tenant int NOT NULL, x int, FOREIGN KEY (q_id, tenant) REFERENCES q (id, tenant)); CREATE INDEX ON a (q_id, x)`,
      `CREATE TABLE q (id int PRIMARY KEY, sort text NOT NULL, UNIQUE (sort, id));
       CREATE TABLE a (id int PRIMARY KEY, sort text NOT NULL, FOREIGN KEY (sort, id) REFERENCES q (sort, id))`,
    ],
    fail: [
      [`${PARENT} CREATE TABLE a (p int REFERENCES parent)`, 'public.a(p)'],
      [
        `${PARENT} CREATE TABLE a (p int REFERENCES parent, x int); CREATE INDEX ON a (x, p)`,
        'public.a(p)',
      ],
      [
        `${PARENT} CREATE TABLE a (p int REFERENCES parent, x int); CREATE INDEX ON a (p) WHERE x = 1`,
        'public.a(p)',
      ],
      [
        `CREATE TABLE q (a int, b int, PRIMARY KEY (a, b));
         CREATE TABLE a (x int NOT NULL, y int NOT NULL, FOREIGN KEY (x, y) REFERENCES q); CREATE INDEX ON a (x)`,
        'public.a(x, y)',
      ],
      [
        `CREATE TABLE q (id int PRIMARY KEY, tenant int NOT NULL, UNIQUE (id, tenant));
         CREATE TABLE a (q_id int NOT NULL, tenant int NOT NULL, FOREIGN KEY (q_id, tenant) REFERENCES q (id, tenant)); CREATE INDEX ON a (tenant)`,
        'public.a(q_id, tenant)',
      ],
    ],
  },
  'schema-state-values': {
    pass: [
      "CREATE TYPE state AS ENUM ('on', 'off'); CREATE TABLE a (status state)",
      "CREATE TABLE a (status text CHECK (status IN ('on', 'off')))",
      "CREATE TABLE a (kind text CHECK (kind = 'person'))",
      "CREATE TABLE a (role varchar(9) CHECK (role IS NULL OR role IN ('x', 'y')))",
      "CREATE TABLE a (phase varchar(9) CHECK (phase = 'x' OR phase = 'y'))",
      "CREATE DOMAIN stages AS text CHECK (VALUE IN ('x', 'y')); CREATE TABLE a (stage stages)",
      // The other table holds the values.
      'CREATE TABLE roles (name text PRIMARY KEY); CREATE TABLE a (role text REFERENCES roles); CREATE INDEX ON a (role)',
      // A province, and a number the app reads as one of its states.
      'CREATE TABLE a (state_name text, entity_type text, status smallint)',
    ],
    fail: [
      ['CREATE TABLE a (status text NOT NULL)', 'public.a.status'],
      ['CREATE TABLE a (role varchar(20))', 'public.a.role'],
      [
        "CREATE TABLE a (phase text NOT NULL CHECK (phase <> ''))",
        'public.a.phase',
      ],
      [
        // The CHECK closes the other column.
        "CREATE TABLE a (kind text, user_kind text CHECK (user_kind IN ('x', 'y')))",
        'public.a.kind',
      ],
      [
        'CREATE DOMAIN words AS text; CREATE TABLE a (stage words)',
        'public.a.stage',
      ],
    ],
  },
  'schema-event-time': {
    pass: [
      `${LIFE} CREATE TABLE a (status life NOT NULL, deleted_at timestamptz,
         CHECK (deleted_at IS NULL OR status = 'deleted'))`,
      // The state may have any name, and a closed text column is one too.
      `CREATE TABLE a (outcome text CHECK (outcome IN ('open', 'done')), completed_at timestamptz,
         CHECK ((outcome = 'done') = (completed_at IS NOT NULL)))`,
      `CREATE TABLE a (login varchar(9) CHECK (login IN ('open', 'closed')), closed_at date,
         CHECK ((login = 'closed') = (closed_at IS NOT NULL)))`,
      // A row that exists only once the event has happened.
      'CREATE TABLE deletion (deleted_at timestamptz NOT NULL)',
      // Times that say when, and no yes or no.
      'CREATE TABLE a (expires_at timestamptz, last_seen_at timestamptz, starts_at timestamptz, updated_at timestamptz)',
      'CREATE TABLE a (deleted_at text)',
    ],
    fail: [
      ['CREATE TABLE a (deleted_at timestamptz)', 'public.a.deleted_at'],
      ['CREATE TABLE a (published_at timestamp)', 'public.a.published_at'],
      ['CREATE TABLE a (revoked_at date)', 'public.a.revoked_at'],
      [
        `${LIFE} CREATE TABLE a (status life, deleted_at timestamptz)`,
        'public.a.deleted_at',
      ],
      [
        // Two times that agree with each other name no state.
        'CREATE TABLE a (accepted_at timestamptz, seen timestamptz, CHECK (accepted_at IS NULL OR seen IS NULL))',
        'public.a.accepted_at',
      ],
      [
        `${LIFE} CREATE TABLE a (status life, by_user int, archived_at timestamptz,
           CHECK ((archived_at IS NULL) = (by_user IS NULL)))`,
        'public.a.archived_at',
      ],
    ],
  },
}

let postgres
let app
let assertSchemaStandard

before(async () => {
  postgres = await startPostgres()
  app = makeApp()
  const { code, out } = runner(app, ['--source', makeSource()])
  assert.equal(code, 0, out)
  ;({ assertSchemaStandard } = await import(
    pathToFileURL(join(app, 'standards/postgres-schema/index.mjs')).href
  ))
})
after(() => postgres?.stop())

/** Runs the check with the given settings and baseline; returns its message or null. */
async function check(client, { notOwned = [], baseline = {} } = {}) {
  write(app, {
    '.standards.json': { checks: only({ 'postgres-schema': { notOwned } }) },
    'standards-baseline.json': baseline,
  })
  return assertSchemaStandard({ client }).then(
    () => null,
    (err) => err.message,
  )
}

test('every shipped rule has an example it accepts and one it refuses', () => {
  const { rules } = readJson(join(ROOT, 'checks/postgres-schema'), 'check.json')
  assert.deepEqual(
    rules.map((r) => r.id).sort(),
    Object.keys(examples)
      .map((name) => `standards/${name}`)
      // Neither reads a table by itself, and each has tests of its own.
      .concat('standards/schema-timeouts', 'standards/schema-hand-edited')
      .sort(),
  )
})

for (const [name, { pass, fail }] of Object.entries(examples)) {
  test(`${name} accepts and refuses its examples`, async () => {
    for (const sql of pass)
      assert.equal(await check(await migrated(sql)), null, sql)
    for (const [sql, at] of fail) {
      const message = await check(await migrated(sql))
      assert.match(
        message ?? 'nothing reported',
        new RegExp(`standards/${name}:`),
      )
      assert.ok(message.includes(`\n  ${at}`), `${at} in: ${message}`)
      const others = Object.keys(examples).filter(
        (other) => other !== name && message.includes(`standards/${other}:`),
      )
      assert.deepEqual(others, [], sql)
    }
  })
}

test('a table named notOwned skips every rule, and needs a reason and a table', async () => {
  const client = await migrated(
    'CREATE TABLE "user" (email_verified boolean); CREATE TABLE orders (paid boolean)',
  )
  const reason = 'Better Auth generates it'
  const message = await check(client, {
    notOwned: [{ tables: ['user'], reason }],
  })
  assert.match(message, /public\.orders\.paid/)
  assert.doesNotMatch(message, /email_verified/)
  assert.match(
    await check(client, { notOwned: [{ tables: ['user'] }] }),
    /needs `tables` and a `reason`/,
  )
  assert.match(
    await check(client, { notOwned: [{ tables: ['gone'], reason }] }),
    /public\.gone, which is not in the database/,
  )
})

test('a baseline entry allows its violation, and fails once that is fixed', async () => {
  const rule = 'standards/schema-boolean'
  const baseline = { seeded: { [rule]: { 'public.a.paid': 1 } } }
  const broken = 'CREATE TABLE a (paid boolean)'
  assert.equal(await check(await migrated(broken), { baseline }), null)
  assert.match(
    await check(await migrated(`${broken}; CREATE TABLE b (x boolean)`), {
      baseline,
    }),
    /public\.b\.x/,
  )
  assert.match(
    await check(await migrated('CREATE TABLE a (paid text)'), {
      baseline,
    }),
    /public\.a\.paid, which now complies/,
  )
})

test('an unmigrated database fails', async () => {
  assert.match(await check(await postgres.database('')), /no tables/)
})

test('an event time says which half is missing', async () => {
  const message = await check(
    await migrated(`${LIFE} CREATE TABLE a (deleted_at timestamptz);
      CREATE TABLE b (state life, deleted_at timestamptz)`),
  )
  assert.match(message, /public\.a\.deleted_at \(no status column\)/)
  assert.match(
    message,
    /public\.b\.deleted_at \(no CHECK names it with state\)/,
  )
})

test('the three limits are set on the database, by a migration', async () => {
  const table = 'CREATE TABLE a (id int);'
  const rule = 'standards/schema-timeouts'
  const bare = await postgres.database(table)
  const message = await check(bare)
  assert.match(message, new RegExp(`${rule}: `))
  for (const name of TIMEOUTS)
    assert.ok(message.includes(`\n  ${name} (not set)`), message)
  // The failure gives the migration, and it works as printed.
  const [migration] = message.match(/DO \$\$.*END \$\$;/)
  assert.equal(
    await check(await postgres.database(`${table} ${migration}`)),
    null,
  )

  // Set on this connection or on a role, they are not set for the app.
  await bare.query("SET statement_timeout = '10s'")
  await bare.query("ALTER ROLE CURRENT_USER SET lock_timeout = '3s'")
  try {
    assert.equal(await check(bare), message)
  } finally {
    await bare.query('ALTER ROLE CURRENT_USER RESET lock_timeout')
  }

  // Another database's limits are not this one's.
  await postgres.database(`${table} ${limits()}`)
  assert.equal(await check(await postgres.database(table)), message)
})

test('a limit of 0 is no limit, in any unit', async () => {
  const [first, ...rest] = TIMEOUTS
  for (const value of ['0', '0s', '0 ms']) {
    const message = await check(
      await postgres.database(
        `CREATE TABLE a (id int); ${limits(rest)} ${limits([first], value)}`,
      ),
    )
    assert.ok(message?.includes(`\n  ${first} (is ${value}`), message)
    assert.doesNotMatch(message, /lock_timeout \(/)
  }
  for (const value of ['500', '0.5min', '10 s'])
    assert.equal(
      await check(
        await postgres.database(
          `CREATE TABLE a (id int); ${limits(TIMEOUTS, value)}`,
        ),
      ),
      null,
      value,
    )
})

test('a baseline can hold the limits an app does not set yet', async () => {
  const seeded = Object.fromEntries(TIMEOUTS.map((name) => [name, 1]))
  const baseline = { seeded: { 'standards/schema-timeouts': seeded } }
  const table = 'CREATE TABLE a (id int);'
  assert.equal(await check(await postgres.database(table), { baseline }), null)
  assert.match(
    await check(await migrated(table), { baseline }),
    /lists lock_timeout, which now complies/,
  )
})

test('an ordinary role that owns the database can migrate and read the limits', async () => {
  const client = await postgres.database('CREATE TABLE a (id int)')
  await client.query('CREATE ROLE app; SET ROLE app')
  await assert.rejects(client.query(limits()), /must be owner/)
  await client.query(
    `RESET ROLE; ALTER DATABASE ${client.database} OWNER TO app; SET ROLE app`,
  )
  await client.query(limits())
  assert.equal(await check(client), null)
})

test('a partition is read once, through its parent, and a view not at all', async () => {
  const client = await postgres.database(`
    CREATE TABLE part (id int NOT NULL, paid boolean) PARTITION BY RANGE (id);
    CREATE TABLE part_1 PARTITION OF part FOR VALUES FROM (0) TO (10);
    CREATE VIEW v AS SELECT true AS yes`)
  const message = await check(client)
  assert.match(message, /public\.part\.paid/)
  assert.doesNotMatch(message, /part_1|public\.v/)
})

test('the SQL is one statement with no parameters, so any driver can run it', () => {
  const sql = readFileSync(
    join(ROOT, 'checks/postgres-schema/schema.sql'),
    'utf8',
  )
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /;|\$\d/)
})
