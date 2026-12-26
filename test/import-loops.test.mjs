// The import-loop check as an app runs it: through standards:check.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  leftovers,
  makeApp,
  makeSource,
  only,
  readJson,
  runner,
  write,
} from './support.mjs'

const RULE = 'standards/import-loop'
const source = makeSource()

/** An app with the loop check alone, synced, and seeded from `files` when told to. */
function appWith(files, { seed = false, settings = {} } = {}) {
  const app = makeApp({
    files: {
      '.standards.json': {
        checks: only({ 'import-loops': settings }),
      },
      'eslint.config.js': 'export default []\n',
      'src/db/schema-standard.test.ts': 'export {}\n',
      'standards-baseline.json': seed ? {} : { adopted: { [RULE]: 0 } },
      ...files,
    },
  })
  const synced = runner(app, ['--source', source])
  assert.equal(synced.code, 0, synced.out)
  if (seed) {
    const { code, out } = runner(app, ['--baseline'])
    assert.equal(code, 0, out)
  }
  return app
}

function assertPasses(app) {
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 0, out)
}

function assertFails(app, ...expected) {
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1, `passed, expected ${expected[0]}`)
  for (const text of expected)
    if (text instanceof RegExp) assert.match(out, text)
    else assert.ok(out.includes(text), `missing: ${text}\n${out}`)
  return out
}

const CLEAN = {
  'src/order/order.ts': `import type { Money } from '#/money/money'
import css from './order.css?url'
import text from './notes.ts?raw'
import { tool } from 'virtual:tool'
import { host } from 'host-supplied'
import { readFile } from 'node:fs/promises'
export const order = (m: Money) => [m, css, text, tool, host, readFile]
`,
  'src/order/order.css': '.a {}\n',
  'src/order/notes.ts': `import { order } from './order'\nexport const n = order\n`,
  'src/order/order.test.ts': `import { order } from './order'\norder\n`,
  'src/money/money.ts': 'export type Money = number\n',
}

test('an app with no loop passes', () => {
  assertPasses(appWith(CLEAN))
})

const LOOPS = {
  'two files': {
    'src/a.ts': `import { b } from './b'\nexport const a = () => b\n`,
    'src/b.ts': `import { a } from './a'\nexport const b = () => a\n`,
  },
  'a file that imports itself': {
    'src/a.ts': `import * as self from './a'\nexport const a = () => self\n`,
  },
  'across folders, through the alias': {
    'src/order/order.ts': `import { b } from '#/invoice/invoice'\nexport const a = () => b\n`,
    'src/invoice/invoice.ts': `import { a } from '#/order/order'\nexport const b = () => a\n`,
  },
  'a type-only import': {
    'src/a.ts': `import type { B } from './b'\nexport type A = B[]\n`,
    'src/b.ts': `import { type A } from './a'\nexport type B = A | 1\n`,
  },
  'an import() type': {
    'src/a.ts': `export type A = import('./b').B\n`,
    'src/b.ts': `import type { A } from './a'\nexport type B = A | 1\n`,
  },
  'a dynamic import': {
    'src/a.ts': `export const a = () => import('./b')\n`,
    'src/b.ts': `import { a } from './a'\nexport const b = a\n`,
  },
  're-exports': {
    'src/a.ts': `export * from './b'\n`,
    'src/b.ts': `export { x } from './c'\n`,
    'src/c.ts': `import './a'\nexport const x = 1\n`,
  },
  'test helpers outside src': {
    'features/steps/a.ts': `import { b } from './b'\nexport const a = () => b\n`,
    'features/steps/b.ts': `import { a } from './a'\nexport const b = () => a\n`,
  },
  'a page that imports the router, through the generated tree': {
    'src/router.tsx': `import { tree } from './routeTree.gen'\nexport const router = () => tree\n`,
    'src/routeTree.gen.ts': `import { page } from './routes/page'\nexport const tree = [page]\n`,
    'src/routes/page.tsx': `import { router } from '#/router'\nexport const page = () => router\n`,
  },
}

for (const [name, files] of Object.entries(LOOPS))
  test(`a planted loop fails: ${name}`, () => {
    assertFails(appWith(files), `${RULE} (§4): a loop of`)
  })

test("the generated route tree may name the router's type", () => {
  assertPasses(
    appWith({
      'src/router.tsx': `import { tree } from './routeTree.gen'\nexport const getRouter = () => tree\n`,
      'src/routeTree.gen.ts': `/* eslint-disable */\nimport type { getRouter } from './router.tsx'\nexport const tree = 1\nexport type R = typeof getRouter\n`,
    }),
  )
})

test('a comment in a file does not switch the check off', () => {
  const files = Object.fromEntries(
    Object.entries(LOOPS['two files']).map(([file, text]) => [
      file,
      `/* eslint-disable */\n// @ts-nocheck\n${text}`,
    ]),
  )
  assertFails(appWith(files), 'a loop of 2 files')
})

test('the message names the loop file by file, and the cheapest import to cut', () => {
  const app = appWith({
    'src/a.ts': `import { z } from './z'\nimport { b } from './b'\nexport const a = () => [b, z]\n`,
    'src/b.ts': `import type { C } from './c'\nexport const b = (c: C) => c\n`,
    'src/c.ts': `import { a } from './a'\nexport type C = typeof a\n`,
    'src/z.ts': 'export const z = 1\n',
  })
  assertFails(
    app,
    `a loop of 3 files:
    src/b.ts:1 imports src/c.ts (types only)
    src/c.ts:1 imports src/a.ts
    src/a.ts:2 imports src/b.ts
  Cheapest to cut: src/b.ts:1 imports src/c.ts (types only).`,
  )
})

test('the cheapest import to cut is the one that ends the most loops', () => {
  // hub -> x is in both loops; each way back is in one, and one of them is a type.
  const app = appWith({
    'src/hub.ts': `import { x } from './x'\nexport const hub = () => x\n`,
    'src/x.ts': `import { y } from './y'\nimport type { Z } from './z'\nexport const x = (z: Z) => [y, z]\n`,
    'src/y.ts': `import { hub } from './hub'\nexport const y = () => hub\n`,
    'src/z.ts': `import { hub } from './hub'\nexport type Z = typeof hub\n`,
  })
  const out = assertFails(
    app,
    'Cheapest to cut: src/hub.ts:1 imports src/x.ts.',
  )
  assert.equal(out.match(/Cheapest to cut/g).length, 1)
})

const OLD = {
  'src/a.ts': `import { b } from './b'\nexport const a = () => b\n`,
  'src/b.ts': `import { c } from './c'\nexport const b = () => c\n`,
  'src/c.ts': `import { a } from './a'\nexport const c = () => a\n`,
  'src/d.ts': 'export const d = 1\n',
}

test('a baselined loop passes, and a file outside may import it', () => {
  const app = appWith(OLD, { seed: true })
  assert.deepEqual(readJson(app, 'standards-baseline.json').seeded, {
    [RULE]: {
      'src/a.ts -> src/b.ts': 1,
      'src/b.ts -> src/c.ts': 1,
      'src/c.ts -> src/a.ts': 1,
    },
  })
  assertPasses(app)
  write(app, {
    'src/e.ts': `import { a } from './a'\nexport const e = a\n`,
    'src/c.ts': `import { d } from './d'\n${OLD['src/c.ts']}`,
  })
  assertPasses(app)
})

test('a new import inside a baselined loop fails, and --baseline does not take it', () => {
  const app = appWith(OLD, { seed: true })
  write(app, {
    'src/a.ts': `import type { c } from './c'\nexport type C = typeof c\n${OLD['src/a.ts']}`,
  })
  const expected = [
    'Cheapest to cut: src/a.ts:1 imports src/c.ts (types only).',
    'It adds to an old loop. The baseline allows the 3 imports already there, and no other. With the new ones, 3 files are in the loop.',
  ]
  assertFails(app, ...expected)
  assert.equal(runner(app, ['--baseline']).code, 0)
  assertFails(app, ...expected)
})

test('an import that brings another file into a baselined loop fails', () => {
  const app = appWith(OLD, { seed: true })
  write(app, {
    'src/c.ts': `import { d } from './d'\nexport const useD = d\n${OLD['src/c.ts']}`,
    'src/d.ts': `import { a } from './a'\nexport const d = () => a\n`,
  })
  assertFails(app, 'With the new ones, 4 files are in the loop')
})

test('a baselined loop only shrinks', () => {
  const app = appWith(OLD, { seed: true })
  write(app, { 'src/c.ts': 'export const c = 1\n' })
  assertFails(app, /allows more of standards\/import-loop than there is/)
  assert.match(runner(app, ['--baseline']).out, /import-loop: 3 → 0/)
  assertPasses(app)
  // The same loop, back again, is a new one.
  write(app, { 'src/c.ts': OLD['src/c.ts'] })
  assertFails(app, 'a loop of 3 files')
})

test('an exempt entry needs a reason', () => {
  const app = appWith(LOOPS['two files'])
  const exempt = (reason) =>
    write(app, {
      'standards-baseline.json': {
        adopted: { [RULE]: 0 },
        exempt: ['src/a.ts -> src/b.ts', 'src/b.ts -> src/a.ts'].map((at) => ({
          rule: RULE,
          at,
          reason,
        })),
      },
    })
  exempt(undefined)
  assertFails(app, /has no reason/)
  exempt('the plugin loads both by name')
  assertPasses(app)
})

// A tool that reads too little would otherwise find no loop and pass.
test('the check fails when an alias or a path leads nowhere', () => {
  for (const specifier of ['#/gone', './gone', '@/a', '~/a', 'lib/a']) {
    const app = appWith({
      'src/a.ts': `import { x } from '${specifier}'\nexport const a = x\n`,
      'src/lib/b.ts': 'export const b = 1\n',
    })
    assertFails(app, `src/a.ts imports ${specifier}`)
    assert.equal(runner(app, ['--baseline']).code, 1)
  }
})

test('the check fails with no tsconfig, no TypeScript, or no source file', () => {
  const noConfig = appWith(CLEAN)
  rmSync(join(noConfig, 'tsconfig.json'))
  assertFails(noConfig, 'there is no tsconfig.json')

  // As dependency-cruiser answers without TypeScript: success, and nothing read.
  const noTypeScript = appWith(CLEAN)
  stub(noTypeScript, { modules: [] })
  assertFails(noTypeScript, /did not read \d+ of \d+ files\. Is typescript/)

  const empty = appWith({})
  for (const path of ['src', 'scripts/other.mjs', 'eslint.config.js'])
    rmSync(join(empty, path), { recursive: true, force: true })
  stub(empty, { modules: [] })
  // The runner itself is a source file, so the app is never quite empty.
  assertFails(empty, /did not read 1 of 1 files/)
})

test('the check fails when the tool reads the files and drops their imports', () => {
  const files = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [
      `src/f${i}.ts`,
      `import { x } from './x'\nexport const f = x\n`,
    ]),
  )
  const app = appWith({ ...files, 'src/x.ts': 'export const x = 1\n' })
  const sources = [
    ...Object.keys(files),
    'src/x.ts',
    'src/db/schema-standard.test.ts',
    'eslint.config.js',
    'scripts/standards-sync.mjs',
  ]
  stub(app, { modules: sources.map((s) => ({ source: s, dependencies: [] })) })
  assertFails(app, 'dependency-cruiser missed 8 of')
})

test('the check fails when dependency-cruiser is missing or another major', () => {
  const app = appWith(CLEAN)
  stub(app, { modules: [], version: '19.0.0' })
  assertFails(app, 'needs dependency-cruiser@18.9.1, and 19.0.0 is installed')
  rmSync(join(app, 'node_modules/dependency-cruiser'), { recursive: true })
  assertFails(app, 'needs dependency-cruiser@18.9.1, and none is installed')
})

const TSCONFIG = {
  compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' },
}

/** Two packages whose `#lib` alias means a different folder in each. */
const WORKSPACE = Object.fromEntries(
  ['apps/web', 'apps/api'].flatMap((folder) => [
    [
      `${folder}/package.json`,
      {
        name: `@work/${folder.slice(5)}`,
        type: 'module',
        imports: { '#lib/*': './src/lib/*.ts' },
        exports: { './main': './src/main.ts' },
      },
    ],
    [`${folder}/tsconfig.json`, TSCONFIG],
    [
      `${folder}/src/main.ts`,
      `import { x } from '#lib/x'\nexport const main = () => x\n`,
    ],
    [`${folder}/src/lib/x.ts`, 'export const x = 1\n'],
  ]),
)
const PACKAGES = { packages: ['.', 'apps/web', 'apps/api'] }

test('a workspace passes, and a loop is named from the root', () => {
  const app = appWith(WORKSPACE, { settings: PACKAGES })
  assertPasses(app)
  write(app, {
    'apps/api/src/lib/x.ts': `import type { main } from '../main'\nexport const x = (m: typeof main) => m\n`,
  })
  assertFails(
    app,
    `a loop of 2 files:
    apps/api/src/lib/x.ts:1 imports apps/api/src/main.ts (types only)
    apps/api/src/main.ts:1 imports apps/api/src/lib/x.ts`,
  )
})

test('a loop between packages fails, by path and by package name', () => {
  const byPath = appWith(
    {
      ...WORKSPACE,
      'apps/web/src/lib/x.ts': `export { main as x } from '../../../api/src/main'\n`,
      'apps/api/src/lib/x.ts': `export { x } from '../../../../tools/seed'\n`,
      'tools/seed.ts': `export { main as x } from '../apps/web/src/main'\n`,
    },
    { settings: PACKAGES },
  )
  assertFails(byPath, 'a loop of 5 files')

  const byName = appWith(
    {
      ...WORKSPACE,
      'apps/web/src/lib/x.ts': `export { main as x } from '@work/api/main'\n`,
      'apps/api/src/lib/x.ts': `import type { main } from '@work/web/main'\nexport const x = (m: typeof main) => m\n`,
    },
    { settings: PACKAGES },
  )
  mkdirSync(join(byName, 'node_modules/@work'))
  for (const name of ['web', 'api'])
    symlinkSync(
      join(byName, 'apps', name),
      join(byName, 'node_modules/@work', name),
    )
  assertFails(byName, 'a loop of 4 files')
})

test('every package folder is listed, or left out with a reason', () => {
  for (const [settings, expected] of [
    [
      { packages: ['.', 'apps/web'] },
      'does not name the package apps/api: add it',
    ],
    [
      { packages: ['apps/web', 'apps/api'] },
      'does not name the root package, and it holds source files',
    ],
    [
      { packages: [...PACKAGES.packages, 'apps/gone'] },
      'names apps/gone, and there is no such folder',
    ],
    [
      { packages: [...PACKAGES.packages, 'apps'] },
      'names apps, and it holds no package.json',
    ],
    [{ packages: ['.', 'apps/web', 'apps/api', 'apps/api'] }, 'twice'],
    [
      { packages: ['.', 'apps/web'], leftOut: [{ folders: ['apps/api'] }] },
      'a "leftOut" entry has no reason',
    ],
    [{ leftOut: [{ folders: ['apps/web'], reason: 'x' }] }, 'lists no folder'],
    [{ packages: [] }, 'lists no folder'],
    [{ package: ['.'] }, '"package" is no setting'],
  ])
    assertFails(appWith(WORKSPACE, { settings }), expected)

  assertPasses(
    appWith(
      {
        ...WORKSPACE,
        'apps/api/src/lib/x.ts': `import '../main'\nimport '#gone/x'\nexport const x = 1\n`,
      },
      {
        settings: {
          packages: ['.', 'apps/web'],
          leftOut: [{ folders: ['apps/api'], reason: 'replaced next month' }],
        },
      },
    ),
  )
})

test('no setting takes the root package out of the check', () => {
  const others = { packages: ['apps/web', 'apps/api'] }
  for (const folder of ['.', './', '', 'apps/..'])
    assertFails(
      appWith(WORKSPACE, {
        settings: { ...others, leftOut: [{ folders: [folder], reason: 'x' }] },
      }),
      '"leftOut" names the root package',
      '--baseline',
    )

  // Nor does leaving out every package, with or without an empty list.
  const all = {
    leftOut: [{ folders: ['apps/web', 'apps/api'], reason: 'later' }],
  }
  for (const settings of [all, { ...all, packages: [] }])
    assertFails(appWith(WORKSPACE, { settings }), '"packages" lists no folder')

  // Nor does a root with no package.json.
  const bare = appWith(WORKSPACE, { settings: others })
  rmSync(join(bare, 'package.json'))
  assertFails(bare, 'does not name the root package')
})

const LOOP = {
  'a.js': `import './b.js'\n`,
  'b.js': `import './a.js'\n`,
}

test('what a test run or a build leaves behind is not read', () => {
  assertPasses(
    appWith({
      ...CLEAN,
      ...leftovers(LOOP),
      'ios/App/App/public/assets/a.js': LOOP['a.js'],
      'ios/App/App/public/assets/b.js': LOOP['b.js'],
      'android/app/src/main/assets/public/a.js': LOOP['a.js'],
      'android/app/src/main/assets/public/b.js': LOOP['b.js'],
    }),
  )

  // The app's own code is, also under such a name.
  for (const folder of ['src/test-results', 'src/coverage-rules', 'reports'])
    assertFails(
      appWith({
        [`${folder}/a.ts`]: `import './b'\n`,
        [`${folder}/b.ts`]: `import './a'\n`,
      }),
      `${folder}/a.ts:1 imports ${folder}/b.ts`,
    )
})

test('a report in a workspace is no source of its root', () => {
  const app = appWith(
    { ...WORKSPACE, ...leftovers({ ...LOOP, 'package.json': {} }) },
    { settings: { packages: ['apps/web', 'apps/api'] } },
  )
  rmSync(join(app, 'src'), { recursive: true })
  assertPasses(app)
})

test('a workspace whose root holds no source does not name the root', () => {
  const app = appWith(WORKSPACE, {
    settings: { packages: ['apps/web', 'apps/api'] },
  })
  assert.ok(existsSync(join(app, 'scripts/standards-sync.mjs')))
  rmSync(join(app, 'src'), { recursive: true })
  assertPasses(app)
  write(app, { 'tools/seed.ts': 'export const seed = 1\n' })
  assertFails(app, 'does not name the root package')
})

test('each package is checked for what could not be read', () => {
  const app = appWith(WORKSPACE, { settings: PACKAGES })
  write(app, { 'apps/api/src/lib/x.ts': `export { y as x } from '#lib/y'\n` })
  assertFails(app, 'in apps/api: 1 imports lead to no file', '#lib/y')
  rmSync(join(app, 'apps/api/tsconfig.json'))
  assertFails(app, 'in apps/api: there is no tsconfig.json')
})

/** Replaces dependency-cruiser by a program that prints a fixed answer. */
function stub(app, { modules, version = '18.9.1' }) {
  const home = join(app, 'node_modules/dependency-cruiser')
  rmSync(home, { recursive: true })
  mkdirSync(home)
  write(home, {
    'package.json': { version, bin: { depcruise: 'cli.cjs' } },
    'cli.cjs': `console.log(${JSON.stringify(JSON.stringify({ modules }))})\n`,
  })
}
