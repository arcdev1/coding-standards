// The signed-in check: each rule on throwaway apps.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

import { run } from '../checks/signed-in/index.mjs'
import { tempDir, write } from './support.mjs'

/** { rule: [at] } of an app with these files. */
function judge(files) {
  const app = tempDir('signed-in')
  execFileSync('git', ['init', '-q', app])
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    'tsconfig.json': {
      compilerOptions: { strict: true, paths: { '#/*': ['./src/*'] } },
    },
    ...files,
  })
  const { findings, explain } = run({ app, settings: {} })
  assert.equal(explain(findings).length, findings.length)
  const found = {}
  for (const { rule, at } of findings)
    (found[rule.replace('standards/', '')] ??= []).push(at)
  return found
}

// ---- who is acting ----

const context = (actor) => ({
  'src/context/service-context.ts': `export type Runtime = { clock?: () => Date }
export type ServiceContext = ${actor} & Runtime
`,
  'src/order/order.ts': `import type { ServiceContext } from '#/context/service-context'
export async function placeOrder({ input, context }: { input: string; context: ServiceContext }) {
  return { input, context }
}
`,
})

test('a context that requires who is acting is right', () => {
  assert.deepEqual(
    judge(context('{ user: { id: string }; role: string | null }')),
    {},
  )
})

test('an actor that a caller can leave out is found', () => {
  const at = (name) => ({
    'optional-actor': [`src/context/service-context.ts#${name}`],
  })
  assert.deepEqual(judge(context('{ user?: { id: string } }')), at('user'))
  assert.deepEqual(
    judge(context('{ organizationId: string | undefined }')),
    at('organizationId'),
  )
  assert.deepEqual(judge(context('Partial<{ role: string }>')), at('role'))
})

test('a context parameter of a service file is read as well', () => {
  assert.deepEqual(
    judge({
      'src/order/order-service.ts': `export const placeOrder = async (input: string, context: { userId?: string }) => [input, context]\n`,
    }),
    { 'optional-actor': ['src/order/order-service.ts#userId'] },
  )
})

test('a log line, the edge and a test may be about nobody', () => {
  const optional = '{ userId?: string; clock?: () => Date }'
  assert.deepEqual(
    judge({
      'src/lib/log.ts': `export function log(text: string, context: { userId?: string; requestId: string }) { return [text, context] }\n`,
      'src/context/context-middleware.ts': `export function fill(context: ${optional}) { return context }\n`,
      'src/test/context.ts': `export function testContext(context: ${optional}) { return context }\n`,
      'src/order/order.ts': `function inner(context: ${optional}) { return context }\nexport const x = inner\n`,
    }),
    {},
  )
})

// ---- the shell and its navigation ----

const route = (id, options) =>
  `import { createFileRoute, redirect, Outlet, Link } from '@tanstack/react-router'
import { navFor } from '#/components/app-nav'
export const Route = createFileRoute('${id}')({ ${options} })
`
const GUARD = `beforeLoad: async ({ context }) => {
  if (!context.user) throw redirect({ to: '/login' })
}`
const SHELL = `
function Shell() {
  return <div><nav>{navFor('member').map((e) => <Link to={e.to}>{e.label}</Link>)}</nav><Outlet /></div>
}
`
const nav = (entries, requires = 'requires') => `
type NavEntry = { label: string; to: string; ${requires}: { order: string[] } | null }
const ENTRIES: readonly NavEntry[] = [${entries}]
export const navFor = (role: string) => ENTRIES.filter((e) => role && e)
`
const ORDERS = `{ label: 'Orders', to: '/orders', requires: { order: ['read'] } }`
const APP = {
  'src/components/app-nav.ts': nav(
    `${ORDERS}, { label: 'Account', to: '/account', requires: null }`,
  ),
  'src/routes/_app.tsx': route('/_app', `${GUARD}, component: Shell`) + SHELL,
  'src/routes/_app/orders.tsx': route('/_app/orders', 'component: () => <p />'),
  'src/routes/_app/account.tsx': route(
    '/_app/account',
    'component: () => <p />',
  ),
  'src/routes/login.tsx': route(
    '/login',
    `beforeLoad: ({ context }) => { if (context.user) throw redirect({ to: '/orders' }) }, component: () => <p />`,
  ),
}

test('one shell with a permission on each entry is right', () => {
  assert.deepEqual(judge(APP), {})
})

test('an entry with no permission is found, and so is a type that allows it', () => {
  assert.deepEqual(
    judge({
      ...APP,
      'src/components/app-nav.ts': nav(
        `${ORDERS}, { label: 'Account', to: '/account' }`,
        'requires?',
      ),
    }),
    {
      'nav-permission': [
        'src/components/app-nav.ts#/account',
        'src/components/app-nav.ts#NavEntry',
      ],
    },
  )
})

test('a navigation written as links is found', () => {
  assert.deepEqual(
    judge({
      ...APP,
      'src/routes/_app.tsx':
        route('/_app', `${GUARD}, component: Shell`) +
        `function Shell() { return <><nav><Link to="/orders">Orders</Link><Link to="/account">Account</Link></nav><Outlet /></> }\n`,
    }),
    { 'nav-permission': ['src/routes/_app.tsx#nav'] },
  )
})

test('links outside the navigation of the shell are left alone', () => {
  assert.deepEqual(
    judge({
      ...APP,
      // Cards on a page, a public footer, and links to pages that need no sign-in.
      'src/routes/_app/orders.tsx': route(
        '/_app/orders',
        `component: () => [{ label: 'Account', to: '/account' }].map((c) => <Link to={c.to} />)`,
      ),
      'src/components/footer.tsx': `export const FOOTER = [{ label: 'Orders', to: '/orders' }]\n`,
      'src/routes/_app.tsx':
        route('/_app', `${GUARD}, component: Shell`) +
        `const LEGAL = [{ label: 'Terms', to: '/terms' }]\n` +
        SHELL.replace(
          '<Outlet />',
          '<Outlet />{LEGAL.map((l) => <Link to={l.to} />)}',
        ),
      'src/routes/terms.tsx': route('/terms', 'component: () => <p />'),
    }),
    {},
  )
})

const admin = (id, component) => ({
  ...APP,
  [`src/routes${id}.tsx`]:
    route(id, `${GUARD}, component: ${component}`) +
    SHELL.replace('Shell', 'Admin') +
    `function Plain() { return <main><Outlet /></main> }\n`,
})

test('a second shell for another role is found', () => {
  assert.deepEqual(judge(admin('/_admin', 'Admin')), {
    'second-shell': ['src/routes/_admin.tsx#shell'],
  })
})

test('a layout inside the shell, or with no navigation, is no second shell', () => {
  assert.deepEqual(judge(admin('/_app/_admin', 'Admin')), {})
  assert.deepEqual(judge(admin('/_setup', 'Plain')), {})
})

const contents = (links) => ({
  ...APP,
  'src/routes/styles.tsx':
    route('/styles', `${GUARD}, component: Styles`) +
    `const TOP = '#top'
const sections = [{ id: 'color' }, { id: 'type' }]
function More() { return <Link to="/account">Account</Link> }
function Styles() { return <><nav>${links}</nav><Outlet /></> }\n`,
})
const ANCHORS =
  '<a href="#start">Start</a><a href={TOP}>Top</a>{sections.map((s) => <a key={s.id} href={`#${s.id}`}>{s.id}</a>)}'

test('a table of contents, whose every link stays on the page, is no second shell', () => {
  assert.deepEqual(judge(contents(ANCHORS)), {})
})

test('a table of contents with one link to another page is a second shell', () => {
  for (const link of [
    '<Link to="/orders">Orders</Link>',
    '<a href={`/orders#${TOP}`}>Orders</a>',
    '<More />',
  ])
    assert.deepEqual(
      judge(contents(ANCHORS + link)),
      { 'second-shell': ['src/routes/styles.tsx#shell'] },
      link,
    )
})
