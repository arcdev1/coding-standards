// The rules of patterns.mjs and `query-in-loop`, each on its own examples, with the
// config an app gets. One app serves them all: ESLint reads the code from memory, because
// many of these rules read one fixed file, such as src/start.ts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { patternsFor } from '../checks/tanstack-lint/patterns.mjs'
import { patternExamples } from './pattern-examples.mjs'
import {
  ESLINTS,
  lint,
  makeApp,
  makeSource,
  only,
  ROOT,
  runner,
  write,
} from './support.mjs'

const source = makeSource()
const NAMES = {
  roles: ['owner', 'admin', 'member'],
  transports: {
    context: ['mail'],
    functions: ['sendMail'],
    modules: ['nodemailer'],
  },
}
// Where the app has the names of its settings.
const HOMES = {
  'src/authorization/permissions.ts':
    "export const roles = { owner: 1, admin: 2, member: 3 }\nexport const all = ['owner']\n",
  'src/email/send-email.ts':
    "import nodemailer from 'nodemailer/lib/mailer'\nexport const sendMail = (mail) => nodemailer.send(mail)\n",
  'src/styles.css': ':root {}\n',
  'src/error/unhandled.ts': `import { createMiddleware } from '@tanstack/react-start'
export const unhandled = createMiddleware().server(async ({ next }) => {
  try {
    return await next()
  } catch (error) {
    return answerOf(error)
  }
})
export const csrf = createMiddleware().server(({ next }) => next())
`,
  'features/steps/support/ui.ts': `import { expect, type Page } from '@playwright/test'
export async function openRow(page: Page) {
  await expect(async () => {
    await page.getByRole('row').click()
    await expect(page.getByTestId('inspector')).toBeVisible()
  }).toPass()
}
export const goTo = async (page: Page) => {
  await page.goto('/')
}
`,
  'src/db/index.ts':
    "import '@tanstack/react-start/server-only'\nexport const db = 1\n",
}

function synced({ eslint, settings = {}, files = {} }) {
  const app = makeApp({
    eslint,
    files: {
      '.standards.json': { checks: only({ 'tanstack-lint': settings }) },
      ...files,
    },
  })
  const { code, out } = runner(app, ['--source', source])
  assert.equal(code, 0, out)
  return app
}

for (const eslint of ESLINTS) {
  test(`${eslint}: each pattern reports its refused examples and no accepted one`, async () => {
    const app = synced({ eslint, settings: NAMES, files: HOMES })
    const load = createRequire(join(ROOT, 'package.json'))
    const { Linter } = load(eslint)
    const linter = new Linter({ cwd: app, configType: 'flat' })
    const { default: config } = await import(
      pathToFileURL(join(app, 'standards/tanstack-lint/index.mjs')).href
    )
    const typescript = {
      files: ['**/*.{ts,tsx}'],
      languageOptions: { parser: load('@typescript-eslint/parser') },
    }
    const wrong = []
    for (const [name, { file, fail, pass }] of Object.entries(
      patternExamples,
    )) {
      const id = `standards/${name}`
      const own = config.filter(({ rules = {} }) => id in rules)
      assert.equal(own.length, 1, `${id} is in one block`)
      const judge = (code, count) => {
        // A `return` or an `await` stands in a function, as it does in an app.
        const text =
          /^(return|await|try|for|while|let taken|const keys)\b/.test(code)
            ? `async function work() {\n${code}\n}`
            : code
        const found = linter.verify(text, [typescript, ...own], {
          filename: join(app, file),
        })
        if (found.length !== count || found.some(({ ruleId }) => ruleId !== id))
          wrong.push(
            `${name}, ${count} expected: ${code}\n  ${JSON.stringify(found.map(({ ruleId, message }) => [ruleId, message]))}`,
          )
      }
      for (const code of fail) judge(code, 1)
      for (const code of pass) judge(code, 0)
    }
    assert.deepEqual(wrong, [], wrong.join('\n'))
  })
}

test('a name in a setting that is nowhere in the code stops the lint', () => {
  const app = synced({ eslint: 'eslint10', files: HOMES })
  const set = (settings) =>
    write(app, {
      '.standards.json': { checks: { 'tanstack-lint': settings } },
    })
  for (const [settings, message] of [
    [{ roles: ['owner', 'gone'] }, /roles names "gone", which is nowhere/],
    [{ ownerFields: ['accountId'] }, /ownerFields names "accountId"/],
    [{ transports: { functions: ['sendSms'] } }, /transports.functions names/],
    [{ transports: { package: ['x'] } }, /no "package"/],
    [{ duplicateModule: 'src/db/gone.ts' }, /is not a file here/],
    [{ roles: 'owner' }, /roles is a list of names/],
    [{ pooler: 'yes' }, /pooler is true or false/],
  ]) {
    set(settings)
    assert.throws(() => lint(app), message)
  }
  // In a comment or a test, a name is not in the code.
  write(app, {
    'src/order/order.ts': '// accountId was here\nexport const a = 1\n',
    'src/order/order.test.ts': 'export const b = { accountId: 1 }\n',
  })
  set({ ownerFields: ['accountId'] })
  assert.throws(() => lint(app), /ownerFields names "accountId"/)
  set(NAMES)
  assert.deepEqual(lint(app), {})
})

test('an app with no stylesheet needs no trigger for one', () => {
  const config = { 'vitest.config.ts': 'export const config = { test: {} }\n' }
  const rule = 'standards/stylesheet-rerun'
  assert.equal(
    lint(synced({ eslint: 'eslint10', files: config }))[rule],
    undefined,
  )
  assert.deepEqual(
    lint(synced({ eslint: 'eslint10', files: { ...config, ...HOMES } }))[rule],
    ['vitest.config.ts:1'],
  )
})

test('a step about an answer or a file is told so, and one about a page is not', async () => {
  const app = synced({ eslint: 'eslint10', files: HOMES })
  const load = createRequire(join(ROOT, 'package.json'))
  const { Linter } = load('eslint10')
  const { default: config } = await import(
    pathToFileURL(join(app, 'standards/tanstack-lint/index.mjs')).href
  )
  const found = new Linter({ cwd: app, configType: 'flat' }).verify(
    `Then('a', async ({}) => { await expect.poll(() => readNote('a.md')).not.toContain('b') })
Then('b', function (this: World) { expect(lastAnswer(this).body).not.toContain('b') })
Then('c', async ({ page }) => { expect(await names(page)).not.toContain('b') })
Then('d', async ({ orders }) => { await expect(orders.row).toBeHidden() })
`,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: load('@typescript-eslint/parser') },
      },
      ...config.filter(({ rules = {} }) => 'standards/absence-only' in rules),
    ],
    { filename: join(app, 'features/steps/order.steps.ts') },
  )
  assert.deepEqual(
    found.map(({ message }) => /what the answer has/.test(message)),
    [true, true, false, false],
  )
})

test('one helper for a duplicate is right in any file, and a second one is not', () => {
  const helper = `export function duplicateOf(error) {
  return error.cause.code === '23505' ? error.cause.constraint : undefined
}
`
  const app = synced({
    eslint: 'eslint10',
    files: { ...HOMES, 'src/order/order-repo.ts': helper },
  })
  const found = () => lint(app)['standards/duplicate-code']
  assert.equal(found(), undefined)
  write(app, { 'src/line/line-repo.ts': helper })
  assert.deepEqual(found()?.toSorted(), [
    'src/line/line-repo.ts:2',
    'src/order/order-repo.ts:2',
  ])
})

test('an app that names its request middleware has to have each one', () => {
  const app = synced({
    eslint: 'eslint10',
    settings: { requestMiddleware: ['unhandled', 'csrf'] },
    files: {
      ...HOMES,
      'src/start.ts':
        "import { createStart } from '@tanstack/react-start'\nimport { unhandled } from './error/unhandled'\nexport const startInstance = createStart(() => ({ requestMiddleware: [unhandled] }))\n",
    },
  })
  assert.deepEqual(lint(app)['standards/global-middleware'], ['src/start.ts:1'])
})

test('a rule that looks for a name says which setting holds it', () => {
  const names = {
    ownerFields: [],
    roles: [],
    stateColumns: [],
    transports: { context: [], functions: [], modules: [] },
    transportModules: [],
    requestMiddleware: ['catchAll'],
    errorMiddleware: 'errors',
    duplicateModule: 'src/a.ts',
    randomModule: 'src/b.ts',
  }
  const messages = Object.fromEntries(
    patternsFor(names).map(({ name, message }) => [name, message]),
  )
  for (const [name, setting] of [
    ['global-middleware', 'requestMiddleware'],
    ['error-middleware-first', 'errorMiddleware'],
    ['duplicate-code', 'duplicateModule'],
    ['random-source', 'randomModule'],
    ['transport-import', 'transportModules'],
    ['owner-in-input', 'ownerFields'],
    ['state-in-update', 'stateColumns'],
    ['call-in-transaction', 'transports'],
  ])
    assert.ok(messages[name].includes(`"${setting}" of tanstack-lint`), name)
  assert.match(messages['global-middleware'], /`catchAll`/)
})
