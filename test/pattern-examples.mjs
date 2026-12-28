// For each pattern of checks/tanstack-lint/patterns.mjs, and for `query-in-loop`: the file
// that the code stands in, code that breaks the rule, and code that follows it.
export const patternExamples = {
  'random-source': {
    file: 'src/context/random.ts',
    fail: [
      'export const random = { int: (n) => (seed = (seed * 16807) % 2147483647) % n }',
    ],
    pass: [
      "import { randomInt } from 'node:crypto'\nexport const random = { int: (n) => randomInt(n) }",
      'export const bytes = (n) => crypto.getRandomValues(new Uint8Array(n))',
    ],
  },
  'global-middleware': {
    file: 'src/start.ts',
    fail: [
      'export const startInstance = createStart(() => ({ requestMiddleware: [csrf], functionMiddleware: [errorMiddleware] }))',
      // It catches what fails, and covers no request.
      "import { unhandled } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [csrf], functionMiddleware: [unhandled] }))",
      "import { csrf } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [csrf] }))",
    ],
    pass: [
      "import { unhandled } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [unhandled, csrf] }))",
      'export const startInstance = createStart(() => ({ requestMiddleware: [requestErrorMiddleware, csrf], functionMiddleware: [errorMiddleware] }))',
    ],
  },
  're-export': {
    file: 'src/order/order.ts',
    fail: [
      "export { listOrders } from './order-repo'",
      "export * from './order-repo'",
    ],
    pass: [
      "export type { Order } from './order-repo'",
      "export { cn } from 'cn'",
      'export const a = 1',
      "export { toast } from 'sonner'",
      "export { type Order } from './order-repo'",
    ],
  },
  'secret-marker': {
    file: 'src/mail/key.ts',
    fail: ['export const key = process.env.SMTP_PASSWORD'],
    pass: [
      "import { db } from '#/db'\nexport const key = process.env.SMTP_PASSWORD",
      'export const key = process.env.SITE_PUBLIC_KEY',
      "import '@tanstack/react-start/server-only'\nexport const key = process.env.SMTP_PASSWORD",
      'export const stage = process.env.APP_STAGE',
    ],
  },
  'session-insert': {
    file: 'src/test-support/sign-in.ts',
    fail: [
      'await db.insert(session).values({ token })',
      'await tx.insert(schema.session).values({ token })',
    ],
    pass: [
      'await auth.api.signInEmail({ body })',
      'await db.insert(sessionNote).values(a)',
    ],
  },
  'columns-false': {
    file: 'src/order/order-repo.ts',
    fail: ['db.query.user.findMany({ columns: { password: false } })'],
    pass: ['db.query.user.findMany({ columns: { id: true, name: true } })'],
  },
  'owner-in-input': {
    file: 'src/order/order-validators.ts',
    fail: [
      'const orderCreateSchema = z.object({ title: z.string(), organizationId: z.uuid() })',
      'const a = base.extend({ ownerId: z.string() })',
    ],
    pass: [
      'const orderCreateSchema = z.object({ title: z.string() })',
      'const row = { organizationId }',
    ],
  },
  'role-literal': {
    file: 'src/order/order-card.tsx',
    fail: [
      "const can = role === 'owner'",
      "if (member?.role !== 'admin') return null",
      "const can = ['owner', 'admin'].includes(role)",
    ],
    pass: [
      "const can = permits(role, { order: ['delete'] })",
      "const is = reader.kind === 'member'",
    ],
  },
  'access-control-home': {
    file: 'src/order/order.ts',
    fail: ["import { createAccessControl } from 'better-auth/plugins/access'"],
    pass: ["import { permits } from '#/authorization/permissions'"],
  },
  'transaction-result': {
    file: 'src/order/order.ts',
    fail: [
      "await inTransaction(context, async (tx) => { await write(tx); return { ok: false, code: 'CONFLICT' } })",
      "await db.transaction(async (tx) => { await write(tx); return err('CONFLICT') })",
    ],
    pass: [
      "await inTransaction(context, async (tx) => { await write(tx); throw new AppError('CONFLICT') })",
      'await inTransaction(context, async (tx) => { return { ok: true, value } })',
      "await inTransaction(context, async (tx) => { const [row] = await tx.select().from(order); if (!row) return { ok: false, code: 'GONE' }; await write(tx) })",
    ],
  },
  'version-in-where': {
    file: 'src/order/order-repo.ts',
    fail: [
      'tx.update(order).set({ title, version: sql`${order.version} + 1` }).where(eq(order.id, id))',
    ],
    pass: [
      'tx.update(order).set({ title, version: sql`${order.version} + 1` }).where(and(eq(order.id, id), eq(order.version, v)))',
      'tx.update(order).set({ title, version: sql`${order.version} + 1` }).where(isVersion(order, { id, expectedVersion }))',
    ],
  },
  'call-in-transaction': {
    file: 'src/order/order.ts',
    fail: [
      'await inTransaction(context, async (tx) => { await write(tx); await context.mail.send(m) })',
      'await inTransaction(opts.context, async (tx) => { await opts.context.mail.send(m) })',
      'await db.transaction(async (tx) => { await fetch(url) })',
      'await db.transaction(async (tx) => { await sendMail(m) })',
    ],
    pass: [
      'await inTransaction(context, async (tx) => { await write(tx) }); await context.mail.send(m)',
    ],
  },
  'state-in-update': {
    file: 'src/order/order-validators.ts',
    fail: [
      'const orderUpdateSchema = z.object({ title: z.string(), status: z.enum(S) })',
    ],
    pass: [
      'const orderUpdateSchema = z.object({ title: z.string() })',
      'const updateOrder = () => json({ status: 409 })',
    ],
  },
  'repo-connection': {
    file: 'src/order/order-repo.ts',
    fail: [
      "import { db } from '#/db'",
      "import { conn, db } from '../db/index.ts'",
    ],
    pass: [
      "import { conn, inTransaction } from '#/db'",
      "import type { db } from '#/db'",
    ],
  },
  'duplicate-code': {
    file: 'src/order/order-repo.ts',
    fail: [
      "if (error.cause.code === '23505') throw e",
      // It reads no cause, or no constraint.
      "function duplicateOf(error) { if (error.code === '23505') return error.constraint }",
      "function isDuplicate(error) { return error.cause.code === '23505' }",
    ],
    pass: [
      "if (duplicateOf(error) === 'order_no_uq') throw e",
      "function duplicateOf(error) { for (let cause = error; cause; cause = cause.cause) if (cause.code === '23505') return cause.constraint }",
    ],
  },
  'cursor-precision': {
    file: 'src/order/order.ts',
    fail: [
      'const nextCursor = encode(row.createdAt.toISOString())',
      'return { cursor: row.createdAt.toISOString() }',
    ],
    pass: [
      'return { cursor: row.createdAtText }',
      'const day = now.toISOString()',
    ],
  },
  'pool-limits': {
    file: 'src/db/index.ts',
    fail: [
      'new Pool({ idleTimeoutMillis: 10000 })',
      'new Pool({ idleTimeoutMillis: 3600000 })',
      'new Pool({ connectionTimeoutMillis: 60_000 })',
    ],
    pass: [
      'new Pool({ idleTimeoutMillis: 300_000, connectionTimeoutMillis: 5000 })',
      'new Pool({ idleTimeoutMillis: 5 * 60_000 })',
    ],
  },
  'pool-options-off': {
    file: 'src/db/index.ts',
    fail: [
      'new Pool({ allowExitOnIdle: true })',
      'new Pool({ maxLifetimeSeconds: 60 })',
    ],
    pass: ['new Pool({ max: 10, statement_timeout: 5000 })'],
  },
  'pool-keepalive': {
    file: 'src/db/index.ts',
    fail: [
      'new Pool({ connectionString, min: 1 })',
      'new Pool({ connectionString, keepAlive: true })',
    ],
    pass: [
      'new Pool({ connectionString, keepAlive: true, min: 1 })',
      'new Pool({ ...poolOptions, max: 10 })',
    ],
  },
  'catch-all-result': {
    file: 'src/order/order.ts',
    fail: ["try { a() } catch { return { ok: false, code: 'FAILED' } }"],
    pass: [
      "try { return JSON.parse(text) } catch { return { ok: false, code: 'NO_JSON' } }",
      "try { a() } catch (e) { if (isDuplicate(e)) return { ok: false, code: 'TAKEN' }; throw e }",
    ],
  },
  'repo-argument-names': {
    file: 'src/order/order-repo.ts',
    fail: [
      'export async function listOrders({ context, ownerId }) {}',
      'export async function listOrders(opts: { context?: C; ownerId: string }) {}',
    ],
    pass: [
      'export async function listOrders({ context, query }) {}',
      'export async function listOrders(opts: { context?: C; query: Q }) {}',
    ],
  },
  'transport-import': {
    file: 'src/order/order.ts',
    fail: ["import nodemailer from 'nodemailer'"],
    pass: ["import type { Transporter } from 'nodemailer'"],
  },
  'status-in-domain': {
    file: 'src/order/order.ts',
    fail: ["return { status: 404, message: 'gone' }"],
    pass: [
      "throw new AppError('NOT_FOUND')",
      'return { status: 200 }',
      "return new Response('no', { status: 404 })",
    ],
  },
  'app-error-class': {
    file: 'src/error/app-error.ts',
    fail: [
      'export class AppError { code }',
      'export class AppError extends Base {}',
    ],
    pass: ['export class AppError extends Error {}'],
  },
  'error-middleware-first': {
    file: 'src/start.ts',
    fail: [
      'export const startInstance = createStart(() => ({ requestMiddleware: [a], functionMiddleware: [contextMiddleware, errorMiddleware] }))',
      "import { csrf, unhandled } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [requestErrorMiddleware], functionMiddleware: [csrf, unhandled] }))",
    ],
    pass: [
      "import { csrf, unhandled } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [requestErrorMiddleware], functionMiddleware: [unhandled, csrf] }))",
      'export const startInstance = createStart(() => ({ requestMiddleware: [a], functionMiddleware: [errorMiddleware, contextMiddleware] }))',
    ],
  },
  'position-in-form': {
    file: 'src/order/order-form.tsx',
    fail: ['useForm({ defaultValues: { phones: [{ number, position: 0 }] } })'],
    pass: ['useForm({ defaultValues: { phones: [{ number }] } })'],
  },
  'limit-on-join': {
    file: 'src/order/order-repo.ts',
    fail: [
      'db.select({ a }).from(order).leftJoin(line, on).limit(20)',
      'db.select({ a }).from(order).leftJoin(line, eq(line.orderId, order.id)).orderBy(order.id).limit(20)',
    ],
    pass: [
      'db.select({ a }).from(line).innerJoin(order, and(eq(line.orderId, order.id), eq(order.status, s))).orderBy(line.id).limit(20)',
      'db.select({ a }).from(order).leftJoin(line, on).limit(1)',
      'db.select({ a }).from(order).orderBy(order.id).limit(20)',
      'db.select({ a }).from(order).limit(20).orderBy(order.id)',
      'db.select({ a }).from(order).limit(20).offset(0).orderBy(order.id)',
      'db.select({ a }).from(line).innerJoin(order, eq(line.orderId, order.id)).orderBy(line.id).limit(20)',
      'db.select({ a }).from(order).leftJoin(line, eq(line.orderId, order.id)).groupBy(order.id).orderBy(order.id).limit(20)',
    ],
  },
  'field-in-state': {
    file: 'src/order/order-form.tsx',
    fail: [
      'const a = <form><Input value={name} onChange={(e) => setName(e.target.value)} /></form>',
      'const a = <form><Select onValueChange={setKind} /></form>',
    ],
    pass: [
      'const a = <div><Input value={query} onChange={(e) => setQuery(e.target.value)} /></div>',
      'const a = <form><Input onChange={(e) => field.handleChange(e.target.value)} /></form>',
    ],
  },
  'hand-made-drag': {
    file: 'src/order/order-form.tsx',
    fail: ['const a = <li draggable onDragStart={start} />'],
    pass: [
      'const a = <div onDrop={takeFiles} onDragOver={allow} />',
      'const a = <img draggable={false} />',
    ],
  },
  'design-system-parts': {
    file: 'src/routes/design-system.tsx',
    fail: [
      'export function Page() { return <button className="bg-primary" /> }',
    ],
    pass: [
      "import { Button } from '#/components/ui/button'",
      "import { sections } from '#/design-system/registry'",
    ],
  },
  'hand-made-context': {
    file: 'src/order/order.test.ts',
    fail: ['await listOrders({ context: { user: { id } }, query: {} })'],
    pass: [
      'await listOrders({ context: testContext({ user }), query: {} })',
      'await listOrders({ context: { ...testContext(), org }, query: {} })',
      'await listOrders({ context: { tx }, query: {} })',
    ],
  },
  'write-in-before-all': {
    file: 'src/order/order.test.ts',
    fail: ['beforeAll(async () => { await db.insert(order).values(o) })'],
    pass: [
      'beforeEach(async () => { await db.insert(order).values(o) })',
      'beforeAll(async () => { await migrate() })',
      "beforeAll(() => { cache.delete('a'); createHash('sha256').update('a') })",
    ],
  },
  'scenario-in-gherkin': {
    file: 'features/order.spec.ts',
    fail: ["import { test, expect } from '@playwright/test'"],
    pass: [
      "import { expect } from '@playwright/test'",
      "import { test } from 'playwright-bdd'",
    ],
  },
  'absence-only': {
    file: 'features/steps/order.steps.ts',
    fail: [
      "Then('x', async ({ page }) => { await expect(page).not.toHaveURL('/login') })",
      "Then('x', async ({ page }) => { await expect(a).toBeHidden() })",
      "Then('x', async ({ page }) => { await expect(a).toHaveCount(0) })",
      // A fixture of the app's own can stand for a page.
      "Then('x', async ({ orders }) => { expect(await orders.names()).not.toContain('a') })",
      "Then('x', async ({}, text) => { await expect(list.getByText(text)).not.toBeVisible() })",
      // An empty file and an empty answer pass too, with a message of their own.
      "Then('x', async ({}, text) => { await expect.poll(() => readNote('a.md')).not.toContain(text) })",
      "Then('x', async ({ request }) => { expect(await (await request.get('/api/a')).json()).not.toHaveProperty('b') })",
      "Then('x', function (this: World, text: string) { expect(lastAnswer(this).body).not.toContain(text) })",
      // An empty page has none of the texts of a list.
      "Then('x', async ({ page }) => { await expect(page.getByRole('row')).not.toHaveText(['a']) })",
      "Then('x', async ({ page }, names: string[]) => { await expect(page.getByRole('row')).not.toHaveText(names) })",
      "Then('x', async ({ page }) => { await expect(page.getByRole('row')).not.toContainText(await old()) })",
      "Then('x', async ({ page }) => { await expect(page.getByRole('row')).not.toHaveCount(3) })",
      // What proves the page comes too late, may not run, or waits for nothing.
      "Then('x', async ({ page }) => { await expect(a).toBeHidden(); await b.click() })",
      "Then('x', async ({ page }) => { if (c) await b.click(); await expect(a).toBeHidden() })",
      "Then('x', async ({ page }) => { await page.mouse.click(1, 1); await expect(a).toBeHidden() })",
      "import { goTo } from './support/ui'\nThen('x', async ({ page }) => { await goTo(page); await expect(a).toBeHidden() })",
      "import { openRow } from './support/ui'\nThen('x', async ({ page }) => { await expect(a).toBeHidden(); await openRow(page) })",
    ],
    pass: [
      // Without the element, these fail.
      "Then('x', async ({ page }) => { await expect(page.getByTestId('row')).not.toHaveAttribute('data-sent', 'true') })",
      "Then('x', async ({ page }) => { await expect(row).not.toBeChecked(); await expect(a).toBeHidden() })",
      "Then('x', async ({ page }, name: string) => { await expect(page.getByRole('row')).not.toHaveText(name) })",
      "Then('x', async ({ page }) => { await expect(page.getByRole('row')).not.toHaveClass(/sent/) })",
      "Then('x', async ({ page }) => { await expect(row).not.toBeHidden(); await expect(a).toHaveCount(0) })",
      // The step opens it first.
      "Then('x', async ({ page }) => { await page.getByRole('row').click(); await expect(a).toHaveCount(0) })",
      "import { openRow } from './support/ui'\nThen('x', async ({ page }) => { await openRow(page); await expect(a).toHaveCount(0) })",
      "async function openIt(page) { await page.getByRole('row').click() }\nThen('x', async ({ page }) => { await openIt(page); await expect(a).toHaveCount(0) })",
      "Then('x', async ({ page }) => { await expectDashboard(page); await expect(a).toBeHidden() })",
      "Then('x', async ({ page }) => { await expect(h).toBeVisible(); await expect(a).toBeHidden() })",
      "Then('x', async ({ page }) => { await expect(a).toHaveCount(2) })",
    ],
  },
  'late-wait': {
    file: 'features/steps/order.steps.ts',
    fail: [
      "When('x', async ({ page }) => { await b.click(); await page.waitForResponse('/api') })",
      "When('x', async ({ page }) => { const r = await page.waitForResponse('/api') })",
    ],
    pass: [
      "When('x', async ({ page }) => { const p = page.waitForResponse('/api'); await b.click(); await p })",
      "When('x', async ({ page }) => { await Promise.all([page.waitForResponse('/api'), b.click()]) })",
      "When('x', async ({ page }) => { await page.waitForURL('/a') })",
    ],
  },
  'given-by-click': {
    file: 'features/steps/order.steps.ts',
    fail: [
      "Given('an order', async ({ page }) => { await page.getByRole('button').click() })",
    ],
    pass: [
      "Given('an order', async ({ request }) => { await request.post('/api/test/order') })",
    ],
  },
  'scenario-retries': {
    file: 'playwright.config.ts',
    fail: [
      'export default defineConfig({ retries: 2 })',
      'export default defineConfig({ retries: process.env.CI ? 3 : 0 })',
    ],
    pass: [
      'export default defineConfig({ retries: process.env.CI ? 1 : 0 })',
      'export default defineConfig({ retries: 0 })',
    ],
  },
  'feature-home': {
    file: 'playwright.config.ts',
    fail: [
      "defineBddConfig({ features: 'tests/**/*.feature', steps: 'features/steps/**/*.ts' })",
      "defineBddConfig({ features: 'features/**/*.feature', steps: ['tests/steps/*.ts'] })",
    ],
    pass: [
      "defineBddConfig({ features: 'features/**/*.feature', steps: 'features/steps/**/*.ts' })",
    ],
  },
  'test-pool': {
    file: 'src/test/provision.ts',
    fail: [
      'new Pool({ connectionString })',
      'new Pool({ connectionString, max: 20 })',
    ],
    pass: [
      'new Pool({ connectionString, max: 2 })',
      'new Pool({ connectionString, max: TEST_POOL_MAX })',
    ],
  },
  'stylesheet-rerun': {
    file: 'vitest.config.ts',
    fail: ['export default defineConfig({ test: {} })'],
    pass: [
      "export default defineConfig({ test: { forceRerunTriggers: ['**/src/styles.css'] } })",
    ],
  },
  'query-per-item': {
    file: 'src/order/order-repo.ts',
    fail: [
      'await Promise.all(ids.map((id) => findOrder({ query: { id } })))',
      'await Promise.all(rows.map(async (r) => { await tx.insert(order).values(r) }))',
      'await Promise.all(rows.map((r) => conn(context).update(order).set(r)))',
    ],
    pass: [
      'await tx.insert(order).values(rows.map((r) => ({ id: r.id })))',
      'await Promise.all(files.map((f) => readFile(f)))',
      "import { findUp } from 'find-up'\nawait Promise.all(names.map((name) => findUp(name)))",
    ],
  },
  'query-in-loop': {
    file: 'src/order/order-repo.ts',
    fail: [
      'for (const r of rows) { await tx.insert(order).values(r) }',
      'while (more) { await conn(context).select().from(order) }',
      'for (const id of ids) { await db.query.order.findMany({ where: id }) }',
      'for (const id of ids) { await tx.execute(sql`select pg_advisory_xact_lock(${id})`) }',
      'for (const id of ids.toSorted()) { await tx.update(order).set({ a: 1 }).where(eq(order.id, id)) }',
      'for (let i = 0; i < ids.length; i++) { const rows = await tx.select().from(order).where(eq(order.id, ids[i])); if (rows.length === 0) return ids[i] }',
      'for (const slug of slugs) { const rows = await tx.select().from(order).where(eq(order.slug, slug)); if (rows.length === 0) return slug }',
      'while (more) { const rows = await tx.select().from(order); if (rows.length > 9) log(rows) }',
      'for (let n = 1; ; n++) { await tx.insert(order).values({ n }); if (n > 9) break }',
      // Written in the code, and yet as long as the data.
      'const rows = [first]\nrows.push(...more)\nfor (const r of rows) { await tx.insert(order).values(r) }',
      'for (const r of [first, ...more]) { await tx.insert(order).values(r) }',
      'let list = [first]\nlist = more\nfor (const r of list) { await tx.insert(order).values(r) }',
      'const list = [first]\nfill(list)\nfor (const r of list) { await tx.insert(order).values(r) }',
      'for (const id of ids) { for (const t of [order, line]) { await tx.delete(t).where(eq(t.id, id)) } }',
    ],
    pass: [
      // As many statements as the code names tables.
      'const tables = [{ table: order, key: 1 }, { table: line, key: 2 }]\nfor (const { table, key } of tables) { await tx.execute(sql`update ${table} set a = ${key}`); await tx.execute(sql`delete from ${table}`) }',
      'for (const table of [order, line] as const) { await tx.delete(table) }',
      'for (const r of rows) { set.delete(r.id); await send(r) }',
      'await tx.insert(order).values(rows)',
      'for (const id of [...ids].sort()) { await tx.execute(sql`select pg_advisory_xact_lock(${id})`) }',
      "const keys = ids.toSorted().map(keyOf)\nfor (const key of keys) { await tx.select().from(order).where(eq(order.id, key)).for('update') }",
      'for (let n = 1; ; n++) { const slug = `${base}-${n}`; const rows = await tx.select().from(order).where(eq(order.slug, slug)); if (rows.length === 0) return slug }',
      'let taken = true\nwhile (taken) { slug = next(slug); taken = (await db.query.order.findMany({ where: { slug } })).length > 0 }',
    ],
  },
  'one-statement-transaction': {
    file: 'src/order/order-repo.ts',
    fail: [
      'await db.transaction((tx) => tx.insert(order).values(o))',
      'await inTransaction(context, async (tx) => { await tx.insert(order).values(o) })',
    ],
    pass: [
      'await inTransaction(context, async (tx) => { await tx.insert(order).values(o); await tx.insert(line).values(l) })',
      'await tx.transaction(async (sp) => { await sp.insert(order).values(o) })',
      'await db.transaction((tx) => Promise.all([tx.insert(order).values(o), tx.insert(line).values(l)]))',
      'await db.transaction((tx) => Promise.all(rows.map((r) => tx.update(order).set(r))))',
    ],
  },
  'guard-calls': {
    file: 'src/routes/_app.tsx',
    fail: [
      'createFileRoute("/_app")({ beforeLoad: async () => { const a = await one(); const b = await two(); return { a, b } } })',
      'createFileRoute("/_app")({ beforeLoad: async () => { return await Promise.all([one(), two()]) } })',
    ],
    pass: [
      'createFileRoute("/_app")({ beforeLoad: async () => { const a = await one(); if (!a) throw redirect({ to: "/" }) } })',
    ],
  },
  'count-in-sql': {
    file: 'src/order/order-repo.ts',
    fail: [
      'const n = (await db.select().from(order)).length',
      'const any = (await db.query.order.findMany()).length > 0',
    ],
    pass: [
      'const n = await db.$count(order, filter)',
      'const n = (await response.json()).length',
    ],
  },
  'limit-without-order': {
    file: 'src/order/order-repo.ts',
    fail: ['db.select({ a }).from(order).limit(20)'],
    pass: [
      'db.select({ a }).from(order).orderBy(order.id).limit(20)',
      'db.select({ a }).from(order).limit(1)',
    ],
  },
  'migrate-once': {
    file: 'src/test/setup.ts',
    fail: [
      "import { migrate } from 'drizzle-orm/node-postgres/migrator'",
      "execSync('drizzle-kit migrate')",
    ],
    pass: ["import { Pool } from 'pg'", "execSync('git rev-parse HEAD')"],
  },
  'second-result': {
    file: 'src/order/order.ts',
    fail: [
      'type Result<T> = { ok: true; value: T }',
      'type Saved = { ok: true; id: string } | { ok: false; reason: string }',
    ],
    pass: [
      "import type { Result } from '#/lib/result'\ntype Saved = Result<string, 'TAKEN'>",
    ],
  },
  'positional-parameters-inside': {
    file: 'src/order/order.ts',
    fail: ['function pick(a, b, c) {}', 'const pick = (a, b, c) => a'],
    pass: [
      'function pick(a, b) {}',
      'function pick({ a, b, c }) {}',
      'const Row = (a, b, c) => a',
      'rows.reduce((a, b, c) => a)',
      'const add = (sum, row, i) => sum + i\nexport const total = rows.reduce(add)',
      'function pick(a, b, { c }) {}',
    ],
  },
  'schema-suffix': {
    file: 'src/order/order-validators.ts',
    fail: ['export const orderPayload = z.object({ title: z.string() })'],
    pass: [
      'export const orderCreateSchema = z.object({ title: z.string() })',
      'type OrderPayload = z.infer<typeof orderCreateSchema>',
    ],
  },
  'cn-package': {
    file: 'src/lib/utils.ts',
    fail: ['export function cn(...inputs) { return twMerge(clsx(inputs)) }'],
    pass: ["export { cn } from 'cn'"],
  },
  'schema-home': {
    file: 'drizzle.config.ts',
    fail: ["export default defineConfig({ schema: './db/schema.ts' })"],
    pass: ["export default defineConfig({ schema: ['./src/db/schema.ts'] })"],
  },
  'version-from-code': {
    file: 'src/order/order.ts',
    fail: [
      'tx.update(order).set({ title, version: read.version + 1 })',
      'export function save(read) { const version = read.version + 1; return tx.update(order).set({ title, version }) }',
    ],
    pass: [
      'tx.update(order).set({ title, version: sql`${order.version} + 1` })',
      'tx.update(terms).set({ version: input.version })',
      'settings.set({ version: read.version + 1 })',
    ],
  },
  'script-sql-raw': {
    file: 'scripts/seed.ts',
    fail: ['await db.execute(sql.raw(`drop schema ${process.argv[2]}`))'],
    pass: [
      "await db.execute(sql.raw('drop schema if exists drizzle'))",
      'await db.execute(sql`drop schema ${sql.identifier(name)}`)',
    ],
  },
}
