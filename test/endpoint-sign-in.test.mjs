// A test endpoint that signs a person in still checks their credentials.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/permission-census/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const RULE = 'standards/test-endpoint-sign-in'
const HELPER = 'src/test-support/sessions.ts'

/** The findings of this rule for an app whose test endpoint calls `openSession`. */
function found(openSession, more = {}) {
  const app = tempDir('endpoint-sign-in')
  write(app, {
    'package.json': {},
    'tsconfig.json': { compilerOptions: { paths: { '#/*': ['./src/*'] } } },
    'src/test-support/gate.ts': `import { createMiddleware } from '@tanstack/react-start'
export const testOnly = createMiddleware().server(({ next }) => next())
`,
    'src/routes/api/test/sessions.ts': `import { createFileRoute } from '@tanstack/react-router'
import { testOnly } from '#/test-support/gate'
import { openSession } from '#/test-support/sessions'
export const Route = createFileRoute('/api/test/sessions')({
  server: { middleware: [testOnly], handlers: { POST: ({ request }) => openSession(request) } },
})
`,
    [HELPER]: `import { auth } from '#/auth/auth'
export async function openSession(request) {
  const body = await request.json()
  ${openSession}
}
`,
    'src/auth/auth.ts': 'export const auth = betterAuth({})\n',
    ...more,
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

test('a session for any account that the request names is reported', () => {
  for (const code of [
    'const ctx = await auth.$context\n  return ctx.internalAdapter.createSession(body.userId)',
    'return (await auth.$context).internalAdapter.createSession(body.userId)',
    'const { test } = await auth.$context\n  return test.login({ userId: body.userId })',
    'const ctx = await auth.$context\n  return ctx.test.getAuthHeaders({ userId: body.userId })',
    'await setSessionCookie(ctx, { session, user })',
  ])
    assert.deepEqual(found(code), [`${HELPER}#sign-in`], code)
})

test('a sign-in with a password is left alone, and so is the app itself', () => {
  for (const code of [
    'return auth.api.signInEmail({ body, asResponse: true })',
    'await ctx.password.verify({ hash, password: body.password })\n  return ctx.internalAdapter.createSession(user.id)',
    // The app's own word for something else.
    'return sessionRepo.createSession({ title: body.title })',
    '// ctx.internalAdapter.createSession(body.userId)',
  ])
    assert.deepEqual(found(code), [], code)
  // The app's own sign-in uses this file too, after a check of its own.
  const byHand = 'return ctx.internalAdapter.createSession(body.userId)'
  assert.deepEqual(
    found(byHand, {
      'src/auth/by-code.ts': `import { openSession } from '#/test-support/sessions'\nexport const byCode = openSession\n`,
    }),
    [],
  )
})
