// The import-loop check as an app runs it: through standards:check.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  commitAll,
  leftovers,
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  tempDir,
  write,
} from './support.mjs'

const RULE = 'standards/import-loop'
const INDIRECT = 'standards/indirect-loop'
const COMPUTED = 'standards/computed-import'
const HOME = 'standards/shared-home-import'
const REPO = 'standards/repo-layer-import'
const LOGIC = 'standards/slice-logic-import'
const CLOSED = 'standards/slice-repo-import'
const RENAMED = 'standards/renamed-service-repo-import'
const GENERAL = 'standards/general-folder'
const TEST_ROUTE = 'standards/test-route-logic'
// Every app runs the checks that none may switch off.
const ADOPTED = Object.fromEntries(
  ['agent-files', 'dead-code', 'import-loops']
    .flatMap((name) => readJson(ROOT, `checks/${name}/check.json`).rules)
    .map(({ id }) => [id, 0]),
)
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
      'standards-baseline.json': seed ? {} : { adopted: ADOPTED },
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
        adopted: ADOPTED,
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

/** Commits the app with these ignore rules, before a build writes anything. */
function commitWith(app, ignored) {
  write(app, { '.gitignore': `node_modules\n${ignored}\n` })
  execFileSync('git', ['-C', app, 'init', '-q'])
  commitAll(app)
}

/** A bundle as a build writes it: its imports need not resolve here, and it can loop. */
const BUNDLE = {
  'index.js': `import '@not/installed'\nimport './chunk.js'\n`,
  'chunk.js': `import './index.js'\n`,
}
const inEach = (folders, files) =>
  Object.fromEntries(
    folders.flatMap((folder) =>
      Object.entries(files).map(([file, text]) => [`${folder}/${file}`, text]),
    ),
  )
const PLANTED = {
  'src/a.ts': `import './b'\n`,
  'src/b.ts': `import './a'\n`,
}

test('a build that git ignores is not read, and a loop beside it is', () => {
  const app = appWith(CLEAN)
  commitWith(app, '/orders/*.js\n/bundle/')
  assertPasses(app)
  write(app, inEach(['orders', 'bundle'], BUNDLE))
  assertPasses(app)
  write(app, PLANTED)
  assertFails(app, 'a loop of 2 files', 'src/a.ts:1 imports src/b.ts')
})

test('a build that git does not ignore is read', () => {
  const app = appWith(CLEAN)
  commitWith(app, '/other/')
  write(app, inEach(['orders'], BUNDLE))
  assertFails(app, '1 imports lead to no file', '@not/installed')
})

test('with no repository, or inside an ignored folder, every file is read', () => {
  const files = { ...CLEAN, ...inEach(['orders'], BUNDLE) }
  const alone = appWith({ ...files, '.gitignore': '/orders/\n' })
  rmSync(join(alone, '.git'), { recursive: true })
  assertFails(alone, '@not/installed')

  const outer = tempDir('outer')
  commitWith(outer, '/app/')
  cpSync(alone, join(outer, 'app'), { recursive: true, verbatimSymlinks: true })
  assertFails(join(outer, 'app'), '@not/installed')
})

test('a tracked file counts whatever .gitignore says, and so does a hook', () => {
  const app = appWith({ ...CLEAN, ...PLANTED })
  commitWith(app, '/other/')
  write(app, { '.gitignore': 'node_modules\n/src/\n' })
  assertFails(app, 'src/a.ts:1 imports src/b.ts')

  // A hook of another repository names that one in its environment.
  const { code, out } = runner(app, ['--check'], { GIT_DIR: '/nowhere' })
  assert.equal(code, 1)
  assert.ok(out.includes('src/a.ts:1 imports src/b.ts'), out)
})

test('a loop through an ignored file that the source imports is found', () => {
  // Straight, and by way of a second ignored file.
  for (const generated of [
    { 'src/tree.gen.ts': `export { a } from './a'\n` },
    {
      'src/tree.gen.ts': `export { a } from './more.gen'\n`,
      'src/more.gen.ts': `export { a } from './a'\n`,
    },
  ]) {
    const app = appWith({
      ...CLEAN,
      'src/a.ts': `import { a as b } from './tree.gen'\nexport const a = () => b\n`,
    })
    commitWith(app, '*.gen.ts')
    write(app, generated)
    assertFails(app, `a loop of ${Object.keys(generated).length + 1} files`)
  }

  const app = appWith({ ...CLEAN, 'src/a.ts': `import './tree.gen'\n` })
  commitWith(app, '*.gen.ts')
  write(app, { 'src/tree.gen.ts': `import '@not/installed'\n` })
  assertFails(app, 'src/tree.gen.ts imports @not/installed')
})

test('in a workspace, an ignored build needs no setting until a file imports it', () => {
  const app = appWith(WORKSPACE, {
    settings: { packages: ['apps/web', 'apps/api'] },
  })
  rmSync(join(app, 'src'), { recursive: true })
  commitWith(app, '/apps/api/orders/*.js\n/shipped/\n/seed.js')
  assertPasses(app)
  write(app, {
    ...inEach(['apps/api/orders', 'shipped'], BUNDLE),
    'shipped/package.json': { name: 'shipped' },
    'seed.js': `export { main } from './apps/web/src/main'\n`,
  })
  assertPasses(app)

  // From one package to the build in another, and back.
  write(app, {
    'apps/web/src/lib/x.ts': `import '../../../api/orders/own.js'\nexport const x = 1\n`,
    'apps/api/orders/own.js': `import '../../web/src/main'\n`,
  })
  assertFails(app, 'a loop of 3 files', 'apps/api/orders/own.js')

  // To a file of the root, which the settings do not name.
  write(app, {
    'apps/web/src/lib/x.ts': `export { main as x } from '../../../../seed.js'\n`,
  })
  assertFails(
    app,
    'apps/web/src/lib/x.ts imports seed.js, which git ignores',
    'does not name the root package',
  )
})

const WEB_AND_API = { packages: ['apps/web', 'apps/api'] }
const NO_ROOT = 'does not name the root package'

/** A workspace whose root holds no source, with `files` written after the commit. */
function workspaceWith({ tracked = {}, ignored, files }) {
  const app = appWith({ ...WORKSPACE, ...tracked }, { settings: WEB_AND_API })
  rmSync(join(app, 'src'), { recursive: true })
  commitWith(app, ignored)
  write(app, files)
  return app
}

test('a root config file that leads to an ignored root script stops the check', () => {
  const tracked = { 'tool.config.ts': `import './seed'\n` }
  const looped = {
    tracked: {
      ...tracked,
      'apps/web/src/a.ts': `import '../../../tool.config'\n`,
    },
    ignored: '/seed.ts\n/deep/',
  }
  const seed = { 'seed.ts': `import './apps/web/src/a'\n` }
  assertFails(workspaceWith({ ...looped, files: seed }), NO_ROOT)

  // With no tsconfig.json in the root, and by way of a second ignored file.
  const deep = workspaceWith({
    ...looped,
    files: { 'seed.ts': `import './deep/b'\n`, 'deep/b.ts': '' },
  })
  rmSync(join(deep, 'tsconfig.json'))
  assertFails(deep, NO_ROOT)

  // An import that leads nowhere can hide one.
  assertFails(
    workspaceWith({
      tracked: { 'tool.config.ts': `import '@/seed'\n` },
      ignored: '/seed.ts',
      files: seed,
    }),
    NO_ROOT,
  )

  // A config file that leads to none of them does not.
  assertPasses(
    workspaceWith({
      tracked: { 'tool.config.ts': `import './apps/web/src/main'\n` },
      ignored: '/seed.ts',
      files: seed,
    }),
  )
})

test('a root that the app names may hold ignored scripts alone', () => {
  const app = appWith(WORKSPACE, {
    settings: { packages: ['.', ...WEB_AND_API.packages] },
  })
  rmSync(join(app, 'src'), { recursive: true })
  commitWith(app, '/*.js\n/*.mjs\n/scripts/')
  assertPasses(app)
})

test('a root config file may be compiled in place, and have any name', () => {
  const app = workspaceWith({
    tracked: {
      'shared.config.ts': 'export const s = 1\n',
      '-t.config.ts': `import './shared.config'\n`,
      'apps/web/src/a.ts': `import '../../../shared.config'\n`,
    },
    ignored: '/*.js\n/apps/web/src/*.js',
    files: { 'shared.config.js': '', 'seed.js': '' },
  })
  assertPasses(app)
  // The compiled one leads to an ignored script.
  write(app, { 'shared.config.js': `import './seed.js'\n` })
  assertFails(
    app,
    'shared.config.js imports seed.js, which git ignores',
    NO_ROOT,
  )
  // The reason names the import, also when it leads into a package.
  write(app, {
    'shared.config.js': '',
    '-t.config.ts': `import './apps/web/src/main'\n`,
    'apps/web/src/main.js': '',
  })
  assertFails(
    app,
    '-t.config.ts imports apps/web/src/main.js, which git ignores',
  )
})

test('a package counts unless git ignores its package.json and every script', () => {
  const pkg = {
    'apps/new/package.json': { name: 'new' },
    'apps/new/tsconfig.json': TSCONFIG,
  }
  const unnamed = 'does not name the package apps/new: add it'
  const loop = inEach(['apps/new/src'], {
    'a.ts': `import './b'\n`,
    'b.ts': `import './a'\n`,
  })
  for (const ignored of [
    '/apps/new/package.json',
    '/apps/new/src/',
    '/apps/new/package.json\n/apps/new/src/a.ts',
  ])
    assertFails(workspaceWith({ ignored, files: { ...pkg, ...loop } }), unnamed)
  assertPasses(
    workspaceWith({ ignored: '/apps/new/', files: { ...pkg, ...loop } }),
  )
})

test('a file that imports from an ignored package has to name it', () => {
  const gen = {
    'package.json': { name: 'gen', exports: { './x': './src/x.ts' } },
    'tsconfig.json': TSCONFIG,
    'src/x.ts': `import '../../src/a'\n`,
  }
  const unnamed = 'does not name the package apps/web/gen: add it to "packages"'
  const app = workspaceWith({
    tracked: { 'apps/web/src/a.ts': `import '../gen/src/x'\n` },
    ignored: '/apps/web/gen/',
    files: inEach(['apps/web/gen'], gen),
  })
  assertFails(app, 'apps/web/src/a.ts imports apps/web/gen/src/x.ts', unnamed)

  // By its name, and from a root config file.
  write(app, { 'apps/web/src/a.ts': `import 'gen/x'\n` })
  symlinkSync(join(app, 'apps/web/gen'), join(app, 'node_modules/gen'))
  assertFails(app, unnamed)
  write(app, {
    'apps/web/src/a.ts': '',
    'tool.config.ts': `import './apps/web/gen/src/x'\n`,
  })
  assertFails(app, 'tool.config.ts imports apps/web/gen/src/x.ts', unnamed)
})

test('a repository of its own inside the app is not ignored', () => {
  const app = appWith(CLEAN)
  commitWith(app, '/src/nest/\n/vendor/')
  for (const folder of ['src/nest', 'vendor/deep/nest']) {
    write(
      app,
      inEach([folder], { 'x.ts': `import './y'\n`, 'y.ts': `import './x'\n` }),
    )
    assertPasses(app)
    execFileSync('git', ['-C', join(app, folder), 'init', '-q'])
    assertFails(app, `${folder}/x.ts:1 imports ${folder}/y.ts`)
    rmSync(join(app, folder), { recursive: true })
  }

  const mobile = workspaceWith({
    ignored: '/apps/mob/',
    files: { 'apps/mob/package.json': { name: 'mob' }, 'apps/mob/a.ts': '' },
  })
  assertPasses(mobile)
  execFileSync('git', ['-C', join(mobile, 'apps/mob'), 'init', '-q'])
  assertFails(mobile, 'does not name the package apps/mob')
})

test('the failure says that git gave no answer, and why', () => {
  const app = appWith(CLEAN)
  commitWith(app, '/orders/')
  write(app, inEach(['orders'], BUNDLE))
  // Git's own switch for its tests: the folder belongs to somebody else.
  const refused = {
    GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
    // The machine's own config may trust every folder.
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  }
  const { code, out } = runner(app, ['--check'], refused)
  assert.equal(code, 1)
  assert.match(out, /@not\/installed\n.*Git did not say .*dubious ownership/)
  const trusted = runner(app, ['--check'], {
    ...refused,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: app,
  })
  assert.equal(trusted.code, 0, trusted.out)
})

test('an ignored package that the settings name is still read', () => {
  const app = appWith(WORKSPACE, { settings: PACKAGES })
  commitWith(app, '/other/')
  execFileSync('git', ['-C', app, 'rm', '-rq', '--cached', 'apps/api'])
  write(app, { '.gitignore': 'node_modules\n/apps/api/\n' })
  assertPasses(app)
  write(app, {
    'apps/api/src/lib/x.ts': `import '../main'\nexport const x = 1\n`,
  })
  assertFails(app, 'a loop of 2 files')
})

/** A tracked package `gen` whose scripts are all generated and ignored. */
function appWithGenerated({ tracked, leftOut, inner = [] }) {
  const app = appWith(
    {
      ...WORKSPACE,
      'gen/package.json': { name: 'gen', main: 'dist/i.js' },
      'gen/tsconfig.json': TSCONFIG,
      ...tracked,
    },
    {
      settings: { packages: [...PACKAGES.packages, 'gen', ...inner], leftOut },
    },
  )
  commitWith(app, '/gen/src/\ndist/\nout.js')
  write(app, {
    'gen/src/i.ts': `import './j'\n`,
    'gen/src/j.ts': 'export const j = 1\n',
    'gen/dist/i.js': '',
  })
  symlinkSync(join(app, 'gen'), join(app, 'node_modules/gen'))
  return app
}

test('a named package whose scripts are all generated is read, whoever imports it', () => {
  const uses = `import 'gen'\n`
  for (const setup of [
    { tracked: { 'apps/web/src/a.ts': uses } },
    {
      tracked: { 'old/package.json': { name: 'old' }, 'old/a.ts': uses },
      leftOut: [{ folders: ['old'], reason: 'It goes away next month.' }],
    },
    {},
  ]) {
    const app = appWithGenerated(setup)
    assertPasses(app)
    write(app, { 'gen/src/j.ts': `import './i'\n` })
    assertFails(app, 'gen/src/i.ts:1 imports gen/src/j.ts')
  }
})

test('a named package with one tracked script is not read in full', () => {
  // Read in full, this build would fail the check.
  const build = { 'out.js': `import './gone.js'\n` }
  const app = appWithGenerated({ tracked: { 'gen/tracked.ts': '' } })
  write(app, inEach(['gen'], build))
  assertPasses(app)

  // Also when it lies inside a package that is.
  const outer = appWithGenerated({
    tracked: {
      'gen/inner/package.json': { name: 'inner' },
      'gen/inner/tsconfig.json': TSCONFIG,
      'gen/inner/tracked.ts': '',
    },
    inner: ['gen/inner'],
  })
  write(outer, inEach(['gen/inner'], build))
  assertPasses(outer)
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
