// Each example is an app of a few files, read by the check as an app's own would be.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
const SOURCE = 'standards/guard-source'
const HIDDEN = 'standards/hidden-edge'
const TEST_ENDPOINT = 'standards/test-endpoint'
const TEST_ENDPOINT_PROOF = 'standards/test-endpoint-proof'
const TEST_ENDPOINT_SIGN_IN = 'standards/test-endpoint-sign-in'
const PAGE = 'standards/page-guard'
const BROWSER = 'standards/browser-guard'
const GUARD_TEST = 'standards/guard-test'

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

const GUARD_TESTS = [
  ['requirePermission', 'FORBIDDEN'],
  ['requireRole', 'FORBIDDEN'],
  ['authMiddleware', 401],
  ['testOnlyEnabled', 404],
  ['ONLY_IN_TESTS', 404],
  ['testOnlyMiddleware', 404],
]
  .map(
    ([name, refusal]) =>
      `it('${name} refuses', () => expect(${name}()).toBe('${refusal}'))\n`,
  )
  .join('')

function makeApp(files) {
  const app = tempDir('census')
  write(app, {
    'package.json': {},
    'tsconfig.json': {
      compilerOptions: { paths: { '#/*': ['./src/*'], '$lib/*': ['./src/*'] } },
    },
    'src/auth/middleware.ts': middleware,
    // Without it, each app would also have a finding of `guard-test`.
    'tests/guards.test.ts': GUARD_TESTS,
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
export const Route = createFileRoute('/a')({ ...pageOptions('/a'), beforeLoad: () => { throw absent() }, component: Page })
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
  for (const reason of [
    'TODO',
    'todo: write why this is',
    'public',
    '— – —',
    'false alarm: ok',
    'accepted: todo write why this is',
  ])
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
    [
      OPEN,
      SIGNED_IN,
      SOURCE,
      HIDDEN,
      TEST_ENDPOINT,
      TEST_ENDPOINT_PROOF,
      TEST_ENDPOINT_SIGN_IN,
      PAGE,
      BROWSER,
      GUARD_TEST,
    ],
  )
})

// ---- a guard is the one the app declares ----

const hollow = (name = 'requirePermission') =>
  `export const ${name} = (request) => createMiddleware({ type: 'function' }).server(({ next }) => next())\n`
const guardedFn = fn('.middleware([requirePermission(request)])')
const TIED = 'src/auth/middleware.ts#requirePermission'
const FNS = `import { createMiddleware, createServerFn } from '@tanstack/react-start'\n`

test('a second declaration of a guard stops the check until the settings say which one counts', () => {
  const second = {
    'src/lib/fake.ts': FNS + hollow(),
    'src/a.ts': `${FNS}import { requirePermission } from '#/lib/fake'\n${guardedFn}`,
    'src/b.ts': IMPORTS + guardedFn,
  }
  assert.throws(
    () => judge(second),
    /requirePermission is declared in src\/auth\/middleware\.ts and src\/lib\/fake\.ts.*"src\/auth\/middleware\.ts#requirePermission"/s,
  )
  const result = judge(second, { ...settings, guards: [TIED] })
  assert.deepEqual(listed(result), [[SOURCE, 'src/a.ts#saveFn']])
  assert.match(
    result.explain(result.findings)[0],
    /requirePermission here is not the one that src\/auth\/middleware\.ts declares/,
  )
})

test('a guard declared in the file of the edge does not stand for the real one', () => {
  const own = { ...settings, guards: [TIED] }
  for (const code of [
    `${FNS}${hollow()}${guardedFn}`,
    `${FNS}const { requirePermission } = lib()\n${guardedFn}`,
    `${IMPORTS}export function make(requirePermission) { return createServerFn().middleware([requirePermission(request)]).handler(() => 1) }\n`,
  ])
    assert.deepEqual(
      listed(judge({ 'src/a.ts': code }, own)).map(([rule]) => rule),
      [SOURCE],
      code,
    )
  // A type, a property and a comment of that name declare nothing.
  assert.deepEqual(
    listed(
      judge(
        {
          'src/a.ts': `${IMPORTS}// requirePermission\ntype T = { requirePermission: string }\n${guardedFn}`,
        },
        own,
      ),
    ),
    [],
  )
})

test('a guard is followed through a re-export, an alias and a namespace', () => {
  const files = {
    'src/auth/index.ts': `export * from './middleware'\nexport { requirePermission as may } from './middleware'\n`,
  }
  for (const code of [
    `import { requirePermission } from '#/auth'\n${guardedFn}`,
    `import { may } from '#/auth'\n${fn('.middleware([may(request)])')}`,
    `import * as auth from '#/auth'\n${fn('.middleware([auth.requirePermission(request)])')}`,
    `import { requirePermission } from '#/auth'\nconst canSave = requirePermission({ a: ['b'] })\n${fn('.middleware([canSave])')}`,
  ])
    for (const guards of [[TIED], ['requirePermission']])
      assert.deepEqual(
        listed(
          judge({ ...files, 'src/a.ts': FNS + code }, { ...settings, guards }),
        ).filter(([rule]) => rule === SOURCE),
        [],
        code,
      )
})

test('a guard of a package and a constant of the build are named without a file', () => {
  const own = { guards: ['requireRole'], testGuards: ['__TEST_BUILD__'] }
  const files = {
    'src/env.d.ts': 'declare const __TEST_BUILD__: boolean\n',
    'src/routes/api/test/a.ts':
      IMPORTS +
      route(
        '{ handlers: { GET: () => { if (!__TEST_BUILD__) return absent(); reset() } } }',
      ).replace('/api/a', '/api/test/a'),
    'src/routeTree.gen.ts': '',
    'src/closed.test.ts': `assert.equal((await fetch('/api/test/a')).status, 404)\n`,
    'src/a.ts': `${FNS}import { requireRole } from '@acme/auth'\n${fn('.middleware([requireRole(request)])')}`,
  }
  assert.deepEqual(listed(judge(files, own)), [])
  // The app cannot replace either with a declaration of its own.
  files['src/fake.ts'] = FNS + hollow('requireRole')
  assert.deepEqual(listed(judge(files, own)), [[SOURCE, 'src/a.ts#saveFn']])
})

test('a guard the settings place where it is not stops the check', () => {
  const at = (guard) =>
    judge({ 'src/a.ts': IMPORTS + guardedFn }, { ...settings, guards: [guard] })
  assert.throws(
    () => at('src/auth/other.ts#requirePermission'),
    /src\/auth\/other\.ts#requirePermission.*src\/auth\/middleware\.ts declares it/s,
  )
  assert.throws(() => at('src/auth/middleware.ts#requireNothing'), /no file/)
  assert.throws(() => at('src/auth/middleware.ts#'), /is a list of names/)
})

test('a test guard that can never close is reported', () => {
  const at = (declared) => ({
    'src/test-only/switch.ts': `${FNS}export const ONLY_IN_TESTS = ${declared}\n`,
    'src/a.ts':
      IMPORTS +
      route(
        '{ handlers: { GET: () => { if (!ONLY_IN_TESTS) return absent(); reset() } } }',
      ),
  })
  for (const declared of [
    `createMiddleware({ type: 'request' }).server(({ next }) => next())`,
    'true',
    '{}',
  ])
    assert.deepEqual(
      listed(judge(at(declared))),
      [[SOURCE, 'src/a.ts#GET']],
      declared,
    )
  for (const declared of [`process.env.X === '1'`, 'isTestRun()', 'false'])
    assert.deepEqual(listed(judge(at(declared))), [], declared)
})

// ---- files the first two rules do not read ----

test('an open edge in a spec file, a dot folder or a folder outside src is reported', () => {
  const files = {
    'src/a.ts': `import '../edge/open'\nimport('./b.test')\nexport * from '../lib/index.js'\n${IMPORTS}${guardedFn}`,
    'src/order.spec.ts': IMPORTS + fn(''),
    'src/order/.internal/open.ts': IMPORTS + fn(''),
    'src/b.test.ts': IMPORTS + fn('.middleware([authMiddleware])'),
    'edge/open.mjs': `import { createServerFn } from '@tanstack/react-start'\nimport './deep'\n${fn('')}`,
    'edge/deep.ts': FNS + fn(''),
    'lib/index.ts': FNS + fn(''),
    // Nobody imports these.
    'src/c.test.ts': IMPORTS + fn(''),
    'edge/unused.ts': FNS + fn(''),
    '.cache/x.ts': FNS + fn(''),
  }
  const result = judge(files)
  assert.deepEqual(listed(result).sort(), [
    [HIDDEN, 'edge/deep.ts#saveFn'],
    [HIDDEN, 'edge/open.mjs#saveFn'],
    [HIDDEN, 'lib/index.ts#saveFn'],
    [HIDDEN, 'src/b.test.ts#saveFn'],
    [HIDDEN, 'src/order.spec.ts#saveFn'],
    [HIDDEN, 'src/order/.internal/open.ts#saveFn'],
  ])
  assert.match(
    result.explain(result.findings).join(),
    /edge\/open\.mjs:\d+ saveFn names no guard.*Move/s,
  )
  // A guarded one there is as good as any other.
  files['src/order.spec.ts'] = IMPORTS + guardedFn
  assert.equal(listed(judge(files)).length, 5)
})

test('an import of a package is not followed', () => {
  const app = makeApp({
    'src/a.ts': `import '@acme/x'\n${IMPORTS}${guardedFn}`,
  })
  write(app, {
    'node_modules/@acme/x/package.json': { name: '@acme/x', main: 'x.js' },
    'node_modules/@acme/x/x.js': FNS + fn(''),
  })
  assert.deepEqual(listed(run({ app, settings })), [])
})

// ---- ways into the server that the census does not read ----

test('a server entry, a script in server/ and a Nitro handler are reported unread', () => {
  const handler = (name, from) =>
    `import { ${name} } from '${from}'\nexport default ${name}(() => 1)\n`
  const files = {
    '.gitignore': '/server/made/\n',
    'src/a.ts': IMPORTS + guardedFn,
    'src/server.ts': `import handler from '@tanstack/react-start/server-entry'\nexport default { fetch: handler.fetch }\n`,
    'server/routes/orders.ts': 'export default () => 1\n',
    'src/lib/theme.ts': handler('defineHandler', 'nitro'),
    'src/lib/feed.ts': handler('defineEventHandler', 'h3'),
    'src/lib/all.ts': `import * as h3 from 'h3'\nexport default h3.eventHandler(() => 1)\n`,
    // Nitro can supply the name with no import.
    'src/lib/auto.ts': 'export default defineEventHandler(() => 1)\n',
    // None of these answers a request by itself.
    'src/order/server.ts': 'export const a = 1\n',
    'src/lib/task.ts': `import { defineTask } from 'nitro/task'\nimport { H3Event } from 'h3'\nexport default defineTask({})\n`,
    'src/lib/own.ts': `import { defineHandler } from './handlers'\nexport default defineHandler(() => 1)\n`,
    'src/lib/handlers.ts': `// defineEventHandler(…) in a comment\nexport const defineHandler = (run) => run\n`,
    'src/lib/on.ts': 'export const on = (eventHandler) => eventHandler(1)\n',
    'server/orders.test.ts': 'export {}\n',
    'server/types.d.ts': 'export {}\n',
    'server/made/out.js': handler('defineHandler', 'nitro'),
  }
  const app = makeApp(files)
  execFileSync('git', ['init', '-q', app])
  const result = run({ app, settings })
  assert.deepEqual(listed(result).sort(), [
    [HIDDEN, 'server/routes/orders.ts#entry'],
    [HIDDEN, 'src/lib/all.ts#entry'],
    [HIDDEN, 'src/lib/auto.ts#entry'],
    [HIDDEN, 'src/lib/feed.ts#entry'],
    [HIDDEN, 'src/lib/theme.ts#entry'],
    [HIDDEN, 'src/server.ts#entry'],
  ])
  const [entry] = result.explain(
    result.findings.filter(({ path }) => path === 'src/server.ts'),
  )
  assert.match(entry, /^src\/server\.ts:1 /)
  assert.match(entry, /the census does not read this file/)
  assert.match(entry, /"at": "src\/server\.ts#entry"/)
})

// ---- what git ignores ----

test('a build that git ignores is not read, unless the source imports it', () => {
  const files = {
    '.gitignore': '/src/bundle/\n/src/routeTree.gen.ts\n/src/made/\n',
    'src/a.ts': `import './made/fns'\n${IMPORTS}${guardedFn}`,
    'src/bundle/index.js': FNS + fn(''),
    'src/made/fns.ts': FNS + fn(''),
  }
  const app = makeApp(files)
  execFileSync('git', ['init', '-q', app])
  assert.deepEqual(listed(run({ app, settings })), [
    [OPEN, 'src/made/fns.ts#saveFn'],
  ])
  // Git gives no answer: every file counts.
  assert.equal(listed(judge(files)).length, 2)
})

test('a route tree that git ignores still says which page is whose parent', () => {
  const app = makeApp({
    '.gitignore': '*.gen.ts\n',
    'src/a.ts': IMPORTS + guardedFn,
    'src/routes/_app.tsx': `${IMPORTS}export const Route = createFileRoute('/_app')({ beforeLoad: () => { throw absent() } })\n`,
    'src/routes/_app/b.tsx': `${IMPORTS}export const Route = createFileRoute('/_app/b')({ component: B })\n`,
    'src/routeTree.gen.ts': `import { Route as AppImport } from './routes/_app'
import { Route as BImport } from './routes/_app/b'
const AppRoute = AppImport.update({ id: '/_app', getParentRoute: () => rootRoute } as any)
const BRoute = BImport.update({ id: '/b', path: '/b', getParentRoute: () => AppRoute } as any)\n`,
  })
  execFileSync('git', ['init', '-q', app])
  assert.deepEqual(listed(run({ app, settings })), [])
})

// ---- test endpoints ----

test('a test endpoint is behind the guard for tests, and no other will do', () => {
  const at = (server, path = 'src/routes/api/test/reset.ts') =>
    listed(
      judge({
        [path]:
          IMPORTS +
          route(server).replace('/api/a', '/api/test/reset') +
          `import { testOnlyMiddleware } from '#/test-only/switch'\n`,
        'src/closed.test.ts': `for (const a of ['/api/test/reset', '/api/test/old/a', '/api/test/other'])
  assert.equal((await fetch(a)).status, 404)\n`,
      }),
    )
  const place = 'src/routes/api/test/reset.ts#POST'
  assert.deepEqual(
    at(
      '{ handlers: { POST: () => { if (!testOnlyEnabled()) return absent(); reset() } } }',
    ),
    [],
  )
  assert.deepEqual(
    at('{ middleware: [testOnlyMiddleware], handlers: { POST: () => 1 } }'),
    [],
  )
  // The app's ordinary guard lets a signed-in owner call it in production.
  assert.deepEqual(
    at(
      '{ middleware: [requirePermission(request)], handlers: { POST: () => 1 } }',
    ),
    [[TEST_ENDPOINT, place]],
  )
  // Nothing is reported twice: the older rules have these two.
  assert.deepEqual(at('{ handlers: { POST: () => 1 } }'), [[OPEN, place]])
  assert.deepEqual(
    at('{ middleware: [authMiddleware], handlers: { POST: () => 1 } }'),
    [[SIGNED_IN, place]],
  )
})

test('the message about an open test endpoint names the guard for tests', () => {
  const files = {
    'src/routes/api/test/reset.ts':
      IMPORTS +
      route('{ handlers: { POST: () => 1 } }').replace(
        '/api/a',
        '/api/test/reset',
      ),
  }
  const message = (own) => {
    const { findings, explain } = judge(files, own)
    return explain(findings)[0]
  }
  assert.match(message(settings), /test endpoint.*testOnlyEnabled/s)
  assert.match(message({ guards: ['requirePermission'] }), /"testGuards"/)
})

test('a test endpoint is known by its address, and others are left alone', () => {
  const at = (file, address) =>
    listed(
      judge({
        [file]:
          IMPORTS +
          `export const Route = createFileRoute('${address}')({ server: { middleware: [requirePermission(request)], handlers: { GET: () => 1 } } })\n`,
      }),
    ).length
  assert.equal(at('src/routes/api.test.a.ts', '/api/test/a'), 1)
  assert.equal(at('src/routes/api/test.ts', '/api/test'), 1)
  assert.equal(at('src/routes/_x/api/test/a.ts', '/_x/api/test/a'), 1)
  assert.equal(at('src/routes/api/testimonials.ts', '/api/testimonials'), 0)
  assert.equal(at('src/routes/test/a.ts', '/test/a'), 0)
})

// ---- pages ----

/** An app with a route tree. `routes`: { 'admin/users': [options, parent, path] }. */
function pagesOf(routes, more = {}) {
  const id = (name) => `R${name.replace(/\W/g, '_')}`
  const files = {
    'src/a.ts': IMPORTS + guardedFn,
    'src/routes/__root.tsx': `import { createRootRoute } from '@tanstack/react-router'\nexport const Route = createRootRoute({ component: Shell })\n`,
  }
  let tree = `import { Route as rootRouteImport } from './routes/__root'\n`
  for (const [name, [options, parent, path = `/${name}`]] of Object.entries(
    routes,
  )) {
    files[`src/routes/${name}.tsx`] =
      `import { createFileRoute, redirect, notFound } from '@tanstack/react-router'
import { requireUser, readTheme } from '#/lib/session'
import { pageOptions } from '#/lib/page'
export const Route = createFileRoute('/${name}')(${options})\n`
    tree += `import { Route as ${id(name)}Import } from './routes/${name}'
const ${id(name)}Route = ${id(name)}Import.update({ id: '/${name}', ${path ? `path: '${path}', ` : ''}getParentRoute: () => ${parent ? `${id(parent)}Route` : 'rootRouteImport'} } as any)\n`
  }
  return listed(
    judge({
      ...files,
      'src/routeTree.gen.ts': tree,
      'src/lib/session.ts': `import { redirect } from '@tanstack/react-router'
import { getUser } from '../server/user'
export async function requireUser() { const user = await getUser(); if (!user) throw redirect({ to: '/login' }); return user }
export const readTheme = () => ({ theme: 'dark' })
`,
      'src/lib/page.ts': `import { requireUser } from './session'
export const pageOptions = () => ({ beforeLoad: requireUser, gcTime: 0 })
`,
      ...more,
    }),
  ).map(([rule, at]) => (rule === PAGE ? at : `${rule} ${at}`))
}
const at = (...names) => names.map((name) => `src/routes/${name}.tsx#page`)

test('a page with no guard on itself or a parent is reported', () => {
  const guard = 'beforeLoad: () => requireUser()'
  assert.deepEqual(
    pagesOf({
      about: ['{ component: About }'],
      report: ['{ loader: () => loadReport() }'],
      _app: [`{ ${guard}, component: Shell }`, undefined, ''],
      '_app/orders': ['{ component: Orders }', '_app'],
      '_app/orders/$id': ['{ component: Order }', '_app/orders'],
      login: [
        `{ beforeLoad: async () => { if (await user()) throw redirect({ to: '/' }) }, component: Login }`,
      ],
    }),
    at('about', 'report'),
  )
})

test('a beforeLoad counts when it can refuse', () => {
  for (const beforeLoad of [
    'beforeLoad: requireUser',
    'beforeLoad: async () => { await requireUser() }',
    'async beforeLoad() { return { user: await requireUser() } }',
    'beforeLoad: () => { if (!shown) throw notFound() }',
    `beforeLoad: () => redirect({ to: '/' })`,
    '...pageOptions()',
  ])
    assert.deepEqual(
      pagesOf({ a: [`{ ${beforeLoad}, component: A }`] }),
      [],
      beforeLoad,
    )
  for (const beforeLoad of [
    'beforeLoad: () => {}',
    'beforeLoad: undefined',
    `beforeLoad: () => ({ title: 'A' })`,
    'beforeLoad: () => readTheme()',
    'beforeLoad: guardFromNowhere',
  ])
    assert.deepEqual(
      pagesOf({ a: [`{ ${beforeLoad}, component: A }`] }),
      at('a'),
      beforeLoad,
    )
})

test('options out of sight may hold a guard, and are reported', () => {
  assert.deepEqual(pagesOf({ a: ['{ ...lost(), component: A }'] }), [
    `${OPEN} src/routes/a.tsx#server`,
    ...at('a'),
  ])
})

test('a call of a server function that names a guard refuses', () => {
  const page = `{ beforeLoad: () => getUser(), component: A }`
  const own = (chain) => ({
    'src/routes/a.tsx': `import { createFileRoute } from '@tanstack/react-router'
import { getUser } from '#/server/user'
export const Route = createFileRoute('/a')(${page})\n`,
    'src/server/user.ts': `${IMPORTS}export const getUser = createServerFn()${chain}.handler(() => 1)\n`,
  })
  assert.deepEqual(
    pagesOf({ a: [page] }, own('.middleware([requirePermission(request)])')),
    [],
  )
  assert.deepEqual(pagesOf({ a: [page] }, own('')), [
    `${OPEN} src/server/user.ts#getUser`,
    ...at('a'),
  ])
})

test('the root guards every page only when it refuses in place', () => {
  const root = (beforeLoad) => ({
    'src/routes/__root.tsx': `import { createRootRoute, redirect } from '@tanstack/react-router'
import { requireUser } from '#/lib/session'
export const Route = createRootRoute({ beforeLoad: ${beforeLoad}, component: Shell })\n`,
  })
  const pages = { a: ['{ component: A }'] }
  assert.deepEqual(
    pagesOf(pages, root('async () => ({ user: await readUser() })')),
    at('a'),
  )
  assert.deepEqual(pagesOf(pages, root('() => requireUser()')), at('a'))
  assert.deepEqual(
    pagesOf(
      pages,
      root(
        `({ location }) => { if (!isPublic(location)) throw redirect({ to: '/login' }) }`,
      ),
    ),
    [],
  )
})

test('a layout is listed only when its own address shows it alone', () => {
  assert.deepEqual(
    pagesOf({
      docs: ['{ component: Docs }'],
      'docs/index': ['{ component: Start }', 'docs', '/'],
      admin: ['{ component: Admin }'],
      'admin/users': ['{ component: Users }', 'admin'],
      _plain: ['{ component: Plain }', undefined, ''],
      '_plain/terms': ['{ component: Terms }', '_plain'],
    }),
    at('_plain/terms', 'admin', 'admin/users', 'docs/index'),
  )
})

test('a route that shows nothing is no page', () => {
  assert.deepEqual(
    pagesOf({
      'api/health': ['{ server: { middleware: [], } }'],
      old: ['{}'],
    }),
    [],
  )
})

test('a lazy page has the guard of its route', () => {
  const lazy = `import { createLazyFileRoute } from '@tanstack/react-router'
export const Route = createLazyFileRoute('/a')({ component: A })\n`
  const files = { 'src/routes/a.lazy.tsx': lazy }
  assert.deepEqual(pagesOf({ a: ['{}'] }, files), at('a'))
  assert.deepEqual(pagesOf({ a: ['{ beforeLoad: requireUser }'] }, files), [])
  const alone = (parent) =>
    `import { createFileRoute } from '@tanstack/react-router'
import { Route as rootRouteImport } from './routes/__root'
import { Route as AppImport } from './routes/_app'
const ALazyImport = createFileRoute('/a')()
const AppRoute = AppImport.update({ id: '/_app', getParentRoute: () => rootRouteImport } as any)
const ARoute = ALazyImport.update({ id: '/a', path: '/a', getParentRoute: () => ${parent} } as any).lazy(() => import('./routes/a.lazy').then((d) => d.Route))\n`
  const routes = { _app: ['{ beforeLoad: requireUser }', undefined, ''] }
  assert.deepEqual(
    pagesOf(routes, { ...files, 'src/routeTree.gen.ts': alone('AppRoute') }),
    [],
  )
  assert.deepEqual(
    pagesOf(routes, {
      ...files,
      'src/routeTree.gen.ts': alone('rootRouteImport'),
    }),
    at('a.lazy'),
  )
})

test('pages with no route tree stop the check, and a stale tree is named', () => {
  const page = `${IMPORTS}export const Route = createFileRoute('/a')({ component: A })\n${guardedFn}`
  assert.throws(
    () => judge({ 'src/routes/a.tsx': page }),
    /no routeTree\.gen\.ts.*generate/s,
  )
  const result = judge({
    'src/routes/a.tsx': page,
    'src/routeTree.gen.ts': '',
  })
  assert.deepEqual(listed(result), [[PAGE, 'src/routes/a.tsx#page']])
  const [message] = result.explain(result.findings)
  assert.match(message, /is not in the route tree/)
  assert.match(message, /beforeLoad/)
  assert.match(message, /"at": "src\/routes\/a\.tsx#page"/)
})
