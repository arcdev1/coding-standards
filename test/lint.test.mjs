import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { examples } from './lint-examples.mjs'
import { patternExamples } from './pattern-examples.mjs'
import {
  ESLINTS,
  leftovers,
  lint,
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

const source = makeSource()
const manifest = readJson(join(ROOT, 'checks/tanstack-lint'), 'check.json')

function synced(options) {
  const app = makeApp(options)
  const { code, out } = runner(app, ['--source', source])
  assert.equal(code, 0, out)
  return app
}

test('every shipped rule has an example it accepts and one it refuses', async () => {
  const { default: config } = await import('../checks/tanstack-lint/index.mjs')
  const { rules } = config.find((block) => block.plugins).plugins.standards
  const names = Object.keys(rules).map((name) => `standards/${name}`)
  assert.deepEqual(
    manifest.rules.map((r) => r.id),
    names,
  )
  const all = { ...examples, ...patternExamples }
  for (const name of Object.keys(rules)) {
    assert.ok(all[name]?.pass.length, `${name} accepts nothing`)
    assert.ok(all[name]?.fail.length, `${name} refuses nothing`)
  }
})

// What the promise examples call, with the types that the rule tells apart.
const typed = (name, types) => ({
  [`node_modules/${name}/package.json`]: { name, types: 'index.d.ts' },
  [`node_modules/${name}/index.d.ts`]: types,
})
const libraries = {
  // The tables and the finders of the `unique-key` examples.
  'src/unique/keys.ts': `import { pgTable, text } from 'drizzle-orm/pg-core'
export const plain = pgTable('plain', { email: text('email') })
export const keyed = pgTable('keyed', { email: text('email').unique() })
`,
  'src/unique/taken-repo.ts': `import { eq } from 'drizzle-orm'
import { db } from '../db/client'
import { keyed, plain } from './keys'
type Query = { query: { email: string } }
export const findPlain = ({ query }: Query) =>
  db.select().from(plain).where(eq(plain.email, query.email)).limit(1)
export const insertPlain = ({ query }: Query) =>
  db.insert(plain).values({ email: query.email })
export const findKeyed = ({ query }: Query) =>
  db.select().from(keyed).where(eq(keyed.email, query.email)).limit(1)
export const insertKeyed = ({ query }: Query) =>
  db.insert(keyed).values({ email: query.email })
`,
  'src/promise/save.ts':
    'export async function save(): Promise<boolean> {\n  return true\n}\n',
  ...typed(
    '@tanstack/router-core',
    'export type NavigateFn = (to: { to: string }) => Promise<void>\n',
  ),
  ...typed(
    '@tanstack/query-core',
    'export declare class QueryClient {\n  invalidateQueries(): Promise<void>\n  resetQueries(): Promise<void>\n}\n',
  ),
}

for (const eslint of ESLINTS) {
  test(`${eslint}: each rule reports its refused examples and nothing else`, () => {
    const all = Object.entries(examples).flatMap(([name, { pass, fail }]) => [
      ...pass.map(([file, code]) => ({ name, file, code, count: 0 })),
      ...fail.map(([file, code]) => ({ name, file, code, count: 1 })),
    ])
    const files = all.map((e) => e.file)
    assert.equal(new Set(files).size, files.length, 'two examples share a file')
    const app = synced({
      eslint,
      files: {
        ...Object.fromEntries(all.map((e) => [e.file, e.code])),
        ...libraries,
        '.standards.json': {
          checks: {
            'tanstack-lint': {
              submitHelpers: ['submitForm'],
              clockModules: ['src/context/clock.ts', 'src/lib/clock.ts'],
              configModules: ['src/lib/config.ts'],
            },
            'postgres-schema': {},
          },
        },
      },
    })
    const found = lint(app)
    for (const { name, file, code, count } of all) {
      const hits = (found[`standards/${name}`] ?? []).filter((at) =>
        at.startsWith(`${file}:`),
      )
      assert.equal(hits.length, count, `${name} on ${file}:\n${code}`)
    }
  })

  test(`${eslint}: what a test run or a build leaves behind is not read`, () => {
    const code = '// TODO later\n/* eslint-disable */\n'
    const app = synced({
      eslint,
      files: {
        ...leftovers({ 'bundle.js': code }),
        'dist/bundle.js': code,
        '.output/server/bundle.mjs': code,
        'src/test-results/a.ts': code,
      },
    })
    const files = Object.entries(lint(app)).flatMap(([rule, at]) =>
      rule.startsWith('standards/') ? at : [],
    )
    assert.ok(files.length > 0)
    assert.deepEqual(
      files.filter((at) => !at.startsWith('src/test-results/a.ts:')),
      [],
    )
  })

  test(`${eslint}: a file that git ignores is not read`, () => {
    const code = '// TODO later\nexport const s = (n) => n.toFixed(2)\n'
    const app = synced({
      eslint,
      files: {
        '.gitignore': '/orders/\n/src/bundle/\n/e2e/built/\n',
        'orders/index.js': code,
        'src/bundle/index.js': code,
        'src/order/order.ts': code,
        'e2e/built/x.ts': 'export const s = (p) => p.waitForTimeout(500)\n',
      },
    })
    const files = () =>
      Object.entries(lint(app)).flatMap(([rule, at]) =>
        rule.startsWith('standards/') ? at : [],
      )
    rmSync(join(app, '.git'), { recursive: true })
    assert.ok(files().some((at) => at.startsWith('orders/')))
    spawnSync('git', ['init', '-q'], { cwd: app })
    assert.deepEqual(files(), ['src/order/order.ts:1', 'src/order/order.ts:2'])
  })

  test(`${eslint}: a source file in a folder that the app's config skips is refused`, () => {
    const code = 'export const s = (n) => n.toFixed(2)\n'
    const config = readFileSync(join(synced(), 'eslint.config.js'), 'utf8')
    const app = synced({
      eslint,
      files: {
        'eslint.config.js': config.replace(
          'export default [',
          "export default [\n  { ignores: ['**/build/**', '**/dist/**', '**/coverage/**', '**/snap/**'] },",
        ),
        'src/build/a.ts': code,
        'src/order/snap/b.ts': code,
        'dist/c.ts': code,
      },
    })
    assert.deepEqual(lint(app), {
      'standards/source-file': ['src/build/a.ts:1', 'src/order/snap/b.ts:1'],
    })
  })

  test(`${eslint}: a config without type information stops the lint and says what to set`, () => {
    const config = readFileSync(join(synced(), 'eslint.config.js'), 'utf8')
    const app = synced({
      eslint,
      files: { 'eslint.config.js': config.replace('project: true,', '') },
    })
    assert.throws(() => lint(app), /needs type information.*projectService/s)
  })

  test(`${eslint}: a disable comment that hides nothing is an error`, () => {
    const app = synced({
      eslint,
      files: {
        'src/order/order.ts':
          '// eslint-disable-next-line no-console -- the CLI entry prints\nexport const a = 1\n',
      },
    })
    // ESLint gives the finding no rule.
    assert.deepEqual(lint(app), { null: ['src/order/order.ts:1'] })
  })

  test(`${eslint}: a baseline entry allows its count, and no more or fewer`, () => {
    const app = synced({
      eslint,
      files: {
        'src/order/order.ts':
          'export const a = (n) => n.toFixed(1)\nexport const b = (n) => n.toFixed(2)\n',
      },
    })
    const rule = 'standards/display-format'
    const baseline = (count) =>
      write(app, {
        'standards-baseline.json': {
          adopted: { [rule]: count },
          seeded: { [rule]: { 'src/order/order.ts': count } },
        },
      })
    baseline(2)
    assert.equal(lint(app)[rule], undefined)
    baseline(1)
    assert.deepEqual(lint(app)[rule], [
      'src/order/order.ts:1',
      'src/order/order.ts:2',
    ])
    baseline(3)
    assert.deepEqual(lint(app)[rule], ['src/order/order.ts:1'], 'a stale entry')
  })

  test(`${eslint}: an app's own no-restricted-syntax block switches nothing off`, () => {
    const app = synced({
      eslint,
      files: { 'src/order/order.ts': 'export const a = (n) => n.toFixed(1)\n' },
    })
    assert.ok(lint(app)['standards/display-format'])
  })

  test(`${eslint}: src/context/clock.ts is the clock module until the setting names others`, () => {
    const clock = 'export const now = () => Date.now()\n'
    const app = synced({
      eslint,
      files: { 'src/context/clock.ts': clock, 'src/lib/clock.ts': clock },
    })
    const rule = 'standards/service-clock'
    assert.deepEqual(lint(app)[rule], ['src/lib/clock.ts:1'])
    write(app, {
      '.standards.json': {
        checks: { 'tanstack-lint': { clockModules: ['src/lib/clock.ts'] } },
      },
    })
    assert.deepEqual(lint(app)[rule], ['src/context/clock.ts:1'])
  })

  test(`${eslint}: a setting that names a missing file stops the lint`, () => {
    const app = synced({ eslint })
    for (const clockModules of [['src/lib/moved.ts'], 'src/lib/clock.ts']) {
      write(app, {
        '.standards.json': { checks: { 'tanstack-lint': { clockModules } } },
      })
      assert.throws(() => lint(app), /clockModules/)
    }
  })

  test(`${eslint}: an app without owned data has nothing to do for the rules on owners`, () => {
    const app = synced({
      eslint,
      files: {
        'src/db/index.ts': `import '@tanstack/react-start/server-only'
import { Pool } from 'pg'
const pool = new Pool(options)
pool.on('connect', (client) => client.query("SET TIME ZONE 'UTC'"))
export const conn = (context?: { tx?: Transaction }) => context?.tx ?? db
`,
        'src/page/page-repo.ts': `import { and, eq, lt } from 'drizzle-orm'
type Context = { tx?: Transaction; signal?: AbortSignal }
export const findPage = ({ context, query }: { context?: Context; query: { id: string; locale?: string } }) =>
  conn(context).query.page.findMany({ where: and(eq(page.id, query.id), eq(page.locale, query.locale ?? 'en')) })
export const insertPage = ({ context, query }: { context?: Context; query: { input: NewPage } }) =>
  conn(context).insert(page).values(query.input)
export const purgePages = ({ context, query }: { context?: Context; query: { now: Date } }) =>
  conn(context).delete(page).where(lt(page.expiresAt, query.now))
`,
        'src/page/page.ts': `import { findPage, insertPage } from './page-repo'
export async function addPage({ context, input }: { context: Runtime; input: PagePayload }) {
  const existing = await findPage({ query: { id: input.parentId } })
  if (existing.length === 0) throw new AppError('NOT_FOUND', 'No parent', { context: { parentId: input.parentId } })
  return inTransaction(context, (tx) => insertPage({ context: { tx }, query: { input: clean(input) } }))
}
`,
        'src/page/page-fns.ts': `export const addPageFn = createServerFn({ method: 'POST' })
  .validator(pageSchema)
  .handler(({ context, data }) => addPage({ context: { clock: context.clock, locale: data.locale }, input: data }))
`,
      },
    })
    const found = lint(app)
    for (const rule of [
      'owner-from-request',
      'optional-scope',
      'session-setting',
    ])
      assert.equal(found[`standards/${rule}`], undefined, rule)
  })

  test(`${eslint}: a long chain of constants does not hold up the lint`, () => {
    const chain = Array.from(
      { length: 40 },
      (_, i) => `  const v${i + 1} = v${i} ?? v${i}\n`,
    )
    const app = synced({
      eslint,
      files: {
        'src/order/order.ts': `import { insertOrder } from './order-repo'
export function place({ input }) {
  const v0 = { ownerId: input.ownerId }
${chain.join('')}  return insertOrder({ context: { scope: v40 } })
}
`,
      },
    })
    assert.deepEqual(lint(app), {
      'standards/owner-from-request': ['src/order/order.ts:3'],
    })
  })

  test(`${eslint}: a comment with a reason lets the caller pick an owner, and no other comment does`, () => {
    const file = (comment) => `import { listOrders } from './order-repo'
export const list = ({ input }) =>
  listOrders({
    context: {
      ${comment}
      scope: { kind: 'owner', ownerId: input.accountId },
    },
  })
`
    const rule = 'standards/owner-from-request'
    const app = synced({
      eslint,
      files: {
        '.standards.json': { checks: only({ 'tanstack-lint': {} }) },
        'src/order/order-repo.ts': 'export const listOrders = () => []\n',
        // The app had this fault before it had the check.
        'src/order/old.ts': file('// The scope.'),
      },
    })
    const adopted = runner(app, ['--baseline'])
    assert.equal(adopted.code, 0, adopted.out)
    assert.ok(adopted.out.includes(`${rule}: adopted with 1`), adopted.out)

    const next = `// eslint-disable-next-line ${rule}`
    const reason = '-- requirePermission above'
    write(app, {
      'src/order/a.ts': file(`${next} ${reason}`),
      'src/order/b.ts': file(
        `/* eslint-disable-next-line ${rule} ${reason} */`,
      ),
      // Beside a fault in the baseline, which still counts as one.
      'src/order/old.ts': `${file('// The scope.')}${file(`${next} ${reason}`)
        .replace(/^import.*\n/, '')
        .replace('list =', 'listFor =')}`,
    })
    assert.deepEqual(lint(app), {})
    const accepted = runner(app, ['--check'])
    assert.equal(accepted.code, 0, accepted.out)

    const refused = {
      'src/order/no-reason.ts': file(next),
      'src/order/every-rule.ts': file(`// eslint-disable-next-line ${reason}`),
      'src/order/whole-file.ts': `/* eslint-disable ${rule} ${reason} */\n${file('// The scope.')}`,
    }
    write(app, refused)
    assert.deepEqual(lint(app), {
      'standards/suppression-reason': ['src/order/no-reason.ts:5'],
    })
    const { code, out } = runner(app, ['--check'])
    assert.equal(code, 1, out)
    for (const at of Object.keys(refused))
      assert.ok(out.includes(`${rule}: ${at}:`), `${at}\n${out}`)
    assert.ok(!/order\/(a|b|old)\.ts/.test(out), out)
  })

  test(`${eslint}: the vendored folder is not linted`, () => {
    const app = synced({ eslint })
    assert.deepEqual(lint(app), {})
  })
}

test('standards:check runs the wrapped rules that need no type', () => {
  const app = synced({
    files: {
      'src/order/order.ts':
        'export const order_total = 1\nexport function f(run: () => void) {\n  try {\n    run()\n  } catch (error) {\n    return false\n  }\n}\n',
    },
  })
  const { out } = runner(app, ['--check'])
  assert.match(out, /standards\/naming: src\/order\/order\.ts:1 `order_total`/)
  assert.match(out, /standards\/unused-caught-error: src\/order\/order\.ts:5 /)
  assert.doesNotMatch(out, /could not judge/)
})
