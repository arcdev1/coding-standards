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
      `CREATE TABLE q (id int PRIMARY KEY, kind text NOT NULL, UNIQUE (kind, id));
       CREATE TABLE a (id int PRIMARY KEY, kind text NOT NULL, FOREIGN KEY (kind, id) REFERENCES q (kind, id))`,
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
      .sort(),
  )
})

for (const [name, { pass, fail }] of Object.entries(examples)) {
  test(`${name} accepts and refuses its examples`, async () => {
    for (const sql of pass)
      assert.equal(await check(await postgres.database(sql)), null, sql)
    for (const [sql, at] of fail) {
      const message = await check(await postgres.database(sql))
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
  const client = await postgres.database(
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
  assert.equal(await check(await postgres.database(broken), { baseline }), null)
  assert.match(
    await check(
      await postgres.database(`${broken}; CREATE TABLE b (x boolean)`),
      {
        baseline,
      },
    ),
    /public\.b\.x/,
  )
  assert.match(
    await check(await postgres.database('CREATE TABLE a (paid text)'), {
      baseline,
    }),
    /public\.a\.paid, which now complies/,
  )
})

test('an unmigrated database fails', async () => {
  assert.match(await check(await postgres.database('')), /no tables/)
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
