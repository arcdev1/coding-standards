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
const SIGN_IN = `it('refuses a stranger', async () => { expect((await fetch(listOrdersFn.url)).status).toBe(401) })\n`
const FOR_TESTS = `it('is closed', async () => { expect((await fetch(base + '/api/test/reset')).status).toBe(404) })\n`

function untested(files) {
  const app = tempDir('guard-test')
  write(app, {
    'package.json': {},
    'src/auth/middleware.ts': `import { createMiddleware } from '@tanstack/react-start'
export const authMiddleware = createMiddleware().server(({ next }) => next())
export const testOnlyMiddleware = createMiddleware().server(({ next }) => next())
export function requirePermission(request) { return createMiddleware().server(({ next }) => next()) }\n`,
    'src/order/order-fns.ts': `import { createServerFn } from '@tanstack/react-start'
import { authMiddleware, requirePermission } from '../auth/middleware'
export const listOrdersFn = createServerFn().middleware([requirePermission({ order: ['read'] })]).handler(() => 1)\n`,
    ...files,
  })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const { findings } = run({ app, settings })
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
