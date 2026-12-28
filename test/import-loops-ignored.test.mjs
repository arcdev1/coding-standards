// The import-loop check as an app runs it, through standards:check: what git ignores, and
// reads that fail.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  appWith,
  assertPasses,
  assertFails,
  CLEAN,
  commitWith,
  TSCONFIG,
  WORKSPACE,
  PACKAGES,
} from './loop-app.mjs'
import { leftovers, runner, tempDir, write } from './support.mjs'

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
