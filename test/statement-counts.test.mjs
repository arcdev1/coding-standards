// The statement-counts check: the counter against a real database, built in each way
// that apps build a connection, and the two rules on throwaway apps.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { devNull } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'

import { assertStatementCount } from '../checks/statement-counts/count.mjs'
import { run } from '../checks/statement-counts/index.mjs'
import { startPostgres } from './postgres.mjs'
import {
  ROOT,
  leftovers,
  makeApp as makeSyncedApp,
  makeSource,
  only,
  readJson,
  runner,
  tempDir,
  write,
} from './support.mjs'

let postgres
let config
const open = []
before(async () => {
  postgres = await startPostgres()
  const { host, port, user, database } = await postgres.database(
    'CREATE TABLE line (id int); INSERT INTO line SELECT generate_series(1, 5)',
  )
  config = { host, port, user, database }
})
after(async () => {
  await Promise.all(open.map((client) => client.end()))
  await postgres?.stop()
})

const pool = (options) => {
  const made = new pg.Pool({ ...config, ...options })
  open.push(made)
  return made
}
const url = () =>
  `postgresql://${config.user}@${config.host}:${config.port}/${config.database}`

const request = 'src/order/order-fns.ts#getOrderFn'
const count = (statements, work) =>
  assertStatementCount({ request, statements, run: work })
const select = sql`SELECT 1`

// ---- the counter ----

test('it counts every way that an app builds its connection', async () => {
  const fromUrl = drizzle(url())
  open.push(fromUrl.$client)
  const client = new pg.Client(config)
  await client.connect()
  open.push(client)
  // An app that counts for its own log replaces `query` on each connection.
  const counted = pool()
  counted.on('connect', (each) => {
    const own = Object.getPrototypeOf(each)
    each.query = (...args) => own.query.apply(each, args)
  })
  const ways = {
    url: fromUrl,
    connection: drizzle({ connection: config }),
    pool: drizzle(pool()),
    client: drizzle({ client }),
    counted: drizzle(counted),
  }
  open.push(ways.connection.$client)
  for (const [way, db] of Object.entries(ways)) {
    await count(1, () => db.execute(select))
    const rows = await count(4, () =>
      db.transaction(async (tx) => {
        await tx.execute(select)
        return (await tx.execute(sql`SELECT id FROM line`)).rows
      }),
    )
    assert.equal(rows.length, 5, way)
  }
  // A statement that Drizzle does not send counts too.
  await count(2, async () => {
    await counted.query('SELECT 1')
    await client.query({ text: 'SELECT $1::int', values: [1] })
  })
})

test('a count that is not the budget fails, and lists the statements', async () => {
  const db = drizzle(pool())
  await assert.rejects(
    count(2, async () => {
      await db.execute(sql`SELECT id FROM line`)
      for (let id = 1; id <= 5; id++)
        await db.execute(sql`SELECT ${id}::int
          AS one`)
    }),
    ({ message }) => {
      assert.match(message, /getOrderFn sent 6 statements, and its budget is 2/)
      assert.match(message, /\n {2}1 × SELECT id FROM line\n/)
      assert.match(message, /\n {2}5 × SELECT \$1::int AS one/)
      assert.match(message, /in a loop/)
      return true
    },
  )
  await assert.rejects(
    count(3, () => db.execute(select)),
    /sent 1 statement, and its budget is 3.*Lower the budget to 1/s,
  )
})

test('what the request throws comes through, and so does what it returns', async () => {
  const fault = new Error('not found')
  await assert.rejects(
    count(1, () => Promise.reject(fault)),
    (err) => err === fault,
  )
  const db = drizzle(pool())
  assert.equal(
    await count(1, async () => {
      await db.execute(select)
      return 'the page'
    }),
    'the page',
  )
})

test('a request that sends nothing it can see fails, whatever the budget', async () => {
  await assert.rejects(
    count(1, () => 'from a cache'),
    /sent no statement/,
  )
  for (const wrong of [0, 1.5, undefined, '4'])
    await assert.rejects(
      count(wrong, () => 1),
      /"statements" is a whole number from 1/,
    )
  await assert.rejects(
    assertStatementCount({ statements: 1, run: () => 1 }),
    /"request" is the request's name/,
  )
})

test('work of another request is not counted, even on a pool that is full', async () => {
  const one = pool({ max: 1 })
  const db = drizzle(one)
  // It started before the count, holds the only connection, and goes on beside it.
  const held = await one.connect()
  const other = (async () => {
    await held.query('SELECT pg_sleep(0.05)')
    held.release()
    for (let n = 0; n < 5; n++) await one.query('SELECT 2')
  })()
  await count(3, () =>
    Promise.all([
      db.execute(select),
      db.execute(select),
      one.query('SELECT 1'),
    ]),
  )
  await other
})

test('two counts at once keep apart, and work after the answer is not counted', async () => {
  const db = drizzle(pool())
  let later
  await Promise.all([
    count(1, () => db.execute(select)),
    count(2, async () => {
      await db.execute(select)
      await db.execute(select)
      later = new Promise((done) => setTimeout(done, 20)).then(() =>
        db.execute(select),
      )
    }),
  ])
  await later
})

// ---- the two rules ----

const LIST = 'standards/statement-requests'
const TEST = 'standards/statement-count-test'

const call = (name, budget = 4) =>
  `await assertStatementCount({ request: '${name}', statements: ${budget}, run: () => getOrder() })`
const testFile = (body, imports = '../../standards') =>
  `import { expect, it } from 'vitest'
import { assertStatementCount } from '${imports}/statement-counts/count.mjs'
${body}
`
const inTest = (name) => testFile(`it('reads', async () => { ${call(name)} })`)

const readFn = 'src/order/order-fns.ts#getOrderFn'
const writeFn = 'src/order/order-fns.ts#placeOrderFn'

function makeApp(files = {}) {
  const app = tempDir('statements')
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    '.gitignore': 'node_modules\nscratch/\n',
    'src/order/order-fns.ts':
      'export const getOrderFn = 1\nexport const placeOrderFn = 1\n',
    ...files,
  })
  execFileSync('git', ['-C', app, 'init', '-q'])
  return app
}
const found = (app, requests) =>
  run({ app, settings: requests ? { requests } : {} }).findings.map(
    ({ rule, at }) => `${rule} ${at}`,
  )

test('an app with no list has one finding, and it says what to write', () => {
  const app = makeApp()
  const one = [`${LIST} .standards.json`]
  assert.deepEqual(found(app), one)
  assert.deepEqual(found(app, []), one)
  const { findings, explain } = run({ app, settings: {} })
  assert.match(
    explain(findings).join('\n'),
    /"statement-counts": \{ "requests"/,
  )
})

test('a listed request needs a test that counts it', () => {
  const app = makeApp({ 'src/order/order.test.ts': inTest(readFn) })
  assert.deepEqual(found(app, [readFn]), [])
  assert.deepEqual(found(app, [readFn, writeFn]), [`${TEST} ${writeFn}`])
  const { findings, explain } = run({ app, settings: { requests: [writeFn] } })
  assert.match(
    explain(findings).join('\n'),
    /placeOrderFn is a representative request, and no test counts/,
  )
})

test('a test counts wherever it is, in any usual form', () => {
  for (const [path, text] of Object.entries({
    'src/order/order.integration.test.tsx': inTest(readFn),
    'test/order.spec.mts': inTest(readFn),
    'src/order/a.test.ts': testFile(
      `async function load() { return ${call(readFn).replace('await ', '')} }
       it('reads', load)`,
    ),
    'src/order/b.test.ts': testFile(
      `const page = ${call(readFn)}\nit('has it', () => expect(page).toBe(1))`,
    ),
    'src/order/c.test.ts': testFile(
      `it('reads', () => ${call(readFn).replace('await ', '')})`,
    ),
    'src/order/d.test.ts': testFile(
      `it.skipIf(!process.env.DATABASE_URL)('reads', async () => { ${call(readFn)} })`,
    ),
    'src/order/e.test.ts': inTest(readFn)
      .replace('{ assertStatementCount }', '{ assertStatementCount as budget }')
      .replace('await assertStatementCount', 'await budget'),
    'src/order/f.test.ts': testFile(
      `describe('order', () => {
         it.each([1, 2])('reads %i', async (id) => {
           if (id > 2) throw new Error('no such order')
           const ids = [2, 1].sort((a, b) => { return a - b })
           expect((${call(readFn)}).length).toBe(ids.length)
         })
       })`,
    ),
    'src/order/h.test.ts': testFile(
      `for (const id of [1, 2]) it('reads ' + id, async () => { ${call(readFn)} })`,
    ),
    'src/order/g.test.ts': testFile(
      `const load = async () => { ${call(readFn)} }
       test('reads', { skip: !process.env.DATABASE_URL }, load)`,
    ),
  }))
    assert.deepEqual(found(makeApp({ [path]: text }), [readFn]), [], path)
})

test('a call that proves nothing does not count', () => {
  const missing = [`${TEST} ${readFn}`]
  for (const [path, text] of Object.entries({
    'src/order/order.test.ts': `// ${call(readFn)}\nconst a = "${call(readFn).replaceAll("'", '`')}"\n`,
    'src/order/helper.ts': inTest(readFn),
    'src/order/a.test.ts': testFile(
      `it.skip('reads', async () => { ${call(readFn)} })`,
    ),
    'src/order/b.test.ts': testFile(
      `describe.skip('order', () => { it('reads', async () => { ${call(readFn)} }) })`,
    ),
    'src/order/c.test.ts': testFile(
      `test['skip']('reads', async () => { ${call(readFn)} })`,
    ),
    'src/order/d.test.ts': testFile(
      `it.skipIf(true)('reads', async () => { ${call(readFn)} })
       it.runIf(false)('reads', async () => { ${call(readFn)} })`,
    ),
    // Nobody waits for it, so the test is over before it can fail.
    'src/order/e.test.ts': testFile(
      `it('reads', () => { ${call(readFn).replace('await ', '')} })`,
    ),
    // Another function of the same name.
    'src/order/f.test.ts': inTest(readFn).replace(
      '../../standards/statement-counts/count.mjs',
      './mine.ts',
    ),
    'scratch/order.test.ts': inTest(readFn),
    ...leftovers({ 'order.test.ts': inTest(readFn) }),
  }))
    assert.deepEqual(found(makeApp({ [path]: text }), [readFn]), missing, path)
})

test('a call whose failure is thrown away does not count, and the message says why', () => {
  const counts = call(readFn)
  const inBody = (body) => testFile(`it('reads', async () => { ${body} })`)
  const plain = /no line of the test itself/
  const awaited = /nothing awaits it directly/
  for (const [text, why] of [
    [inBody(`try { ${counts} } catch {}`), plain],
    [inBody(`try { setUp() } finally { ${counts} }`), plain],
    [inBody(`if (process.env.COUNT) { ${counts} }`), plain],
    [inBody(`if (process.env.COUNT) ${counts}`), plain],
    [inBody(`process.env.COUNT && (${counts})`), plain],
    [inBody(`const page = process.env.COUNT ? ${counts} : 1`), plain],
    [inBody(`for (const id of ids) { ${counts} }`), plain],
    [inBody(`return\n${counts}`), /return before it/],
    [inBody(`if (!process.env.COUNT) return\n${counts}`), /return before it/],
    [inBody(`${counts}.catch(() => {})`), awaited],
    [inBody(`${counts}.then(show, () => {})`), awaited],
    [inBody(`await Promise.allSettled([${counts.slice(6)}])`), awaited],
    [
      inBody(`await expect(async () => { ${counts} }).rejects.toThrow()`),
      /function that is not the test/,
    ],
    [
      testFile(
        `async function load() { ${counts} }\nit('reads', () => load().catch(show))`,
      ),
      /function that is not the test/,
    ],
    [
      testFile(
        `if (process.env.COUNT) { it('reads', async () => { ${counts} }) }`,
      ),
      /its test is inside/,
    ],
    ...['test.fails', 'it.concurrent.fails', "it['fails']"].map((as) => [
      testFile(`${as}('reads', async () => { ${counts} })`),
      /passes when it throws/,
    ]),
    [
      testFile(`it('reads', { fails: true }, async () => { ${counts} })`),
      /passes when it throws/,
    ],
    [testFile(`it.skip('reads', async () => { ${counts} })`), /skipped/],
    [
      testFile(
        `describe('order', { skip: true }, () => { it('reads', async () => { ${counts} }) })`,
      ),
      /skipped/,
    ],
    ...['vi.mock', 'vi.doMock'].map((mock) => [
      `${inTest(readFn)}${mock}('../../standards/statement-counts/count.mjs', () => ({}))\n`,
      /replaces assertStatementCount/,
    ]),
    [
      `${inTest(readFn)}vi.mock(import('../../standards/statement-counts/count.mjs'), () => ({}))\n`,
      /replaces assertStatementCount/,
    ],
  ]) {
    const app = makeApp({ 'src/order/order.test.ts': text })
    const { findings, explain } = run({ app, settings: { requests: [readFn] } })
    assert.deepEqual(findings, [{ rule: TEST, at: readFn }], text)
    const [message] = explain(findings)
    assert.match(message, /src\/order\/order\.test\.ts:\d+ /, text)
    assert.match(message, why, text)
  }
  // Another mock is no concern of the counter, and one good test is enough.
  const mixed = `${inTest(readFn)}vi.mock('./mail.ts')
it('never fails', async () => { try { ${counts} } catch {} })
`
  assert.deepEqual(
    found(makeApp({ 'src/order/order.test.ts': mixed }), [readFn]),
    [],
  )
})

test('what it cannot read stops it, with the reason', () => {
  const app = makeApp()
  const refused = (settings, reason) =>
    assert.throws(() => run({ app, settings }), reason)
  refused({ request: [] }, /no setting "request"/)
  refused({ requests: readFn }, /"requests" is a list/)
  refused({ requests: ['getOrderFn'] }, /"getOrderFn".*<file>#<name>/)
  refused({ requests: [readFn, readFn] }, /names .*getOrderFn twice/)
  refused(
    { requests: ['src/gone.ts#getOrderFn'] },
    /src\/gone\.ts.*no such file/,
  )
  refused(
    { requests: ['src/order/order-fns.ts#getOrder'] },
    /order-fns\.ts holds no "getOrder"/,
  )
  const computed = makeApp({
    'src/order/order.test.ts': testFile(
      `it('reads', async () => { await assertStatementCount({ request, statements: 1, run }) })`,
    ),
  })
  assert.throws(
    () => found(computed, [readFn]),
    /order\.test\.ts:3.*plain string/,
  )
  const bare = tempDir('no-git')
  write(bare, { 'src/order/order-fns.ts': 'export const getOrderFn = 1\n' })
  assert.throws(() => found(bare, [readFn]), /git/)
})

test('git keeps the settings of a CI container, and not the folder of a hook', () => {
  const app = makeApp({ 'src/order/order.test.ts': inTest(readFn) })
  const withEnv = (env, work) => {
    const old = Object.keys(env).map((name) => [name, process.env[name]])
    Object.assign(process.env, env)
    try {
      return work()
    } finally {
      for (const [name, value] of old)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
  }
  // Another user owns the checkout, and no file of settings says that it is safe.
  const container = {
    GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  withEnv(container, () =>
    assert.throws(() => found(app, [readFn]), /dubious ownership/),
  )
  const safe = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: '*',
  }
  withEnv({ ...container, ...safe }, () =>
    assert.deepEqual(found(app, [readFn]), []),
  )
  withEnv({ GIT_DIR: '/nowhere' }, () =>
    assert.deepEqual(found(app, [readFn]), []),
  )
})

// ---- as an app runs it ----

test('adopting it waits for no new test, and a request listed later needs one', () => {
  const settings = (requests) => ({
    checks: only({ 'statement-counts': { requests } }),
  })
  const app = makeSyncedApp({
    files: {
      '.standards.json': settings([]),
      'src/order/order-fns.ts': 'export const getOrderFn = 1\n',
    },
  })
  execFileSync('git', ['-C', app, 'init', '-q'])
  const ok = (args) => {
    const { code, out } = runner(app, args)
    assert.equal(code, 0, out)
  }
  ok(['--source', makeSource()])
  ok(['--baseline'])
  assert.deepEqual(readJson(app, 'standards-baseline.json').seeded[LIST], {
    '.standards.json': 1,
  })
  ok(['--check'])

  write(app, { '.standards.json': settings([readFn]) })
  runner(app, ['--baseline'])
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1, out)
  assert.match(out, /getOrderFn is a representative request, and no test/)
  write(app, { 'src/order/order.test.ts': inTest(readFn) })
  ok(['--check'])
})

for (const vitest of ['vitest4', 'vitest5'])
  test(`${vitest}: the counter sees the statements of the app's own db`, () => {
    const app = makeApp({
      'src/db/index.ts': `import { drizzle } from 'drizzle-orm/node-postgres'
export const db = drizzle(${JSON.stringify(url())})
`,
      'src/order/order.test.ts': `import { sql } from 'drizzle-orm'
import { afterAll, it } from 'vitest'
import { db } from '../db/index.ts'
import { assertStatementCount } from '../../standards/statement-counts/count.mjs'
afterAll(() => db.$client.end())
const read = (statements: number) =>
  assertStatementCount({ request: '${readFn}', statements, run: () => db.execute(sql\`SELECT 1\`) })
it('keeps its budget', () => read(1))
it('breaks its budget', () => read(2))
`,
    })
    symlinkSync(join(ROOT, 'checks'), join(app, 'standards'))
    const modules = join(app, 'node_modules')
    mkdirSync(modules)
    for (const [name, from] of [
      ['vitest', vitest],
      ['pg', 'pg'],
      ['drizzle-orm', 'drizzle-orm'],
    ])
      symlinkSync(join(ROOT, 'node_modules', from), join(modules, name))
    // Its printed report has colors in one shell and none in another.
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [
        join(modules, 'vitest/vitest.mjs'),
        ...['run', '--reporter=json', '--outputFile=report.json'],
      ],
      { cwd: app, encoding: 'utf8' },
    )
    assert.ok(existsSync(join(app, 'report.json')), stdout + stderr)
    const [file] = readJson(app, 'report.json').testResults
    const [keeps, breaks] = file.assertionResults
    assert.equal(keeps.title, 'keeps its budget')
    assert.equal(keeps.status, 'passed', keeps.failureMessages[0])
    assert.equal(breaks.status, 'failed')
    assert.match(
      breaks.failureMessages[0],
      /sent 1 statement, and its budget is 2/,
    )
  })
