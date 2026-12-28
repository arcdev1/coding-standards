// Each test endpoint has a test that asks for it over HTTP and expects 404.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/permission-census/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const RULE = 'standards/test-endpoint-proof'
const PLACE = 'src/routes/api/test/reset.ts#proof'

const endpoint = (
  address,
) => `import { createFileRoute } from '@tanstack/react-router'
import { testOnly } from '#/test-support/gate'
export const Route = createFileRoute('${address}')({
  server: { middleware: [testOnly], handlers: { POST: () => 1 } },
})
`

/** The findings of this rule for an app with one test endpoint and these files. */
function found(files) {
  const app = tempDir('endpoint-proof')
  write(app, {
    'package.json': {},
    'tsconfig.json': { compilerOptions: { paths: { '#/*': ['./src/*'] } } },
    'src/test-support/gate.ts': `import { createMiddleware } from '@tanstack/react-start'
export const testOnly = createMiddleware().server(({ next }) => next())
`,
    'src/routes/api/test/reset.ts': endpoint('/api/test/reset'),
    ...files,
  })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const { findings, explain } = run({
    app,
    settings: { guards: ['requirePermission'], testGuards: ['testOnly'] },
  })
  const own = findings.filter(({ rule }) => rule === RULE)
  assert.equal(explain(own).join('').includes('undefined'), false)
  return own.map(({ at }) => at)
}

const spec = (body) => ({
  'playwright/closed.spec.ts': `import { expect, test } from '@playwright/test'
test('closed', async ({ request }) => {
  ${body}
})
`,
})

test('an endpoint that no test proves closed is reported', () => {
  assert.deepEqual(found({}), [PLACE])
  for (const body of [
    // Another status, another address, a comment.
    `expect((await request.post('/api/test/reset')).status()).toBe(200)`,
    `expect((await request.post('/api/test/resets')).status()).toBe(404)`,
    `expect((await request.post('/api/test/reset/all')).status()).toBe(404)`,
    `// '/api/test/reset'\n  expect((await request.post('/x')).status()).toBe(404)`,
  ])
    assert.deepEqual(found(spec(body)), [PLACE], body)
})

test('a test that asks for it and expects 404 is a proof', () => {
  for (const body of [
    `expect((await request.post('/api/test/reset')).status()).toBe(404)`,
    'expect((await request.post(`${origin}/api/test/reset`)).status()).toBe(404)',
    `for (const name of ['clock', 'reset'])
    expect((await request.post(\`/api/test/\${name}\`)).status()).toBe(404)`,
    // The generated route tree names each address.
    `const tree = readFileSync('src/routeTree.gen.ts', 'utf8')
  for (const route of routesIn(tree, '/api/test'))
    expect((await request.post(route)).status()).toBe(404)`,
  ])
    assert.deepEqual(found(spec(body)), [], body)
  assert.deepEqual(
    found({
      'src/test-support/gate.test.ts': `import { ADDRESSES } from './addresses'
for (const a of ADDRESSES) assert.equal((await fetch(a)).status, 404)
`,
      'src/test-support/addresses.ts': `export const ADDRESSES = ['/api/test/reset']\n`,
    }),
    [],
  )
  assert.deepEqual(
    found({
      'features/closed.feature':
        'Scenario: closed\n  When I post to "/api/test/reset"\n  Then the answer is 404\n',
    }),
    [],
  )
})

test('an address with a value in it is one address', () => {
  const files = {
    'src/routes/api/test/reset.ts': endpoint('/api/test/reset/$id'),
  }
  const ask = (address) =>
    spec(`expect((await request.post(${address})).status()).toBe(404)`)
  assert.deepEqual(found({ ...files, ...ask("'/api/test/reset/7'") }), [])
  assert.deepEqual(found({ ...files, ...ask('`/api/test/reset/${id}`') }), [])
  assert.deepEqual(found({ ...files, ...ask("'/api/test/reset'") }), [PLACE])
})
