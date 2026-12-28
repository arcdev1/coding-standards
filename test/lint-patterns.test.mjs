// The rules of patterns.mjs and `query-in-loop`, each on its own examples, with the
// config an app gets. One app serves them all: ESLint reads the code from memory, because
// many of these rules read one fixed file, such as src/start.ts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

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
