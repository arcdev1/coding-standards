// The accessibility check, on an app that follows §10.2 and on the same app with one fault.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { run } from '../checks/accessibility-suites/index.mjs'
import { makeApp, only } from './support.mjs'

const BROWSER = `import AxeBuilder from '@axe-core/playwright'
import exemptions from '../../accessibility-exemptions.json'

export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const sizes = { narrow: { width: 390, height: 844 } }

export const pages = [
  async ({ browser }, use, testInfo) => {
    const open = browser.newContext
    browser.newContext = async (options) => {
      if (options?.javaScriptEnabled === false)
        testInfo.annotations.push({ type: 'a11y-skip' })
      return open.call(browser, options)
    }
    await use([])
  },
  { auto: true },
]

export async function check(page) {
  const before = page.viewportSize()
  await page.evaluate(() => {
    const still = new CSSStyleSheet()
    document.adoptedStyleSheets.push(still)
    document.documentElement.classList.toggle('dark')
  })
  await page.setViewportSize(sizes.narrow)
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  await page.setViewportSize(before)
  await page.evaluate(() => document.activeElement.focus())
  if (violations.length > exemptions.pages.length) throw new Error('violations')
}
`
const HOOK = `import { createBdd, test as base } from 'playwright-bdd'
import { check, pages } from './a11y'

export const test = base.extend({ pages })
export const { AfterStep } = createBdd(test)
AfterStep(async ({ page, $step }) => {
  if ($step.keywordType === 'Outcome') await check(page)
})
`
const TOKEN_TEST = `import { readFileSync } from 'node:fs'
import { ratio } from './test/contrast'
const css = readFileSync('src/styles.css', 'utf8')
const themes = [':root', '.dark']
const pairs = [{ text: 'primary-foreground', on: 'primary', usedBy: 'buttons' }]
`
const STYLES = `@import 'tailwindcss';
/* .dark { --not: read } */
:root { --primary: #1a1a1a; --primary-foreground: #ffffff; }
.dark { --primary: #eeeeee; --primary-foreground: #111111; }
@theme inline {
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
}
`
const GOOD = {
  'features/steps/a11y.ts': BROWSER,
  'features/steps/fixtures.ts': HOOK,
  'src/styles.css': STYLES,
  'src/styles.contrast.test.ts': TOKEN_TEST,
  'src/test/contrast.ts': 'export const ratio = () => 21\n',
  'accessibility-exemptions.json': {
    tokens: [],
    pages: [{ rule: 'region', route: '/map', reason: 'the map has none' }],
  },
}

function finds(changes, ...expected) {
  const files = { ...GOOD, ...changes }
  for (const [name, text] of Object.entries(files))
    if (text === null) delete files[name]
  const app = makeApp({
    files: { '.standards.json': { checks: only({}) }, ...files },
  })
  const { findings, explain } = run({ app })
  assert.deepEqual(
    findings.map(({ rule, at }) => `${rule.slice('standards/'.length)} ${at}`),
    expected,
  )
  assert.equal(explain(findings).length, findings.length)
}
const A11Y = 'features/steps/a11y.ts'
/** The browser check with one part replaced, which has to be there. */
const browserWith = (part, other) => {
  assert.ok(BROWSER.includes(part), part)
  return { [A11Y]: BROWSER.replaceAll(part, other) }
}

test('an app that follows §10.2 has no finding', () => finds({}))

test('65: a theme that ships is named by both checks', () => {
  finds(browserWith("'dark'", 'theme'), `accessibility-themes ${A11Y}: dark`)
  finds(
    {
      'src/styles.contrast.test.ts': TOKEN_TEST.replace(", '.dark'", ''),
    },
    'accessibility-themes src/styles.contrast.test.ts: dark',
  )
  // One theme only: there is none to switch to.
  finds({
    ...browserWith("'dark'", 'theme'),
    'src/styles.css': STYLES.replace(/^\.dark.*$/m, ''),
  })
})

test('67: the check runs after each outcome, at 390px, and fails the step', () => {
  finds(
    { 'features/steps/fixtures.ts': HOOK.replaceAll('AfterStep', 'After') },
    `accessibility-browser-run ${A11Y}: AfterStep`,
  )
  finds(
    { 'features/steps/fixtures.ts': HOOK.replace("'Outcome'", 'any') },
    `accessibility-browser-run ${A11Y}: Outcome`,
  )
  finds(browserWith('390', '400'), `accessibility-browser-run ${A11Y}: 390`)
  finds(
    browserWith("throw new Error('violations')", 'console.log(violations)'),
    `accessibility-browser-run ${A11Y}: fails`,
  )
})

test('68: an exemption stands in the file, with its reason', () => {
  finds(
    {
      'accessibility-exemptions.json': {
        tokens: [],
        pages: [{ rule: 'region' }],
      },
    },
    'accessibility-exemptions accessibility-exemptions.json: pages {"rule":"region"}',
  )
  finds(
    browserWith('.analyze()', ".disableRules(['region']).analyze()"),
    `accessibility-exemptions ${A11Y}: disableRules region`,
  )
  finds(browserWith('.analyze()', '.disableRules(listed).analyze()'))
  finds({ 'accessibility-exemptions.json': null })
})

test('69: the checks stand in the files that the standard names', () => {
  finds(
    { 'src/test/contrast.ts': null },
    'accessibility-files src/test/contrast.ts',
  )
  finds(
    {
      'src/styles.contrast.test.ts': null,
      'src/theme-contrast.test.ts': TOKEN_TEST,
    },
    'accessibility-files src/styles.contrast.test.ts',
  )
  // A check that is nowhere is a finding of app-config.
  finds({ 'src/styles.contrast.test.ts': null, 'src/test/contrast.ts': null })
  // Code that ships uses the color code too, so it does not belong with the tests.
  finds({
    'src/test/contrast.ts': null,
    'src/lib/contrast.ts': 'export const ratio = () => 21\n',
    'src/lib/contrast.test.ts': "import { ratio } from './contrast'\n",
    'src/badge.ts': "import { ratio } from './lib/contrast'\n",
    'src/styles.contrast.test.ts': TOKEN_TEST.replace(
      './test/contrast',
      '#/lib/contrast',
    ),
  })
  // Elsewhere it is still read, so that only its place is a finding.
  finds(
    {
      [A11Y]: null,
      'features/steps/axe.ts': BROWSER,
      'features/steps/fixtures.ts': HOOK.replace('./a11y', './axe'),
    },
    `accessibility-files ${A11Y}`,
  )
})

test('70: the token test reads the stylesheet as text', () => {
  finds(
    {
      'src/styles.contrast.test.ts': TOKEN_TEST.replace(
        "readFileSync('src/styles.css', 'utf8')",
        "''",
      ),
    },
    'accessibility-token-test src/styles.contrast.test.ts',
  )
  // Through a helper is as good.
  finds({
    'src/styles.contrast.test.ts': TOKEN_TEST.replace(
      "readFileSync('src/styles.css', 'utf8')",
      'styles()',
    ).replace("'node:fs'", "'./test/contrast'"),
    'src/test/contrast.ts':
      "import { readFileSync } from 'node:fs'\nexport const styles = () => readFileSync('src/styles.css', 'utf8')\n",
  })
})

test('71: the browser check is axe, with the tags of WCAG 2.2 A and AA', () => {
  finds(browserWith(", 'wcag22aa'", ''), `accessibility-axe ${A11Y}: tags`)
  finds(
    browserWith('@axe-core/playwright', 'axe-core'),
    `accessibility-axe ${A11Y}`,
  )
  finds({ [A11Y]: null, 'features/steps/fixtures.ts': null })
})

test('72: an automatic fixture sees each page that a scenario opens', () => {
  finds(
    browserWith('auto: true', 'auto: false'),
    `accessibility-opened-pages ${A11Y}: auto`,
  )
  const blind = browserWith('newContext', 'other')
  finds(blind)
  finds(
    {
      ...blind,
      'features/steps/guest.ts':
        'export const open = (browser) => browser.newContext()\n',
    },
    `accessibility-opened-pages ${A11Y}: newContext`,
  )
})

test('73: the check holds the page still and puts it back', () => {
  finds(
    {
      [A11Y]: BROWSER.replace('new CSSStyleSheet()', 'null').replace(
        'document.adoptedStyleSheets.push(still)',
        '',
      ),
    },
    `accessibility-page-state ${A11Y}: transitions`,
  )
  finds(
    browserWith('page.viewportSize()', 'sizes.wide'),
    `accessibility-page-state ${A11Y}: viewport`,
  )
  finds(
    browserWith('document.activeElement.focus()', 'null'),
    `accessibility-page-state ${A11Y}: focus`,
  )
})

test('74: a page without scripts is skipped, and the test records it', () => {
  finds(
    browserWith('testInfo.annotations.push', 'console.log'),
    `accessibility-no-script ${A11Y}`,
  )
  const unaware = browserWith('options?.javaScriptEnabled === false', 'false')
  finds(unaware)
  finds(
    {
      ...unaware,
      'features/steps/plain.ts':
        'export const plain = { javaScriptEnabled: false }\n',
    },
    `accessibility-no-script ${A11Y}`,
  )
})

test('66: the token test lists each pair of tokens that a class sets', () => {
  const page = (classes, rest = '>x</p>') => ({
    'src/routes/index.tsx': `export const Page = () => <p className="${classes}"${rest}\n`,
  })
  const styles = {
    'src/styles.css': STYLES.replace(
      '@theme inline {',
      '@theme inline {\n  --color-muted: #dddddd;\n  --color-note: var(--primary);',
    ),
  }
  finds({ ...styles, ...page('bg-primary text-primary-foreground text-sm') })
  const muted = 'accessibility-token-pairs text-primary on bg-muted'
  finds({ ...styles, ...page('bg-muted text-primary') }, muted)
  finds({ ...styles, ...page('p-2 hover:bg-muted hover:text-primary') }, muted)
  // The test may name a token by the variable behind it.
  finds({ ...styles, ...page('bg-note text-primary-foreground') })
  // Not one state, no text, a surface that shines through, or no token.
  finds({ ...styles, ...page('hover:bg-muted text-primary') })
  finds({ ...styles, ...page('disabled:bg-muted disabled:text-primary') })
  finds({ ...styles, ...page('bg-muted text-primary', ' aria-hidden />') })
  finds({ ...styles, ...page('bg-muted/50 text-primary') })
  finds({ ...styles, ...page('bg-muted text-center') })
  // A test that puts its pairs together itself cannot be compared.
  finds({
    ...styles,
    ...page('bg-muted text-primary'),
    'src/styles.contrast.test.ts': TOKEN_TEST.replace(/const pairs.*/, ''),
  })
})
