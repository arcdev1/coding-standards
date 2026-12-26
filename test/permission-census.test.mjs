// Each example is an app of a few files, read by the check as an app's own would be.
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/permission-census/index.mjs'
import { ROOT, leftovers, tempDir, write } from './support.mjs'

const settings = {
  guards: ['requirePermission'],
  signedIn: ['authMiddleware'],
  testGuards: ['testOnlyEnabled', 'ONLY_IN_TESTS', 'testOnlyMiddleware'],
}
const OPEN = 'standards/edge-guard'
const SIGNED_IN = 'standards/edge-permission'

const middleware = `import { createMiddleware } from '@tanstack/react-start'
export const authMiddleware = createMiddleware({ type: 'function' }).server(({ next }) => next())
export function requirePermission(request) {
  return createMiddleware({ type: 'function' }).server(({ next }) => next())
}
`
const IMPORTS = `import { createServerFn } from '@tanstack/react-start'
import { createFileRoute } from '@tanstack/react-router'
import { authMiddleware, requirePermission } from '#/auth/middleware'
import { testOnlyEnabled, ONLY_IN_TESTS } from '#/test-only/switch'
`

function makeApp(files) {
  const app = tempDir('census')
  write(app, {
    'package.json': {},
    'tsconfig.json': {
      compilerOptions: { paths: { '#/*': ['./src/*'], '$lib/*': ['./src/*'] } },
    },
    'src/auth/middleware.ts': middleware,
  })
  write(app, files)
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  return app
}

const judge = (files, own = settings) =>
  run({ app: makeApp(files), settings: own })
const listed = ({ findings }) => findings.map(({ rule, at }) => [rule, at])
/** The findings of one file, src/a.ts, that starts with the usual imports. */
const found = (code, more = {}) =>
  listed(judge({ 'src/a.ts': IMPORTS + code, ...more }))
const fn = (chain) =>
  `export const saveFn = createServerFn({ method: 'POST' })${chain}.handler(() => 1)\n`
const route = (server) =>
  `export const Route = createFileRoute('/api/a')({ server: ${server} })\n`

const openFn = [[OPEN, 'src/a.ts#saveFn']]
const openGet = [[OPEN, 'src/a.ts#GET']]

test('a server function that names its permission passes', () => {
  for (const code of [
    fn(`.middleware([requirePermission({ order: ['write'] })])`),
    fn(`.validator(v).middleware([limit, requirePermission(request)])`),
    fn(`.middleware([limit]).middleware([requirePermission(request)])`),
    fn(`.middleware([requirePermission(request)] as const)`),
    `const canWrite = requirePermission({ order: ['write'] })\n${fn('.middleware([canWrite])')}`,
    `const shared = [requirePermission(request)]\n${fn('.middleware([...shared, limit])')}`,
  ])
    assert.deepEqual(found(code), [], code)
})

test('a server function with no guard is reported', () => {
  for (const code of [
    fn(''),
    fn('.middleware([limit])'),
    fn('.middleware([])'),
    // The guard is in a comment or a string only.
    fn('/* .middleware([requirePermission(request)]) */'),
    fn(`.middleware([limit('requirePermission(request)')])`),
    // The handler, not the middleware, asks.
    `export const saveFn = createServerFn().handler(async () => { await requirePermission(request) })\n`,
    // It is there in some cases only.
    fn('.middleware([strict ? requirePermission(request) : limit])'),
    fn('.middleware([...(strict ? [requirePermission(request)] : [])])'),
    // The list is a parameter, or comes from a package.
    fn('.middleware(list)'),
  ])
    assert.deepEqual(found(code), openFn, code)
})

test('a guard that is named and not in force is reported, with the reason', () => {
  for (const [chain, why] of [
    ['.middleware([requirePermission])', /named but never called/],
    ['.middleware([requirePermission()])', /called with no permission/],
    ['.middleware([requirePermission({})])', /called with no permission/],
    [
      '.middleware([requirePermission({ order: [] })])',
      /called with no permission/,
    ],
    ['.middleware([authMiddleware()])', /is a middleware, and is called/],
  ]) {
    const result = judge({ 'src/a.ts': IMPORTS + fn(chain) })
    assert.deepEqual(listed(result), openFn, chain)
    assert.match(result.explain(result.findings)[0], why)
  }
})

test('another function imported under the name of a guard does not count', () => {
  const code = (named) =>
    `import { createServerFn } from '@tanstack/react-start'
import { ${named} } from '#/auth/middleware'
${fn('.middleware([requirePermission(request)])')}`
  assert.deepEqual(
    listed(judge({ 'src/a.ts': code('log as requirePermission') })),
    openFn,
  )
  assert.deepEqual(
    listed(
      judge({
        'src/a.ts': code('requirePermission as may').replace(
          '[requirePermission(',
          '[may(',
        ),
      }),
    ),
    [],
  )
})

test('an edge that only asks for a sign-in has a rule of its own', () => {
  assert.deepEqual(found(fn('.middleware([authMiddleware])')), [
    [SIGNED_IN, 'src/a.ts#saveFn'],
  ])
  assert.deepEqual(
    found(fn('.middleware([authMiddleware, requirePermission(request)])')),
    [],
  )
})

test('a server function started from a builder has the guards of the builder', () => {
  const builders = {
    'src/builders.ts': `import { createServerFn } from '@tanstack/react-start'
import { authMiddleware, requirePermission } from './auth/middleware'
export const authedFn = createServerFn().middleware([authMiddleware])
export const writerFn = authedFn().middleware([requirePermission({ order: ['write'] })])
`,
  }
  const from = (name) =>
    `import { ${name} } from '#/builders'\nexport const saveFn = ${name}({ method: 'POST' }).handler(() => 1)\n`
  assert.deepEqual(found(from('writerFn'), builders), [])
  assert.deepEqual(found(from('authedFn'), builders), [
    [SIGNED_IN, 'src/a.ts#saveFn'],
  ])
})

test('a builder is followed through a re-export and an alias', () => {
  const files = (chain) => ({
    'src/start/base.ts': `import { createServerFn } from '@tanstack/react-start'
import { requirePermission } from '$lib/auth/middleware'
export const baseFn = createServerFn({ method: 'POST' })${chain}
export default baseFn
`,
    'src/start/index.ts': `export { baseFn } from './base'\n`,
    'src/start/other.ts': `export { baseFn as renamed } from './index'\n`,
    'src/start/local.ts': `import { baseFn } from './base'\nconst again = baseFn\nexport { again as local }\n`,
    'src/start/all.ts': `export * from './other'\nexport * from './local'\n`,
  })
  for (const [imported, start] of [
    [`{ baseFn } from '#/start/index'`, 'baseFn'],
    [`{ baseFn } from '#/start'`, 'baseFn'],
    [`{ renamed } from '$lib/start/other'`, 'renamed'],
    [`{ local } from '#/start/local'`, 'local'],
    [`{ renamed as start } from '#/start/all'`, 'start'],
    [`{ local } from '#/start/all'`, 'local()'],
    [`base from '#/start/base'`, 'base'],
    [`* as base from '#/start/all'`, 'base.renamed'],
  ]) {
    const code = `import ${imported}\nexport const saveFn = ${start}.handler(() => 1)\n`
    assert.deepEqual(found(code, files('.validator(v)')), openFn, code)
    const guarded = files(`.middleware([requirePermission({ a: ['b'] })])`)
    assert.deepEqual(found(code, guarded), [], code)
  }
})

test('a .handler() chain nobody can trace is reported', () => {
  for (const code of [
    `import { authed } from '~lost/a'\nexport const saveFn = authed.handler(() => 1)\n`,
    `import { authed } from '@acme/server'\nexport const saveFn = authed().validator(v).handler(save)\n`,
    `import * as all from '~lost/a'\nexport const saveFn = all.authed.handler(save)\n`,
    `function make(start) { const saveFn = start.handler(save); return saveFn }\n`,
  ])
    assert.deepEqual(found(code), openFn, code)
  assert.deepEqual(
    found(`export const make = (start) => start.handler(() => 1)\n`),
    [[OPEN, 'src/a.ts#(unnamed)']],
  )
  // Better Auth's handler answers a request. It makes no server function.
  assert.deepEqual(
    found(`import { auth } from '~lost/auth'
export const answer = (request) => auth.handler(request)
export async function seed() { const res = await auth.handler(new Request(url)); return res }
${fn('.middleware([requirePermission(request)])')}`),
    [],
  )
})

test('createServerFn used in a way the check cannot follow is reported', () => {
  for (const code of [
    'export const make = () => createServerFn()\n',
    'wrap(createServerFn)\n',
    'export { createServerFn as start }\n',
  ])
    assert.deepEqual(found(code), [[OPEN, 'src/a.ts#createServerFn']], code)
})

test('a route handler is guarded by its route, its method, a wrapper or a parent', () => {
  for (const server of [
    `{ middleware: [requirePermission(request)], handlers: { GET: () => 1 } }`,
    `{ handlers: { GET: { middleware: [requirePermission(request)], handler: () => 1 } } }`,
    `{ handlers: ({ createHandlers }) => createHandlers({ GET: { middleware: [requirePermission(request)], handler: () => 1 } }) }`,
    `{ handlers: { GET: requirePermission(request, () => 1) } }`,
    `{ middleware: [requirePermission(request)], handlers: makeHandlers() }`,
    // Middleware for a page, with no handler of its own.
    `{ middleware: [limit] }`,
  ])
    assert.deepEqual(
      found(route(server) + fn('.middleware([requirePermission(request)])')),
      [],
      server,
    )

  const tree = `import { Route as rootRouteImport } from './routes/__root'
import { Route as ApiRouteImport } from './routes/api'
import { Route as ApiAImport } from './routes/api/a'
const ApiRoute = ApiRouteImport.update({ id: '/api', getParentRoute: () => rootRouteImport } as any)
const ApiARoute = ApiAImport.update({ id: '/a', getParentRoute: () => ApiRoute } as any)
`
  const files = {
    'src/routeTree.gen.ts': tree,
    'src/routes/api.ts': IMPORTS + route(`{ middleware: [authMiddleware] }`),
    'src/routes/api/a.ts': IMPORTS + route(`{ handlers: { GET: () => 1 } }`),
  }
  assert.deepEqual(listed(judge(files)), [
    [SIGNED_IN, 'src/routes/api/a.ts#GET'],
  ])
  // A folder alone does not make a parent: the route tree does.
  delete files['src/routeTree.gen.ts']
  assert.deepEqual(listed(judge(files)), [[OPEN, 'src/routes/api/a.ts#GET']])
})

test('each method of a route with no guard is reported', () => {
  assert.deepEqual(
    found(route(`{ handlers: { GET: () => 1, async POST() {} } }`)),
    [
      [OPEN, 'src/a.ts#GET'],
      [OPEN, 'src/a.ts#POST'],
    ],
  )
  for (const server of [
    `{ middleware: [limit], handlers: { GET: () => 1 } }`,
    // In the handler's body, the first statement included.
    `{ handlers: { GET: async () => { await requirePermission(request); return 1 } } }`,
    // The guard is the handler: nobody calls it with a permission.
    `{ handlers: { GET: requirePermission } }`,
    `{ handlers: { GET: { handler: () => 1 } } }`,
  ])
    assert.deepEqual(found(route(server)), openGet, server)
  // One guarded method does not cover the next.
  assert.deepEqual(
    found(
      route(
        `{ handlers: { GET: () => 1, POST: { middleware: [requirePermission(request)], handler: () => 1 } } }`,
      ),
    ),
    openGet,
  )
})

test('a route the check cannot follow is reported, and a helper it can is not', () => {
  assert.deepEqual(found(route('serverOptions')), [[OPEN, 'src/a.ts#server']])
  assert.deepEqual(found(route('{ handlers: makeHandlers() }')), [
    [OPEN, 'src/a.ts#handlers'],
  ])
  assert.deepEqual(found(route('{ handlers: { ...shared, GET: guarded } }')), [
    [OPEN, 'src/a.ts#handlers'],
  ])
  assert.deepEqual(
    found(
      `import { createServerFileRoute } from '@tanstack/react-start/server'\nexport const ServerRoute = createServerFileRoute('/a').methods({})\n`,
    ),
    [[OPEN, 'src/a.ts#createServerFileRoute']],
  )
  const page = `import { pageOptions } from '#/lib/page'
export const Route = createFileRoute('/a')({ ...pageOptions('/a'), component: Page })
${fn('.middleware([requirePermission(request)])')}`
  const helper = (body) => ({
    'src/lib/page.ts': `export function pageOptions(path) { return { ${body} } }\n`,
  })
  assert.deepEqual(found(page, helper('loader: () => path')), [])
  for (const body of ['server: { handlers: {} }', '...other', '[key]: 1'])
    assert.deepEqual(
      found(page, helper(body)),
      [[OPEN, 'src/a.ts#server']],
      body,
    )
})

test('a test endpoint passes only when its first statement refuses', () => {
  const get = (body) => route(`{ handlers: { GET: async () => { ${body} } } }`)
  const refuse = 'if (!testOnlyEnabled()) return new Response(null)'
  for (const body of [
    refuse,
    'if (!ONLY_IN_TESTS) { throw notFound() }',
    'if (!ONLY_IN_TESTS || !request) return absent()',
  ])
    assert.deepEqual(found(get(`${body}\nreturn 1`)), [], body)
  for (const body of [
    `await reset()\n${refuse}`,
    'if (testOnlyEnabled()) return absent()',
    'if (!ONLY_IN_TESTS && !request) return absent()',
    'if (!testOnlyEnabled()) log()',
    'testOnlyEnabled()',
    'if (!otherFlag) return absent()',
  ])
    assert.deepEqual(found(get(`${body}\nreturn 1`)), openGet, body)
  // A flag that is a function is always true when nobody calls it.
  const gate = {
    'src/test-only/switch.ts':
      'export function testOnlyEnabled() { return false }\n',
  }
  assert.deepEqual(
    found(get('if (!testOnlyEnabled) return absent()'), gate),
    openGet,
  )
  // The handler is one call of a function in another file.
  const clock = (body) => ({
    'src/test-only/time.ts': `import { ONLY_IN_TESTS } from './switch'\nexport async function shiftNow(request) { ${body} }\n`,
  })
  const delegated = `import { shiftNow } from '#/test-only/time'\n${route('{ handlers: { GET: ({ request }) => shiftNow(request) } }')}`
  assert.deepEqual(
    found(delegated, clock('if (!ONLY_IN_TESTS) return absent(); move()')),
    [],
  )
  assert.deepEqual(
    found(delegated, clock('move(); if (!ONLY_IN_TESTS) return absent()')),
    openGet,
  )
})

test('a finding keeps its place when other lines move', () => {
  const code = IMPORTS + fn('')
  const before = judge({ 'src/a.ts': code })
  const after = judge({ 'src/a.ts': `// a line\n\n${code}` })
  assert.deepEqual(listed(after), listed(before))
  assert.notEqual(after.findings[0].line, before.findings[0].line)
})

test('the message names the file, the rule, the fix and the exempt entry', () => {
  const { findings, explain } = judge({ 'src/a.ts': IMPORTS + fn('') })
  const [message] = explain(findings)
  assert.match(message, /^src\/a\.ts:5 saveFn names no guard/)
  assert.match(message, /standards\/edge-guard, §8\.1/)
  assert.match(message, /Add requirePermission to \.middleware/)
  assert.match(message, /"at": "src\/a\.ts#saveFn"/)
})

test('test files, type files and other folders are not read', () => {
  const files = {
    'src/a.ts': IMPORTS + fn('.middleware([requirePermission(p)])'),
  }
  for (const path of ['src/a.test.ts', 'src/a.d.ts', 'scripts/a.ts'])
    files[path] = IMPORTS + fn('')
  assert.deepEqual(listed(judge(files)), [])
  assert.deepEqual(
    listed(judge(files, { ...settings, dirs: ['src', 'scripts'] })),
    [[OPEN, 'scripts/a.ts#saveFn']],
  )
})

test('what a test run or a build leaves behind is not read', () => {
  const files = {
    'src/a.ts': IMPORTS + fn('.middleware([requirePermission(request)])'),
    ...leftovers({ 'bundle.js': IMPORTS + fn('') }),
  }
  const all = { ...settings, dirs: ['.'] }
  assert.deepEqual(listed(judge(files, all)), [])
  // The app's own code is, also under such a name.
  files['src/test-results/a.ts'] = IMPORTS + fn('')
  assert.equal(listed(judge(files, all)).length, 1)
  assert.equal(listed(judge(files)).length, 1)
})

test('an exempt entry needs a real reason', () => {
  const judged = (reason, rule = OPEN) =>
    judge({
      'src/a.ts': IMPORTS + fn(''),
      'standards-baseline.json': {
        exempt: [{ rule, at: 'src/a.ts#saveFn', reason }],
      },
    })
  for (const reason of ['TODO', 'todo: write why this is', 'public', '— – —'])
    assert.throws(
      () => judged(reason),
      /src\/a\.ts#saveFn without a real reason/,
    )
  assert.equal(judged('public: the visitor’s theme cookie').findings.length, 1)
  // Another check's entry is not this one's to judge.
  assert.equal(judged('public', 'standards/named-export').findings.length, 1)
})

test('an app the check cannot judge throws', () => {
  const good = { 'src/a.ts': IMPORTS + fn('') }
  assert.throws(() => judge({}), /no server function and no route handler/)
  assert.throws(() => judge(good, {}), /name the middleware/)
  assert.throws(() => judge(good, { guard: ['x'] }), /no setting "guard"/)
  assert.throws(() => judge(good, { guards: 'x' }), /is a list of names/)
  assert.throws(
    () => judge(good, { guards: ['x'], signedIn: ['x'] }),
    /name x twice/,
  )
  assert.throws(
    () => judge(good, { ...settings, dirs: ['app'] }),
    /app cannot be read \(ENOENT\)/,
  )
  assert.throws(
    () => judge({ 'src/a.ts': `${IMPORTS}const = 1\n` }),
    /src\/a\.ts:5 does not parse/,
  )
  const bare = tempDir('census')
  write(bare, { 'package.json': {}, ...good })
  assert.throws(() => run({ app: bare, settings }), /run `pnpm install`/)
})

test(
  'a file that cannot be read throws',
  { skip: process.getuid?.() === 0 && 'root reads every file' },
  () => {
    const app = makeApp({ 'src/a.ts': IMPORTS + fn('') })
    chmodSync(join(app, 'src/a.ts'), 0)
    assert.throws(
      () => run({ app, settings }),
      /src\/a\.ts cannot be read \(EACCES\)/,
    )
    const broken = makeApp({ 'src/a.ts': IMPORTS + fn('') })
    symlinkSync('nowhere.ts', join(broken, 'src/b.ts'))
    assert.throws(
      () => run({ app: broken, settings }),
      /src\/b\.ts cannot be read \(ENOENT\)/,
    )
  },
)

test('every rule the check reports is in its manifest', () => {
  const { rules } = JSON.parse(
    readFileSync(join(ROOT, 'checks/permission-census/check.json'), 'utf8'),
  )
  assert.deepEqual(
    rules.map(({ id }) => id),
    [OPEN, SIGNED_IN],
  )
})
