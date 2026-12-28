// The rule on a guard that no test shows to refuse, on throwaway apps.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/permission-census/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const settings = {
  guards: ['requirePermission'],
  signedIn: ['authMiddleware'],
  testGuards: ['testOnlyMiddleware'],
}
const PERMISSION = `it('refuses a role', () => expect(call(requirePermission({ order: ['read'] }))).rejects.toMatchObject({ code: 'FORBIDDEN' }))\n`
const SIGN_IN = `it('refuses a stranger', async () => { expect((await fetch(listMineFn.url)).status).toBe(401) })\n`
const FOR_TESTS = `it('is closed', async () => { expect((await fetch(base + '/api/test/reset')).status).toBe(404) })\n`

function untested(files, more = {}) {
  const app = tempDir('guard-test')
  write(app, {
    'package.json': {},
    'src/auth/middleware.ts': `import { createMiddleware } from '@tanstack/react-start'
export const authMiddleware = createMiddleware().server(({ next }) => next())
export const testOnlyMiddleware = createMiddleware().server(({ next }) => next())
export function requirePermission(request) { return createMiddleware().server(({ next }) => next()) }\n`,
    'src/order/order-fns.ts': `import { createServerFn } from '@tanstack/react-start'
import { authMiddleware, requirePermission } from '../auth/middleware'
export const listOrdersFn = createServerFn().middleware([requirePermission({ order: ['read'] })]).handler(() => 1)
export const listMineFn = createServerFn().middleware([authMiddleware]).handler(() => 1)\n`,
    ...files,
  })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const { findings } = run({ app, settings: { ...settings, ...more } })
  return findings
    .filter(({ rule }) => rule === 'standards/guard-test')
    .map(({ at }) => at.split('#')[1])
}

test('guards whose tests expect the refusal pass, wherever the tests are', () => {
  assert.deepEqual(
    untested({
      'src/auth/middleware.test.ts': PERMISSION,
      'e2e/sign-in.spec.ts': SIGN_IN,
      'features/steps/closed.ts': FOR_TESTS,
    }),
    [],
  )
})

test('a guard that no test shows to refuse is reported', () => {
  const rest = { 'src/a.test.ts': SIGN_IN + FOR_TESTS }
  for (const [name, files] of Object.entries({
    'no test at all': {},
    'a test that lets the caller through': {
      'src/b.test.ts': `it('passes', () => expect(call(requirePermission({ order: ['read'] }))).resolves.toBe(1))\n`,
    },
    'a test that is skipped': {
      'src/b.test.ts': PERMISSION.replace('it(', 'it.skip('),
    },
    'a test in a comment': { 'src/b.test.ts': `// ${PERMISSION}` },
    'an import alone': {
      'src/b.test.ts': `import { requirePermission } from './auth/middleware'\nit('has a code', () => expect(code).toBe('FORBIDDEN'))\n`,
    },
  }))
    assert.deepEqual(
      untested({ ...rest, ...files }),
      ['requirePermission'],
      name,
    )
  assert.deepEqual(untested({}), [
    'requirePermission',
    'authMiddleware',
    'testOnlyMiddleware',
  ])
})

test('a test of an edge counts for the guards of that edge alone', () => {
  const app = {
    'src/auth/other.ts': `import { createMiddleware } from '@tanstack/react-start'
import { authMiddleware } from './middleware'
export function requireOwner(request) { return createMiddleware().middleware([authMiddleware]).server(({ next }) => next()) }\n`,
    'src/order/owner-fns.ts': `import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '../auth/other'
export const removeOrderFn = createServerFn().middleware([requireOwner({ order: ['remove'] })]).handler(() => 1)\n`,
  }
  const refused = (name, code) =>
    `it('refuses', () => expect(${name}()).rejects.toMatchObject({ code: '${code}' }))\n`
  const more = { guards: ['requirePermission', 'requireOwner'] }
  const of = (text) =>
    untested({ ...app, 'src/a.test.ts': FOR_TESTS + text }, more)

  assert.deepEqual(of(refused('listOrdersFn', 'FORBIDDEN')), [
    'requireOwner',
    'authMiddleware',
  ])
  // requireOwner asks for the sign-in itself, and requirePermission does not.
  assert.deepEqual(of(refused('removeOrderFn', 'NOT_AUTHENTICATED')), [
    'requirePermission',
    'requireOwner',
  ])
  assert.deepEqual(of(refused('listOrdersFn', 'NOT_AUTHENTICATED')), [
    'requirePermission',
    'requireOwner',
    'authMiddleware',
  ])
})

test('a guard of a shared token refuses with 401, and a test names a route by its address', () => {
  const app = (thrown) => ({
    'src/lib/token-guard.ts': `import { createMiddleware } from '@tanstack/react-start'
export const tokenGuard = createMiddleware({ type: 'request' }).server(({ request, next }) => { ${thrown}; return next() })\n`,
    'src/routes/api/jobs.$id.ts': `import { createFileRoute } from '@tanstack/react-router'
import { tokenGuard } from '../../lib/token-guard'
export const Route = createFileRoute('/api/jobs/$id')({ server: { middleware: [tokenGuard], handlers: { POST: () => 1 } } })\n`,
    'src/a.test.ts': PERMISSION + SIGN_IN + FOR_TESTS,
  })
  const token = app(`throw new AppError('NOT_AUTHENTICATED')`)
  const more = { guards: ['requirePermission', 'tokenGuard'] }
  const steps = (code) => ({
    'features/steps/jobs.ts': `When('a call comes', async ({ api, world }) => { world.answer = await ${code} })
Then('it is refused', async ({ world }) => { expect(world.answer.status).toBe(401) })\n`,
  })
  for (const code of [
    `api.post('/api/jobs/7', {})`,
    'api.post(`/api/jobs/${id}`, {})',
    'fetch(`${base}/api/jobs/${id}?now=1`, { method })',
    `fetch('http://localhost:3000/api/jobs/7')`,
  ])
    assert.deepEqual(untested({ ...token, ...steps(code) }, more), [], code)
  assert.deepEqual(
    untested(
      {
        ...token,
        'src/jobs.test.ts': `import { Route } from './routes/api/jobs.$id'\nit('refuses', () => expect(call(Route)).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' }))\n`,
      },
      more,
    ),
    [],
  )
  for (const code of [
    `api.post('/api/jobs', {})`,
    `api.post('/api/jobs/7/lines', {})`,
    `api.call('POST', '/api/other')`,
  ])
    assert.deepEqual(
      untested({ ...token, ...steps(code) }, more),
      ['tokenGuard'],
      code,
    )
  // One that also refuses a person has to be seen to do so.
  assert.deepEqual(
    untested(
      {
        ...app(
          `if (!user) throw new AppError('NOT_AUTHENTICATED'); throw new AppError('FORBIDDEN')`,
        ),
        ...steps(`api.post('/api/jobs/7', {})`),
      },
      more,
    ),
    ['tokenGuard'],
  )
})
