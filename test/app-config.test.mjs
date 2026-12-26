// app-config: what each rule accepts and what it refuses, on small apps.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/app-config/index.mjs'
import {
  ROOT,
  leftovers,
  makeApp,
  makeSource,
  only,
  readJson,
  runner,
  tempDir,
  write,
} from './support.mjs'

const vitest = (body) => `import { defineConfig } from 'vitest/config'
import { availableParallelism } from 'node:os'
import { CAP, limits } from './src/test/cap.ts'
export default defineConfig({ ${body} })
`
const playwright = ({
  before = '',
  bdd = "defineBddConfig({ features: 'features/**/*.feature', tags: 'not @pending' })",
  config = "workers: 1, use: { contextOptions: { reducedMotion: 'reduce' } }",
}) => `import { defineConfig, devices } from '@playwright/test'
import { defineBddConfig } from 'playwright-bdd'
${before}
const testDir = ${bdd}
export default defineConfig({ testDir, ${config} })
`
const FLAGS = {
  strict: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noFallthroughCasesInSwitch: true,
  noUncheckedSideEffectImports: true,
  verbatimModuleSyntax: true,
  paths: { '#/*': ['./src/*'] },
}
const PACKAGE = {
  name: 'app',
  type: 'module',
  packageManager: 'pnpm@11.0.0',
  imports: { '#/*': './src/*' },
  scripts: {
    check: 'prettier --check .',
    lint: 'eslint',
    typecheck: 'tsc --noEmit',
    test: 'vitest run',
    'test:e2e': 'bddgen && playwright test',
  },
}
const COMPONENTS = {
  style: 'new-york',
  rsc: false,
  tsx: true,
  tailwind: { config: '', baseColor: 'zinc', cssVariables: true },
  aliases: {
    components: '#/components',
    utils: '#/lib/utils',
    ui: '#/components/ui',
    lib: '#/lib',
    hooks: '#/hooks',
  },
  iconLibrary: 'lucide',
}
const CONFORMING = {
  'package.json': PACKAGE,
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  '.nvmrc': '24\n',
  'tsconfig.json': { compilerOptions: FLAGS },
  'prettier.config.js': `/** @type {import('prettier').Config} */
const config = { semi: false, singleQuote: true, trailingComma: 'all' }
export default config
`,
  'components.json': COMPONENTS,
  'DESIGN.md': '# Design\n',
  'src/test/cap.ts':
    'export const CAP = 8\nexport const limits = { tests: 4 }\n',
  'src/routes/__root.tsx': `import { createRootRouteWithContext } from '@tanstack/react-router'
import { Failed, Missing } from '../components/boundaries'
export const Route = createRootRouteWithContext<object>()({
  errorComponent: Failed,
  notFoundComponent: () => <Missing />,
})
`,
  'vitest.config.ts': vitest(
    'test: { maxWorkers: CAP, sequence: { shuffle: true } }',
  ),
  'playwright.config.ts': playwright({}),
  'features/order.feature': `Feature: Orders
  @smoke
  Scenario: Place an order
    When the Operator places an order
`,
}

/** An app that keeps every rule; a file in `files` replaces its own, null removes it. */
function appWith(files = {}) {
  const app = tempDir('app-config')
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const all = Object.entries({ ...CONFORMING, ...files })
  write(app, Object.fromEntries(all.filter(([, text]) => text !== null)))
  return app
}

/** What the check finds in it, as "rule at". */
async function found(files, settings) {
  const { findings } = await run({ app: appWith(files), settings })
  return findings.map(
    ({ rule, at }) => `${rule.replace('standards/', '')} ${at}`,
  )
}
const accepts = async (files, settings) =>
  assert.deepEqual(await found(files, settings), [])
const refuses = async (files, expected, settings) =>
  assert.deepEqual(await found(files, settings), [expected].flat())
const throws = (files, message, settings) =>
  assert.rejects(run({ app: appWith(files), settings }), { message })

const scripts = (changes) => ({
  'package.json': { ...PACKAGE, scripts: { ...PACKAGE.scripts, ...changes } },
})
const flags = (changes) => ({
  'tsconfig.json': { compilerOptions: { ...FLAGS, ...changes } },
})
const vitestWith = (body) => ({
  'vitest.config.ts': vitest(`test: { ${body} }`),
})
const playwrightWith = (parts) => ({
  'playwright.config.ts': playwright(parts),
})
const SHUFFLE = 'sequence: { shuffle: true }'
const MOTION = "use: { contextOptions: { reducedMotion: 'reduce' } }"

test('a conforming app has no finding', () => accepts())

test('an app it cannot judge stops the check', async () => {
  const empty = tempDir('app-config-empty')
  await assert.rejects(run({ app: empty }), /no package\.json/)
  write(empty, { 'package.json': {} })
  await assert.rejects(run({ app: empty }), /typescript is not installed/)
  await throws({ 'tsconfig.json': null }, /there is no tsconfig\.json/)
  await throws(
    { 'tsconfig.json': '{ "compilerOptions": ' },
    /tsconfig\.json does not parse/,
  )
  await throws(
    { 'tsconfig.json': { extends: './gone.json' } },
    /tsconfig\.json does not load/,
  )
  await throws({ 'package.json': '{' }, /package\.json is not JSON/)
  await throws({ 'components.json': '{' }, /components\.json is not JSON/)
  await throws(
    { 'vitest.config.ts': 'export default {' },
    /vitest\.config\.ts does not parse/,
  )
  await throws({ 'vitest.config.ts': 'const a = 1\n' }, /has no default export/)
  await throws({ 'src/routes/__root.tsx': null }, /no root route/)
})

test(
  'a file it may not read stops the check',
  { skip: process.getuid?.() === 0 },
  async () => {
    for (const file of ['vitest.config.ts', 'features/order.feature']) {
      const app = appWith()
      chmodSync(join(app, file), 0)
      await assert.rejects(run({ app }), /EACCES/)
      chmodSync(join(app, file), 0o600)
    }
  },
)

test('gate-script', async () => {
  await accepts(
    scripts({
      check: 'pnpm format --check',
      format: 'prettier .',
      lint: 'CI=1 eslint',
      typecheck: 'node node_modules/ts7/bin/tsc --noEmit',
      'build:e2e': 'node scripts/build.ts',
      e2e: 'bddgen && playwright test',
      'test:e2e': 'pnpm build:e2e && pnpm e2e',
    }),
  )
  const at = (step) => `gate-script package.json#scripts.${step}`
  await refuses(scripts({ lint: undefined }), at('lint'))
  await refuses(scripts({ check: 'prettier --write .' }), at('check'))
  await refuses(scripts({ lint: 'eslint . || true' }), at('lint'))
  await refuses(scripts({ test: 'echo none' }), at('test'))
  await refuses(scripts({ 'test:e2e': 'playwright test' }), at('test:e2e'))
  await refuses(
    scripts({ 'test:e2e': 'bddgen && playwright test --grep @smoke' }),
    at('test:e2e'),
  )
  for (const lint of [
    'NODE_OPTIONS="--max-old-space-size=4096" eslint . 2>&1',
    'cross-env CI=1 pnpm exec eslint --rule "a || b; c"',
    'node --import ./hook.mjs node_modules/eslint/bin/eslint.js',
    'dotenv -e .env.test -- eslint',
    'rm -f out.txt; eslint && echo clean',
    'eslint;',
  ])
    await accepts(scripts({ lint }))
  for (const lint of [
    'eslint || echo failed',
    'eslint ; true',
    'eslint; exit 0',
    'eslint | tee out.txt',
    'eslint &',
    'eslint && echo clean || true',
    'echo eslint',
    'rm -rf node_modules/eslint',
    'pnpm rules || true',
    'pnpm rules-quiet',
    'pnpm rules-behind && echo clean',
  ])
    await refuses(
      scripts({
        lint,
        rules: 'eslint',
        'rules-quiet': 'eslint; true',
        'rules-behind': 'eslint &',
      }),
      at('lint'),
    )
  await accepts(scripts({ typecheck: 'tsc --noCheck false' }))
  await refuses(
    scripts({ typecheck: 'tsc --noEmit --noCheck' }),
    at('typecheck'),
  )
  const hidden = scripts({ typecheck: 'bash scripts/types.sh' })
  await throws(hidden, /"at":"package\.json#scripts\.typecheck"/)
  const stated = (value) => ({
    values: [
      {
        at: 'package.json#scripts.typecheck',
        expression: 'bash scripts/types.sh',
        value,
        reason: 'it runs tsc per folder',
      },
    ],
  })
  await accepts(hidden, stated('tsc'))
  await refuses(hidden, at('typecheck'), stated('nothing'))
  await refuses(
    scripts({ typecheck: 'bash scripts/types.sh || true' }),
    at('typecheck'),
    stated('tsc'),
  )
})

test('typescript-flags', async () => {
  await accepts({
    'tsconfig.json': { extends: './tsconfig.base.json' },
    'tsconfig.base.json': { compilerOptions: FLAGS },
  })
  // TypeScript 6 has these two on by default.
  await accepts(
    flags({ strict: undefined, noUncheckedSideEffectImports: undefined }),
  )
  const at = (flag) => `typescript-flags tsconfig.json#${flag}`
  await refuses(
    flags({ verbatimModuleSyntax: undefined }),
    at('verbatimModuleSyntax'),
  )
  await refuses(flags({ strict: false }), at('strict'))
  await accepts(flags({ noCheck: false }))
  await refuses(flags({ noCheck: true }), at('noCheck'))
  await refuses(flags({ strictNullChecks: false }), at('strictNullChecks'))
  await refuses(
    {
      'tsconfig.json': {
        files: [],
        references: [{ path: './tsconfig.app.json' }],
      },
      'tsconfig.app.json': {
        compilerOptions: { ...FLAGS, noUnusedLocals: false },
      },
    },
    'typescript-flags tsconfig.app.json#noUnusedLocals',
  )
})

test('import-alias', async () => {
  await accepts(flags({ paths: { '#/*': ['./src/*'], '@/*': ['./src/*'] } }))
  await refuses(
    flags({ paths: { '@/*': ['./src/*'] } }),
    'import-alias tsconfig.json#paths',
  )
  await refuses(
    { 'package.json': { ...PACKAGE, imports: undefined } },
    'import-alias package.json#imports',
  )
})

test('prettier-config', async () => {
  const settings = { semi: false, singleQuote: true, trailingComma: 'all' }
  await accepts({ 'prettier.config.js': null, '.prettierrc': settings })
  await accepts({
    'prettier.config.js': null,
    'package.json': { ...PACKAGE, prettier: settings },
  })
  const config = (body) => ({
    'prettier.config.js': `export default ${body}\n`,
  })
  await refuses(
    config('{ semi: true, singleQuote: true, trailingComma: "all" }'),
    'prettier-config prettier.config.js#semi',
  )
  await refuses(
    config(
      '{ semi: false, singleQuote: true, trailingComma: "all", overrides: [{ files: "*.ts", options: { semi: true } }] }',
    ),
    'prettier-config prettier.config.js#semi',
  )
  await refuses(
    { 'prettier.config.js': null },
    ['semi', 'singleQuote', 'trailingComma'].map(
      (key) => `prettier-config prettier.config.js#${key}`,
    ),
  )
  await throws(config('"@acme/prettier"'), /shared Prettier config/)
  await throws(
    { 'prettier.config.js': null, '.prettierrc.yaml': 'semi: false\n' },
    /a format this check does not read/,
  )
})

test('package-manager and tool-versions', async () => {
  await accepts(
    scripts({ all: 'npm-run-all lint && pnpx knip', say: 'echo npm' }),
  )
  await refuses(
    scripts({ dev: 'CI=1 npx vite' }),
    'package-manager package.json#scripts.dev',
  )
  await refuses({ 'pnpm-lock.yaml': null }, 'package-manager pnpm-lock.yaml')
  await refuses({ 'yarn.lock': '' }, 'package-manager yarn.lock')
  await refuses({ '.nvmrc': null }, 'tool-versions .nvmrc')
  await refuses(
    { 'package.json': { ...PACKAGE, packageManager: 'pnpm@11' } },
    'tool-versions package.json#packageManager',
  )
})

test('an app in a subfolder uses what its repository root holds', async () => {
  const app = appWith({
    'pnpm-lock.yaml': null,
    '.nvmrc': null,
    'DESIGN.md': null,
  })
  const root = tempDir('app-config-root')
  write(root, {
    'pnpm-lock.yaml': '',
    '.nvmrc': '24\n',
    'DESIGN.md': '# Design\n',
    'docs/adr/0001-old.md': '---\nstatus: superseded by ADR 0002\n---\n',
  })
  const nested = join(root, 'app')
  cpSync(app, nested, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: root })
  const { findings } = await run({ app: nested })
  assert.deepEqual(
    findings.map(({ rule, at }) => [rule, at]),
    [['standards/superseded-adr', '../docs/adr/0001-old.md']],
  )
})

test('components-json', async () => {
  await refuses({ 'components.json': null }, 'components-json components.json')
  await refuses(
    {
      'components.json': {
        ...COMPONENTS,
        style: 'other',
        aliases: { ...COMPONENTS.aliases, ui: '@/components/ui' },
      },
    },
    [
      'components-json components.json#style',
      'components-json components.json#aliases',
    ],
  )
})

test('file-name and file-suffix', async () => {
  const names = (...files) => Object.fromEntries(files.map((f) => [f, '']))
  await accepts(
    names(
      'src/order/order-repo.ts',
      'src/order/order.integration.test.ts',
      'src/order/money.test-d.ts',
      'src/routeTree.gen.ts',
      'src/routes/orders.$orderId.tsx',
      'src/context/service-context.ts',
      'src/service-plan/service-plan.ts',
      'src/env.d.ts',
      'features/steps/order.steps.ts',
      'vitest.mutation.config.ts',
      'docs/diagram.min.js',
      'public/Some_Asset.js',
      '.output/server/Chunk_1.mjs',
    ),
  )
  await refuses(
    names('src/order/OrderForm.tsx'),
    'file-name src/order/OrderForm.tsx',
  )
  await refuses(
    names('src/order/order-service.ts'),
    'file-name src/order/order-service.ts',
  )
  await refuses(
    names('src/order/order.service.ts'),
    'file-suffix src/order/order.service.ts',
  )
  await refuses(
    names('src/order/order.server.ts'),
    'file-suffix src/order/order.server.ts',
  )
  const story = names('src/order/order-form.stories.tsx')
  await refuses(story, 'file-suffix src/order/order-form.stories.tsx')
  await accepts(story, {
    suffixes: [{ suffix: 'stories', reason: 'Storybook globs it' }],
  })
  await throws(story, /needs a "suffix" and a "reason"/, {
    suffixes: [{ suffix: 'stories' }],
  })
})

test('what a test run or a build leaves behind is not read', async () => {
  const files = leftovers({
    'TraceView.server.js': '',
    'order.feature': '@skip\nFeature: Order\n  Scenario: Pay\n',
  })
  await accepts(files)
  // Nor in a repository that does not ignore it.
  const app = appWith(files)
  execFileSync('git', ['init', '-q', app])
  assert.deepEqual((await run({ app })).findings, [])
  await refuses(
    { 'src/test-results/OrderForm.tsx': '' },
    'file-name src/test-results/OrderForm.tsx',
  )
})

test('csrf', async () => {
  const start = "import { createStart } from '@tanstack/react-start'\n"
  const fns = `import { createServerFn } from '@tanstack/react-start'
export const save = createServerFn({ method: 'POST' }).handler(() => {})
`
  await accepts({ 'src/start.ts': start })
  await accepts({ 'src/order/order-fns.ts': fns })
  await accepts({
    'src/start.ts': start,
    'src/order/order-fns.ts': fns,
    'src/edge/csrf.ts': `import { createCsrfMiddleware } from '@tanstack/react-start'
export const csrf = createCsrfMiddleware({})
`,
  })
  await refuses(
    {
      'src/start.ts': start + '// createCsrfMiddleware() belongs here\n',
      'src/order/order-fns.ts': fns,
    },
    'csrf src/start.ts',
  )
})

test('root-boundary', async () => {
  const root = (options) => ({
    'src/routes/__root.tsx': `import { createRootRoute } from '@tanstack/react-router'
import { shared } from '../shared'
export const Route = createRootRoute(${options})
`,
  })
  const at = (key) => `root-boundary src/routes/__root.tsx#${key}`
  await accepts(root('{ errorComponent() {}, notFoundComponent }'))
  await refuses(root('{ errorComponent: Failed }'), at('notFoundComponent'))
  await refuses(
    root('{ errorComponent: undefined, notFoundComponent: Missing }'),
    at('errorComponent'),
  )
  await throws(
    root('{ ...shared, notFoundComponent: Missing }'),
    /"at":"src\/routes\/__root\.tsx#errorComponent","expression":"shared"/,
  )
})

test('design-file and superseded-adr', async () => {
  await refuses({ 'DESIGN.md': null }, 'design-file DESIGN.md')
  const adr = (status) => ({
    'docs/adr/0001-a.md': `# A\n\n${status}\n\nText\n`,
  })
  await accepts(adr('**Status:** Accepted. Supersedes [ADR 0002](0002-b.md)'))
  await accepts(adr('status: accepted; decision 2 superseded by ADR 0003'))
  await accepts(adr('status: superseded in part by ADR 0003'))
  await accepts({
    'docs/adr/superseded/0001-a.md': 'status: superseded by ADR 0002\n',
  })
  for (const status of [
    'status: superseded by ADR 0002',
    '- **Status:** Superseded by [ADR 0002](0002-b.md)',
  ])
    await refuses(adr(status), 'superseded-adr docs/adr/0001-a.md')
})

test('vitest-config', async () => {
  const at = (key) => `vitest-config vitest.config.ts#test.${key}`
  await accepts(vitestWith(`maxWorkers: limits.tests, ${SHUFFLE}`))
  await accepts(
    vitestWith(
      `environment: 'node', maxWorkers: process.env.CI ? 2 : 4, sequence: { shuffle: { files: true, tests: true } }`,
    ),
  )
  await accepts({
    'vitest.config.ts': null,
    'vite.config.ts': `import { defineConfig } from 'vite'
export default defineConfig(({ mode }) => {
  return { test: { maxWorkers: 4, ${SHUFFLE} } }
})
`,
  })
  await accepts({
    'vitest.config.ts': `import { defineConfig, mergeConfig } from 'vitest/config'
import base from './vite.config.ts'
export default mergeConfig(base, defineConfig({ test: { maxWorkers: 4 } }))
`,
    'vite.config.ts': `export default { test: { maxWorkers: 40, ${SHUFFLE} } }\n`,
  })
  await refuses(vitestWith(SHUFFLE), at('maxWorkers'))
  await refuses(vitestWith(`maxWorkers: 16, ${SHUFFLE}`), at('maxWorkers'))
  await refuses(vitestWith(`maxWorkers: '50%', ${SHUFFLE}`), at('maxWorkers'))
  await refuses(
    vitestWith(`...(process.env.DB ? { maxWorkers: 8 } : {}), ${SHUFFLE}`),
    at('maxWorkers'),
  )
  await refuses(
    vitestWith('maxWorkers: 8, sequence: { shuffle: { files: true } }'),
    at('sequence.shuffle'),
  )
  await refuses(
    vitestWith(`environment: 'jsdom', maxWorkers: 8, ${SHUFFLE}`),
    at('environment'),
  )
  await refuses(
    vitestWith(
      `maxWorkers: 8, ${SHUFFLE}, projects: [{ test: { environment: 'jsdom' } }]`,
    ),
    at('environment'),
  )
  const projects = (body) =>
    vitestWith(`maxWorkers: 8, ${SHUFFLE}, projects: [${body}]`)
  await accepts(
    projects(
      `{ test: { name: 'a' } }, { extends: true, test: { maxWorkers: 2, ${SHUFFLE} } }`,
    ),
  )
  await refuses(projects('{ test: { maxWorkers: 32 } }'), at('maxWorkers'))
  await refuses(
    projects('{ extends: true, test: { sequence: { shuffle: false } } }'),
    at('sequence.shuffle'),
  )
  await throws(projects("'packages/*'"), /"expression":"packages\/\*"/)
  await refuses({ 'vitest.config.ts': null }, [
    at('maxWorkers'),
    at('sequence.shuffle'),
  ])
})

test('playwright-config', async () => {
  const at = (key) => `playwright-config playwright.config.ts#${key}`
  const motion = at('use.contextOptions.reducedMotion')
  const project = (use) =>
    `workers: 1, ${MOTION}, projects: [{ name: 'a', use: { ...devices['Desktop Chrome'], ${use} } }]`
  await accepts(playwrightWith({ config: project("locale: 'en'") }))
  await refuses(playwrightWith({ config: MOTION }), at('workers'))
  await refuses(playwrightWith({ config: 'workers: 1' }), motion)
  await refuses(
    playwrightWith({ config: project("contextOptions: { locale: 'en' }") }),
    motion,
  )
  await refuses({ 'playwright.config.ts': null }, [
    at('workers'),
    motion,
    'bdd-config playwright.config.ts#defineBddConfig',
  ])
})

test('use.reducedMotion counts where the installed Playwright has it', async () => {
  const files = playwrightWith({
    config: "workers: 1, use: { reducedMotion: 'reduce' }",
  })
  for (const [types, count] of [
    ['  reducedMotion: ReducedMotion;\n', 0],
    ['  colorScheme: ColorScheme;\n', 1],
  ]) {
    const app = appWith({
      ...files,
      'node_modules/@playwright/test/package.json': { version: '1.0.0' },
      'node_modules/playwright/package.json': {
        exports: { './test': './test.js' },
      },
      'node_modules/playwright/test.js': '',
      'node_modules/playwright/types/test.d.ts': types,
    })
    assert.equal((await run({ app })).findings.length, count)
  }
})

test('bdd-config', async () => {
  const at = 'bdd-config playwright.config.ts#'
  const tags = (...all) => ({
    bdd: `[${all.map((t) => `defineBddConfig({ features: 'f/*.feature', tags: ${t} })`)}]`,
  })
  // Two calls that share the scenarios between them.
  await accepts(
    playwrightWith(
      tags("'not @member and not @pending'", "'@member and not @pending'"),
    ),
  )
  await accepts(playwrightWith(tags("'not (@pending)'")))
  await refuses(
    playwrightWith(tags("'not @member and not @pending'")),
    `${at}defineBddConfig.tags`,
  )
  await refuses(playwrightWith(tags('undefined')), `${at}defineBddConfig.tags`)
  await refuses(
    playwrightWith(tags("'not @pending and not @slow'")),
    `${at}defineBddConfig.tags`,
  )
  await throws(playwrightWith(tags("'not pending &&'")), /not a tag expression/)
  await refuses(
    playwrightWith({
      bdd: "defineBddConfig({ tags: 'not @pending', missingSteps: 'skip-scenario' })",
    }),
    `${at}defineBddConfig.missingSteps`,
  )
  await refuses(
    playwrightWith({ config: `workers: 1, ${MOTION}, grepInvert: /@slow/` }),
    `${at}grep`,
  )
  await accepts(
    playwrightWith({
      config: `workers: 1, ${MOTION}, projects: [{ name: 'a' }, { name: 'b', grep: /@layout/ }]`,
    }),
  )
})

test('skip-tag', async () => {
  await accepts({
    'features/order.feature': `Feature: Orders
  # @skip in a comment
  @pending
  Scenario: Later
    Given a note
      """
      @skip
      """
`,
  })
  const skipped = `Feature: Orders

  @smoke @skip # flaky
  Scenario: Place an order
    When the Operator places an order
`
  const at = 'skip-tag features/order.feature#@skip Scenario: Place an order'
  await refuses({ 'features/order.feature': skipped }, at)
  // The place stays the same when other lines move.
  await refuses(
    {
      'features/order.feature': skipped.replace(
        'Orders\n',
        'Orders\n\n  Scenario: Another\n    Given one\n',
      ),
    },
    at,
  )
})

test('a value only a run could tell stops the check until the app states it', async () => {
  const at = 'vitest.config.ts#test.maxWorkers'
  const files = vitestWith(
    `maxWorkers: pick(availableParallelism()), ${SHUFFLE}`,
  )
  await throws(
    files,
    /"at":"vitest\.config\.ts#test\.maxWorkers","expression":"pick\(availableParallelism\(\)\)"/,
  )
  const stated = (entry) => ({
    values: [
      {
        at,
        expression: 'pick(availableParallelism())',
        value: 8,
        reason: 'it stops at 8',
        ...entry,
      },
    ],
  })
  await accepts(files, stated())
  await refuses(files, `vitest-config ${at}`, stated({ value: 12 }))
  await throws(files, /has no "reason"/, stated({ reason: ' ' }))
  // The code changed, so the statement no longer answers for it.
  await throws(files, /known only when/, stated({ expression: 'pick(4)' }))
  await throws({}, /does not hold that expression there now/, stated())
})

test('a value that may change after it is declared is never guessed', async () => {
  for (const before of [
    'let workers = 1',
    'const all = { workers: 1 }\nall.workers = 20\nconst workers = all.workers',
    'const all = { workers: 1 }\nObject.assign(all, extra)\nconst workers = all.workers',
    'const workers = Number(process.env.WORKERS ?? 1)',
    "const { workers } = JSON.parse('{}')",
  ])
    await throws(
      playwrightWith({ before, config: `workers, ${MOTION}` }),
      /"at":"playwright\.config\.ts#workers"/,
    )
  await accepts(
    playwrightWith({
      before:
        'const all = { workers: 1 } as const\nconst workers = all.workers',
      config: `workers, ${MOTION}`,
    }),
  )
})

test('one rule can be off, with a reason', async () => {
  const files = { 'src/order/OrderForm.tsx': '', 'DESIGN.md': null }
  const rules = (id, off) => ({ rules: { [id]: { off } } })
  await refuses(
    files,
    'design-file DESIGN.md',
    rules('standards/file-name', 'components are PascalCase'),
  )
  await throws(files, /without a reason/, rules('standards/file-name', ''))
  await throws(files, /not a rule of this check/, rules('standards/names', 'x'))
})

test('each message names the file, the fix and the section', async () => {
  const app = appWith({ 'DESIGN.md': null, 'src/order/OrderForm.tsx': '' })
  const { findings, explain } = await run({ app })
  assert.deepEqual(explain(findings), [
    'standards/file-name: src/order/OrderForm.tsx is not in kebab-case. Rename it, such as order-form.tsx (§3)',
    'standards/design-file: DESIGN.md is missing. Record the design system there, in the Google Stitch format (§10.1)',
  ])
})

test('standards:check runs it from where the sync puts it', () => {
  const source = makeSource()
  const { 'DESIGN.md': missing, ...rest } = CONFORMING
  assert.ok(missing)
  const app = makeApp({
    files: {
      ...rest,
      // import-loops runs in every app, so each import leads somewhere.
      'src/components/boundaries.tsx':
        'export const Failed = () => null\nexport const Missing = () => null\n',
      'node_modules/@tanstack/react-router/package.json': {},
      'node_modules/@playwright/test/package.json': {},
      '.standards.json': {
        checks: only({ 'app-config': {} }),
      },
    },
  })
  assert.equal(runner(app, ['--source', source]).code, 0)
  const seeded = runner(app, ['--baseline'])
  assert.equal(seeded.code, 0, seeded.out)
  assert.deepEqual(readJson(app, 'standards-baseline.json').seeded, {
    'standards/design-file': { 'DESIGN.md': 1 },
  })
  assert.equal(runner(app, ['--check']).code, 0)
  rmSync(join(app, '.nvmrc'))
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1)
  assert.match(out, /standards\/tool-versions: \.nvmrc is missing or empty/)
})
