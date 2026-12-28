// The rule on a page guard that runs only in the browser, on throwaway apps.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/permission-census/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const TREE = `import { Route as rootRoute } from './routes/__root'
import { Route as OrdersImport } from './routes/orders'
const OrdersRoute = OrdersImport.update({ id: '/orders', path: '/orders', getParentRoute: () => rootRoute })
`
const HEAD = `import { createFileRoute, redirect } from '@tanstack/react-router'
import { getSessionFn } from '../auth/session-fns'
import { authClient } from '../auth/auth-client'
`
const guard = (body, more = '') =>
  `${HEAD}export const Route = createFileRoute('/orders')({ ${more} component: Orders, beforeLoad: ${body} })\n`

function guardsIn(route, more = {}) {
  const app = tempDir('browser-guard')
  write(app, {
    'package.json': {},
    'src/routeTree.gen.ts': TREE,
    'src/routes/__root.tsx': `import { createRootRoute } from '@tanstack/react-router'
export const Route = createRootRoute({ component: Root })\n`,
    'src/auth/session-fns.ts': `import { createServerFn } from '@tanstack/react-start'
export const getSessionFn = createServerFn({ method: 'GET' }).handler(() => readSession())\n`,
    'src/auth/auth-client.ts': `import { createAuthClient } from 'better-auth/react'
export const authClient = createAuthClient()
export async function hasSession() { return Boolean((await authClient.getSession()).data) }\n`,
    'src/routes/orders.tsx': route,
    ...more,
  })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const { findings, explain } = run({
    app,
    settings: { guards: ['requirePermission'] },
  })
  return explain(
    findings.filter(({ rule }) => rule === 'standards/browser-guard'),
  )
}

const REFUSE = `if (!session) throw redirect({ to: '/login' })`
const ON_SERVER = `async () => { const session = await getSessionFn(); ${REFUSE} }`

test('a guard that asks the server passes', () => {
  for (const route of [
    guard(ON_SERVER),
    guard(ON_SERVER, `ssr: 'data-only',`),
    // It takes what a parent route put in the context.
    guard(`({ context: { session } }) => { ${REFUSE} }`),
    // It reads the browser too, and the answer is the server's.
    guard(
      `async () => { if (typeof window !== 'undefined') localStorage.setItem('at', '1'); const session = await getSessionFn(); ${REFUSE} }`,
    ),
    // Names with no value to follow, called and as the owner of a call.
    guard(ON_SERVER.replace('{', '{ load(); cache.get();')) +
      'let load\nlet cache = undefined\n',
    // It refuses nobody, so it is no guard.
    guard(`() => { localStorage.setItem('seen', '1') }`),
  ])
    assert.deepEqual(guardsIn(route), [], route)
})

test('a guard that only the browser runs is reported, with the reason', () => {
  for (const [route, why] of [
    [guard(ON_SERVER, 'ssr: false,'), /it has `ssr: false`/],
    [
      guard(
        `async () => { if (typeof window === 'undefined') return; const session = await getSessionFn(); ${REFUSE} }`,
      ),
      /returns early on the server/,
    ],
    [
      guard(
        `() => { const session = localStorage.getItem('token'); ${REFUSE} }`,
      ),
      /comes from `localStorage`/,
    ],
    [
      guard(
        `async () => { const { data: session } = await authClient.getSession(); ${REFUSE} }`,
      ),
      /comes from `authClient`/,
    ],
    [
      guard(
        `async () => { const session = await hasSession(); ${REFUSE} }`,
      ).replace('{ authClient }', '{ hasSession }'),
      /comes from `authClient`/,
    ],
  ]) {
    const [message, more] = guardsIn(route)
    assert.match(message ?? '', why, route)
    assert.match(message, /src\/routes\/orders\.tsx:\d+ .*browser-guard, §8\.1/)
    assert.equal(more, undefined)
  }
})

test('a sign-in page that sends a signed-in person away protects nothing', () => {
  const login = guard(ON_SERVER, 'ssr: false,').replace('/orders', '/login')
  assert.deepEqual(
    guardsIn(guard(ON_SERVER), { 'src/routes/login.tsx': login }),
    [],
  )
})
