// The import-loop check as an app runs it, through standards:check: the layers, and
// imports that dependency-cruiser does not report. Its other tests are in
// import-loops-*.test.mjs, so that CI can run the files beside each other.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  RULE,
  INDIRECT,
  COMPUTED,
  HOME,
  REPO,
  LOGIC,
  CLOSED,
  RENAMED,
  GENERAL,
  TEST_ROUTE,
  ADOPTED,
  appWith,
  assertPasses,
  assertFails,
  commitWith,
  source,
} from './loop-app.mjs'
import { only, runner, write } from './support.mjs'

// ---- the layers (§4) ----

const ORDER = {
  'src/order/order.ts': 'export const order = 1\n',
  'src/order/order-fns.ts': 'export const orderFns = 1\n',
  'src/order/order-validators.ts': 'export type Order = 1\n',
}

test('a shared home that imports a slice fails, also for a type', () => {
  for (const home of ['lib', 'db', 'error'])
    assertFails(
      appWith({
        ...ORDER,
        [`src/${home}/x.ts`]: `import type { Order } from '#/order/order-validators'\nexport type X = Order\n`,
      }),
      `${HOME} (§4): src/${home}/x.ts:1 imports src/order/order-validators.ts (types only)`,
      '"compositionRoots"',
    )
})

test('a shared home may import a shared home, and a test or the wiring any slice', () => {
  assertPasses(
    appWith({
      ...ORDER,
      'src/db/index.ts': 'export const db = 1\n',
      'src/lib/id.ts': `import { db } from '#/db/index'\nexport const id = db\n`,
      'src/lib/id.test.ts': `import { order } from '#/order/order'\norder\n`,
      'src/lib/__tests__/id.ts': `import { order } from '#/order/order'\norder\n`,
      'src/routes/index.tsx': `import { order } from '#/order/order'\nexport const r = order\n`,
      'src/start.ts': `import { order } from '#/order/order'\nexport const s = order\n`,
      'src/lib/tree.gen.ts': `import { order } from '#/order/order'\nexport const t = order\n`,
    }),
  )
})

const WIRED = {
  ...ORDER,
  'src/lib/auth.ts': `import { order } from '#/order/order'\nexport const auth = order\n`,
  'src/lib/late.ts': `import { order } from '#/order/order'\nexport const late = order\n`,
}

test('a composition root may import slices, and no other file of its home', () => {
  const out = assertFails(
    appWith(WIRED, { settings: { compositionRoots: ['src/lib/auth.ts'] } }),
    `${HOME} (§4): src/lib/late.ts:1`,
  )
  assert.ok(!out.includes('src/lib/auth.ts:1'), out)
})

test('a composition root is still held to the other two rules', () => {
  assertFails(
    appWith(
      {
        'src/components/card.tsx': 'export const card = 1\n',
        'src/order/order.ts': `import { card } from '#/components/card'\nexport const o = card\n`,
      },
      { settings: { compositionRoots: ['src/order/order.ts'] } },
    ),
    `${LOGIC} (§4): src/order/order.ts:1`,
  )
})

test('a shared home that the app names, as a folder or one file, is held to the rule', () => {
  const files = {
    ...ORDER,
    'src/i18n/locale.ts': 'export const locale = 1\n',
    'src/lib/date.ts': `import { locale } from '#/i18n/locale'\nexport const d = locale\n`,
  }
  assertFails(appWith(files), `${HOME} (§4): src/lib/date.ts:1`)
  for (const home of ['src/i18n', 'src/i18n/locale.ts']) {
    const settings = { sharedHomes: [home] }
    assertPasses(appWith(files, { settings }))
    assertFails(
      appWith(
        {
          ...files,
          'src/i18n/locale.ts': `import { order } from '#/order/order'\nexport const locale = order\n`,
        },
        { settings },
      ),
      `${HOME} (§4): src/i18n/locale.ts:1`,
    )
  }
})

test('a setting that names nothing real is refused', () => {
  for (const [settings, text] of [
    [{ sharedHomes: 'src/i18n' }, '"sharedHomes" is a list of paths'],
    [{ sharedHomes: ['src/gone'] }, '"sharedHomes" names "src/gone"'],
    [{ sharedHomes: ['src'] }, '"sharedHomes" names "src"'],
    [{ sharedHomes: ['src/order/deep'] }, '"sharedHomes" names'],
    [{ compositionRoots: ['src/order'] }, '"compositionRoots" names'],
    [{ compositionRoots: [3] }, '"compositionRoots" names 3'],
  ]) {
    const app = appWith({ ...ORDER, 'src/order/deep/a.ts': 'export {}\n' })
    write(app, {
      '.standards.json': { checks: only({ 'import-loops': settings }) },
    })
    runner(app, ['--source', source])
    assertFails(app, text)
  }
})

test('data access that imports the edge or the interface fails', () => {
  for (const [path, to] of [
    ['order/order-fns.ts', '#/order/order-fns'],
    ['order/order-queries.ts', '#/order/order-queries'],
    ['auth/auth-middleware.ts', '#/auth/auth-middleware'],
    ['components/card.tsx', '#/components/card'],
    ['routes/index.tsx', '#/routes/index'],
    ['hooks/use-x.ts', '#/hooks/use-x'],
  ])
    assertFails(
      appWith({
        [`src/${path}`]: 'export const x = 1\n',
        'src/order/order-repo.ts': `import { x } from '${to}'\nexport const r = x\n`,
      }),
      `${REPO} (§4): src/order/order-repo.ts:1 imports src/${path}`,
    )
})

test('the logic of a slice that imports the interface fails', () => {
  for (const [path, to] of [
    ['components/card.tsx', '#/components/card'],
    ['routes/index.tsx', '#/routes/index'],
    ['order/use-order.ts', './use-order'],
  ])
    assertFails(
      appWith({
        [`src/${path}`]: 'export const x = 1\n',
        'src/order/order.ts': `import { x } from '${to}'\nexport const r = x\n`,
      }),
      `${LOGIC} (§4): src/order/order.ts:1 imports src/${path}`,
    )
})

test('the interface files of a slice, and its data access, are no logic file', () => {
  assertPasses(
    appWith({
      'src/db/index.ts': 'export const db = 1\n',
      'src/components/card.tsx': 'export const card = 1\n',
      'src/order/order-repo.ts': `import { db } from '#/db/index'\nexport const r = db\n`,
      'src/order/order.ts': `import { r } from './order-repo'\nexport const o = r\n`,
      'src/order/order-page.tsx': `import { card } from '#/components/card'\nexport const p = card\n`,
      'src/order/use-order.ts': `import { card } from '#/components/card'\nexport const u = card\n`,
      'src/order/order-queries.ts': `import { card } from '#/components/card'\nexport const q = card\n`,
    }),
  )
})

// ---- the repository of another slice ----

const X = 'export const x = 1\nexport type X = 1\n'
const SERVED = { 'src/order/order.ts': X, 'src/order/order-repo.ts': X }
const importing = (file) =>
  `import { x } from '#/${file}'\nexport const y = x\n`

test('an import of the repository of another slice fails, whichever file has it', () => {
  const callers = [
    'invoice.ts',
    'invoice-repo.ts',
    'invoice-fns.ts',
    'card.tsx',
  ]
  const app = appWith({
    ...SERVED,
    ...Object.fromEntries(
      callers.map((file) => [
        `src/invoice/${file}`,
        importing('order/order-repo'),
      ]),
    ),
  })
  assertFails(
    app,
    ...callers.map(
      (file) =>
        `${CLOSED} (§4): src/invoice/${file}:1 imports src/order/order-repo.ts.`,
    ),
    'Call the service of that slice',
  )
})

test('a re-export, a late import and a namespace of a repository fail too', () => {
  for (const text of [
    `export { x } from '#/order/order-repo'\n`,
    `export * from '#/order/order-repo'\n`,
    `export const y = () => import('#/order/order-repo')\n`,
    `import * as repo from '../order/order-repo.ts'\nexport const y = repo.x\n`,
    `import { type X, x } from '#/order/order-repo'\nexport const y: X = x\n`,
    `import type { X } from '#/order/order-repo'
import { x } from '#/order/order-repo'
export const y: X = x
`,
  ])
    assertFails(
      appWith({ ...SERVED, 'src/invoice/invoice.ts': text }),
      `${CLOSED} (§4): src/invoice/invoice.ts:`,
    )
})

test('a repository closes with a service of its own name, or of its slice', () => {
  const line = {
    'src/order/line-repo.ts': X,
    'src/invoice/invoice.ts': importing('order/line-repo'),
  }
  for (const service of ['order', 'line'])
    assertFails(
      appWith({ ...line, [`src/order/${service}.ts`]: X }),
      `${CLOSED} (§4): src/invoice/invoice.ts:1 imports src/order/line-repo.ts.`,
    )
})

test('a slice with a repository and no service is entered by its repository', () => {
  assertPasses(
    appWith({
      'src/snapshot/snapshot-repo.ts': X,
      // None of these is the service.
      'src/snapshot/snapshot-validators.ts': X,
      'src/snapshot/snapshot-fns.ts': X,
      'src/snapshot/snapshot.test.ts': X,
      'src/snapshot/totals.ts': X,
      'src/invoice/invoice.ts': importing('snapshot/snapshot-repo'),
    }),
  )
})

test('a type of a repository, and every other file of a slice, may be imported', () => {
  assertPasses(
    appWith({
      ...SERVED,
      'src/order/total.ts': X,
      'src/order/order-report.ts': X,
      'src/invoice/invoice.ts': `import type { X } from '#/order/order-repo'
import { type X as Row } from '#/order/order-repo'
export type { X as Order } from '#/order/order-repo'
import { x } from '#/order/order'
import { x as total } from '#/order/total'
import { x as report } from '#/order/order-report'
export const y: [X, Row] = [x, total, report]
`,
    }),
  )
})

test('its own slice and a test may import a repository', () => {
  assertPasses(
    appWith({
      ...SERVED,
      'src/order/refund/refund.ts': importing('order/order-repo'),
      'src/invoice/invoice.test.ts': importing('order/order-repo'),
      'src/test/orders.ts': importing('order/order-repo'),
    }),
  )
})

test('a file named by both settings opens no repository either', () => {
  const caller = 'src/invoice/invoice.ts'
  const app = appWith(
    { ...SERVED, [caller]: importing('order/order-repo') },
    { settings: { compositionRoots: [caller], sharedHomes: [caller] } },
  )
  assertFails(app, `${CLOSED} (§4): ${caller}:1`)
})

test('a repository in a shared home belongs to no slice', () => {
  for (const [home, settings] of [
    ['lib', {}],
    ['content', { sharedHomes: ['src/content'] }],
  ])
    assertPasses(
      appWith(
        {
          [`src/${home}/flag.ts`]: X,
          [`src/${home}/flag-repo.ts`]: X,
          'src/invoice/invoice.ts': importing(`${home}/flag-repo`),
        },
        { settings },
      ),
    )
})

test('a file in a folder that is no slice may import a repository', () => {
  assertPasses(
    appWith({
      ...SERVED,
      'src/integrations/sync.ts': importing('order/order-repo'),
      'src/config/wiring.ts': importing('order/order-repo'),
    }),
  )
})

test('no setting for one file opens a repository', () => {
  const app = appWith(
    { ...SERVED, 'src/invoice/invoice.ts': importing('order/order-repo') },
    {
      settings: {
        compositionRoots: ['src/invoice/invoice.ts'],
        sharedHomes: ['src/order/order-repo.ts'],
      },
    },
  )
  assertFails(app, `${CLOSED} (§4): src/invoice/invoice.ts:1`)
})

test('a shared home that imports a repository has one finding, not two', () => {
  const out = assertFails(
    appWith({ ...SERVED, 'src/lib/late.ts': importing('order/order-repo') }),
    `${HOME} (§4): src/lib/late.ts:1`,
  )
  assert.ok(!out.includes(CLOSED), out)
  const named = assertFails(
    appWith(
      { ...SERVED, 'src/invoice/tax.ts': importing('order/order-repo') },
      { settings: { sharedHomes: ['src/invoice/tax.ts'] } },
    ),
    `${HOME} (§4): src/invoice/tax.ts:1`,
  )
  assert.ok(!named.includes(CLOSED), named)
})

// ---- imports that dependency-cruiser does not report ----

const back = (call) => ({
  'src/a.ts': `export const all = ${call}\n`,
  'src/parts/b.ts': `import { all } from '../a'\nexport const b = all\n`,
})

test('a loop through a glob or a computed import fails under its own ID', () => {
  for (const call of [
    "import.meta.glob('./parts/*.ts')",
    "import.meta.glob('/src/parts/*.ts', { eager: true })",
    "import.meta.glob(['#/parts/*.{ts,tsx}', '!./parts/c.ts'])",
    '(name: string) => import(`./parts/${name}.ts`)',
  ]) {
    const out = assertFails(appWith(back(call)), `${INDIRECT} (§4): a loop of`)
    assert.ok(!out.includes(`${RULE} (`), out)
  }
})

test('a glob that loads none of its importers passes', () => {
  for (const call of [
    "import.meta.glob(['./parts/*.ts', '!./parts/b.ts'])",
    "import.meta.glob('./parts/*.ts', { query: '?raw', import: 'default' })",
    "import.meta.glob('./parts/*.ts', { as: 'url' })",
    "import.meta.glob('./notes/*.md')",
    "Object.keys(import.meta.glob('./parts/*.ts'))",
    '() => import(`./other`)',
  ])
    assertPasses(
      appWith({ ...back(call), 'src/other.ts': 'export const o = 1\n' }),
    )
})

test('an import whose path nothing can follow is a finding, once for each', () => {
  for (const [call, written] of [
    ['(n: string) => import(n)', 'n'],
    ['(n: string) => import(`${n}`)', '`${n}`'],
    ['(n: string) => import(`./gone/${n}.ts`)', '`./gone/${n}.ts`'],
    ['import.meta.glob([`./${x}/*.ts`])', '[`./${x}/*.ts`]'],
  ])
    assertFails(
      appWith({ 'src/a.ts': `const x = 1\nexport const all = ${call}\n` }),
      `${COMPUTED} (§4): src/a.ts:2 imports ${written}`,
    )
  const app = appWith(
    { 'src/a.ts': 'export const f = (n: string) => import(n)\n' },
    { seed: true },
  )
  assertPasses(app)
  write(app, {
    'src/a.ts':
      'export const f = (n: string) => import(n)\nexport const g = (m: string) => import(m)\n',
  })
  const out = assertFails(app, 'src/a.ts:2 imports m')
  assert.ok(!out.includes('imports n,'), out)
})

test('a computed import in a test, a script or a comment is allowed', () => {
  const call = 'export const f = (n: string) => import(n)\n'
  assertPasses(
    appWith({
      'src/a.test.ts': call,
      'src/test/load.ts': call,
      'scripts/run.mjs': 'const n = "x"\nexport const f = () => import(n)\n',
      'src/b.ts': "// import(n)\nexport const b = 'import(n)'\n",
    }),
  )
})

test('a loop in a folder under src with the name of a build is seen', () => {
  for (const name of ['build', 'dist', 'coverage', '.hidden']) {
    const loop = {
      [`src/order/${name}/a.ts`]: `import { b } from './b'\nexport const a = b\n`,
      [`src/order/${name}/b.ts`]: `import { a } from './a'\nexport const b = a\n`,
    }
    assertFails(appWith(loop), `${INDIRECT} (§4): a loop of 2 files`)
  }
})

test('a loop that the first releases see keeps its ID beside an indirect one', () => {
  const app = appWith({
    'src/a.ts': `import { b } from './b'\nexport const a = [b, import.meta.glob('./parts/*.ts')]\n`,
    'src/b.ts': `import { a } from './a'\nexport const b = a\n`,
    'src/parts/c.ts': `import { a } from '../a'\nexport const c = a\n`,
  })
  runner(app, ['--baseline'])
  write(app, { 'standards-baseline.json': { adopted: ADOPTED } })
  const out = assertFails(app, `${RULE} (§4)`, `${INDIRECT} (§4)`)
  assert.equal(out.split(`${RULE} (§4)`).length, 2, out)
})

test('a loop among ignored files that only a glob reaches is an indirect one', () => {
  const app = appWith({
    'src/a.ts': `export const all = import.meta.glob('./g/*.ts')\n`,
    'src/g/b.ts': `import { c } from './c'\nexport const b = c\n`,
    'src/g/c.ts': `import { b } from './b'\nexport const c = b\n`,
  })
  commitWith(app, '/src/g/')
  const out = assertFails(app, `${INDIRECT} (§4): a loop of 2 files`)
  assert.ok(!out.includes(`${RULE} (`), out)
})

// ---- an ignored build beside its source ----

function built(files, ignored = '*.js\n!eslint.config.js') {
  const app = appWith(files)
  commitWith(app, ignored)
  return app
}

test('an ignored build beside its source does not hide a loop', () => {
  for (const [written, sourceFile, build] of [
    ['./b', 'b.ts', 'b.js'],
    ['./b.js', 'b.ts', 'b.js'],
    ['./b', 'b.tsx', 'b.js'],
    ['./b', 'b.tsx', 'b.jsx'],
    ['./b', 'b.ts', 'b.mjs'],
    ['./b.mjs', 'b.mts', 'b.mjs'],
  ])
    assertFails(
      built(
        {
          'src/a.ts': `import { b } from '${written}'\nexport const a = b\n`,
          [`src/${sourceFile}`]: `import { a } from './a'\nexport const b = a\n`,
          [`src/${build}`]: 'export const b = 1\n',
        },
        'src/*.js\nsrc/*.jsx\nsrc/*.mjs',
      ),
      `${RULE} (§4): a loop of 2 files`,
    )
})

test('an ignored script that is no build of the file beside it stays apart', () => {
  assertPasses(
    built(
      {
        'src/a.ts': `import { b } from './b.mjs'\nimport u from './c.js?url'\nexport const a = [b, u]\n`,
        'src/b.ts': `import { a } from './a'\nexport const b = a\n`,
        'src/b.mjs': 'export const b = 1\n',
        'src/c.ts': `import { a } from './a'\nexport const c = a\n`,
        'src/c.js': 'export const c = 1\n',
      },
      'src/*.js\nsrc/*.mjs',
    ),
  )
})

test('a tracked script beside a type file is the file that runs', () => {
  const files = {
    'src/a.ts': `import { b } from './b.js'\nexport const a = b\n`,
    'src/b.ts': `import { a } from './a'\nexport const b = a\n`,
    'src/b.js': 'export const b = 1\n',
  }
  assertPasses(built(files, '/other/'))
})

const RENAMED_SERVICE = {
  'src/order/order-repo.ts': X,
  'src/order/ordering.ts': importing('order/order-repo'),
  'src/invoice/invoice.ts': importing('order/order-repo'),
}

test('a service with another name than its slice closes the repository it reads', () => {
  for (const caller of ['order/order-fns.ts', 'routes/api/orders.ts'])
    assertFails(
      appWith({
        ...RENAMED_SERVICE,
        [`src/${caller}`]: importing('order/ordering'),
      }),
      `${RENAMED} (§4): src/invoice/invoice.ts:1 imports src/order/order-repo.ts.`,
      'src/order/ordering.ts is the service of that slice',
    )
})

test('a file of a slice that no edge and no route calls is no service', () => {
  assertPasses(appWith(RENAMED_SERVICE))
  // Nor is one that the edge calls and that does not read the repository.
  assertPasses(
    appWith({
      ...RENAMED_SERVICE,
      'src/order/ordering.ts': X,
      'src/order/order-fns.ts': importing('order/ordering'),
    }),
  )
})

test('an import of a general folder fails, and of a shared home passes', () => {
  for (const folder of ['utils', 'helpers', 'shared', 'common', 'misc'])
    assertFails(
      appWith({
        [`src/${folder}/text.ts`]: X,
        'src/order/order.ts': importing(`${folder}/text`),
      }),
      `${GENERAL} (§4): src/order/order.ts:1 imports src/${folder}/text.ts.`,
    )
  assertPasses(
    appWith({
      'src/lib/utils.ts': X,
      'src/order/order.ts': importing('lib/utils'),
    }),
  )
})

test('a test route calls into test support, and into nothing with logic', () => {
  const route = 'src/routes/api/test/seed.ts'
  assertFails(
    appWith({
      'src/order/order.ts': X,
      [route]: importing('order/order'),
    }),
    `${TEST_ROUTE} (§11.1): ${route}:1 imports src/order/order.ts.`,
  )
  const homes = ['test-support/seed', 'testsupport/seed', 'db/client']
  assertPasses(
    appWith({
      ...Object.fromEntries(homes.map((at) => [`src/${at}.ts`, X])),
      'src/order/order.ts': X,
      [route]: `${homes.map((at, i) => `import { x as x${i} } from '#/${at}'`).join('\n')}
import type { X } from '#/order/order'
export const y: X[] = [x0, x1, x2]
`,
    }),
  )
})

const SLICES = 'standards/slice-loop'
// Each file is in no loop, and the two slices are.
const PAIR = {
  'src/order/order.ts': `import { total } from '#/invoice/total'\nexport const order = total\n`,
  'src/order/size.ts': 'export const size = 1\n',
  'src/invoice/total.ts': 'export const total = 1\n',
  'src/invoice/invoice.ts': `import { size } from '#/order/size'\nexport const invoice = size\n`,
}

test('a loop between slices that no file closes is found', () => {
  const out = assertFails(
    appWith(PAIR),
    `${SLICES} (§4)`,
    'src/order/order.ts:1 imports src/invoice/total.ts',
    'src/invoice/invoice.ts:1 imports src/order/size.ts',
  )
  assert.ok(!out.includes(`${RULE} (`), out)
  assertPasses(appWith(PAIR, { seed: true }))
})

test('shared homes, tests and one direction make no loop between slices', () => {
  const { 'src/invoice/invoice.ts': back, ...oneWay } = PAIR
  assertPasses(appWith(oneWay))
  assertPasses(appWith({ ...oneWay, 'src/invoice/invoice.test.ts': back }))
  // What two shared homes, or the interface, share is no slice.
  assertPasses(
    appWith({
      'src/lib/a.ts': `import { e } from '#/error/e'\nexport const a = e\n`,
      'src/lib/b.ts': 'export const b = 1\n',
      'src/error/e.ts': 'export const e = 1\n',
      'src/error/f.ts': `import { b } from '#/lib/b'\nexport const f = b\n`,
    }),
  )
  assertPasses(
    appWith(PAIR, { settings: { sharedHomes: ['src/order/size.ts'] } }),
  )
})

test('a composition root may import its slices, and they never import it back', () => {
  const settings = { compositionRoots: ['src/order/wiring.ts'] }
  const { 'src/order/order.ts': wires, ...rest } = PAIR
  const wired = { ...rest, 'src/order/wiring.ts': wires }
  assertPasses(appWith(wired, { settings }))
  assertFails(
    appWith(
      {
        ...wired,
        'src/invoice/late.ts': `import { order } from '#/order/wiring'\nexport const late = order\n`,
      },
      { settings },
    ),
    `${SLICES} (§4)`,
    'src/invoice/late.ts:1 imports src/order/wiring.ts',
  )
})
