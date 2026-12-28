// The apps that the tests of the import-loop check use, and what they expect of a run.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import {
  commitAll,
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

export const RULE = 'standards/import-loop'
export const INDIRECT = 'standards/indirect-loop'
export const COMPUTED = 'standards/computed-import'
export const HOME = 'standards/shared-home-import'
export const REPO = 'standards/repo-layer-import'
export const LOGIC = 'standards/slice-logic-import'
export const CLOSED = 'standards/slice-repo-import'
export const RENAMED = 'standards/renamed-service-repo-import'
export const GENERAL = 'standards/general-folder'
export const TEST_ROUTE = 'standards/test-route-logic'
// Every app runs the checks that none may switch off.
export const ADOPTED = Object.fromEntries(
  ['agent-files', 'dead-code', 'import-loops']
    .flatMap((name) => readJson(ROOT, `checks/${name}/check.json`).rules)
    .map(({ id }) => [id, 0]),
)
export const source = makeSource()

/** An app with the loop check alone, synced, and seeded from `files` when told to. */
export function appWith(files, { seed = false, settings = {} } = {}) {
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

export function assertPasses(app) {
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 0, out)
}

export function assertFails(app, ...expected) {
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1, `passed, expected ${expected[0]}`)
  for (const text of expected)
    if (text instanceof RegExp) assert.match(out, text)
    else assert.ok(out.includes(text), `missing: ${text}\n${out}`)
  return out
}

export const CLEAN = {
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

/** Commits the app with these ignore rules, before a build writes anything. */
export function commitWith(app, ignored) {
  write(app, { '.gitignore': `node_modules\n${ignored}\n` })
  execFileSync('git', ['-C', app, 'init', '-q'])
  commitAll(app)
}

export const TSCONFIG = {
  compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' },
}

export const WORKSPACE = Object.fromEntries(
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

export const PACKAGES = { packages: ['.', 'apps/web', 'apps/api'] }
