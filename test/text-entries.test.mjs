// Each example is an app of a few files, read by the check as an app's own would be.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/text-entries/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const QUOTED = 'standards/legal-text-quoted'
const UNLISTED = 'standards/legal-text-unlisted'
const EMPTY = 'standards/text-entry-empty'
const UNNAMED = 'standards/text-entry-unnamed'

const CLAUSE = 'I agree that the shop keeps my order for seven years.'
const terms = `export const TERMS = {
  body: '${CLAUSE}',
  short: 'Agreed',
  version: 'v1',
} as const
export const attestation = (name: string) =>
  \`I confirm that \${name.trim() || 'this person'} agreed to be contacted.\`
export const PAGE_COUNT = 13
`
const settings = {
  texts: ['src/**/*-copy.ts'],
  legal: ['src/legal/agreement.ts'],
}
const OTHER = [
  { text: 'src/legal/agreement.ts', reason: 'not under test in this case' },
]
const none = { none: 'the app has no terms and no privacy page' }

function makeApp(files) {
  const app = tempDir('texts')
  write(app, {
    'package.json': {},
    'tsconfig.json': { compilerOptions: { paths: { '#/*': ['./src/*'] } } },
    'src/legal/agreement.ts': terms,
    'src/order/order-copy.ts': `export const ORDER = { title: 'Your order' }\n`,
    'features/steps/fixtures.ts': `import { test } from 'playwright-bdd'
export { expect } from '@playwright/test'
export const { Given, When, Then } = createBdd(test)
`,
    ...files,
  })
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

const STEP = `import { Then, expect } from './fixtures'
import { TERMS, attestation, PAGE_COUNT } from '../../src/legal/agreement'
`
const A = 'features/steps/a.steps.ts'
/** The findings of one step file whose step has this body. */
const step = (body, more = {}, head = '') =>
  listed(
    judge({
      [A]: `${STEP}${head}\nThen('the text shows', async ({ page }, name: string) => {\n${body}\n})\n`,
      ...more,
    }),
  )
const hit = (name) => [[QUOTED, `${A}#${name}`]]

test('a step that quotes legal text, or uses an ordinary entry, passes', () => {
  for (const body of [
    `await expect(page.getByText('${CLAUSE}')).toBeVisible()`,
    'await expect(page.getByText(`I confirm that ${name} agreed to be contacted.`)).toBeVisible()',
    `await expect(page.getByRole('heading')).toHaveText(ORDER.title)`,
    // It sends the version, and shows no words.
    `await page.request.post('/api/test/terms', { data: { version: TERMS.version } })`,
    // Neither is a sentence.
    `expect(await page.locator('h2').count()).toBe(PAGE_COUNT)`,
    `expect(row.version).toBe(TERMS.version)`,
  ])
    assert.deepEqual(
      step(body, {}, `import { ORDER } from '#/order/order-copy'`),
      [],
      body,
    )
})

test('a step that asserts or finds by a legal entry is reported', () => {
  for (const [body, name] of [
    [`await expect(page.getByText(TERMS.body)).toBeVisible()`, 'TERMS.body'],
    [`await expect(page.locator('p')).toHaveText(TERMS.body)`, 'TERMS.body'],
    [`await expect(p).not.toContainText(TERMS['body'])`, 'TERMS.body'],
    [`await expect.poll(() => text()).toContain(TERMS.body)`, 'TERMS.body'],
    [`expect.soft(await text(page)).toBe(TERMS.body)`, 'TERMS.body'],
    [`assert.equal(await text(page), TERMS.body)`, 'TERMS.body'],
    [`await page.getByLabel(TERMS.body).check()`, 'TERMS.body'],
    [
      `await page.getByRole('checkbox', { name: TERMS.body }).check()`,
      'TERMS.body',
    ],
    [`await page.locator('li', { hasText: TERMS.body }).click()`, 'TERMS.body'],
    [
      `await expect(page.getByText(attestation(name))).toBeVisible()`,
      'attestation',
    ],
    [
      `await expect(page.getByText(new RegExp(escape(TERMS.body)))).toBeVisible()`,
      'TERMS.body',
    ],
    ['await expect(p).toHaveText(`Read: ${TERMS.body}`)', 'TERMS.body'],
    [`const { body } = TERMS\nawait expect(p).toHaveText(body)`, 'TERMS.body'],
    [
      `const words = late ? 'Too late' : TERMS.body\nawait expect(p).toHaveText(words)`,
      'TERMS.body',
    ],
    [
      `let words\nwords = TERMS.body\nawait expect(p).toHaveText(words)`,
      'TERMS.body',
    ],
    [
      `for (const line of ['One', TERMS.body]) await expect(page.getByText(line)).toBeVisible()`,
      'TERMS.body',
    ],
    [
      `for (const { text } of [{ text: TERMS.body }]) await expect(page.getByText(text)).toBeVisible()`,
      'TERMS.body',
    ],
    [
      `await Promise.all([TERMS.body].map((line) => expect(page.getByText(line)).toBeVisible()))`,
      'TERMS.body',
    ],
    [
      `const { TERMS: late } = await import('../../src/legal/agreement')\nawait expect(p).toHaveText(late.body)`,
      'TERMS.body',
    ],
    [
      `await expect(async () => {\n  await expect(p).toHaveText(TERMS.body)\n}).toPass()`,
      'TERMS.body',
    ],
  ])
    assert.deepEqual(step(body), hit(name), body)
})

test('two assertions on one entry count twice, a nested one once', () => {
  assert.deepEqual(
    step(`await expect(page.getByText(TERMS.body)).toBeVisible()
await expect(page.locator('p').filter({ hasText: TERMS.body })).toHaveText(TERMS.body)`),
    [...hit('TERMS.body'), ...hit('TERMS.body')],
  )
})

test('each legal text in one assertion counts, under its own name', () => {
  assert.deepEqual(
    step('await expect(p).toHaveText(`${TERMS.body} ${attestation(name)}`)'),
    [...hit('TERMS.body'), ...hit('attestation')],
  )
})

test('the check follows a legal entry through the helpers of the steps', () => {
  const helpers = {
    'features/support/shows.ts': `import { expect } from '@playwright/test'
import { TERMS } from '#/legal/agreement'
export const shows = async (page, { text }) => { await sees(page, text) }
async function sees(page, words) { await expect(page.getByText(words)).toBeVisible() }
export const clause = () => TERMS.body
export class TermsPage {
  constructor(page) { this.page = page }
  async reads(words) { await expect(this.page.locator('p')).toHaveText(words) }
}
`,
  }
  const head = `import { TermsPage, clause, shows } from '../support/shows'\n`
  for (const body of [
    `await shows(page, { text: TERMS.body })`,
    `await expect(p).toHaveText(clause())`,
    `await new TermsPage(page).reads(TERMS.body)`,
  ])
    assert.deepEqual(step(body, helpers, head), hit('TERMS.body'), body)
  assert.deepEqual(step(`await shows(page, { text: 'Hi' })`, helpers, head), [])
})

test('an assertion under another name counts', () => {
  assert.deepEqual(
    step(
      `await check(p).toHaveText(TERMS.body)`,
      {},
      `import { expect as check } from '@playwright/test'`,
    ),
    hit('TERMS.body'),
  )
})

test('a helper outside the steps folder is read when a step imports it', () => {
  assert.deepEqual(
    step(
      `await seesTerms(page)`,
      {
        'e2e/terms.ts': `import { expect } from '@playwright/test'
import { TERMS } from '../src/legal/agreement'
export const seesTerms = (page) => expect(page.getByText(TERMS.body)).toBeVisible()
`,
      },
      `import { seesTerms } from '../../e2e/terms'`,
    ),
    [[QUOTED, 'e2e/terms.ts#TERMS.body']],
  )
})

test('legal text that another file of the app passes on is still legal', () => {
  const more = {
    'src/legal/index.ts': `export * from './agreement'\n`,
    'src/order/checkout-copy.ts': `import { TERMS } from '#/legal'
export const CHECKOUT = { clause: TERMS.body, title: 'Check out now' }
`,
  }
  const head = `import { TERMS as T } from '#/legal'
import { CHECKOUT } from '#/order/checkout-copy'`
  assert.deepEqual(
    step(`await expect(p).toHaveText(T.body)`, more, head),
    hit('TERMS.body'),
  )
  assert.deepEqual(
    step(`await expect(p).toHaveText(CHECKOUT.clause)`, more, head),
    hit('CHECKOUT.clause'),
  )
  assert.deepEqual(
    step(`await expect(p).toHaveText(CHECKOUT.title)`, more, head),
    [],
  )
})

test('"legal" takes one part of an export', () => {
  const files = {
    'src/order/order-copy.ts': `export const REFUND = {
  terms: { long: 'We pay you back within thirty days.' },
  button: 'Ask for my money',
}
`,
    [A]: `import { REFUND } from '#/order/order-copy'
await expect(p).toHaveText(REFUND.terms.long)
await page.getByRole('button', { name: REFUND.button }).click()
await expect(list).toHaveText(Object.values(REFUND))
`,
  }
  const legal = ['src/order/order-copy.ts#REFUND.terms']
  assert.deepEqual(listed(judge(files, { legal, notLegal: OTHER })), [
    [QUOTED, `${A}#REFUND.terms.long`],
    [QUOTED, `${A}#REFUND`],
  ])
  assert.throws(
    () => judge(files, { legal: ['src/order/order-copy.ts#REFUND.gone'] }),
    /has no REFUND\.gone/,
  )
})

test('"legal" takes one export of a file, and a JSON file', () => {
  const files = {
    'src/order/order-copy.ts': `export const LABELS = { send: 'Send my order' }
export const REFUND = 'We pay you back within thirty days.'
`,
    'src/content/privacy.json': {
      title: 'How we use data',
      items: [{ text: 'We keep it.' }],
    },
    'src/content/privacy.ts': `import data from './privacy.json'
export const privacyItems = () => data.items
`,
    [A]: `import { expect } from '@playwright/test'
import { LABELS, REFUND } from '#/order/order-copy'
import { privacyItems } from '#/content/privacy'
await expect(p).toHaveText(LABELS.send)
await expect(p).toHaveText(REFUND)
for (const item of privacyItems()) await expect(p).toHaveText(item.text)
`,
  }
  assert.deepEqual(
    listed(
      judge(files, {
        ...settings,
        legal: [
          ...settings.legal,
          'src/order/order-copy.ts#REFUND',
          'src/content/privacy.json',
        ],
      }),
    ),
    [
      [QUOTED, `${A}#REFUND`],
      [QUOTED, `${A}#privacyItems.text`],
    ],
  )
})

// ---- empty entries ----

const entries = (code, more = {}) =>
  listed(judge({ [A]: STEP, 'src/order/order-copy.ts': code, ...more }))
const empty = (...names) =>
  names.map((name) => [EMPTY, `src/order/order-copy.ts#${name}`])

test('an entry with words passes', () => {
  for (const code of [
    `export const T = { a: 'Order', b: ['One', 'Two'], n: 3, off: null, on: true }`,
    'export const T = { a: (n: string) => `Order ${n}`, b: (n: string) => { return `For ${n}` } }',
    `const LAST = 'Goodbye'\nconst more = (n: string) => \`\${n} left\`\nexport const T = { a: (x: string) => \`\${LAST} \${x}\`, b: (n: string) => \`\${more(n)}\` }`,
    `export function when(at?: Date): string | null { if (!at) return null\n  return 'On ' + format(at) }`,
    // The fallback stands in for an empty name.
    `export const who = (name: string) => name.trim() || 'this person'`,
    `export const line = (a?: string) => ['Sent', a].filter(Boolean).join(' · ')`,
    `export const T = makeCopy({ name: 'order', messages: { a: { text: 'Hello {name}', note: 'On top' } } })`,
    `export const T = makeCopy({ messages: { a: { text: '{count, plural, one {# order} other {# orders}}' } } })`,
    `export const SEPARATOR = '·'`,
    // Another function puts the words in.
    "const end = () => 'Write to us.'\nconst both = (a: string, b: string) => `${a.trimEnd()} ${b}`\nexport const said = (a: string) => both(a, end())",
    // Not a text.
    `export const isOpen = (s: string): boolean => check(s)\nexport type X = ''\nexport const MATCH = /^$/`,
    `export function pick(s: string) { return s === '' }`,
    // Not an entry: nobody but this file sees it.
    `const EMPTY = ''\nexport const T = { a: 'Order' + EMPTY }`,
  ])
    assert.deepEqual(entries(code), [], code)
})

test('an entry that is empty, or can be, is reported', () => {
  for (const [code, ...names] of [
    [`export const T = { a: '', b: { c: '  ' }, d: 'x' }`, 'T.a', 'T.b.c'],
    [`export const A = '\\u200b'`, 'A'],
    [`export const L = ['One', '']`, 'L.1'],
    [`const T = { a: '' }\nexport { T as Texts }`, 'Texts.a'],
    [`export default { a: '' }`, 'default.a'],
    [`const part = { a: '' }\nexport const T = { ...part, b: 'x' }`, 'T.a'],
    ['export const who = (name: string) => `${name}`', 'who'],
    ['export const T = { who: (name: string) => `“${name}”` }', 'T.who'],
    [`export const s = (n: number) => (n ? 'Left' : '')`, 's'],
    [
      `export function s(k: string) { switch (k) { case 'a': return 'A'; default: return '' } }`,
      's',
    ],
    [
      `export const T = makeCopy({ messages: { a: { text: '' }, b: { text: '{name}' } } })`,
      'T.messages.a.text',
      'T.messages.b.text',
    ],
    [
      `export const T = makeCopy({ messages: { a: { text: '{n, select, x {} other {Hello}}' } } })`,
      'T.messages.a.text',
    ],
  ])
    assert.deepEqual(entries(code), empty(...names), code)
})

test('an entry the check cannot read counts where a step asserts by it', () => {
  const files = (body) => ({
    [A]: `import { T } from '#/order/order-copy'\n${body}\n`,
    'src/order/order-copy.ts': `import { format } from 'date-fns'
export const T = { on: (d: Date) => format(d), say: (words: string) => words, line: (t) => t('sent') }
export function join(list: string[]) { let out = ''
  for (const s of list) out += s
  return out }
`,
  })
  const result = judge(
    files(`await expect(p).toHaveText(T.on(day))
await expect(p).toHaveText(T.on(otherDay))
await expect(p).toHaveText(T.say('Hello'))`),
  )
  assert.deepEqual(listed(result), empty('T.on'))
  assert.match(
    result.explain(result.findings)[0],
    /src\/order\/order-copy\.ts:2 .*cannot read.*format/,
  )
  assert.deepEqual(listed(judge(files(''))), [])
})

test('a text file in JSON is read as well', () => {
  assert.deepEqual(
    listed(
      judge(
        {
          [A]: STEP,
          'src/content/faq.json': { items: [{ q: 'Why?', a: '' }] },
        },
        { ...settings, texts: ['src/content/*.json'] },
      ),
    ),
    [[EMPTY, 'src/content/faq.json#items.0.a']],
  )
})

// ---- texts in no named file ----

test('a step that asserts by a text from an unnamed file is reported, once a file', () => {
  const lib = {
    'src/lib/labels.ts': `export const LABEL = { a: 'Send my order', b: 'Send it now' }
export const LIMIT = 3
export const STATUS = 'in_progress'
export const money = (n: number) => \`$\${n} CAD\`
`,
  }
  const head = `import { LABEL, LIMIT, STATUS, money } from '#/lib/labels'`
  assert.deepEqual(
    step(
      `await expect(p).toHaveText(LABEL.a)\nawait expect(p).toHaveText(LABEL.b)`,
      lib,
      head,
    ),
    [[UNNAMED, 'src/lib/labels.ts']],
  )
  for (const body of [
    `expect(n).toBe(LIMIT)`,
    `expect(row.status).toBe(STATUS)`,
    `await expect(p).toHaveText(money(3))`,
    // Used, and not asserted.
    `await page.keyboard.type(LABEL.a)`,
  ])
    assert.deepEqual(step(body, lib, head), [], body)
})

// ---- the safety net ----

const net = (files, own = { texts: [], legal: none }) =>
  listed(
    judge(
      {
        [A]: '',
        'src/legal/agreement.ts': `export const A = 'Hi'\n`,
        ...files,
      },
      own,
    ),
  )
const LONG = 'We store what you send us and nothing else. '.repeat(6)

test('a text that reads like a legal one and is in no list is reported', () => {
  for (const [file, text, at] of [
    ['src/a.ts', `export const JOIN = '${CLAUSE}'`, 'src/a.ts#JOIN'],
    [
      'src/a.ts',
      'export const t = (n: string) => `By joining, you agree to be called ${n} here.`',
      'src/a.ts#t',
    ],
    [
      'src/a.ts',
      `export const T = 'By sending this you confirm that you may do so.'`,
      'src/a.ts#T',
    ],
    [
      'src/a.ts',
      `export const T = 'These terms are governed by the laws of Ontario.'`,
      'src/a.ts#T',
    ],
    [
      'src/a.ts',
      `export const T = 'En vous inscrivant, vous acceptez les conditions.'`,
      'src/a.ts#T',
    ],
    [
      'src/a.tsx',
      `export function Join() { return <p>By joining, I agree to the <a href="/terms">Terms of Use</a>.</p> }`,
      'src/a.tsx#Join',
    ],
    [
      'src/a.ts',
      `export const NOTICE_VERSION = 'v1'\nexport const T = 'We write to you once a week at most.'`,
      'src/a.ts',
    ],
    [
      'src/privacy.tsx',
      `export const Page = () => <p>${LONG}</p>`,
      'src/privacy.tsx',
    ],
    ['src/content/terms.json', { body: LONG }, 'src/content/terms.json'],
    ['src/content/page.json', { body: CLAUSE }, 'src/content/page.json'],
  ])
    assert.deepEqual(net({ [file]: text }), [[UNLISTED, at]], String(text))
})

test('the net leaves ordinary text, code and tests alone', () => {
  assert.deepEqual(
    net({
      'src/a.ts': `// I agree that this comment is long enough to count.
export const a = 'I agree'
export const b = 'Nothing is filed until you confirm it on the next page.'
export const d = 'Each document says exactly what you agree to when you sign.'
export const c = 'We confirmed your order and sent it to you.'
`,
      'src/a.test.ts': `export const T = '${CLAUSE}'`,
      'src/test/data.ts': `export const T = '${CLAUSE}'`,
      'src/legal/agreement-date.ts': `export const TERMS_VERSION = 'v1'`,
      'src/legal/agreement-store.ts': `export const read = () => db.select().from(terms)`,
    }),
    [],
  )
})

test('a text in "legal" or "notLegal" is settled, by export or by file', () => {
  const files = {
    'src/a.ts': `export const T = '${CLAUSE}'\nexport const U = '${CLAUSE}'\n`,
  }
  assert.deepEqual(
    net(files, {
      legal: ['src/a.ts#T'],
      notLegal: [{ text: 'src/a.ts#U', reason: 'an example on a help page' }],
    }),
    [],
  )
  assert.deepEqual(net(files, { legal: ['src/a.ts'] }), [])
  assert.deepEqual(net(files, { legal: ['src/a.ts#T'] }), [
    [UNLISTED, 'src/a.ts#U'],
  ])
})

test('a text with the mark must be in "legal"; a listed one needs no mark', () => {
  const files = {
    'src/a-copy.ts': `export const smsCopy = makeCopy({ legalKind: 'sms', messages: { a: { text: 'Hello there' } } })
const row = { legalKind: group }
`,
    'src/b-copy.ts': `export const B = 'Something short'\n`,
  }
  const own = { legalMark: 'legalKind', texts: ['src/*-copy.ts'] }
  assert.deepEqual(net(files, { ...own, legal: ['src/b-copy.ts#B'] }), [
    [UNLISTED, 'src/a-copy.ts#smsCopy'],
  ])
  assert.deepEqual(net(files, { ...own, legal: ['src/a-copy.ts#smsCopy'] }), [])
  // "notLegal" does not outvote the mark.
  assert.deepEqual(
    net(files, {
      ...own,
      legal: none,
      notLegal: [{ text: 'src/a-copy.ts', reason: 'we think it is not' }],
    }),
    [[UNLISTED, 'src/a-copy.ts#smsCopy']],
  )
})

// ---- settings and input ----

test('settings that say nothing, or name what is not there, stop the check', () => {
  const files = { [A]: STEP }
  for (const [own, why] of [
    [{}, /"legal"/],
    [{ legal: [] }, /"none"/],
    [{ legal: { none: 'no' } }, /reason/],
    [{ legal: { none: 'TODO write this later' } }, /reason/],
    [{ ...settings, legals: [] }, /no setting "legals"/],
    [{ legal: ['src/gone.ts'] }, /src\/gone\.ts/],
    [{ legal: ['src/legal/agreement.ts#GONE'] }, /GONE/],
    [{ legal: ['src/legal/*.ts'] }, /pattern/],
    [{ ...settings, texts: 'src' }, /"texts"/],
    [{ ...settings, texts: ['src/**/*.copy.ts'] }, /matches no file/],
    [{ ...settings, notLegal: ['src/a.ts'] }, /"notLegal"/],
    [
      {
        ...settings,
        notLegal: [{ text: 'src/order/order-copy.ts', reason: 'x' }],
      },
      /reason/,
    ],
    [{ ...settings, steps: ['e2e'] }, /e2e/],
    [{ ...settings, steps: [] }, /"steps"/],
  ])
    assert.throws(() => judge(files, own), why, JSON.stringify(own))
})

test('input the check cannot read stops it', () => {
  for (const [files, why] of [
    [{ [A]: `import { X } from '../../src/gone'` }, /a\.steps\.ts.*src\/gone/],
    [{ [A]: `import { X } from '#/gone'` }, /#\/gone/],
    [{ [A]: 'const = 1' }, /a\.steps\.ts:1 does not parse/],
    [
      { [A]: STEP, 'src/order/order-copy.ts': 'const = 1' },
      /order-copy\.ts:1 does not parse/,
    ],
  ])
    assert.throws(() => judge(files), why)
  const app = makeApp({})
  assert.throws(
    () => run({ app: join(app, 'src'), settings }),
    /the folder src cannot be read/,
  )
})

test('a message says what is wrong, where, and what to do', () => {
  const { findings, explain } = judge({
    [A]: `${STEP}await expect(p).toHaveText(TERMS.body)\n`,
    'src/a.ts': `export const T = '${CLAUSE}'\n`,
    'src/order/order-copy.ts': `export const T = { a: '' }\n`,
  })
  const messages = explain(findings).join('\n')
  assert.match(messages, /a\.steps\.ts:3 .*TERMS\.body.*word for word/)
  assert.match(messages, /src\/a\.ts:1 .*"legal".*"notLegal"/)
  assert.match(messages, /src\/order\/order-copy\.ts:1 .*T\.a is empty/)
})

test('a build that git ignores is not read, on any machine', () => {
  const files = {
    'src/messages/en.ts': `export const m = 'I agree to the terms of this shop.'\n`,
    '.gitignore': 'node_modules\n/src/messages/\n',
  }
  const app = makeApp(files)
  const found = () => listed(run({ app, settings }))
  assert.deepEqual(found(), [[UNLISTED, 'src/messages/en.ts#m']])
  execFileSync('git', ['-C', app, 'init', '-q'])
  assert.deepEqual(found(), [])
})
