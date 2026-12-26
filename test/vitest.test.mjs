// The schema check as an app runs it: the test --init prints, under Vitest, against
// a real database.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { startPostgres } from './postgres.mjs'
import {
  makeApp,
  makeSource,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

let postgres
before(async () => {
  postgres = await startPostgres()
})
after(() => postgres?.stop())

const { wiring } = readJson(join(ROOT, 'checks/postgres-schema'), 'check.json')

for (const vitest of ['vitest4', 'vitest5']) {
  test(`${vitest}: --baseline seeds the schema, and a new violation fails`, async () => {
    const client = await postgres.database('CREATE TABLE a (paid boolean)')
    const { host, port, user, database } = client
    const app = makeApp({
      files: {
        [wiring.file]: wiring.lines.join('\n') + '\n',
        'src/db/index.ts': `import '@tanstack/react-start/server-only'
import pg from 'pg'
export const db = { $client: new pg.Pool(${JSON.stringify({ host, port, user, database })}) }
`,
        'vitest.config.ts': `export default {
  resolve: { alias: { '#': new URL('./src', import.meta.url).pathname } },
}
`,
        // Stands in for the package, of which the app uses the marker only.
        'node_modules/@tanstack/react-start/package.json': {
          name: '@tanstack/react-start',
          type: 'module',
          exports: { './server-only': './server-only.js' },
        },
        'node_modules/@tanstack/react-start/server-only.js': 'export {}\n',
      },
    })
    const modules = join(app, 'node_modules')
    mkdirSync(join(modules, '.bin'))
    symlinkSync(join(ROOT, 'node_modules', vitest), join(modules, 'vitest'))
    symlinkSync(join(ROOT, 'node_modules/pg'), join(modules, 'pg'))
    symlinkSync('../vitest/vitest.mjs', join(modules, '.bin/vitest'))
    const { code, out } = runner(app, ['--source', makeSource()])
    assert.equal(code, 0, out)

    const run = () => {
      const result = spawnSync(join(modules, '.bin/vitest'), ['run'], {
        cwd: app,
        encoding: 'utf8',
      })
      return { code: result.status, out: result.stdout + result.stderr }
    }
    const before = run()
    assert.equal(before.code, 1)
    assert.match(before.out, /public\.a\.paid/)

    const seeded = runner(app, ['--baseline'])
    assert.equal(seeded.code, 0, seeded.out)
    assert.match(seeded.out, /schema-boolean: adopted with 1/)
    assert.deepEqual(readJson(app, 'standards-baseline.json').seeded, {
      'standards/schema-boolean': { 'public.a.paid': 1 },
      // They belong to the database, so each entry is the setting's own name.
      'standards/schema-timeouts': {
        idle_in_transaction_session_timeout: 1,
        lock_timeout: 1,
        statement_timeout: 1,
      },
    })
    const adopted = run()
    assert.equal(adopted.code, 0, adopted.out)
    const checked = runner(app, ['--check'])
    assert.equal(checked.code, 0, checked.out)

    await client.query('CREATE TABLE b (paid boolean)')
    runner(app, ['--baseline'])
    const later = run()
    assert.equal(later.code, 1, 'a second --baseline seeded new code')
    assert.match(later.out, /public\.b\.paid/)
    assert.doesNotMatch(later.out, /public\.a\.paid/)
  })
}

test('--baseline says why when the schema test skipped itself', () => {
  const app = makeApp({
    files: {
      [wiring.file]: wiring.lines
        .join('\n')
        .replace("import { db } from '#/db'", 'const db = {}')
        .replace('test(', 'test.skipIf(!process.env.NO_SUCH_DATABASE)('),
    },
  })
  const modules = join(app, 'node_modules')
  mkdirSync(join(modules, '.bin'))
  symlinkSync(join(ROOT, 'node_modules/vitest5'), join(modules, 'vitest'))
  symlinkSync('../vitest/vitest.mjs', join(modules, '.bin/vitest'))
  runner(app, ['--source', makeSource()])
  const { code, out } = runner(app, ['--baseline'])
  assert.equal(code, 1, out)
  assert.match(out, /skipped itself: set the test database/)
  assert.ok(
    !(
      'standards/schema-boolean' in
      readJson(app, 'standards-baseline.json').adopted
    ),
  )
})
