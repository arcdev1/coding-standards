// The test-isolation check: the shipped setup in processes of its own, and each rule on
// throwaway apps.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/test-isolation/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

// ---- the setup file ----

const SETUP = join(ROOT, 'checks/test-isolation/setup.mjs')

/** Runs `code` after the import, in a process of its own: { code, out }. */
function inProcess(code) {
  const { NODE_USE_ENV_PROXY: _, ...env } = process.env
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import net from 'node:net'
import tls from 'node:tls'
import { isolateTestRun } from ${JSON.stringify(SETUP)}
const outcome = (socket) => new Promise((resolve) => {
  socket.on('connect', () => { socket.destroy(); resolve('connected') })
  socket.on('error', (error) => resolve(error.code))
})
${code}`,
    ],
    { encoding: 'utf8', env, timeout: 20_000 },
  )
  return { code: status, out: stdout + stderr }
}

test('mail and HTTP to another machine are refused, in every form of the call', () => {
  const { out } = inProcess(`
isolateTestRun()
isolateTestRun()
console.log(await outcome(net.connect({ host: 'smtp.example.com', port: 587 })))
console.log(await outcome(net.connect(25, '192.0.2.1')))
console.log(await outcome(tls.connect({ host: 'smtp.example.com', port: 465 })))
console.log(await fetch('https://api.example.com/send').catch((e) => e.cause.code))
`)
  assert.deepEqual(
    out.trim().split('\n'),
    Array(4).fill('ERR_OUTSIDE_TEST_RUN'),
  )
})

test('this machine, and a host that the call names, stay open', () => {
  const { out } = inProcess(`
isolateTestRun({
  databaseUrl: 'postgresql://app@db.internal:5432/app_test_w1',
  family: 'app_test',
  hosts: [{ host: 'ldap.example.com', reason: 'the directory has no stand-in' }],
})
const server = net.createServer((s) => s.end()).listen(0, '127.0.0.1', async () => {
  const { port } = server.address()
  console.log(await outcome(net.connect(port, '127.0.0.1')))
  console.log(await outcome(net.connect({ port, host: 'localhost', family: 4 })))
  const other = (host) => outcome(net.connect({ host, port, lookup: (h, o, done) => done(new Error('looked up')) }))
  console.log(await other('db.internal') !== 'ERR_OUTSIDE_TEST_RUN')
  console.log(await other('ldap.example.com') !== 'ERR_OUTSIDE_TEST_RUN')
  server.close()
})
`)
  assert.deepEqual(out.trim().split('\n'), [
    'connected',
    'connected',
    'true',
    'true',
  ])
})

const isolated = (options) => inProcess(`isolateTestRun(${options})`)

test('a run on a database outside the test family stops', () => {
  const dev = isolated(
    `{ databaseUrl: 'postgresql://app:hush@localhost/app_dev', family: 'app_test' }`,
  )
  assert.equal(dev.code, 1)
  assert.match(dev.out, /"app_dev", which is outside the test family/)
  assert.doesNotMatch(dev.out, /hush/)
  for (const options of [
    `{ databaseUrl: 'postgresql://localhost/app_testing', family: 'app_test' }`,
    `{ databaseUrl: undefined, family: 'app_test' }`,
    `{ databaseUrl: 'postgresql://localhost/app_dev', family: 'app' }`,
    `{ databaseUrl: 'postgresql://localhost/app_test' }`,
    `{ hosts: [{ host: 'smtp.example.com' }] }`,
  ])
    assert.equal(isolated(options).code, 1, options)
})

test('a run on a test database goes on', () => {
  for (const name of ['app_test', 'app_test_w3', 'app_test_e2e_branch'])
    assert.equal(
      isolated(
        `{ databaseUrl: 'postgresql://localhost/${name}', family: 'app_test' }`,
      ).code,
      0,
      name,
    )
})

// ---- the rules ----

const IMPORT = `import { isolateTestRun } from '../../standards/test-isolation/setup.mjs'\n`
const GUARDED = `${IMPORT}loadEnv()
isolateTestRun({ databaseUrl: process.env.DATABASE_URL, family: 'app_test' })
`
const config = (inside) =>
  `import { defineConfig } from 'vitest/config'\nexport default defineConfig({ test: { ${inside} } })\n`

const APP = {
  'package.json': { name: 'app', type: 'module', dependencies: { pg: '8' } },
  'tsconfig.json': {
    compilerOptions: { paths: { '#/*': ['./src/*'] } },
  },
  'vitest.config.ts': config(`setupFiles: ['./src/test/setup.ts']`),
  'src/test/setup.ts': GUARDED,
}

/** { rule: [at] } of an app with `files` over those of APP. */
function judge(files) {
  const app = tempDir('isolation')
  execFileSync('git', ['init', '-q', app])
  write(app, { ...APP, ...files })
  const { findings, explain } = run({ app, settings: {} })
  assert.equal(explain(findings).length, findings.length)
  const found = {}
  for (const { rule, at } of findings)
    (found[rule.replace('standards/', '')] ??= []).push(at)
  return found
}

test('a setup file that isolates the run is right', () => {
  assert.deepEqual(judge({}), {})
})

test('a setup without the call is found', () => {
  assert.deepEqual(judge({ 'src/test/setup.ts': 'loadEnv()\n' }), {
    'test-outside-host': ['vitest.config.ts#test'],
    'test-database-guard': ['vitest.config.ts#test'],
  })
  assert.deepEqual(judge({ 'vitest.config.ts': config('globals: true') }), {
    'test-outside-host': ['vitest.config.ts#test'],
    'test-database-guard': ['vitest.config.ts#test'],
  })
  // A comment and a function of the same name are no call.
  assert.deepEqual(
    judge({
      'src/test/setup.ts': `// isolateTestRun()\nfunction isolateTestRun() {}\nisolateTestRun()\n`,
      'package.json': { name: 'app' },
    }),
    { 'test-outside-host': ['vitest.config.ts#test'] },
  )
})

test('an app with no database needs only the refusal of outside hosts', () => {
  const files = { 'src/test/setup.ts': `${IMPORT}isolateTestRun()\n` }
  assert.deepEqual(judge({ ...files, 'package.json': { name: 'app' } }), {})
  assert.deepEqual(judge(files), {
    'test-database-guard': ['vitest.config.ts#test'],
  })
})

test('a guard of the app itself counts, and a look at whether the URL is set does not', () => {
  const own = (condition) =>
    judge({
      'src/test/setup.ts': `${IMPORT}isolateTestRun()\nif (${condition}) throw new Error('not a test database')\n`,
    })
  assert.deepEqual(own('!isTestDatabaseName(name)'), {})
  assert.deepEqual(own("!name.endsWith('_test')"), {})
  assert.deepEqual(own('!process.env.TEST_DATABASE_URL'), {
    'test-database-guard': ['vitest.config.ts#test'],
  })
})

test('the call is found in a file that the setup imports, and through a constant', () => {
  assert.deepEqual(
    judge({
      'vitest.config.ts': `const files = ['./src/test/setup.ts']\n${config('setupFiles: files')}`,
      'src/test/setup.ts': `import '#/test/isolate'\n`,
      'src/test/isolate.ts': GUARDED,
    }),
    {},
  )
})

test('a project has the setup of its parent only when it extends it', () => {
  const projects = (first) =>
    config(
      `setupFiles: ['./src/test/setup.ts'], projects: [{ ${first} test: { name: 'unit', setupFiles: ['./src/test/dom.ts'] } }]`,
    )
  const dom = { 'src/test/dom.ts': 'export {}\n' }
  assert.deepEqual(
    judge({ ...dom, 'vitest.config.ts': projects('extends: true,') }),
    {},
  )
  assert.deepEqual(judge({ ...dom, 'vitest.config.ts': projects('') }), {
    'test-outside-host': ['vitest.config.ts#unit'],
    'test-database-guard': ['vitest.config.ts#unit'],
  })
})

test('a global setup that opens a database has the guard too', () => {
  const both = {
    'vitest.config.ts': config(
      `globalSetup: './src/test/global.ts', setupFiles: ['./src/test/setup.ts']`,
    ),
    'src/test/migrate.ts': `import { Pool } from 'pg'\nexport const migrate = () => new Pool()\n`,
  }
  const opens = `import { migrate } from './migrate'\n`
  assert.deepEqual(judge({ ...both, 'src/test/global.ts': opens }), {
    'test-database-guard': ['vitest.config.ts#test:src/test/global.ts'],
  })
  assert.deepEqual(
    judge({ ...both, 'src/test/global.ts': opens + GUARDED }),
    {},
  )
  // One that starts a server alone needs none.
  assert.deepEqual(
    judge({ ...both, 'src/test/global.ts': 'export default () => {}\n' }),
    {},
  )
})

test('a drop that ends live connections is found', () => {
  const found = judge({
    'scripts/a.ts':
      'await db.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)\n',
    'scripts/b.ts': `execFileSync('dropdb', ['--if-exists', '--force', name])\n`,
    'scripts/c.sh': '#!/bin/sh\ndropdb -f "$name"\n',
    'scripts/d.ts':
      "await db.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity')\nawait db.query(`DROP DATABASE ${name}`)\n",
    'package.json': {
      ...APP['package.json'],
      scripts: { reset: 'dropdb --force app_test && createdb app_test' },
    },
  })
  assert.deepEqual(found, {
    'drop-live-database': [
      'scripts/a.ts',
      'scripts/b.ts',
      'scripts/d.ts',
      'scripts/c.sh',
      'package.json#scripts.reset',
    ],
  })
})

test('a drop in a shell script is named with its own line, also below comments', () => {
  const app = tempDir('isolation')
  execFileSync('git', ['init', '-q', app])
  write(app, {
    ...APP,
    'scripts/drop.sh': '#!/bin/sh\n# one\n\t# two\ndropdb --force "$name"\n',
  })
  const { findings, explain } = run({ app, settings: {} })
  assert.match(explain(findings).join('\n'), /^scripts\/drop\.sh:4: /m)
})

test('a drop that PostgreSQL can refuse is right, and so is a word about force', () => {
  assert.deepEqual(
    judge({
      'scripts/a.ts':
        '// never DROP DATABASE x WITH (FORCE)\nawait db.query(`DROP DATABASE ${name}`)\n',
      'scripts/b.sh':
        '# dropdb --force ends live work\ndropdb --if-exists "$name"\n',
      // A test of a lost connection.
      'src/db/lost.test.ts':
        "await db.query('SELECT pg_terminate_backend($1)', [pid])\n",
      'drizzle/0001.sql': 'DROP TABLE old_order;\n',
    }),
    {},
  )
})
