// The check of generated code, with the real generator of TanStack Router.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { Generator, getConfig } from '@tanstack/router-generator'

import { run } from '../checks/generated-code/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const TREE = 'src/routeTree.gen.ts'
const START = `import { tanstackStart } from '@tanstack/react-start/plugin/vite'
export default { plugins: [tanstackStart(OPTIONS)] }
`
const page = (path) =>
  `import { createFileRoute } from '@tanstack/react-router'
export const Route = createFileRoute('${path}')({ component: () => null })
`
// What Start's plugin adds, which the generator alone does not write.
const BLOCK = `
import type { getRouter } from './router.tsx'
declare module '@tanstack/react-start' {
  interface Register {
    ssr: true
    router: Awaited<ReturnType<typeof getRouter>>
  }
}
`

/** An app of Start whose tree is as the generator wrote it. */
async function makeApp({ options = '', config = {}, folder = 'src' } = {}) {
  const app = tempDir('generated-code')
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    'vite.config.ts': START.replace('OPTIONS', options),
    '.gitignore': 'node_modules\n.tanstack\n',
    [`${folder}/routes/__root.tsx`]: `import { createRootRoute } from '@tanstack/react-router'
export const Route = createRootRoute({})
`,
    [`${folder}/routes/index.tsx`]: page('/'),
    [`${folder}/routes/orders.$id.tsx`]: page('/orders/$id'),
  })
  execFileSync('git', ['init', '-q', app])
  mkdirSync(join(app, 'node_modules/@tanstack'), { recursive: true })
  for (const name of ['typescript', '@tanstack/router-generator'])
    symlinkSync(
      join(ROOT, 'node_modules', name),
      join(app, 'node_modules', name),
    )
  await new Generator({
    root: app,
    config: getConfig(
      {
        disableLogging: true,
        tmpDir: join(app, '.tanstack/tmp'),
        routesDirectory: `./${folder}/routes`,
        generatedRouteTree: `./${folder}/routeTree.gen.ts`,
        ...config,
      },
      app,
    ),
  }).run()
  edit(app, `${folder}/routeTree.gen.ts`, (text) => text + BLOCK)
  return app
}

const edit = (app, file, change) => {
  const text = readFileSync(join(app, file), 'utf8')
  const changed = change(text)
  assert.notEqual(changed, text)
  writeFileSync(join(app, file), changed)
}
const messages = async (app) => {
  const { findings, explain } = await run({ app, settings: {} })
  return findings.length > 0 ? explain(findings) : []
}

test('the tree that the generator wrote passes, and the check changes no file', async () => {
  const app = await makeApp()
  // A route whose path is wrong, which the generator corrects in the file.
  const route = join(app, 'src/routes/orders.$id.tsx')
  edit(app, 'src/routes/orders.$id.tsx', (t) => t.replace('/orders/', '/old/'))
  const before = [TREE, 'src/routes/orders.$id.tsx'].map((file) =>
    readFileSync(join(app, file), 'utf8'),
  )
  assert.deepEqual(await messages(app), [])
  assert.equal(readFileSync(join(app, TREE), 'utf8'), before[0])
  assert.equal(readFileSync(route, 'utf8'), before[1])
})

test('a tree edited by hand, and one that is old, are found', async () => {
  const edited = await makeApp()
  edit(edited, TREE, (text) =>
    text.replace("fullPath: '/orders/$id'", "fullPath: '/order/$id'"),
  )
  const [message] = await messages(edited)
  assert.match(message, /^src\/routeTree\.gen\.ts:\d+ .*route-tree-current, §0/)
  assert.ok(message.includes("fullPath: '/orders/$id'"), message)

  const old = await makeApp()
  write(old, { 'src/routes/new.tsx': page('/new') })
  assert.match((await messages(old))[0], /NewRouteImport/)
})

test('a formatter, and the options in the Vite config, make no finding', async () => {
  const app = await makeApp()
  edit(app, TREE, (text) =>
    text
      .replaceAll("'", '"')
      .replace(/ as any\)$/gm, ' as any);')
      .replace(/fullPaths: /, 'fullPaths:\n    | '),
  )
  assert.deepEqual(await messages(app), [])

  const moved = await makeApp({
    folder: 'app',
    options: `{ srcDirectory: 'app', router: { routeFileIgnorePattern: 'orders' }, server: { entry: name } }`,
    config: { routeFileIgnorePattern: 'orders' },
  })
  assert.deepEqual(await messages(moved), [])
  write(moved, { 'app/routes/new.tsx': page('/new') })
  assert.equal((await messages(moved)).length, 1)
})

test('an option that is not written out stops the comparison, and not the check', async () => {
  const app = await makeApp({
    options: '{ router: { virtualRouteConfig: routes } }',
  })
  write(app, { 'src/routes/new.tsx': page('/new') })
  assert.deepEqual(await messages(app), [])
})

test('an app that commits no tree, or has no router, has nothing to compare', async () => {
  const app = await makeApp()
  write(app, {
    '.gitignore': '*.gen.ts\n',
    'src/routes/new.tsx': page('/new'),
  })
  assert.deepEqual(await messages(app), [])
  const plain = tempDir('no-router')
  write(plain, { 'package.json': {} })
  mkdirSync(join(plain, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(plain, 'node_modules/typescript'),
  )
  assert.deepEqual(await messages(plain), [])
})
