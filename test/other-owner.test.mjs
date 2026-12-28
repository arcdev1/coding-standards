// The other-owner check: the assertion that an app's tests call, and the two rules on
// throwaway apps.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/other-owner/index.mjs'
import { assertOthersRefused } from '../checks/other-owner/refusal.mjs'
import {
  ROOT,
  makeApp as makeSyncedApp,
  makeSource,
  only,
  readJson,
  runner,
  tempDir,
  write,
} from './support.mjs'

// ---- the assertion ----

const alice = { account: 'a' }
const bob = { account: 'b' }
const entry = 'src/order/order-fns.ts#getOrderFn'
const order = { id: 1, account: 'a' }
const refuse = (error) => {
  throw error
}
const coded = (code) => Object.assign(new Error(code), { code })
/** A call that answers the owner, and does `otherwise` for everybody else. */
const asked = (otherwise, answer = () => order) =>
  assertOthersRefused({
    entry,
    owner: alice,
    other: bob,
    run: (person) =>
      person.account === order.account ? answer() : otherwise(),
  })

test('it accepts each usual refusal, and returns the answer of the owner', async () => {
  for (const otherwise of [
    () => refuse(coded('NOT_FOUND')),
    () => refuse(coded('FORBIDDEN')),
    () => refuse(Object.assign(new Error('no'), { status: 404 })),
    () => refuse(Object.assign(new Error('no'), { statusCode: 403 })),
    // TanStack's notFound(), thrown and returned.
    () => refuse({ isNotFound: true }),
    () => ({ isNotFound: true }),
    () => refuse(new Response(null, { status: 404 })),
    () => new Response(null, { status: 403 }),
    () => ({ ok: false, error: { code: 'NOT_FOUND' } }),
    async () => null,
    () => undefined,
    () => [],
  ])
    assert.equal(await asked(otherwise), order, String(otherwise))
  // A write that returns nothing refuses with an error, or nobody can tell.
  const done = () => undefined
  assert.equal(await asked(() => refuse(coded('NOT_FOUND')), done), undefined)
})

test('an answer to the other person fails, and the message says what came back', async () => {
  for (const [otherwise, said] of [
    [() => order, /"account":"a"/],
    [() => [order], /"id":1/],
    [() => ({ ok: true, value: order }), /"ok":true/],
    [() => 0, /answered .* with 0/],
    [() => new Response('{}', { status: 200 }), /status 200/],
  ])
    await assert.rejects(asked(otherwise), ({ message }) => {
      assert.match(message, /getOrderFn/)
      assert.match(message, /the record of another/)
      assert.match(message, said)
      return true
    })
  await assert.rejects(
    assertOthersRefused({
      entry,
      sends: 'account',
      owner: alice,
      other: bob,
      run: () => order,
    }),
    /the account of another/,
  )
})

test('a failure that is no refusal proves nothing', async () => {
  for (const error of [
    new TypeError('x is not a function'),
    coded('NOT_AUTHENTICATED'),
    coded('VALIDATION'),
    Object.assign(coded('REAUTH_REQUIRED'), { status: 403 }),
    Object.assign(new Error('no'), { status: 500 }),
    new Response(null, { status: 302 }),
    'no',
  ])
    await assert.rejects(
      asked(() => refuse(error)),
      (thrown) => {
        assert.match(thrown.message, /is no refusal/)
        assert.equal(thrown.cause, error)
        return true
      },
    )
  await assert.rejects(
    asked(() => ({ ok: false, error: { code: 'VALIDATION' } })),
    /is no refusal/,
  )
  await assert.rejects(
    asked(() => new Response(null, { status: 500 })),
    /is no refusal/,
  )
})

test('the same call has to answer the owner', async () => {
  const both = (answer) =>
    assertOthersRefused({ entry, owner: alice, other: bob, run: answer })
  // A database that is a mock and always empty, and an id that nobody has.
  for (const answer of [
    () => [],
    () => null,
    () => undefined,
    () => refuse(coded('NOT_FOUND')),
    () => new Response(null, { status: 404 }),
  ])
    await assert.rejects(both(answer), /the owner .*proves nothing/s)
  await assert.rejects(
    asked(
      () => refuse(coded('NOT_FOUND')),
      () => [],
    ),
    /the owner .*proves nothing/s,
  )
  const broken = new Error('relation "order" does not exist')
  await assert.rejects(
    both((person) => refuse(person === alice ? broken : coded('NOT_FOUND'))),
    ({ message, cause }) => {
      assert.match(message, /failed for the owner/)
      assert.equal(cause, broken)
      return true
    },
  )
})

test('the other person asks first, so a refused delete has deleted nothing', async () => {
  const rows = new Map([[order.id, order]])
  const remove = (check) => (person) => {
    const row = rows.get(order.id) ?? refuse(coded('NOT_FOUND'))
    if (!check) rows.delete(order.id)
    if (row.account !== person.account) refuse(coded('FORBIDDEN'))
    rows.delete(order.id)
  }
  const options = { entry, owner: alice, other: bob }
  await assert.rejects(
    assertOthersRefused({ ...options, run: remove(false) }),
    /proves nothing/,
  )
  rows.set(order.id, order)
  await assertOthersRefused({ ...options, run: remove(true) })
})

test('a call that says too little fails', async () => {
  const all = { entry, owner: alice, other: bob, run: () => order }
  for (const [options, reason] of [
    [{ ...all, entry: undefined }, /"entry"/],
    [{ ...all, other: undefined }, /"other"/],
    [{ ...all, owner: null }, /"owner"/],
    [{ ...all, other: alice }, /the same person/],
    [{ ...all, sends: 'id' }, /"sends"/],
    [{ ...all, run: order }, /"run"/],
  ])
    await assert.rejects(assertOthersRefused(options), reason)
})

// ---- the two rules ----

const RECORD = 'standards/other-record'
const ACCOUNT = 'standards/other-account'
const IMPORTS = `import { createServerFn } from '@tanstack/react-start'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
`

function makeApp(files) {
  const app = tempDir('other-owner')
  write(app, {
    'package.json': {},
    'tsconfig.json': { compilerOptions: { paths: { '#/*': ['./src/*'] } } },
    // Every app has an entry that takes nothing.
    'src/home/home-fns.ts': `${IMPORTS}export const homeFn = createServerFn().handler(() => 1)\n`,
    ...files,
  })
  execFileSync('git', ['init', '-q', app])
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  return app
}
const judge = (files, settings = {}) => run({ app: makeApp(files), settings })
const listed = ({ findings }) => findings.map(({ rule, at }) => `${rule} ${at}`)
/** What the check says of one file, src/a.ts. */
const found = (code, more = {}, settings) =>
  listed(judge({ 'src/a.ts': IMPORTS + code, ...more }, settings))
const fn = (input, name = 'saveFn') =>
  `export const ${name} = createServerFn({ method: 'POST' })${input && `.validator(${input})`}.handler(({ data }) => save(data))\n`
const record = [`${RECORD} src/a.ts#saveFn`]
const account = [`${ACCOUNT} src/a.ts#saveFn`]
const each = (examples, expected, more) => {
  for (const code of examples)
    assert.deepEqual(found(code, more), expected, code)
}

test('a server function that takes the id of a record needs a test', () => {
  each(
    [
      fn('z.object({ id: z.string() })'),
      fn('z.object({ orderId: z.string(), note: z.string() })'),
      fn('z.object({ order_id: z.string() })'),
      fn('z.object({ ids: z.array(z.string()) })'),
      fn('z.object({ lines: z.array(z.object({ productId: z.string() })) })'),
      fn('z.object({ order: z.uuid() })'),
      fn('z.object({ order: z.string().uuid() })'),
      fn('z.object({ members: z.array(z.uuid()) })'),
      fn(`z.object({ 'orderId': z.string() }).strict().refine((v) => v)`),
      fn('z.object({ note: z.string() }).extend({ orderId: z.string() })'),
      fn('z.object({ note: z.string() }).merge(z.object({ id: z.string() }))'),
      fn(
        'z.union([z.object({ note: z.string() }), z.object({ id: z.string() })])',
      ),
      fn('z.object({ id: z.string(), note: z.string() }).pick({ id: true })'),
      fn(
        'z.object({ lines: z.array(z.object({ productId: z.string() })), note: z.string() }).pick({ lines: true })',
      ),
      fn(
        'z.object({ lines: z.array(z.object({ productId: z.string() })), note: z.string() }).omit({ note: true })',
      ),
      fn('z.object({ ...{ id: z.string() } })'),
      fn('z.string()'),
      fn('z.uuid()'),
      fn('(id: string) => id'),
      fn('(data: { orderId: string }) => data'),
      fn('(data: unknown) => z.object({ orderId: z.string() }).parse(data)'),
      fn('(data: FormData) => ({ order: data.get("orderId") })'),
      `const schema = z.object({ id: z.string() })\n${fn('schema')}`,
      `const base = { id: z.string() }\n${fn('z.object(base)')}`,
      `type Input = { orderId: string }\n${fn('(data: Input) => data')}`,
      `interface Input { orderId: string }\n${fn('(data: Input) => data')}`,
      `interface Base { orderId: string }\ninterface Input extends Base { note: string }\n${fn('(data: Input) => data')}`,
      `function check(data: { orderId: string }) { return data }\n${fn('check')}`,
      fn('z.instanceof(FormData)'),
      fn('z.coerce.number()'),
      fn('z.optional(z.object({ orderId: z.string() }))'),
      fn('z.object({ order: z.lazy(() => z.object({ id: z.string() })) })'),
      `const withId = (rest) => z.object({ id: z.string(), ...rest })\n${fn('withId({})')}`,
      `const only = (order) => z.object({ order })\n${fn('only(z.uuid())')}`,
      fn('z.object({ id: z.string() })').replace(
        '.validator',
        '.inputValidator',
      ),
    ],
    record,
  )
})

test('an id is followed into another file, a builder and a middleware', () => {
  each(
    [
      `import { orderIdSchema } from '#/order/order-validators'\n${fn('orderIdSchema')}`,
      `import * as v from '#/order/order-validators'\n${fn('v.orderIdSchema')}`,
      `import { orderFn } from '#/order/order-validators'\nexport const saveFn = orderFn().handler(() => 1)\n`,
      `import { withOrder } from '#/order/order-validators'\nexport const saveFn = createServerFn().middleware([withOrder]).handler(() => 1)\n`,
      // It cannot tell what a package checks.
      `import { orderIdSchema } from 'schemas'\n${fn('orderIdSchema')}`,
      `import { type Input } from 'schemas'\n${fn('(data: Input) => data')}`,
      fn('(data) => check(data)'),
      // A table of the app says its columns.
      `import { createInsertSchema } from 'drizzle-zod'\nimport { orders } from '#/order/order-validators'\n${fn('createInsertSchema(orders)')}`,
    ],
    record,
    {
      'src/order/order-validators.ts': `import { createMiddleware, createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
export const orderIdSchema = z.object({ orderId: z.string() })
export const orderFn = createServerFn().validator(orderIdSchema)
export const withOrder = createMiddleware({ type: 'function' }).validator(orderIdSchema).server(({ next }) => next())
export const orders = pgTable('orders', { id: uuid().primaryKey(), note: text() })
`,
    },
  )
})

test('a server function that takes no id needs none', () => {
  each(
    [
      fn(''),
      fn(
        'z.object({ note: z.string(), paid: z.boolean(), valid: z.boolean() })',
      ),
      fn('z.object({ page: z.number(), grid: z.string() })'),
      fn('z.object({ idempotencyKey: z.uuid(), note: z.string() })'),
      fn('z.object({ id: z.string(), note: z.string() }).omit({ id: true })'),
      fn('z.object({ id: z.string(), note: z.string() }).pick({ note: true })'),
      fn(
        'z.object({ lines: z.array(z.object({ productId: z.string() })), note: z.string() }).omit({ lines: true })',
      ),
      fn(`z.enum(['paid', 'open'])`),
      fn('z.object({})'),
      fn('(data: { note: string }) => data'),
      fn('(data: FormData) => ({ note: data.get("note") })'),
      fn('(data: unknown) => z.object({ note: z.string() }).parse(data)'),
      `const defaults = { note: '' }\n${fn('(data: typeof defaults) => data')}`,
      `const line = z.object({ note: z.string() })\n${fn('z.object({ ...line.shape, more: z.array(line).element })')}`,
      // One that holds itself.
      `const line = z.object({ note: z.string(), inner: z.lazy(() => line) })\n${fn('line')}`,
      `interface Line { note: string; inner: Line[] }\n${fn('(data: Line) => data')}`,
      `const order = z.object({ id: z.string(), note: z.string() })\n${fn('z.object({ note: order.shape.note })')}`,
      // What a schema says about a value is no input.
      `const text = (message: string) => z.string().refine((v) => v.trim(), message)\n${fn(`z.object({ note: text('Write a note') })`)}`,
      `function text(orderId: string) { return z.string().min(1, orderId) }\n${fn(`z.object({ note: text('Write a note') })`)}`,
      fn(
        'z.object({ note: z.string({ error: () => say.id }).max(limit, `${limit} at most`).default(start) })',
      ),
      fn(
        'z.object({ day: z.iso.date(), size: z.coerce.number().int(), kind: z.enum(kinds.values) })',
      ),
      fn('z.object({ note: z.literal(note), file: z.instanceof(File) })'),
      `import { requireUser } from '#/auth'\nexport const saveFn = createServerFn().middleware([requireUser]).handler(() => 1)\n`,
      // A test endpoint is closed outside tests, which the census checks.
      `export const Route = createFileRoute('/api/test/orders/$orderId')({ server: { handlers: { POST: seed } } })\n`,
    ],
    [],
    {
      'src/auth.ts': `import { createMiddleware } from '@tanstack/react-start'\nexport const requireUser = createMiddleware({ type: 'function' }).server(({ next }) => next())\n`,
    },
  )
})

test('one that takes an account or a person needs a test of its own', () => {
  for (const key of [
    'accountId',
    'organizationId',
    'orgId',
    'tenantId',
    'workspaceId',
    'userId',
    'ownerId',
    'user_id',
    'userIds',
  ])
    assert.deepEqual(
      found(fn(`z.object({ ${key}: z.string() })`)),
      account,
      key,
    )
  const both = fn('z.object({ accountId: z.string(), orderId: z.string() })')
  assert.deepEqual(found(both), [...record, ...account])
  // What only this app calls an account.
  const company = fn('z.object({ companyId: z.string() })')
  assert.deepEqual(found(company), record)
  assert.deepEqual(found(company, {}, { accounts: ['companyId'] }), account)
})

const route = (path, handler) =>
  `export const Route = createFileRoute('${path}')({ server: { handlers: { GET: ${handler} } } })\n`

test('a route handler needs one for its address and for what it reads', () => {
  const get = 'src/a.ts#GET'
  const answer = '() => Response.json(1)'
  each(
    [
      route('/api/orders/$orderId', answer),
      route('/api/orders/$orderId/lines', answer),
      route('/api/files/$', answer),
      route('/api/orders', 'async ({ request }) => save(await request.json())'),
      route(
        '/api/orders',
        'async ({ request: r }) => save(await r.formData())',
      ),
      route('/api/orders', '({ request }) => save(new URL(request.url))'),
      route('/api/orders', '({ request }) => auth.handler(request)'),
      route('/api/orders', '(ctx) => save(ctx.request.url)'),
      route('/api/orders', '(ctx) => save(ctx)'),
      route('/api/orders', '({ context, ...rest }) => save(rest)'),
      route(
        '/api/orders',
        'withUser(async ({ request }) => save(await request.json()))',
      ),
      route(
        '/api/orders',
        '{ middleware: [], handler: ({ request }) => save(request) }',
      ),
      route('/api/orders', 'auth.handler'),
    ],
    [`${RECORD} ${get}`],
  )
  each(
    [
      route('/api/health', answer),
      route('/api/orders', '({ context }) => save(context)'),
      route(
        '/api/orders',
        '({ request, context }) => save(request.headers, request.signal)',
      ),
      route(
        '/api/orders',
        '(ctx) => save(ctx.context.user, ctx.request.headers)',
      ),
      `export const Route = createFileRoute('/orders/$orderId')({ component: Page })\n`,
      route('/api/orders/$orderId', answer).replace('GET', 'OPTIONS'),
    ],
    [],
  )
  assert.deepEqual(found(route('/api/$orgId/orders/$orderId', answer)), [
    `${RECORD} ${get}`,
    `${ACCOUNT} ${get}`,
  ])
})

test('a route that parses what it reads is judged by the keys of its schema', () => {
  const more = {
    'src/lib/json.ts': `import { z } from 'zod'\nexport const jsonBody = z.string().transform((text) => JSON.parse(text))\n`,
  }
  const reads = (schema, body) =>
    `import { jsonBody } from './lib/json'\nconst requestSchema = ${schema}\n${route('/api/reports', body)}`
  const bodies = [
    `async ({ request }) => { const { force } = jsonBody.pipe(requestSchema).parse((await request.text()) || '{}'); return save(force) }`,
    'async ({ request }) => save(requestSchema.parse(await request.json()))',
    'async (ctx) => save(await requestSchema.parseAsync(await ctx.request.json()), ctx.request.headers)',
    'async ({ request }) => { const text = await request.text(); return save(requestSchema.safeParse(JSON.parse(text))) }',
  ]
  const at = [`${RECORD} src/a.ts#GET`]
  each(
    bodies.map((body) => reads('z.object({ force: z.boolean() })', body)),
    [],
    more,
  )
  each(
    [
      ...bodies.map((body) => reads('z.object({ jobId: z.string() })', body)),
      ...[
        // Part of what it reads goes past the schema.
        'async ({ request }) => { const body = await request.json(); save(body); return requestSchema.parse(body) }',
        'async ({ request }) => save(requestSchema.parse(await request.json()), request.url)',
        'async ({ request }) => save(await request.json())',
        'async ({ request }) => save(jsonBody.parse(await request.text()))',
      ].map((body) => reads('z.object({ force: z.boolean() })', body)),
    ],
    at,
    more,
  )
})

test('the auth library may come from a function that makes it once', () => {
  const auth = (code) => ({
    'src/lib/auth.ts': `import { betterAuth } from 'better-auth'\n${code}\n`,
  })
  const handler = `import { getAuth } from './lib/auth'\n${route('/api/auth/$', '({ request }) => (await getAuth()).handler(await plain(request))').replace('({ request })', 'async ({ request })')}`
  for (const code of [
    `let made\nexport const getAuth = () => (made ??= make())\nasync function make() { const url = await read(); return betterAuth({ url }) }`,
    `let made\nexport function getAuth() { if (made) return made\nmade = betterAuth({})\nreturn made }`,
    `const auth = betterAuth({})\nexport const getAuth = async () => auth`,
  ])
    assert.deepEqual(found(handler, auth(code)), [], code)
  for (const code of [
    'export const getAuth = () => ({ handler: save })',
    `let made = { handler: save }\nexport const getAuth = () => (made ??= betterAuth({}))`,
  ])
    assert.deepEqual(
      found(handler, auth(code)),
      [`${RECORD} src/a.ts#GET`],
      code,
    )
})

test('a route is judged by the keys that it asks for by name, or by the type of its body', () => {
  const reads = (body) =>
    `interface Range { from?: string; to?: string }\ninterface Move { roomId: string }\n${route('/api/reports', `async ({ request }) => { ${body} }`)}`
  each(
    [
      `const file = (await request.formData()).get('file') as File | null; return save(file)`,
      `const form = await request.formData(); if (!form.has('file')) return refuse(); return save(form.get('file'), form.get('note'))`,
      'const body = (await request.json()) as { from?: string; to?: string }; return save(body)',
      'const body: Range = await request.json(); return save(body)',
      'let body: Range\ntry { body = await request.json() } catch { return refuse() }\nreturn save(body)',
      'const { from, to } = await request.json(); return save(from, to)',
      'const body = await request.json().catch(() => null); if (body === null) return refuse(); return save(body.from)',
      `const url = new URL(request.url); return save(url.searchParams.get('page'), url.pathname)`,
      `const { searchParams } = new URL(request.url); return save(searchParams.get('page'))`,
    ].map(reads),
    [],
  )
  each(
    [
      // An id under its name.
      `return save((await request.formData()).get('orderId'))`,
      'const body = (await request.json()) as Move; return save(body)',
      'const { roomId } = await request.json(); return save(roomId)',
      'const body = await request.json(); return save(body.order.id)',
      'const body = await request.json(); return save(body.order.line.id)',
      `return save(new URL(request.url).searchParams.get('roomId'))`,
      // The whole of it, or a key that is not written out.
      'return save(await request.json())',
      'const body = await request.json(); if (!body) return refuse(); return save(body)',
      'const { from, ...rest } = await request.json(); return save(from, rest)',
      'return save((await request.formData()).get(name))',
      'const url = new URL(request.url); return save(url.search)',
      'const url = new URL(request.url); return save(url)',
      'const body = (await request.json()) as unknown; return save(body)',
      'let body\ntry { body = await request.json() } catch { return refuse() }\nreturn save(body)',
    ].map(reads),
    [`${RECORD} src/a.ts#GET`],
  )
})

test('an id inside a value that a route takes by name is found, however it gets there', () => {
  const reads = (body) =>
    route('/api/reports', `async ({ request }) => { ${body} }`)
  const parsed = (rest) => reads(`const body = await request.json(); ${rest}`)
  each(
    [
      reads('const { order } = await request.json(); return save(order.id)'),
      parsed('const order = body.order; return save(order.id)'),
      parsed('return save(body.items.map((i) => i.orderId))'),
      reads(
        'const { items } = await request.json(); for (const { orderId } of items) await save(orderId)',
      ),
      reads(
        'const { data: { orderId } } = await request.json(); return save(orderId)',
      ),
      parsed('return save({ ...body.order })'),
      parsed('return save(body.orders[0].id)'),
      // The same behind another step.
      parsed('const { order } = body; const { id } = order; return save(id)'),
      parsed('for (const item of body.items) await save(item.orderId)'),
      parsed('return save(body.items.filter(Boolean).map(({ id }) => id))'),
      parsed('return save((body.order ?? {}).id)'),
      parsed(
        'const order = (body.order) as { id: string }; return save(order)',
      ),
      parsed('let order; order = body.order; return save(order.id)'),
      reads(
        `const form = await request.formData(); return save(JSON.parse(form.get('payload')).orderId)`,
      ),
      reads(
        'const body = (await request.json()) as { order: any }; return save(body.order.id)',
      ),
      parsed('return save(z.uuid().parse(body.order))'),
      // What it cannot follow.
      parsed('return save(body.items.map(toOrder))'),
      parsed('return save(body.order[key])'),
      parsed('const { from, ...rest } = body.range; return save(from)'),
      parsed('return save(Object.values(body.order))'),
      parsed('return save(...body.items)'),
    ],
    [`${RECORD} src/a.ts#GET`],
  )
  each(
    [
      reads('const { range } = await request.json(); return save(range.from)'),
      reads(
        'const { range: { from, to } } = await request.json(); return save(from, to)',
      ),
      parsed('return save(body.names.map((name) => name.trim()))'),
      parsed('for (const { from } of body.ranges) await save(from)'),
      parsed('return save(body.lines[0].note, body.lines.length)'),
      parsed(
        `if (body.note === '') return refuse(); return save(body.note ?? null)`,
      ),
      reads(
        `const file = (await request.formData()).get('file'); if (!(file instanceof File) || file.size > 9) return refuse(); return save(await file.arrayBuffer(), file.name)`,
      ),
    ],
    [],
  )
})

test('a handler may read the headers before it hands the request to the auth library', () => {
  const more = {
    'src/lib/auth.ts': `import { betterAuth } from 'better-auth'\nexport const auth = betterAuth({})\n`,
  }
  const handle = (parameter, lines, request = 'request') =>
    `import { auth } from './lib/auth'\nasync function handle(${parameter}) { ${lines}; return auth.handler(${request}) }\n${route('/api/auth/$', 'handle')}`
  each(
    [
      handle('{ request }: { request: Request }', 'note(request.headers)'),
      handle('ctx', 'note(ctx.request.headers, ctx.context)', 'ctx.request'),
      handle('{ request }', `if (request.method === 'PUT') return refuse()`),
    ],
    [],
    more,
  )
  each(
    [
      handle('{ request }', 'note(request.url)'),
      handle('{ request }', 'await save(await request.clone().json())'),
      handle('{ request, params }', 'await save(params)'),
      handle('ctx', 'await save(ctx.params.id)', 'ctx.request'),
    ],
    [`${RECORD} src/a.ts#GET`],
    more,
  )
})

const HELPER = '../../standards/other-owner/refusal.mjs'
const call = (at, more = '') =>
  `await assertOthersRefused({ entry: '${at}',${more} owner, other, run: (person) => getOrder(person) })`
const testFile = (body) =>
  `import { it } from 'vitest'
import { assertOthersRefused } from '${HELPER}'
${body}
`
const saveAt = 'src/order/order-fns.ts#saveFn'
const inTest = (at, more) =>
  testFile(`it('refuses', async () => { ${call(at, more)} })`)
const withTests = (input, ...tests) =>
  listed(
    judge({
      'src/order/order-fns.ts': IMPORTS + fn(input),
      ...Object.fromEntries(
        tests.map((text, i) => [`src/order/order-${i}.test.ts`, text]),
      ),
    }),
  )

test('a test that calls the assertion for the entry is what it asks for', () => {
  const one = 'z.object({ orderId: z.string() })'
  assert.deepEqual(withTests(one, inTest(saveAt)), [])
  assert.deepEqual(withTests(one, inTest(saveAt, ` sends: 'record',`)), [])
  const missing = [`${RECORD} ${saveAt}`]
  assert.deepEqual(
    withTests(one, inTest('src/order/order-fns.ts#getFn')),
    missing,
  )
  assert.deepEqual(
    withTests(one, inTest(saveAt, ` sends: 'account',`)),
    missing,
  )
  // A title and another assertion say nothing.
  assert.deepEqual(
    withTests(
      one,
      `it("refuses another account's order for ${saveAt}", async () => { await expect(getOrder(bob)).rejects.toThrow() })\n`,
    ),
    missing,
  )
  // One that never runs, or cannot fail.
  for (const body of [
    `it.skip('refuses', async () => { ${call(saveAt)} })`,
    `it('refuses', async () => { try { ${call(saveAt)} } catch {} })`,
    `it('refuses', () => { ${call(saveAt).replace('await ', '')} })`,
  ])
    assert.deepEqual(withTests(one, testFile(body)), missing, body)
})

test('an entry with an account and a record needs both', () => {
  const both = 'z.object({ accountId: z.string(), orderId: z.string() })'
  const other = inTest(saveAt, ` sends: 'account',`)
  assert.deepEqual(withTests(both, inTest(saveAt), other), [])
  assert.deepEqual(withTests(both, inTest(saveAt)), [`${ACCOUNT} ${saveAt}`])
  assert.deepEqual(withTests(both, other), [`${RECORD} ${saveAt}`])
})

test('the message says what the entry takes, and what to write', () => {
  const said = (files, settings) => {
    const { findings, explain } = judge(files, settings)
    return explain(findings).join('\n')
  }
  const files = {
    'src/order/order-fns.ts':
      IMPORTS + fn('z.object({ accountId: z.string(), orderId: z.string() })'),
  }
  const text = said(files)
  assert.match(
    text,
    /src\/order\/order-fns\.ts:4 .*`orderId`.*other-record, §11/,
  )
  assert.match(text, /`accountId`.*other-account, §11.*sends: 'account'/s)
  assert.match(text, /entry: 'src\/order\/order-fns\.ts#saveFn'/)
  assert.match(text, /standards\/other-owner\/refusal\.mjs/)
  assert.match(text, /"exempt" in standards-baseline\.json/)
  assert.match(
    said({
      ...files,
      'src/order/a.test.ts': testFile(
        `it.skip('refuses', async () => { ${call(saveAt)} })`,
      ),
    }),
    /src\/order\/a\.test\.ts:3 names it, but the test is skipped/,
  )
  assert.match(
    said({ 'src/a.ts': `${IMPORTS}${fn('(data) => check(data)')}` }),
    /cannot follow/,
  )
  assert.match(
    said({ 'src/a.ts': `${IMPORTS}${fn('(order: string) => order')}` }),
    /takes `order`/,
  )
})

test('what it cannot read stops it, with the reason', () => {
  const refused = (files, settings, reason) =>
    assert.throws(() => judge(files, settings), reason)
  refused({}, { account: [] }, /no setting "account"/)
  refused({}, { accounts: 'companyId' }, /"accounts" is a list/)
  refused({}, { dirs: [] }, /"dirs"/)
  refused({ 'lib/a.ts': '' }, { dirs: ['lib'] }, /no server function/)
  refused(
    {
      'src/a.test.ts': testFile(
        `it('refuses', async () => { await assertOthersRefused({ entry, owner, other, run }) })`,
      ),
    },
    {},
    /a\.test\.ts:3.*"entry".*plain string/,
  )
  refused(
    {
      'src/a.test.ts': inTest(saveAt, ' sends: kind,'),
    },
    {},
    /"sends".*plain string/,
  )
})

// ---- as an app runs it ----

test('the gaps of an app go into its baseline, and a new entry needs a test', () => {
  const app = makeSyncedApp({
    files: {
      '.standards.json': { checks: only({ 'other-owner': {} }) },
      ...Object.fromEntries(
        ['zod', '@tanstack/react-start', '@tanstack/react-router'].map(
          (name) => [`node_modules/${name}/index.js`, ''],
        ),
      ),
      'src/order/order-fns.ts':
        IMPORTS + fn('z.object({ id: z.string() })', 'getOrderFn'),
    },
  })
  const ok = (args) => {
    const { code, out } = runner(app, args)
    assert.equal(code, 0, out)
  }
  ok(['--source', makeSource()])
  ok(['--baseline'])
  assert.deepEqual(readJson(app, 'standards-baseline.json').seeded[RECORD], {
    'src/order/order-fns.ts#getOrderFn': 1,
  })
  ok(['--check'])

  write(app, {
    'src/order/order-fns.ts':
      IMPORTS +
      fn('z.object({ id: z.string() })', 'getOrderFn') +
      fn('z.object({ id: z.string() })', 'saveFn'),
  })
  runner(app, ['--baseline'])
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1, out)
  assert.match(out, /saveFn takes/)
  write(app, { 'src/order/order.test.ts': inTest(saveAt) })
  ok(['--check'])
})

test('a route that only hands the request to the auth library is left alone', () => {
  const at = (made) =>
    listed(
      judge({
        'src/auth/auth.ts': made,
        'src/routes/api/auth/$.ts': `import { createFileRoute } from '@tanstack/react-router'
import { auth } from '#/auth/auth'
export const Route = createFileRoute('/api/auth/$')({ server: { handlers: { POST: ({ request }) => auth.handler(request) } } })\n`,
      }),
    )
  assert.deepEqual(
    at(
      `import { betterAuth } from 'better-auth'\nexport const auth = betterAuth({})\n`,
    ),
    [],
  )
  // A handler of the app's own under the same name.
  assert.deepEqual(
    at(
      `export const auth = makeAuth({ handler: (request) => load(request) })\n`,
    ),
    [`${RECORD} src/routes/api/auth/$.ts#POST`],
  )
})

// Until 6.7.0, `other-record` stood for whatever a route read from its request.
const accountRoute = (body, path = '/api/reports') =>
  route(path, `async ({ request, params }) => { ${body} }`)
const takesAccount = accountRoute(
  'const { organizationId } = await request.json(); return save(organizationId)',
)
const routeAt = 'src/a.ts#GET'
const baselined = (rules, key = 'seeded') => ({
  'standards-baseline.json':
    key === 'seeded'
      ? {
          seeded: Object.fromEntries(
            rules.map((rule) => [rule, { [routeAt]: 1 }]),
          ),
        }
      : { exempt: rules.map((rule) => ({ rule, at: routeAt })) },
})

test('an account that a route reads keeps the rule that the baseline has for it', () => {
  for (const key of ['seeded', 'exempt']) {
    const { findings, explain } = judge({
      'src/a.ts': IMPORTS + takesAccount,
      ...baselined([RECORD], key),
    })
    assert.deepEqual(listed({ findings }), [`${RECORD} ${routeAt}`], key)
    assert.match(explain(findings)[0], /`organizationId`.*sends: 'account'/)
  }
  // Two ids at one place are one entry of the baseline.
  assert.deepEqual(
    found(
      accountRoute(
        'const { orgId, orderId } = await request.json(); return save(orgId, orderId)',
      ),
      baselined([RECORD]),
    ),
    [`${RECORD} ${routeAt}`],
  )
})

test('an account that the baseline does not hold is found under its own rule', () => {
  const own = [`${ACCOUNT} ${routeAt}`]
  assert.deepEqual(found(takesAccount), own)
  assert.deepEqual(found(takesAccount, baselined([ACCOUNT])), own)
  // The entry of another place.
  assert.deepEqual(
    found(takesAccount, {
      'standards-baseline.json': {
        seeded: { [RECORD]: { 'src/b.ts#GET': 1 } },
      },
    }),
    own,
  )
  // An address and a schema of a server function were read before.
  assert.deepEqual(
    found(route('/api/$orgId/reports', '() => 1'), baselined([RECORD])),
    own,
  )
  assert.deepEqual(
    found(fn('z.object({ id: z.string(), userId: z.string() })'), {
      'standards-baseline.json': {
        seeded: { [RECORD]: { 'src/a.ts#saveFn': 1 } },
      },
    }),
    [...record, ...account],
  )
})

test('a proof from before counts for an account that a route reads, and for no other', () => {
  const proof = { 'src/a.test.ts': inTest(routeAt).replaceAll('../..', '..') }
  assert.deepEqual(found(takesAccount, proof), [])
  assert.deepEqual(found(route('/api/$orgId/reports', '() => 1'), proof), [
    `${ACCOUNT} ${routeAt}`,
  ])
  // The proof is of the record, and says nothing of the account beside it.
  assert.deepEqual(
    found(
      accountRoute(
        'const { orgId, orderId } = await request.json(); return save(orgId, orderId)',
      ),
      proof,
    ),
    [`${ACCOUNT} ${routeAt}`],
  )
})

test('a sync leaves the entry that an older version wrote in the baseline', () => {
  const app = makeSyncedApp({
    files: {
      '.standards.json': { checks: only({ 'other-owner': {} }) },
      ...Object.fromEntries(
        ['zod', '@tanstack/react-start', '@tanstack/react-router'].map(
          (name) => [`node_modules/${name}/index.js`, ''],
        ),
      ),
      'src/a.ts': IMPORTS + accountRoute('return save(await request.json())'),
    },
  })
  const ok = (args) => {
    const { code, out } = runner(app, args)
    assert.equal(code, 0, out)
  }
  ok(['--source', makeSource()])
  ok(['--baseline'])
  // The older version said the same of this route.
  write(app, { 'src/a.ts': IMPORTS + takesAccount })
  ok(['--check'])
  ok(['--baseline'])
  const { seeded } = readJson(app, 'standards-baseline.json')
  assert.deepEqual(seeded[RECORD], { [routeAt]: 1 })
  assert.equal(seeded[ACCOUNT], undefined)
  ok(['--check'])
})
