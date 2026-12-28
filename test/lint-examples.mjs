// What each rule of checks/tanstack-lint must accept and refuse: rule → examples,
// each [file, code]. A refused example reports the rule exactly once.
const form = (attributes) => `export const F = () => <form ${attributes} />\n`

export const examples = {
  'form-submit': {
    pass: [
      [
        'src/order/order-form.tsx',
        form(
          'onSubmit={(e) => { e.preventDefault(); void form.handleSubmit() }}',
        ),
      ],
      [
        'src/order/helper-form.tsx',
        form('onSubmit={(e) => submitForm(e, form)}'),
      ],
      ['src/components/ui/field.tsx', form('')],
      // A shared wrapper submits with what its caller hands it (2257etc).
      [
        'src/page/form-card.tsx',
        'export const F = ({ form }) => <form onSubmit={form.onSubmit} />\n',
      ],
      [
        'src/page/plain-card.tsx',
        'export function F({ onSubmit }) {\n  return <form onSubmit={onSubmit} />\n}\n',
      ],
    ],
    fail: [
      ['src/order/bare-form.tsx', form('')],
      ['src/order/save-form.tsx', form('onSubmit={() => save(values)}')],
      [
        'src/order/local-form.tsx',
        'const onSubmit = () => save()\nexport const F = () => <form onSubmit={onSubmit} />\n',
      ],
    ],
  },
  'date-import': {
    pass: [
      ['src/lib/datetime.ts', "import { format } from 'date-fns'\nformat(1)\n"],
      ['src/order/a.ts', "import { formatDate } from '#/lib/datetime'\n"],
    ],
    fail: [
      ['src/order/b.ts', "import { format } from 'date-fns'\n"],
      ['src/order/c.ts', "import { tz } from '@date-fns/tz'\n"],
      [
        'src/order/d.ts',
        "export const load = () => import('date-fns/locale')\n",
      ],
    ],
  },
  'display-format': {
    pass: [
      [
        'src/lib/numbers.ts',
        'export const count = (n) => n.toLocaleString()\n',
      ],
      ['src/order/e.ts', 'export const s = (n) => n.toString()\n'],
      ['src/order/e.test.ts', 'export const s = (n) => n.toFixed(2)\n'],
    ],
    fail: [
      ['src/order/f.ts', 'export const s = (n) => n.toFixed(2)\n'],
      ['src/order/g.ts', "export const s = new Intl.NumberFormat('en')\n"],
      ['src/order/h.tsx', 'export const s = (d) => d?.toLocaleDateString()\n'],
    ],
  },
  'fixed-wait': {
    pass: [
      [
        'features/steps/a.ts',
        "export const s = (p) => p.waitForResponse('/x')\n",
      ],
    ],
    fail: [
      [
        'features/steps/b.ts',
        'export const s = (p) => p.waitForTimeout(500)\n',
      ],
      [
        'playwright/c.ts',
        "export const s = (p) => p.waitForLoadState('networkidle')\n",
      ],
    ],
  },
  'suppression-reason': {
    pass: [
      [
        'src/order/i.ts',
        '// eslint-disable-next-line no-console -- the CLI entry prints its result\nconsole.log(1)\n',
      ],
      [
        'src/order/j.ts',
        '// @ts-expect-error the library types this as string\nexport const x: number = lib()\n',
      ],
      ['src/order/k.ts', '/* eslint-enable */\nexport const x = 1\n'],
      [
        'src/order/l.ts',
        '// We never use eslint-disable here\nexport const x = 1\n',
      ],
    ],
    fail: [
      [
        'src/order/m.ts',
        '// eslint-disable-next-line no-console\nconsole.log(1)\n',
      ],
      // A blanket disable must not hide the report about itself.
      ['src/order/n.ts', '/* eslint-disable */\nexport const x = 1\n'],
      [
        'src/order/o.ts',
        '// @ts-expect-error\nexport const x: number = lib()\n',
      ],
      [
        'src/order/p.ts',
        '// @ts-ignore the library types this as string\nexport const x: number = lib()\n',
      ],
      [
        'src/order/q.tsx',
        'export const X = () => (\n  <p>\n    {/* eslint-disable-next-line no-undef */}\n    {y}\n  </p>\n)\n',
      ],
      ['scripts/r.mjs', 'export const x = 1 // eslint-disable-line no-undef\n'],
    ],
  },
  'no-todo': {
    pass: [
      ['src/todo/a.ts', '// The todo list is paged.\nexport const todo = 1\n'],
      ['src/todo/b.ts', "export const label = 'TODO: write'\n"],
    ],
    fail: [
      ['src/order/s.ts', '// TODO: retry\nexport const x = 1\n'],
      [
        'src/order/t.ts',
        '/**\n * Loads.\n * FIXME slow\n */\nexport const x = 1\n',
      ],
      ['src/order/u.ts', '// todo(bill): retry\nexport const x = 1\n'],
    ],
  },
  'named-export': {
    pass: [
      ['src/order/v.ts', 'export const x = 1\n'],
      ['src/routes/page.tsx', 'export default function Page() {}\n'],
      ['src/test/global-setup.ts', 'export default function setup() {}\n'],
      ['vite.config.ts', 'export default {}\n'],
    ],
    fail: [
      ['src/order/w.ts', 'export default function order() {}\n'],
      ['src/order/x.ts', 'const a = 1\nexport { a as default }\n'],
    ],
  },
  'parent-chain': {
    pass: [
      ['src/order/lines/a.ts', "import { a } from '../order'\n"],
      // Outside src/, where #/ does not reach.
      ['src/order/y.test.ts', "import { a } from '../../scripts/a'\n"],
    ],
    fail: [
      ['src/order/lines/b.ts', "import { a } from '../../lib/a'\n"],
      ['src/a/b/c/d.ts', "export { a } from '../../../lib/a'\n"],
    ],
  },
  'edge-repo-import': {
    pass: [
      ['src/order/order.ts', "import { find } from './order-repo'\n"],
      ['src/order/a-fns.ts', "import type { Row } from './order-repo'\n"],
      ['src/order/b-fns.ts', "import { type Row } from './order-repo'\n"],
      ['src/order/b-fns.test.ts', "import { find } from './order-repo'\n"],
    ],
    fail: [
      ['src/order/c-fns.ts', "import { find } from './order-repo'\n"],
      ['src/routes/api/x.ts', "import { find } from '#/order/order-repo.ts'\n"],
      ['src/order/list.tsx', "import { find, type Row } from './order-repo'\n"],
    ],
  },
  'repo-find-first': {
    pass: [
      [
        'src/order/a-repo.ts',
        'export const f = (o) => db.query.x.findMany(o)\n',
      ],
    ],
    fail: [
      [
        'src/order/b-repo.ts',
        'export const f = (o) => db.query.x.findFirst(o)\n',
      ],
    ],
  },
  'repo-one-argument': {
    pass: [
      [
        'src/order/c-repo.ts',
        'export function f({ query }) { return query }\n',
      ],
      [
        'src/order/d-repo.ts',
        'function g(a, b) { return a + b }\nexport const f = (o) => g(o, 1)\n',
      ],
      ['src/order/ee.ts', 'export const add = (a, b) => a + b\n'],
    ],
    fail: [
      [
        'src/order/e-repo.ts',
        'export function f(context, query) { return query }\n',
      ],
      ['src/order/f-repo.ts', 'export const f = async (id, tx) => id\n'],
    ],
  },
  'repo-result': {
    pass: [['src/order/z.ts', "import type { Result } from '#/lib/result'\n"]],
    fail: [
      ['src/order/g-repo.ts', "import type { Result } from '#/lib/result'\n"],
    ],
  },
  'version-increment': {
    pass: [
      [
        'src/order/h-repo.ts',
        'export const f = (t) => ({ version: sql`${t.version} + 1` })\n',
      ],
    ],
    fail: [
      [
        'src/order/i-repo.ts',
        'export const f = (row) => ({ version: row.version + 1 })\n',
      ],
    ],
  },
  'timestamp-lock': {
    pass: [
      [
        'src/order/j-repo.ts',
        'export const f = (t, q) => eq(t.version, q.version)\n',
      ],
    ],
    fail: [
      [
        'src/order/k-repo.ts',
        'export const f = (t, q) => eq(t.updatedAt, q.at)\n',
      ],
    ],
  },
  'validator-transform': {
    pass: [
      [
        'src/order/a-validators.ts',
        'export const s = z.string().refine((v) => v.trim())\n',
      ],
    ],
    fail: [
      [
        'src/order/b-validators.ts',
        'export const s = z.string().transform((v) => v.trim())\n',
      ],
    ],
  },
  'pool-config': {
    pass: [
      ['src/db/a.ts', 'export const db = drizzle({ client: pool, schema })\n'],
      ['src/db/b.ts', 'export const db = drizzle(pool, { schema })\n'],
      ['src/db/c.ts', 'export const db = drizzle(counted(pool))\n'],
    ],
    fail: [
      [
        'src/db/d.ts',
        'export const db = drizzle(process.env.DATABASE_URL!, { schema })\n',
      ],
      [
        'src/db/e.ts',
        "export const db = drizzle(process.env.DATABASE_URL ?? '')\n",
      ],
      ['src/db/f.ts', 'export const db = drizzle(source.url, { schema })\n'],
      [
        'src/db/g.ts',
        'export const db = drizzle({ connection: databaseUrl })\n',
      ],
      ['src/db/h.ts', "export const db = drizzle('postgres://x')\n"],
    ],
  },
  'status-setter': {
    pass: [
      [
        'src/error/error-middleware.ts',
        "import { setResponseStatus } from '@tanstack/react-start/server'\n",
      ],
      [
        'src/order/aa.ts',
        "import { getRequest } from '@tanstack/react-start/server'\n",
      ],
    ],
    fail: [
      [
        'src/order/bb.ts',
        "import { setResponseStatus } from '@tanstack/react-start/server'\n",
      ],
    ],
  },
  'service-clock': {
    pass: [
      [
        'src/context/clock.ts',
        'export const systemClock = { now: () => new Date() }\n',
      ],
      // Named in the clockModules setting.
      ['src/lib/clock.ts', 'export const now = () => Date.now()\n'],
      ['src/clock/a.ts', 'export const at = (ms) => new Date(ms)\n'],
      ['src/clock/a-fns.ts', 'export const at = () => new Date()\n'],
      ['src/clock/a-middleware.ts', 'export const at = () => new Date()\n'],
      ['src/routes/api/clock.ts', 'export const at = () => new Date()\n'],
      ['src/hooks/use-now.ts', 'export const at = () => new Date()\n'],
      ['src/clock/use-now.ts', 'export const at = () => new Date()\n'],
      ['src/db/auth-schema.ts', 'export const at = () => new Date()\n'],
      ['src/clock/a.test.ts', 'export const at = () => new Date()\n'],
      ['src/test-support/a.ts', 'export const at = () => Date.now()\n'],
      // The framework calls a task, so the task hands its service the time.
      [
        'src/clock/digest-task.ts',
        'export const task = defineTask({ run: () => digest({ now: new Date() }) })\n',
      ],
    ],
    fail: [
      ['src/clock/b.ts', 'export const at = () => Date.now()\n'],
      ['src/clock/c.ts', 'export const at = () => new Date()\n'],
      ['src/clock/d.ts', 'export const due = (now = new Date()) => now\n'],
      ['src/clock/e.ts', 'export const f = (o) => o.clock ?? Date.now\n'],
      ['src/clock/f.ts', 'export const at = () => performance.now()\n'],
      ['src/clock/g.ts', 'export const at = () => dayjs()\n'],
      [
        'src/clock/h-repo.ts',
        'export const f = () => ({ updatedAt: new Date() })\n',
      ],
    ],
  },
  'service-random': {
    pass: [
      ['src/random/a.ts', 'export const id = () => crypto.randomUUID()\n'],
      ['src/random/b.ts', 'export const most = Math.max(1, 2)\n'],
      [
        'src/components/ui/sidebar.tsx',
        'export const width = () => Math.random()\n',
      ],
    ],
    fail: [
      ['src/random/c.ts', 'export const code = () => Math.random()\n'],
      ['src/random/d.ts', 'export const source = { next: Math.random }\n'],
      ['src/hooks/use-id.ts', 'export const id = () => `a_${Math.random()}`\n'],
    ],
  },
  'query-outside-repo': {
    pass: [
      [
        'src/query/o.ts',
        "export const f = () => pool.query('select 1')\nexport const g = (c) => c.query(options)\n",
      ],
      [
        'src/query/a-repo.ts',
        'export const f = ({ context }) => conn(context).select().from(t)\n',
      ],
      ['src/db/seed.ts', 'export const f = () => db.insert(t).values(v)\n'],
      [
        'src/query/b.ts',
        'export const f = (o) => db.transaction((tx) => insertOrder({ context: { tx } }))\n',
      ],
      ['src/query/c.ts', 'export const f = (m, key) => m.delete(key)\n'],
      ['src/query/d.ts', 'export const f = (list) => list.query.findMany()\n'],
      ['src/devsupport/a.ts', 'export const f = () => db.insert(t)\n'],
      // A health check reads no table.
      ['src/query/e.ts', 'export const f = () => db.execute(sql`select 1`)\n'],
    ],
    fail: [
      [
        'src/query/n.ts',
        "export const f = (o) => o.pool.query('select * from t')\n",
      ],
      [
        'src/query/m.ts',
        "export const f = () => pool.query('select * from t')\n",
      ],
      ['src/query/f.ts', 'export const f = () => db.select().from(t)\n'],
      [
        'src/query/g.ts',
        'export const f = ({ context }) => context.tx.insert(t).values(v)\n',
      ],
      [
        'src/query/h.ts',
        'export const f = (c) => conn(c).update(t).set({ a: 1 })\n',
      ],
      ['src/query/i.ts', 'export const f = (c) => (c?.tx ?? db).delete(t)\n'],
      [
        'src/query/j.ts',
        'export const f = (o) => db.query.order.findMany(o)\n',
      ],
      [
        'src/routes/api/query.ts',
        'export const f = () => db.execute(sql`select * from t`)\n',
      ],
      [
        'src/query/k.ts',
        'export const f = (cte) => db.with(cte).select().from(cte)\n',
      ],
      ['src/query/l-fns.ts', 'export const f = () => db.$count(t)\n'],
    ],
  },
  'repo-read-throws': {
    pass: [
      [
        'src/read/a-repo.ts',
        "export function updateOrder() { throw new AppError('CONFLICT') }\n",
      ],
      // Counts a use, so it writes.
      [
        'src/read/b-repo.ts',
        "export function countSignIn() { throw new AppError('CONFLICT') }\n",
      ],
      [
        'src/read/c.ts',
        "export function loadOrder() { throw new AppError('NOT_FOUND') }\n",
      ],
      [
        'src/read/d-repo.ts',
        'export function settle() { throw new Error() }\n',
      ],
      [
        'src/read/e-repo.ts',
        'export function findOrder() { try { throw new Error() } catch { return [] } }\n',
      ],
    ],
    fail: [
      [
        'src/read/f-repo.ts',
        "export async function loadOrder() { if (!row) throw new AppError('NOT_FOUND') }\n",
      ],
      [
        'src/read/g-repo.ts',
        'export const findOrder = async () => { throw new Error() }\n',
      ],
      [
        'src/read/h-repo.ts',
        'export function listOrders() { const rows = all.map((r) => { throw new Error() }); return rows }\n',
      ],
    ],
  },
  'repo-permission': {
    pass: [
      [
        'src/grant/a-repo.ts',
        "import type { Role } from '#/authz/permissions'\n",
      ],
      ['src/grant/b.ts', "import { can } from '#/authz/permissions'\n"],
      [
        'src/grant/c-repo.ts',
        "import { permissions } from '#/db/schema/permissions'\n",
      ],
      ['src/authz/role-repo.ts', "import { ROLES } from '#/authz/roles'\n"],
      ['src/grant/d-repo.ts', "import { a } from './authorized-people'\n"],
    ],
    fail: [
      ['src/grant/e-repo.ts', "import { can } from '#/authz/permissions'\n"],
      ['src/grant/f-repo.ts', "import { can } from '../authorization/can'\n"],
      ['src/grant/g-repo.ts', "import { ROLES } from './permissions'\n"],
    ],
  },
  'error-message-branch': {
    pass: [
      [
        'src/fault/s.ts',
        "switch (error.code) {\n  case 'CONFLICT':\n    f()\n}\n",
      ],
      [
        'src/fault/a.ts',
        "export const f = (error) => error.code === 'CONFLICT'\n",
      ],
      ['src/fault/b.ts', "export const f = (error) => error.message !== ''\n"],
      // A prefix that a wire format defines.
      [
        'src/fault/c.ts',
        "export const f = (error) => error.message.startsWith('[')\n",
      ],
      ['src/fault/d.ts', "export const f = (chat) => chat.message === 'hi'\n"],
      [
        'src/fault/e.ts',
        'export const f = (error) => error.message === error.code\n',
      ],
    ],
    fail: [
      [
        'src/fault/r.ts',
        "switch (error.message) {\n  case 'Taken':\n    f()\n    break\n  case 'Gone':\n    g()\n}\n",
      ],
      [
        'src/fault/f.ts',
        "export const f = (err) => err.message === 'Not found'\n",
      ],
      [
        'src/fault/g.ts',
        "export const f = (error) => error.message.includes('in use')\n",
      ],
      [
        'src/fault/h.ts',
        "export const f = (e) => 'Taken' !== (e as Error).message\n",
      ],
      [
        'src/fault/i.ts',
        "export const f = (error) => error?.message?.includes('in use')\n",
      ],
    ],
  },
  'error-cause': {
    pass: [
      [
        'src/fault/w.ts',
        "try { f() } catch (cause) { throw new AppError('CONFLICT', 'Taken', { cause }) }\n",
      ],
      [
        'src/fault/v.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', 'Taken', { ...options, status: 4 }) }\n",
      ],
      [
        'src/fault/j.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', 'Taken', { cause: error }) }\n",
      ],
      [
        'src/fault/k.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', { cause: error }) }\n",
      ],
      [
        'src/fault/l.ts',
        "try { f() } catch { throw new AppError('CONFLICT', 'Taken') }\n",
      ],
      [
        'src/fault/m.ts',
        "try { f() } catch (error) { later(() => { throw new AppError('CONFLICT') }) }\n",
      ],
      [
        'src/fault/n.ts',
        "try { throw new AppError('CONFLICT') } catch (error) { log(error) }\n",
      ],
      [
        'src/fault/o.ts',
        "try { f() } catch (error) { try { g() } catch { throw new AppError('CONFLICT') } }\n",
      ],
    ],
    fail: [
      [
        'src/fault/u.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', { status: 4 }) }\n",
      ],
      [
        'src/fault/t.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', 'Taken', { status: 4 }) }\n",
      ],
      [
        'src/fault/p.ts',
        "try { f() } catch (error) { throw new AppError('CONFLICT', 'Taken') }\n",
      ],
      [
        'src/fault/q.ts',
        "try { f() } catch (error) { if (isTaken(error)) { throw new AppError('CONFLICT') } throw error }\n",
      ],
    ],
  },
  'env-in-function': {
    pass: [
      ['src/env/h.ts', 'export const { APP_URL } = process.env\n'],
      ['src/env/a.ts', 'export const url = process.env.APP_URL\n'],
      ['src/config/a.ts', 'export const f = () => process.env.APP_URL\n'],
      // Named in the configModules setting.
      ['src/lib/config.ts', 'export const f = () => process.env.APP_URL\n'],
      ['src/env/b.ts', 'export const url = (() => process.env.APP_URL)()\n'],
      ['src/env/c.ts', 'export const f = (env = process.env) => env.APP_URL\n'],
      ['src/env/d.ts', "export const f = () => { process.env.TZ = 'UTC' }\n"],
    ],
    fail: [
      [
        'src/env/g.ts',
        'export const f = () => {\n  const { APP_URL } = process.env\n  return APP_URL\n}\n',
      ],
      ['src/env/e.ts', 'export const f = () => process.env.APP_URL\n'],
      ['src/env/f.ts', "export const f = () => process.env['APP_URL']\n"],
      [
        'src/routes/api/env.ts',
        'export function f() { return process.env.APP_URL }\n',
      ],
    ],
  },
  'db-mock': {
    pass: [
      [
        'src/mock/n.test.ts',
        "vi.mock('#/db/auth-schema')\nvi.mock('#/db/schema/order')\n",
      ],
      ['src/mock/a.test.ts', "vi.mock('#/mail/mailer')\n"],
      ['src/mock/b.test.ts', "vi.mock('#/order/order-db-names')\n"],
      [
        'src/mock/c.test.ts',
        "import type { PGlite } from '@electric-sql/pglite'\n",
      ],
      // Runs the real transaction, after a hook.
      [
        'src/mock/d.test.ts',
        "vi.mock('#/db', async (original) => {\n  const actual = await original()\n  return { ...actual, inTransaction: (...a) => { hook(); return actual.inTransaction(...a) } }\n})\n",
      ],
    ],
    fail: [
      ['src/db/m.test.ts', "vi.mock('./client')\n"],
      ['src/mock/l.test.ts', "vi.mock('#/db/client')\n"],
      ['src/mock/e.test.ts', "vi.mock('#/db', () => ({ db: {} }))\n"],
      ['src/mock/f.test.ts', "vi.doMock('../db/index.ts')\n"],
      ['src/mock/g.test.ts', "vi.mock(import('@/db'))\n"],
      ['src/mock/h.test.ts', "vi.mock('pg')\n"],
      ['src/mock/i.test.ts', "vi.mock('drizzle-orm/node-postgres')\n"],
      [
        'src/mock/j.test.ts',
        "vi.mock('#/db', async (original) => ({ ...(await original()), inTransaction: (c, work) => work({}) }))\n",
      ],
      [
        'src/test/database.ts',
        "import { PGlite } from '@electric-sql/pglite'\n",
      ],
      ['src/mock/k.test.ts', "const lite = await import('node:sqlite')\n"],
    ],
  },
  'test-random': {
    pass: [
      [
        'src/test/random-seed.ts',
        'export const seed = Number(process.env.TEST_SEED ?? Math.floor(Math.random() * 9))\n',
      ],
      [
        'src/test/other-seed.ts',
        'export const seed = process.env.SEED ? 1 : Math.random()\n',
      ],
      ['src/test/spy.ts', "vi.spyOn(Math, 'random')\nMath.random = seeded\n"],
    ],
    fail: [
      ['src/random/e.test.ts', 'const n = Math.random()\n'],
      ['features/steps/users.ts', 'export const n = () => Math.random()\n'],
      [
        'src/test/port.ts',
        'export const port = process.env.PORT ?? Math.random()\n',
      ],
    ],
  },
  'test-support-import': {
    pass: [
      [
        'src/support/a.ts',
        "import type { Guard } from '#/test-support/guard'\n",
      ],
      ['src/support/a-fns.ts', "import { clock } from '#/test-support/time'\n"],
      [
        'src/context/app-clock.ts',
        "import { clock } from '#/test-support/time'\n",
      ],
      [
        'src/support/a.test.ts',
        "import { clock } from '#/test-support/time'\n",
      ],
      ['src/support/b.ts', "import { a } from 'some-lib/test-support/a'\n"],
    ],
    fail: [
      ['src/support/c.ts', "import { hold } from '#/test-support/hold'\n"],
      [
        'src/support/d.ts',
        "export const f = async () => import('../testsupport/hold')\n",
      ],
      ['src/components/e.tsx', "import { hold } from '#/test-support/hold'\n"],
    ],
  },
  'color-literal': {
    pass: [
      [
        'src/color/a.tsx',
        'export const A = () => <p className="bg-primary/50 text-white border-black" />\n',
      ],
      [
        'src/color/b.tsx',
        'export const B = () => <p className="bg-[var(--x,#fff)] text-[hsl(var(--x))] fill-[oklch(from_var(--x)_l_c_h)] shadow-[0_1px_#000]" />\n',
      ],
      [
        'src/color/c.tsx',
        "export const C = () => <p style={{ color: 'var(--x, #fff)', width: '3px' }} />\n",
      ],
      [
        'src/color/d.ts',
        "export const size = 'text-500 grid-red-50 bg-gray-5000 my-text-red-500'\n",
      ],
      ['src/components/ui/badge.tsx', "export const badge = 'bg-red-500'\n"],
      // A mail client has no stylesheet to read a token from.
      [
        'src/color/e.tsx',
        "import { Text } from '@react-email/components'\nexport const E = () => <Text style={{ color: '#333' }} />\n",
      ],
      ['src/color/f.ts', "export const pixel = { background: '#ffffff' }\n"],
    ],
    fail: [
      [
        'src/color/g.tsx',
        'export const G = () => <p className="p-2 text-stone-500" />\n',
      ],
      ['src/color/h.ts', "export const warn = 'dark:hover:bg-amber-950/40'\n"],
      [
        'src/color/i.tsx',
        'export const I = () => <p className={`border-b-red-500! ${x}`} />\n',
      ],
      ['src/color/j.ts', "export const brand = 'bg-[#1f6feb]'\n"],
      ['src/color/k.ts', "export const brand = 'bg-[oklch(0.3_0.1_150)]'\n"],
      [
        'src/color/l.tsx',
        "export const L = () => <p style={{ color: '#1f6feb' }} />\n",
      ],
      [
        'src/color/m.tsx',
        "export const M = () => <p style={{ backgroundColor: on ? 'hsl(0, 70%, 20%)' : 'var(--x)' }} />\n",
      ],
    ],
  },
  'ensure-query-data': {
    pass: [
      [
        'src/routes/a.tsx',
        "export const f = (c) => c.query({ ...options, staleTime: 'static' })\n",
      ],
    ],
    fail: [
      [
        'src/routes/b.tsx',
        'export const f = ({ context }) => context.queryClient.ensureQueryData(options)\n',
      ],
    ],
  },
  'use-session': {
    pass: [
      ['src/routes/c.tsx', 'export const f = () => Route.useRouteContext()\n'],
      ['src/routes/d.tsx', 'export const f = () => authClient.signOut()\n'],
    ],
    fail: [
      ['src/routes/e.tsx', 'export const f = () => authClient.useSession()\n'],
    ],
  },
  'server-only-marker': {
    pass: [
      [
        'src/marker/k.ts',
        "import { neon } from './colors'\nexport const pink = neon('pink')\n",
      ],
      [
        'src/marker/j.ts',
        "import { neon } from '@neondatabase/serverless'\nexport const open = (url) => neon(url)\n",
      ],
      [
        'src/marker/a.ts',
        "// The client.\nimport '@tanstack/react-start/server-only'\nimport { Pool } from 'pg'\nexport const pool = new Pool({ max: 5 })\n",
      ],
      [
        'src/marker/b.ts',
        "import { Pool } from 'pg'\nexport const open = () => new Pool({ max: 5 })\n",
      ],
      [
        'src/marker/c.ts',
        "import { Pool } from 'undici'\nexport const pool = new Pool('http://x')\n",
      ],
      [
        'src/marker/d.ts',
        'export const isServer = import.meta.env.SSR\nif (import.meta.env.SSR) start()\n',
      ],
    ],
    fail: [
      [
        'src/marker/i.ts',
        "import { neon } from '@neondatabase/serverless'\nexport const sql = neon(url)\n",
      ],
      [
        'src/marker/e.ts',
        "import { Pool } from 'pg'\nexport const pool = new Pool({ max: 5 })\n",
      ],
      [
        'src/marker/f.ts',
        "import { betterAuth } from 'better-auth'\nimport '@tanstack/react-start/server-only'\nexport const auth = betterAuth({})\n",
      ],
      ['src/marker/g.ts', 'export const db = drizzle({ client })\n'],
      [
        'src/marker/h.ts',
        "if (!import.meta.env.SSR) {\n  throw new Error('server only')\n}\n",
      ],
    ],
  },
  'slice-barrel': {
    pass: [
      ['src/barrel/h/index.tsx', 'export const A = () => <p />\n'],
      ['src/barrel/a/index.ts', 'export const a = 1\n'],
      ['src/barrel/b/index.ts', "export type { A } from './a'\n"],
      ['src/barrel/c.ts', "export * from './a'\n"],
      ['src/db/index.ts', "export * from './schema'\n"],
      ['src/routes/api/barrel/index.ts', "export { a } from './-a'\n"],
    ],
    fail: [
      ['src/barrel/g/index.tsx', "export { A } from './a'\n"],
      ['src/barrel/d/index.ts', "export * from './a'\nexport * from './b'\n"],
      ['src/barrel/e/index.ts', "export { a } from './a'\n"],
      ['src/barrel/f/index.ts', "import { a } from './a'\nexport { a }\n"],
    ],
  },
  'slice-import': {
    pass: [
      ['src/slice/lines/a.ts', "import { a } from '../order'\n"],
      ['src/slice/b.ts', "import '../styles.css'\n"],
      ['src/slice/c.ts', "import { a } from '#/lib/a'\n"],
      ['src/routes/slice.tsx', "import { a } from '../lib/a'\n"],
      ['src/db/slice.ts', "import { a } from '../lib/a'\n"],
    ],
    fail: [
      ['src/slice/d.ts', "import { a } from '../lib/a'\n"],
      ['src/slice/e.ts', "import { router } from '../router'\n"],
    ],
  },
  'tuple-return': {
    pass: [
      [
        'src/tuple/a.ts',
        'export function f(): [string, ...string[]] { return g() }\n',
      ],
      ['src/tuple/b.ts', 'export const f = (): string[] => g()\n'],
      [
        'src/tuple/c.ts',
        'export const m = new Map(rows.map((r): [string, number] => [r.id, 1]))\n',
      ],
      [
        'src/tuple/d.ts',
        'const toEntry = (r): [string, number] => [r.id, 1]\nexport const m = new Map(rows.map(toEntry))\n',
      ],
    ],
    fail: [
      [
        'src/tuple/e.ts',
        'export function f(): [string, number] { return g() }\n',
      ],
      [
        'src/tuple/f.ts',
        'export const f = async (): Promise<readonly [a: string, b: number]> => g()\n',
      ],
    ],
  },
  'foundation-import': {
    pass: [
      ['src/base/a.tsx', "import { Dialog } from 'radix-ui'\n"],
      ['src/base/b.ts', "import { effect } from './effect'\n"],
    ],
    fail: [
      [
        'src/components/ui/combobox.tsx',
        "import { Combobox } from '@base-ui/react'\n",
      ],
      ['src/base/c.ts', "import { ok } from 'neverthrow'\n"],
      ['src/base/d.ts', "import { pipe } from 'fp-ts/function'\n"],
    ],
  },
  'async-refine': {
    pass: [
      [
        'src/refine/a.ts',
        'export const s = z.string().refine((v) => v.length > 2)\n',
      ],
    ],
    fail: [
      [
        'src/refine/b.ts',
        'export const s = z.string().refine(async (v) => isFree(v))\n',
      ],
      [
        'src/refine/c.ts',
        'export const s = z.object({}).superRefine(async function (v) {})\n',
      ],
    ],
  },
  'floating-promise': {
    pass: [
      // A folder beside src/ can be a project of its own, with other types.
      [
        'plugin/promise.ts',
        'export const f = (work: () => Promise<void>) => {\n  work()\n}\n',
      ],
      [
        'src/promise/a.ts',
        "import { save } from './save'\nexport async function f() {\n  await save()\n}\n",
      ],
      [
        'src/promise/b.ts',
        "import { save } from './save'\nexport function f(show: () => void) {\n  save().catch(show)\n}\n",
      ],
      [
        'src/promise/c.ts',
        "import { save } from './save'\nexport function f() {\n  void save()\n}\n",
      ],
      // The router and the query cache handle these failures themselves.
      [
        'src/promise/d.ts',
        "import type { NavigateFn } from '@tanstack/router-core'\nexport const f = (navigate: NavigateFn) => {\n  navigate({ to: '/' })\n}\n",
      ],
      [
        'src/promise/e.ts',
        "import type { QueryClient } from '@tanstack/query-core'\nexport const f = (client: QueryClient) => {\n  client.invalidateQueries()\n}\n",
      ],
    ],
    fail: [
      [
        'src/promise/g.ts',
        "import { save } from './save'\nexport function f() {\n  save()\n}\n",
      ],
      [
        'features/steps/promise.ts',
        'export const f = (work: () => Promise<void>) => {\n  work()\n}\n',
      ],
      [
        'src/promise/h.ts',
        "import type { QueryClient } from '@tanstack/query-core'\nexport const f = (client: QueryClient) => {\n  client.resetQueries()\n}\n",
      ],
    ],
  },
  'misused-promise': {
    pass: [
      [
        'src/promise/m.tsx',
        "import type { NavigateFn } from '@tanstack/router-core'\ntype On = (h: () => void) => void\nexport const f = (navigate: NavigateFn, on: On) => on(() => navigate({ to: '/' }))\n",
      ],
      [
        'src/promise/n.tsx',
        "import type { NavigateFn } from '@tanstack/router-core'\ntype Props = { onClick: () => void }\nconst Button = (_: Props) => null\nexport const F = (p: { navigate: NavigateFn }) => <Button onClick={() => p.navigate({ to: '/' })} />\n",
      ],
      [
        'src/promise/i.ts',
        "import { save } from './save'\nexport const f = (on: (h: () => void) => void) => on(() => void save())\n",
      ],
      [
        'src/promise/j.ts',
        "import { save } from './save'\nexport const f = async () => ((await save()) ? 1 : 2)\n",
      ],
    ],
    fail: [
      [
        'src/promise/k.ts',
        "import { save } from './save'\nexport const f = (on: (h: () => void) => void) => on(async () => { await save() })\n",
      ],
      [
        'src/promise/l.ts',
        "import { save } from './save'\nexport const f = () => (save() ? 1 : 2)\n",
      ],
    ],
  },
  'query-other-handle': {
    pass: [
      // standards/query-outside-repo reports this one.
      [
        'src/handle/a.ts',
        "import type { DbOrTx } from '#/db'\nexport const f = (tx: DbOrTx) => tx.select().from(t)\n",
      ],
      // Another kind of client, with methods of the same names.
      [
        'src/handle/b.ts',
        "import type { HttpClient } from '#/lib/http'\nexport const f = (client: HttpClient) => client.delete('/order')\n",
      ],
      [
        'src/handle/c.ts',
        'export const f = (cache: Map<string, string>) => cache.delete(key)\n',
      ],
      [
        'src/handle/d-repo.ts',
        "import type { DbOrTx } from '#/db'\nexport const f = (client: DbOrTx) => client.select().from(t)\n",
      ],
      [
        'src/handle/e.ts',
        "import type { Order } from '#/db/schema'\nexport const f = (order: Order) => order.delete()\n",
      ],
      [
        'src/handle/f.ts',
        "import type { DbOrTx } from '#/db'\nexport const f = (client: DbOrTx) => client.execute(sql`select 1`)\n",
      ],
      [
        'src/handle/f2.ts',
        'export const f = (o) => o.queue.transaction((job) => job.delete(o.id))\n',
      ],
    ],
    fail: [
      [
        'src/handle/g.ts',
        "import type { DbOrTx } from '@/db'\nexport const f = (client: DbOrTx) => client.select().from(t)\n",
      ],
      [
        'src/handle/h.ts',
        "import { db as database } from '#/db'\nexport const f = () => database.insert(t).values(v)\n",
      ],
      [
        'src/handle/i.ts',
        'export const f = () => db.transaction((t) => t.insert(order).values(v))\n',
      ],
      [
        'src/handle/j.ts',
        'export const f = (o) => inTransaction(o.context, async (t) => t.delete(order))\n',
      ],
      [
        'src/handle/k.ts',
        'export function f(o) {\n  const client = o.context.tx ?? db\n  return client.delete(order)\n}\n',
      ],
      [
        'src/handle/l.ts',
        "import type { DbOrTx } from '../db'\nexport const f = ({ client = db }: { client?: DbOrTx }) => client.$count(order)\n",
      ],
      [
        'src/handle/m.ts',
        'export const f = (client: typeof db) => client.update(order).set(v)\n',
      ],
      [
        'src/handle/n.ts',
        "import type { NodePgDatabase } from 'drizzle-orm/node-postgres'\nexport const f = (client: NodePgDatabase | undefined) => client?.selectDistinct().from(t)\n",
      ],
      [
        'src/handle/o.ts',
        'type Handle = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]\nexport const f = (client: Handle) => client.select().from(t)\n',
      ],
    ],
  },
  'list-limit': {
    pass: [
      [
        'src/list/a-repo.ts',
        'export const listOrders = ({ query }) => db.select().from(t).limit(query.limit)\n',
      ],
      [
        'src/list/b-repo.ts',
        'export function searchOrders({ query }) {\n  return db.query.order.findMany({ where: w, limit: query.limit })\n}\n',
      ],
      [
        'src/list/c-repo.ts',
        'export const listOrders = () => db.execute(sql`select * from t limit 50`)\n',
      ],
      // The helper that both lists use holds the limit.
      [
        'src/list/d-repo.ts',
        'export const listOrders = () => page(db.select().from(t))\nfunction page(q) {\n  return q.limit(50)\n}\n',
      ],
      [
        'src/list/e-repo.ts',
        'export const findByEmail = () => db.select().from(t)\n',
      ],
      [
        'src/list/f-repo.ts',
        'export const listenForOrders = () => db.select().from(t)\n',
      ],
      ['src/list/g-repo.ts', 'export const listKinds = () => [...KINDS]\n'],
      [
        'src/list/h.ts',
        'export const listOrders = () => db.select().from(t)\n',
      ],
    ],
    fail: [
      [
        'src/list/i-repo.ts',
        'export const listOrders = () => db.select().from(t)\n',
      ],
      [
        'src/list/j-repo.ts',
        'export async function searchOrders({ query: { limit } }) {\n  return conn(c).query.order.findMany()\n}\n',
      ],
      [
        'src/list/k-repo.ts',
        'export const pageOrders = () => read()\nfunction read() {\n  return db.select().from(t)\n}\n',
      ],
    ],
  },
  'list-offset': {
    pass: [
      [
        'src/offset/a-repo.ts',
        'export const f = () => db.select().from(t).limit(5)\n',
      ],
      [
        'src/offset/b.ts',
        'export const s = z.iso.datetime({ offset: true })\n',
      ],
      ['src/offset/c.ts', 'export const s = shape().offset(10)\n'],
    ],
    fail: [
      [
        'src/offset/d-repo.ts',
        'export const f = (q) => q.limit(5).offset(10)\n',
      ],
      [
        'src/offset/e-repo.ts',
        'export const f = (o) => db.query.order.findMany({ limit: 5, offset: o.at })\n',
      ],
      [
        'src/offset/f.ts',
        'export const f = (n) => db.select().from(t).limit(5).offset(n)\n',
      ],
      [
        'src/offset/g-repo.ts',
        'export const f = (n) => db.execute(sql`select * from t limit 5 offset ${n}`)\n',
      ],
    ],
  },
  'positional-parameters': {
    pass: [
      ['src/args/a.ts', 'export const f = (a: string, b: string) => g(a, b)\n'],
      ['src/args/b.ts', 'export function f({ a, b, c }: Input) {}\n'],
      ['src/args/c.ts', 'export const f = (on: boolean) => g(on)\n'],
      [
        'src/args/d.ts',
        'export const useOrder = (a: string, b: string, c: string) => g(a)\n',
      ],
      [
        'src/args/a2.ts',
        'export function f(a: string, b: string, { on = false }: Extra = {}) {}\n',
      ],
      [
        'src/args/a3.ts',
        'export const f = (a: string, b: string, options?: Extra) => a\n',
      ],
      // The type names the parameters, and the framework calls the function.
      ['src/args/e.ts', 'export const retry: RetryDelay = (a, b, c) => a\n'],
      [
        'src/args/f.ts',
        'const f = (a, b, c) => a\nexport const g = f(1, 2, 3)\n',
      ],
      [
        'src/args/g.ts',
        'export function f(this: Order, a: string, b: string) {}\n',
      ],
      ['src/args/h.test.ts', 'export const f = (a, b, c) => a\n'],
    ],
    fail: [
      [
        'src/args/i.ts',
        'export const f = (a: string, b: string, c: string) => a\n',
      ],
      ['src/args/j.ts', 'export async function f(a: string, on: boolean) {}\n'],
      ['src/args/k.ts', 'export function f(a: string, on = false) {}\n'],
      [
        'src/args/l.ts',
        'export function f(a: string, on?: boolean | null) {}\n',
      ],
    ],
  },
  'server-fn-file': {
    pass: [
      [
        'src/edge/a-fns.ts',
        "import { createServerFn } from '@tanstack/react-start'\nexport const f = createServerFn()\n",
      ],
      [
        'src/edge/b.ts',
        "// createServerFn is for the transport edge.\nimport { createMiddleware } from '@tanstack/react-start'\nexport const m = createMiddleware()\n",
      ],
      [
        'src/edge/c.test.ts',
        "import { createServerFn } from '@tanstack/react-start'\n",
      ],
    ],
    fail: [
      [
        'src/edge/d-queries.ts',
        "import { createServerFn } from '@tanstack/react-start'\nexport const f = createServerFn()\n",
      ],
      [
        'src/edge/e.ts',
        "import { createServerFn as fn } from '@tanstack/react-start'\nexport const f = fn()\n",
      ],
      [
        'src/edge/f.ts',
        "import * as start from '@tanstack/react-start'\nexport const f = start.createServerFn()\n",
      ],
    ],
  },
  'pool-outside-db': {
    pass: [
      [
        'src/db/pool.ts',
        "import { Pool } from 'pg'\nexport const p = new Pool({ max: 5 })\n",
      ],
      [
        'src/test/pool.ts',
        "import { Pool } from 'pg'\nexport const p = new Pool({ max: 5 })\n",
      ],
      [
        'src/pool/a.ts',
        "import { Pool } from 'undici'\nexport const p = new Pool(url)\n",
      ],
      [
        'src/pool/b.ts',
        "import type { Pool } from 'pg'\nexport const f = (p: Pool) => p.end()\n",
      ],
    ],
    fail: [
      [
        'src/pool/c.ts',
        "import { Pool } from 'pg'\nexport const f = () => new Pool({ max: 5 })\n",
      ],
      [
        'src/pool/d.ts',
        "import pg from 'pg'\nexport const f = () => new pg.Client(url)\n",
      ],
      [
        'src/pool/e.ts',
        "import { Pool as P } from 'pg'\nexport const f = () => new P(url)\n",
      ],
    ],
  },
  'repo-delete-throws': {
    pass: [
      [
        'src/gone/a-repo.ts',
        "export function updateOrder() { throw new AppError('CONFLICT') }\n",
      ],
      [
        'src/gone/b-repo.ts',
        'export const deleteOrder = (o) => db.delete(t)\n',
      ],
      [
        'src/gone/c.ts',
        "export function deleteOrder() { throw new AppError('FORBIDDEN') }\n",
      ],
    ],
    fail: [
      [
        'src/gone/d-repo.ts',
        "export async function deleteOrder(o) {\n  if (!o) throw new AppError('NOT_FOUND')\n}\n",
      ],
      [
        'src/gone/e-repo.ts',
        "export const removeLine = async () => {\n  throw new AppError('CONFLICT')\n}\n",
      ],
    ],
  },
  'repo-error-code': {
    pass: [
      [
        'src/code/a-repo.ts',
        "export const f = (o) => { throw new AppError(o ? 'CONFLICT' : 'NOT_FOUND', 'taken') }\n",
      ],
      [
        'src/code/b-repo.ts',
        "export const f = () => { throw new Error('the insert returned no row') }\n",
      ],
      [
        'src/code/c.ts',
        "export const f = () => { throw new AppError('FORBIDDEN') }\n",
      ],
    ],
    fail: [
      [
        'src/code/d-repo.ts',
        "export const f = () => { throw new AppError('FORBIDDEN') }\n",
      ],
      [
        'src/code/e-repo.ts',
        "export const f = (o) => { throw new AppError(o ? 'CONFLICT' : 'VALIDATION', 'x') }\n",
      ],
    ],
  },
  'sql-raw': {
    pass: [
      ['src/raw/a.ts', "export const f = () => sql.raw('now()')\n"],
      [
        'src/raw/b.ts',
        "export const f = (up) => sql.raw(up ? 'asc' : 'desc')\n",
      ],
      [
        'src/raw/c.ts',
        "const ORDER = { up: 'asc', down: 'desc' } as const\nexport const f = (o) => sql.raw(ORDER[o.direction])\n",
      ],
      [
        'src/raw/d.ts',
        "const ZONE = 'UTC'\nexport const f = () => sql.raw(`at time zone '${ZONE}'`)\n",
      ],
      [
        'src/raw/d2.ts',
        "import { IS_OPEN, TRIES } from './raw-constants'\nexport const f = () => sql.raw(`${IS_OPEN} and tries < ${String(TRIES)}`)\n",
      ],
      ['src/raw/e.ts', 'export const f = String.raw`a`\n'],
    ],
    fail: [
      [
        'src/raw/i.ts',
        "import { order } from './order-constants'\nexport const f = () => sql.raw(order)\n",
      ],
      ['src/raw/f.ts', 'export const f = (o) => sql.raw(o.direction)\n'],
      [
        'src/raw/g.ts',
        'export const f = (name) => sql.raw(`set role ${name}`)\n',
      ],
      [
        'src/raw/h.ts',
        "let order = 'asc'\nexport const f = () => sql.raw(order)\n",
      ],
    ],
  },
  'source-file': {
    pass: [
      ['src/file/a.ts', 'export const a = 1\n'],
      ['src/routeTree.gen.ts', 'export const a = 1\n'],
      ['src/file/types.d.mts', 'export declare const a: number\n'],
      ['src/test/fixtures/bin.mjs', 'export const a = 1\n'],
      ['src/build-order/a.ts', 'export const a = 1\n'],
      ['scripts/file.mjs', 'export const a = 1\n'],
    ],
    fail: [
      ['src/file/b.mjs', 'export const a = 1\n'],
      ['src/file/c.js', 'export const a = 1\n'],
      ['src/file/d.jsx', 'export const A = () => <p />\n'],
      ['src/file/e.cjs', 'module.exports = 1\n'],
      ['src/file/f.mts', 'export const a: number = 1\n'],
      ['src/file/g.cts', 'export const a: number = 1\n'],
      ['src/file/h.gen.ts', 'export const a = 1\n'],
      ['src/build/a.ts', 'export const a = 1\n'],
      ['src/file/dist/a.tsx', 'export const A = () => <p />\n'],
      ['src/coverage/a.ts', 'export const a = 1\n'],
      ['src/file/snap/a.ts', 'export const a = 1\n'],
    ],
  },
  'ui-app-code': {
    pass: [
      [
        'src/components/ui/a.tsx',
        "import { cn } from '#/lib/utils'\nimport { Button } from './button'\nimport { useIsMobile } from '@/hooks/use-mobile'\n",
      ],
      ['src/components/order.tsx', "import { a } from '#/order/order'\n"],
    ],
    fail: [
      ['src/components/ui/b.tsx', "import { a } from '#/order/order-fns'\n"],
      [
        'src/components/ui/c.tsx',
        "import { useQuery } from '@tanstack/react-query'\n",
      ],
      ['src/components/ui/d.tsx', "import { a } from '../../order/order'\n"],
    ],
  },
  'step-database-import': {
    pass: [
      [
        'features/steps/db-a.ts',
        "import type { Order } from '../../src/db/schema'\n",
      ],
      [
        'features/steps/db-b.ts',
        "import { seedOrder } from './support/seed-order'\n",
      ],
      ['playwright/db-c.ts', "import { Pool } from 'pg'\n"],
      [
        'features/steps/db-c2.ts',
        "import { orderCopy } from '#/order/order-copy'\n",
      ],
    ],
    fail: [
      ['features/steps/db-d.ts', "import { eq } from 'drizzle-orm'\n"],
      [
        'features/steps/db-e.ts',
        "import { order } from '../../src/db/schema'\n",
      ],
      ['features/steps/db-f.ts', "import { db } from '#/db'\n"],
      ['features/support/db-g.ts', "import { Pool } from 'pg'\n"],
      [
        'features/steps/db-h.ts',
        "import { findOrder } from '#/order/order-repo'\n",
      ],
      [
        'features/steps/db-i.ts',
        "export const f = async () => (await import('#/db')).db\n",
      ],
    ],
  },
  'test-sleep': {
    pass: [
      ['src/sleep/a.test.ts', 'await new Promise((r) => setTimeout(r, 0))\n'],
      ['src/sleep/b.test.ts', 'await sleep(300, { clock })\n'],
      ['src/sleep/c.test.ts', 'await vi.waitFor(() => expect(sent).toBe(1))\n'],
      [
        'src/sleep/d.test.ts',
        "await Promise.race([work, new Promise((r) => setTimeout(() => r('still running'), 500))])\n",
      ],
      [
        'src/sleep/e.ts',
        'export const f = () => new Promise((r) => setTimeout(r, 50))\n',
      ],
      [
        'features/steps/no-sleep.ts',
        'await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))\n',
      ],
      // The code under test is given a slow transport.
      [
        'src/sleep/f.test.ts',
        'const send = () => new Promise((r) => setTimeout(() => { sent = true; r() }, 5))\n',
      ],
    ],
    fail: [
      ['src/sleep/g.test.ts', 'await new Promise((r) => setTimeout(r, 50))\n'],
      [
        'src/sleep/h.test.tsx',
        'await new Promise<void>((resolve) => { setTimeout(() => resolve(), WAIT + 100) })\n',
      ],
      [
        'src/sleep/i.test.ts',
        "import { delay } from './delay'\nawait delay(40)\n",
      ],
      [
        'src/sleep/__tests__/j.ts',
        "import { setTimeout } from 'node:timers/promises'\nawait setTimeout(40)\n",
      ],
      ['src/sleep/k.test.ts', 'await scheduler.wait(40)\n'],
      [
        'features/steps/sleep.ts',
        'await new Promise((r) => setTimeout(r, 250))\n',
      ],
    ],
  },
  'test-elapsed-time': {
    pass: [
      [
        'src/elapsed/a.test.ts',
        'expect(row.at).toBeGreaterThan(Date.now() - 1000)\n',
      ],
      ['src/elapsed/b.test.ts', 'expect(Date.now() - DAY).toBe(at)\n'],
      ['src/elapsed/c.test.ts', 'expect(end - start).toBe(2)\n'],
    ],
    fail: [
      [
        'src/elapsed/d.test.ts',
        'expect(Date.now() - started).toBeLessThan(1000)\n',
      ],
      [
        'src/elapsed/e.test.ts',
        'const took = performance.now() - started\nexpect(took).toBeLessThan(1000)\n',
      ],
      [
        'src/elapsed/f.test.ts',
        'expect(Math.round((Date.now() - started) / 1000)).toBe(2)\n',
      ],
    ],
  },
  // Who owns the data comes from the session. An administrator may pick another account,
  // and an id that the server checked first is as good as one from the session.
  'owner-from-request': {
    pass: [
      [
        'src/owner/a.ts',
        `import { insertOrder } from './order-repo'
export const place = ({ context, input }) =>
  insertOrder({ context: { owner: context.user.id, tx: context.tx }, query: { input } })
`,
      ],
      // An administrator: the permission is asked first.
      [
        'src/owner/b.ts',
        `import { listOrders } from './order-repo'
export function listFor({ context, input }) {
  if (!can(context.org.role, 'read-all')) throw new AppError('FORBIDDEN')
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/c.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  await requirePermission(context, 'read-all')
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/d.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ input }) {
  const admin = await requireAdmin()
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } }, query: { by: admin.id } })
}
`,
      ],
      [
        'src/owner/e.ts',
        `import { listOrders } from './order-repo'
export function listFor({ context, input }) {
  const mayPick = can(context.org.role, 'read-all')
  const ownerId = mayPick ? input.accountId : context.user.id
  return listOrders({ context: { scope: { kind: 'owner', ownerId } } })
}
`,
      ],
      [
        'src/owner/bd.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  await authorize({ context, input })
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/be.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  const [admin] = await findAdmins({ context })
  if (!admin) throw new AppError('FORBIDDEN')
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/bf.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  await admit(context)
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/bg.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function listFor({ context, input }) {
  if (!can(context.org.role, 'read-all')) throw new AppError('FORBIDDEN')
  return listOrders({ context: { scope: { ...input.scope } } })
}
`,
      ],
      [
        'src/owner/bh.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function listFor({ context, input }) {
  let ownerId = context.user.id
  if (context.org.role === 'admin') ownerId = input.accountId
  return listOrders({ context: { scope: { kind: 'owner', ownerId } } })
}
`,
      ],
      [
        'src/owner/bi.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function listFor({ input }) {
  const session = await getSession()
  if (session.user.role !== 'admin') throw new AppError('FORBIDDEN')
  return inTransaction((tx) => listOrders({ context: { tx, scope: { ownerId: input.accountId } } }))
}
`,
      ],
      [
        'src/owner/bj.ts',
        `import { insertOrder, listOrders } from './order-repo'
export const listFor = ({ context, input }) =>
  inTransaction(context, async (tx) => {
    await assertMember(context.user.id, input.organizationId)
    return listOrders({ context: { tx, scope: { organizationId: input.organizationId } } })
  })
`,
      ],
      [
        'src/owner/bk.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function list({ context, input }) {
  const organizationId = input.organizationId ?? context.org.id
  await assertMember(context.user.id, organizationId)
  return listOrders({ context: { scope: { organizationId } } })
}
`,
      ],
      [
        'src/owner/bl.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function list({ context, input }) {
  let organizationId = input.organizationId
  await assertMember(context.user.id, organizationId)
  return listOrders({ context: { scope: { organizationId } } })
}
`,
      ],
      [
        'src/owner/bm.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function listFor({ context, input }) {
  const isAdmin = context.org.role === 'admin'
  const scope = { kind: 'owner', ownerId: input.accountId }
  const rows = isAdmin ? await listOrders({ context: { scope } }) : []
  return rows
}
`,
      ],
      [
        'src/owner/bn-fns.ts',
        `export const listFn = createServerFn()
  .validator(z.string())
  .handler(async ({ data: organizationId, context }) => {
    const [member] = await findMembership({ context, query: { organizationId } })
    if (!member) throw new AppError('FORBIDDEN')
    return list({ context: { ...context, org: { id: organizationId } }, input: {} })
  })
`,
      ],
      [
        'src/owner/bo.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function listFor({ input }) {
  const user = await requireUser({ role: 'admin' })
  return listOrders({ context: { scope: { ownerId: input.accountId } }, query: { by: user.id } })
}
`,
      ],
      // An administrator: the account is a criterion, and the scope says who may ask.
      [
        'src/owner/f.ts',
        `import { listOrders, reassignOrder } from './order-repo'
export const listFor = ({ context, input }) =>
  listOrders({ context: { scope: scopeFor(context) }, query: { ownerId: input.accountId } })
export const reassign = ({ context, input }) =>
  reassignOrder({ context: { scope: { kind: 'all' } }, query: { id: input.id, ownerId: input.ownerId } })
`,
      ],
      [
        'src/owner/ba.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  context.can('read-all') || deny()
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
}
`,
      ],
      [
        'src/owner/bb.ts',
        `import { listOrders } from './order-repo'
export function listFor({ context, input }) {
  switch (context.org.role) {
    case 'admin':
      return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
    default:
      return listOrders({ context: { scope: { kind: 'owner', ownerId: context.user.id } } })
  }
}
`,
      ],
      [
        'src/owner/bc.ts',
        `import { listOrders } from './order-repo'
export async function listFor({ context, input }) {
  const { user } = context
  const isAdmin = user.role === 'admin'
  if (isAdmin && input.accountId) {
    return listOrders({ context: { scope: { kind: 'owner', ownerId: input.accountId } } })
  }
  return listOrders({ context: { scope: { kind: 'owner', ownerId: user.id } } })
}
`,
      ],
      // The server checks the id before it uses it.
      [
        'src/owner/g.ts',
        `import { listOrders } from './order-repo'
export async function list({ context, input }) {
  await assertMember({ userId: context.user.id, organizationId: input.organizationId })
  return listOrders({ context: { scope: { organizationId: input.organizationId } } })
}
`,
      ],
      [
        'src/owner/h.ts',
        `import { listOrders } from './order-repo'
import { findMembership } from './member-repo'
export async function list({ context, input }) {
  const { organizationId } = input
  const [member] = await findMembership({ context, query: { organizationId: input.organizationId } })
  if (!member) throw new AppError('FORBIDDEN')
  return listOrders({ context: { scope: { organizationId } } })
}
`,
      ],
      [
        'src/owner/i.ts',
        `import { listOrders } from './order-repo'
export function list({ context, input }) {
  if (input.ownerId !== context.user.id) throw new AppError('FORBIDDEN')
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.ownerId } } })
}
`,
      ],
      [
        'src/owner/i-fns.ts',
        `export const pickFn = createServerFn({ method: 'POST' })
  .handler(async ({ data, context }) => {
    if (!context.memberships.includes(data.organizationId)) throw new AppError('FORBIDDEN')
    return pick({ context: { ...context, org: { id: data.organizationId } }, input: data })
  })
`,
      ],
      // No owner at all: what a request holds goes to a log, or is no id.
      [
        'src/owner/j.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  logError({ message: 'late', context: { orderId: input.id } })
  return insertOrder({ context: { tx: context.tx }, query: { input } })
}
`,
      ],
      [
        'src/owner/j-middleware.ts',
        'export const m = createMiddleware().server(({ data, next }) => next({ context: { locale: data.locale } }))\n',
      ],
      [
        'src/owner/ja-fns.ts',
        `export const trackFn = createServerFn({ method: 'POST' })
  .handler(({ data, context }) => track({ context: { ...context, page: { ...data } }, input: data }))
`,
      ],
      [
        'src/owner/jb-middleware.ts',
        `export const m = createMiddleware().server(({ data, next }) =>
  next({ context: { requestId: data.requestId, pageId: data.pageId } }))
`,
      ],
      // Not a request: what the server gave to its own job.
      [
        'src/owner/k.ts',
        `import { listOrders } from './order-repo'
export const work = queue.work('digest', ({ data }) =>
  listOrders({ context: { scope: { kind: 'owner', ownerId: data.accountId } } }))
`,
      ],
      [
        'src/owner/l.test.ts',
        `import { insertOrder } from './order-repo'
export const seed = ({ input }) => insertOrder({ context: { owner: input.ownerId } })
`,
      ],
      // A right whose name ends as a sign-in does.
      [
        'src/owner/la.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  await requireAdminUser(context)
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/lb.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  if (!canImpersonateUser(context)) throw new AppError('FORBIDDEN')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      // A name of TypeScript's own has no module.
      [
        'src/owner/lc.ts',
        `import Orders = Shop.Orders
export const place = ({ context, input }) => Orders.place({ context, input })
`,
      ],
      // What the server gives to its own callback leaves the function when it throws.
      [
        'src/owner/ld.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  context.memberships.forEach((m) => {
    if (m.role !== 'admin') throw new AppError('FORBIDDEN')
  })
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      // Only an administrator keeps the account from the input.
      [
        'src/owner/le.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  let ownerId = input.ownerId
  if (context.org.role !== 'admin') ownerId = context.user.id
  return insertOrder({ context: { owner: ownerId } })
}
`,
      ],
      // The role chooses, before the call.
      [
        'src/owner/lf.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  const ownerId = context.org.role === 'admin' ? input.ownerId : context.user.id
  return insertOrder({ context: { owner: ownerId } })
}
`,
      ],
      // Other ways to refuse everybody but an administrator.
      [
        'src/owner/lg.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  invariant(context.org.role === 'admin', 'FORBIDDEN')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/lh.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  assert.equal(context.org.role, 'admin')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/li.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  await assertEnvironmentAccess({ context, accountId: input.ownerId })
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/lj.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  if (context.org.role === 'admin') {
    context.audit.add('picked')
  } else {
    throw new AppError('FORBIDDEN')
  }
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/lk.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  switch (context.org.role) {
    case 'admin':
      break
    default:
      throw new AppError('FORBIDDEN')
  }
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/ll.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  if (context.org.role !== 'admin') forbidden()
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
    ],
    fail: [
      [
        'src/owner/m.ts',
        `import { insertOrder } from './order-repo'
export const place = ({ context, input }) =>
  insertOrder({ context: { owner: input.ownerId, tx: context.tx }, query: { input } })
`,
      ],
      [
        'src/owner/n.ts',
        `import { listOrders } from '#/order/order-repo'
export async function list({ context, input }: { context: Ctx; input: ListPayload }) {
  const { ownerId } = input
  const scope = { kind: 'owner', ownerId } as const
  return listOrders({ context: { ...context, scope } })
}
`,
      ],
      [
        'src/owner/o.ts',
        `import * as orders from './order-repo'
export const place = (opts) =>
  orders.insertOrder({ context: { owner: opts.input.ownerId ?? opts.context.user.id } })
`,
      ],
      // Whether the request names an owner is no check of who asks.
      [
        'src/owner/p.ts',
        `import { listOrders } from './order-repo'
export const list = ({ context, input }) =>
  listOrders({ context: { scope: input.ownerId ? { kind: 'owner', ownerId: input.ownerId } : { kind: 'all' } } })
`,
      ],
      // Neither is a check of the rest of the request.
      [
        'src/owner/q.ts',
        `import { findByNumber, insertOrder } from './order-repo'
export async function place({ context, input }) {
  const draft = normalize(input)
  if (draft.lines.length === 0 || draft.lines.some((line) => line.count > MAX)) throw new AppError('VALIDATION')
  const existing = await findByNumber({ context, query: { number: draft.number } })
  if (existing.length > 0) throw new AppError('CONFLICT')
  await assertNoDuplicate(context.org.id, draft)
  return inTransaction(context, (tx) =>
    insertOrder({ context: { tx, owner: input.ownerId }, query: { input: draft } }))
}
`,
      ],
      // Neither is a sign-in, or what the function loads for its own use.
      [
        'src/owner/qa.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  const { user } = context
  if (!user || context.session === null) throw new AppError('UNAUTHORIZED')
  const settings = await loadSettings(context)
  return insertOrder({ context: { owner: input.ownerId }, query: { input, settings } })
}
`,
      ],
      [
        'src/owner/qb.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  notify({ message: 'placed', context: { ownerId: input.ownerId } })
  return insertOrder({ context: { owner: input.ownerId }, query: { input } })
}
`,
      ],
      [
        'src/owner/qc.ts',
        `import { insertOrder, listOrders } from './order-repo'
export const list = ({ context, input }) =>
  inTransaction(context, (tx) => {
    const { ownerId } = input
    const scope = { kind: 'owner', ownerId }
    return listOrders({ context: { tx, scope } })
  })
`,
      ],
      [
        'src/owner/qd.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function place({ context, input }) {
  if (input.dueAt < context.clock.now() || input.at > Date.now()) throw new AppError('VALIDATION')
  if (context.signal?.aborted) return []
  return insertOrder({ context: { owner: input.ownerId }, query: { input } })
}
`,
      ],
      [
        'src/owner/qe.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function place({ context, input }) {
  if (!context.user?.id || context.userId == null) throw new AppError('UNAUTHORIZED')
  return insertOrder({ context: { owner: input.ownerId }, query: { input } })
}
`,
      ],
      [
        'src/owner/qf.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function list({ input }) {
  const page = pageOf(input)
  return listOrders({ context: { scope: input }, query: { page } })
}
`,
      ],
      [
        'src/owner/qg-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .handler(({ data, context }) => place({ context: { ...context, user: { id: data } }, input: {} }))
`,
      ],
      [
        'src/owner/qh-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .handler(({ data, context }) => {
    const all = { ...context, ...(data as Extra) }
    return place({ context: all, input: data })
  })
`,
      ],
      [
        'src/owner/qi.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function place({ context, input }) {
  await touchLastSeen(context)
  await checkRateLimit(context)
  logInfo({ message: 'placing', ownerId: input.ownerId })
  return insertOrder({ context: { owner: input.ownerId }, query: { input } })
}
`,
      ],
      [
        'src/owner/qj.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function list({ context, input }) {
  let ownerId = context.user.id
  if (input.ownerId) ownerId = input.ownerId
  return listOrders({ context: { scope: { kind: 'owner', ownerId } } })
}
`,
      ],
      [
        'src/owner/qk.ts',
        `import { insertOrder, listOrders } from './order-repo'
export const list = ({ input }) => listOrders({ context: { scope: { ownerIds: [input.ownerId] } } })
`,
      ],
      [
        'src/owner/ql.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function list({ input }) {
  const user = await requireUser()
  return listOrders({ context: { scope: { kind: 'owner', ownerId: input.ownerId } }, query: { by: user.id } })
}
`,
      ],
      [
        'src/owner/qm.ts',
        `import { insertOrder, listOrders } from './order-repo'
export async function place({ context, input }) {
  assert(context.user)
  if (!(await getSession())) throw new AppError('UNAUTHORIZED')
  if (!(context.user && context.session)) throw new AppError('UNAUTHORIZED')
  await checkRateLimit(input.ownerId)
  await spendQuota(input.ownerId)
  return insertOrder({ context: { owner: input.ownerId }, query: { input } })
}
`,
      ],
      [
        'src/owner/qn.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function place({ context, input }) {
  const draft = normalizeOrder(input)
  const label = String(draft.ownerId)
  return insertOrder({ context: { ...context, owner: draft.ownerId }, query: { input: draft } })
}
`,
      ],
      [
        'src/owner/qo.ts',
        `import { insertOrder, listOrders } from './order-repo'
export function place({ input }) {
  const args = { context: { owner: input.ownerId }, query: { input } }
  return insertOrder(args)
}
`,
      ],
      [
        'src/owner/qp.ts',
        `import { insertOrder, listOrders } from './order-repo'
export const place = ({ input }) =>
  insertOrder({ context: { owner: input.ownerId }, query: { input } } satisfies InsertArgs)
`,
      ],
      [
        'src/owner/qq-fns.ts',
        `const handlePlace = ({ data, context }) =>
  place({ context: { ...context, user: { id: data.userId } }, input: data })
export const placeFn = createServerFn({ method: 'POST' }).handler(handlePlace)
`,
      ],
      [
        'src/owner/qr-middleware.ts',
        `export const m = createMiddleware().server(({ data, next }) => next({ context: { organizationId: data.organization } }))
`,
      ],
      [
        'src/owner/r-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .middleware([requirePermission({ order: ['create'] })])
  .handler(({ data, context }) =>
    place({ context: { ...context, user: { id: data.userId } }, input: data }))
`,
      ],
      [
        'src/owner/s-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .handler(({ data, context }) => place({ context: { ...context, ...data }, input: data }))
`,
      ],
      [
        'src/owner/t-middleware.ts',
        'export const m = createMiddleware().server(({ data, next }) => next({ context: { organizationId: data.organizationId } }))\n',
      ],
      // An assertion without a value tells nothing.
      [
        'src/owner/ta.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  assert()
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/tb-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' }).handler(({ data, context }) =>
  place({ context: { ...context, user: { ...context.user, ...data } }, input: data }))
`,
      ],
      [
        'src/owner/tc-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' }).handler(({ data, context }) => {
  const user = { id: data.id }
  return place({ context: { ...context, user }, input: data })
})
`,
      ],
      [
        'src/owner/td-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .handler(({ data }) => place({ context: data, input: data }))
`,
      ],
      [
        'src/owner/te-fns.ts',
        `export const placeFn = createServerFn({ method: 'POST' })
  .handler(({ data, context }) => place({ context: { ...context, role: data.role }, input: data }))
`,
      ],
      [
        'src/owner/tf.ts',
        `import { insertOrder } from './order-repo'
export const place = ({ input }) => insertOrder({ context: { owner: input.ownerId.trim() } })
`,
      ],
      // Signed in, under another name.
      [
        'src/owner/tg.ts',
        `import { insertOrder } from './order-repo'
export async function place({ input }) {
  const viewer = await getCurrentUser()
  if (!viewer) throw new AppError('UNAUTHORIZED')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      // The form of an id gives no right to it, and neither does a size.
      [
        'src/owner/th.ts',
        `import { insertOrder } from './order-repo'
export function place({ input }) {
  if (!isUuid(input.ownerId)) throw new AppError('VALIDATION')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/ti.ts',
        `import { insertOrder } from './order-repo'
export function place({ input }) {
  if (input.lines.length > maxLines()) throw new AppError('VALIDATION')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      // This `return` leaves the callback only.
      [
        'src/owner/tj.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  const lines = input.lines.filter((line) => {
    if (line.price > context.org.maxPrice) return false
    return true
  })
  return insertOrder({ context: { owner: input.ownerId }, query: { lines } })
}
`,
      ],
      // Another variable gets the value of the session.
      [
        'src/owner/tk.ts',
        `import { insertOrder } from './order-repo'
export function place({ context, input }) {
  let ownerId = input.ownerId
  let by
  if (context.org.role !== 'admin') by = context.user.id
  return insertOrder({ context: { owner: ownerId }, query: { by } })
}
`,
      ],
      // An assertion about something else, and a condition that refuses nobody.
      [
        'src/owner/tl.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  invariant(input.lines.length > 0, 'VALIDATION')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/tm.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  if (context.org.role !== 'admin') logger.info('a member')
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
      [
        'src/owner/tn.ts',
        `import { insertOrder } from './order-repo'
export async function place({ context, input }) {
  switch (input.kind) {
    case 'gift':
      break
    default:
      throw new AppError('VALIDATION')
  }
  return insertOrder({ context: { owner: input.ownerId } })
}
`,
      ],
    ],
  },
  'optional-scope': {
    pass: [
      [
        'src/scope/a-repo.ts',
        `import { and, eq, sql } from 'drizzle-orm'
type Scope = { organizationId: string } & ({ kind: 'owner'; ownerId: string } | { kind: 'all' })
type ScopedContext = { scope: Scope; tx?: Transaction }
export const list = ({ context }: { context: ScopedContext }) =>
  conn(context).select().from(order).where(and(scopeClause(context.scope), eq(order.org, context.scope.organizationId)))
function scopeClause(scope: Scope) {
  return scope.kind === 'all' ? undefined : eq(order.ownerId, scope.ownerId)
}
`,
      ],
      // An administrator's filter: the caller may leave it out, and the scope still holds.
      [
        'src/scope/b-repo.ts',
        `export const list = ({ context, query }: { context: { scope: Scope }; query: { ownerId?: string } }) =>
  conn(context).select().from(order).where(and(
    scopeClause(context.scope), query.ownerId ? eq(order.ownerId, query.ownerId) : undefined))
`,
      ],
      // No owner at all: only the transaction, or what limits no rows, is optional.
      [
        'src/scope/c-repo.ts',
        `export const find = ({ context, query }: { context?: { tx?: Transaction }; query: { id: string } }) =>
  conn(context).select().from(page).where(and(eq(page.id, query.id), exists(conn(context).select().from(other))))
`,
      ],
      [
        'src/scope/d-repo.ts',
        `import { eq, lt } from 'drizzle-orm'
export async function purge({ context, query }: { context: { tx?: Transaction; signal?: AbortSignal; requestId?: string; now?: Date }; query: Q }) {
  context.signal?.throwIfAborted()
  trace(context.requestId)
  await conn(context).delete(page).where(lt(page.expiresAt, context.now ?? query.now))
}
`,
      ],
      // A visitor without an account sees the same rows, and no likes.
      [
        'src/scope/da-repo.ts',
        `export const list = ({ context }: { context: { viewerId?: string; tx?: Transaction } }) =>
  conn(context)
    .select({ id: post.id, isLiked: exists(db.select().from(like).where(eq(like.userId, context.viewerId))) })
    .from(post)
    .leftJoin(follow, and(eq(follow.authorId, post.authorId), eq(follow.userId, context.viewerId)))
`,
      ],
      [
        'src/scope/db-repo.ts',
        `type Scope = { kind: 'owner'; ownerId: string } | { kind: 'all'; ownerId?: never }
export const list = ({ context }: { context: { scope: Scope } }) =>
  db.select().from(order).where(context.scope.kind === 'all' ? undefined : eq(order.ownerId, context.scope.ownerId))
`,
      ],
      [
        'src/scope/dc-repo.ts',
        `export function list({ context }: { context: { viewerId?: string; tx?: Transaction } }) {
  const isLiked = exists(db.select().from(like).where(eq(like.userId, context.viewerId)))
  return conn(context).select({ id: post.id, isLiked }).from(post)
}
`,
      ],
      [
        'src/scope/dd-repo.ts',
        `type Loose = { scope?: Scope; tx?: Transaction }
interface Strict extends Loose { scope: Scope }
export const list = ({ context }: { context: Omit<Loose, 'scope'> & { scope: Scope } }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
export const count = ({ context }: { context: Loose & { scope: Scope } }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
export const remove = ({ context }: { context: Strict }) =>
  conn(context).delete(order).where(scopeClause(context.scope))
`,
      ],
      // The caller says it in words: this row has no owner.
      [
        'src/scope/e-repo.ts',
        `export const list = ({ context }: { context: { ownerId: string | null } }) =>
  db.select().from(draft).where(context.ownerId === null ? isNull(draft.ownerId) : eq(draft.ownerId, context.ownerId))
`,
      ],
      [
        'src/scope/f.ts',
        `export const list = ({ context }: { context: { ownerId?: string } }) => rows.filter(eq(row.ownerId, context.ownerId))
`,
      ],
    ],
    fail: [
      [
        'src/scope/g-repo.ts',
        `export const list = ({ context }: { context: { scope?: Scope; tx?: Transaction } }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
`,
      ],
      [
        'src/scope/h-repo.ts',
        `type OrderContext = { tx?: Transaction; ownerId?: string }
export function list({ context, query }: { context: OrderContext; query: Q }) {
  const clauses = [eq(order.status, query.status)]
  if (context.ownerId) clauses.push(eq(order.ownerId, context.ownerId))
  return conn(context).select().from(order).where(and(...clauses))
}
export const remove = ({ context }: { context: OrderContext }) =>
  conn(context).delete(order).where(eq(order.ownerId, context.ownerId))
`,
      ],
      [
        'src/scope/i-repo.ts',
        `type ScopedContext = { scope: Scope; tx?: Transaction }
export const list = ({ context }: { context?: ScopedContext }) =>
  conn(context).select().from(order).where(context?.scope && scopeClause(context.scope))
`,
      ],
      [
        'src/scope/ia-repo.ts',
        `export const list = (context?: { ownerId: string }) =>
  db.select().from(order).where(eq(order.ownerId, context?.ownerId))
`,
      ],
      [
        'src/scope/ib-repo.ts',
        `export const list = ({ context }: { context: { scope?: Scope } }) =>
  db.select().from(order).where(scopeClause(context.scope ?? { kind: 'all' }))
`,
      ],
      [
        'src/scope/ic-repo.ts',
        `export const list = ({ context }: { context: { scope?: Scope } }) =>
  db.select().from(order).innerJoin(member, and(eq(member.orgId, order.orgId), scopeClause(context.scope)))
`,
      ],
      [
        'src/scope/id-repo.ts',
        `export function list({ context }: { context: { scope?: Scope } }) {
  const owned = scopeClause(context.scope)
  return db.select().from(order).where(owned)
}
`,
      ],
      [
        'src/scope/ie-repo.ts',
        `export function list({ context }: { context: { scope?: Scope } }) {
  const clauses = []
  clauses.push(scopeClause(context.scope))
  return db.select().from(order).where(and(...clauses))
}
`,
      ],
      [
        'src/scope/if-repo.ts',
        `export const list = ({ context }: { context: Readonly<{ scope?: Scope; tx?: Transaction }> }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
`,
      ],
      [
        'src/scope/ig-repo.ts',
        `type Context = { ownerId?: string; tx?: Transaction }
export const list = ({ context }: { context: Pick<Context, 'ownerId'> }) =>
  db.query.order.findMany({ where: { AND: [{ ownerId: { eq: context.ownerId } }] } })
`,
      ],
      [
        'src/scope/ih-repo.ts',
        `export async function list({ context }: { context: { ownerId?: string } }) {
  const lines = await db.select().from(line).where(eq(line.ownerId, context.ownerId))
  return db.query.order.findMany({ with: linesOf(lines) })
}
`,
      ],
      [
        'src/scope/ii-repo.ts',
        `export function list({ context }: { context: { ownerId?: string } }) {
  const mine = db.$with('mine').as(db.select().from(order).where(eq(order.ownerId, context.ownerId)))
  return db.with(mine).select().from(mine)
}
`,
      ],
      [
        'src/scope/j-repo.ts',
        `interface Base { organizationId: string | undefined }
interface Scoped extends Base { tx?: Transaction }
export const list = ({ context: { organizationId, tx } }: { context: Scoped }) =>
  conn({ tx }).query.order.findMany({ where: { organizationId } })
`,
      ],
      [
        'src/scope/k-repo.ts',
        `type ScopedContext = { scope: { ownerId?: string }; tx?: Transaction }
export function list(opts: { context: ScopedContext }) {
  const { scope } = opts.context
  return conn(opts.context).select().from(order).where(eq(order.ownerId, scope.ownerId))
}
`,
      ],
      [
        'src/scope/l-repo.ts',
        `type ScopedContext = { scope: Scope; tx?: Transaction }
export const list = ({ context }: { context: Partial<ScopedContext> }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
`,
      ],
      [
        'src/scope/z-repo.ts',
        `type MaybeScope = Scope | undefined
export const list = ({ context }: { context: { scope: MaybeScope } }) =>
  conn(context).select().from(order).where(scopeClause(context.scope))
`,
      ],
    ],
  },
  'session-setting': {
    pass: [
      [
        'src/setting/a.ts',
        "export const f = (tx, id) => tx.execute(sql`select set_config('app.tenant_id', ${id}, true)`)\n",
      ],
      [
        'src/setting/b.ts',
        'export const f = (client, id) => client.query("select set_config(\'app.tenant_id\', $1, true)", [id])\n',
      ],
      [
        'src/setting/c.ts',
        "export const f = (tx) => tx.execute(sql`SET LOCAL statement_timeout = '5s'`)\n",
      ],
      [
        'src/setting/d.ts',
        'export const f = (tx) => tx.execute(sql`set transaction isolation level serializable`)\n',
      ],
      [
        'src/setting/e.ts',
        'export const f = (tx, name) => tx.execute(sql`update "order" set name = ${name}`)\n',
      ],
      // A part of an update, and not a statement.
      [
        'src/setting/f.ts',
        'export const f = (tx, name) => tx.execute(sql`update "order" ${sql`set name = ${name}`}`)\n',
      ],
      // The same for every request, or a connection that no request shares.
      [
        'src/db/setting-g.ts',
        "pool.on('connect', (client) => client.query(\"SET TIME ZONE 'UTC'\"))\n",
      ],
      [
        'src/db/setting-h.ts',
        "import { Client } from 'pg'\nconst client = new Client(options)\nawait client.query(\"SET lock_timeout = '5s'\")\n",
      ],
      [
        'src/db/setting-ha.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query('SET statement_timeout = 0; SET lock_timeout = 0')
  await migrate(drizzle(client), { migrationsFolder })
  await client.query('RESET statement_timeout; RESET lock_timeout')
  client.release()
}
`,
      ],
      [
        'src/db/setting-hb.ts',
        `pool.on('connect', setUp)
function setUp(client) {
  return client.query("SET TIME ZONE 'UTC'")
}
`,
      ],
      // Only the caller knows which one it is.
      [
        'src/setting/i.ts',
        'export const f = ({ tx, name, value, isLocal }) => tx.execute(sql`select set_config(${name}, ${value}, ${isLocal})`)\n',
      ],
      [
        'src/setting/j.test.ts',
        "await db.execute(sql`select set_config('app.tenant_id', ${id}, false)`)\n",
      ],
      [
        'src/setting/k.ts',
        'export const help = "set_config(\'app.tenant_id\', id, false) outlives the transaction"\n',
      ],
      [
        'src/db/setting-hc.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("select set_config('statement_timeout', '0', false)")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query('RESET statement_timeout')
  client.release()
}
`,
      ],
      [
        'src/db/setting-hd.ts',
        `pool.on('connect', (client) => {
  const values = ['UTC']
  return client.query("select set_config('timezone', $1, false)", values)
})
`,
      ],
      // Other ways to end a setting.
      [
        'src/db/setting-he.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("SET statement_timeout = 0")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query("SET statement_timeout TO DEFAULT")
  client.release()
}
`,
      ],
      [
        'src/db/setting-hf.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("SET SESSION AUTHORIZATION app")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query("RESET SESSION AUTHORIZATION")
  client.release()
}
`,
      ],
      [
        'src/db/setting-hg.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("SET ROLE app")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query("SET ROLE NONE")
  client.release()
}
`,
      ],
      [
        'src/db/setting-hh.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("SET ROLE app")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query("DISCARD ALL")
  client.release()
}
`,
      ],
    ],
    fail: [
      [
        'src/setting/l.ts',
        "export const f = (tx, id) => tx.execute(sql`select set_config('app.tenant_id', ${id}, false)`)\n",
      ],
      [
        'src/setting/m.ts',
        "export const f = (client, id) => client.query('select set_config($1, $2, FALSE)', ['app.tenant_id', id])\n",
      ],
      [
        'src/setting/n.ts',
        "export const f = (tx, id) => tx.select({ id: sql<string>`set_config('app.a(b', coalesce(${id}, ''), ${false})` }).from(one)\n",
      ],
      [
        'src/setting/o.ts',
        "export const f = (client, id) => client.query({ text: `SET app.tenant_id = '${id}'` })\n",
      ],
      [
        'src/setting/p.ts',
        "export const f = (id) => db.execute(sql.raw(`set session app.tenant_id = '${id}'`))\n",
      ],
      [
        'src/setting/q.ts',
        'export const f = (tx) => tx.execute(sql`\n  -- as the tenant\n  begin; SET ROLE tenant`)\n',
      ],
      [
        'src/setting/qa.ts',
        `export const f = (client, id) => client.query("SET app.tenant_id = '" + id + "'")
`,
      ],
      [
        'src/setting/qb.ts',
        `export async function f(tx) {
  const statement = sql\`SET ROLE tenant\`
  await tx.execute(statement)
}
`,
      ],
      [
        'src/setting/qc.ts',
        `export const f = (client, id) => client.query('select set_config($1, $2, $3)', ['app.tenant_id', id, false])
`,
      ],
      [
        'src/setting/qd.ts',
        `const TEXT = "select set_config('app.tenant_id', $1, false)"
export const f = (client, id) => client.query({ text: TEXT, values: [id] })
`,
      ],
      [
        'src/setting/qe.ts',
        `export async function f(client, id) {
  await client.query(\`SET app.tenant_id = '\${id}'\`)
  await client.query('RESET app.tenant_id')
}
`,
      ],
      [
        'src/db/setting-ra.ts',
        `pool.on('connect', (client) => client.query("select set_config('app.tenant_id', $1, false)", [current()]))
`,
      ],
      [
        'src/setting/qf.ts',
        `export async function f(client) {
  await client.query('SET ROLE tenant')
  await client.query('SET LOCAL lock_timeout = 0')
  await client.query('RESET lock_timeout')
}
`,
      ],
      [
        'src/setting/qh.ts',
        `export const start = (client) => client.query('SET ROLE tenant')
export const stop = (client) => client.query('RESET ROLE')
`,
      ],
      [
        'src/setting/qg.ts',
        `export const f = (client, name, id) => client.query(\`SET \${name} = '\${id}'\`)
`,
      ],
      // Per request, in the hook that runs once per connection.
      [
        'src/db/setting-r.ts',
        "pool.on('connect', (client) => client.query(`SET app.tenant_id = '${current()}'`))\n",
      ],
      // Each call to a pool can take another connection.
      [
        'src/db/setting-ri.ts',
        `export async function clean() {
  await pool.query('SET statement_timeout = 0')
  await pool.query('RESET statement_timeout')
}
`,
      ],
      [
        'src/db/setting-rb.ts',
        `export async function clean(one, other) {
  await one.query('SET statement_timeout = 0')
  await other.query('RESET statement_timeout')
}
`,
      ],
      [
        'src/db/setting-rc.ts',
        `export async function clean(client) {
  await client.query('RESET ROLE')
  await client.query('SET ROLE tenant')
}
`,
      ],
      [
        'src/db/setting-rd.ts',
        `pool.on('connect', (client) => {
  const values = [current()]
  return client.query("select set_config('app.tenant_id', $1, false)", values)
})
`,
      ],
      [
        'src/db/setting-re.ts',
        `export function enter(client, id) {
  const statement = { text: "select set_config('app.tenant_id', $1, false)", values: [id] }
  return client.query(statement)
}
`,
      ],
      [
        'src/db/setting-rf.ts',
        `export async function enter(client) {
  await client.query("select set_config('app.region', 'eu', false)")
  await client.query('RESET statement_timeout')
}
`,
      ],
      [
        'src/db/setting-rg.ts',
        `pool.on('connect', (client) =>
  client.query("select set_config('app.tenant_id', $1, false)", currentValues()))
`,
      ],
      [
        'src/db/setting-rh.ts',
        `export async function migrateAll() {
  const client = await pool.connect()
  await client.query("SET ROLE app")
  await migrate(drizzle(client), { migrationsFolder })
  await client.query("SET statement_timeout TO DEFAULT")
  client.release()
}
`,
      ],
    ],
  },
}
