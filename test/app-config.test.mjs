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
export default defineConfig({ testDir, forbidOnly: !!process.env.CI, ${config} })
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
  devEngines: { packageManager: { name: 'pnpm', onFail: 'error' } },
  imports: { '#/*': './src/*' },
  scripts: {
    check: 'prettier --check .',
    lint: 'eslint --max-warnings 0',
    typecheck: 'tsc --noEmit',
    test: 'vitest run',
    'test:e2e': 'bddgen && playwright test',
  },
  devDependencies: {
    '@axe-core/playwright': '1.0.0',
    '@tanstack/eslint-config': '1.0.0',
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
const ERROR = (type, before = '') => `${before}
export type ErrorCode = ${type}
export class AppError extends Error {
  readonly code: ErrorCode
}
`
const eslintConfig = (
  blocks = '',
) => `import { tanstackConfig } from '@tanstack/eslint-config'
export default [
  ...tanstackConfig,
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  ${blocks}
]
`
const CONFORMING = {
  'node_modules/@tanstack/eslint-config/package.json': {
    type: 'module',
    exports: './index.js',
  },
  'node_modules/@tanstack/eslint-config/index.js': `export const tanstackConfig = [
  { files: ['**/*.{js,ts,tsx}'], rules: { 'no-var': 'error', 'no-shadow': 'warn', 'sort-imports': 'error', 'no-empty': 'off' } },
]
`,
  'eslint.config.js': eslintConfig(),
  'src/error/app-error.ts': ERROR("'UNKNOWN' | 'CONFLICT'"),
  'src/styles.contrast.test.ts': '',
  'features/steps/a11y.ts': `import AxeBuilder from '@axe-core/playwright'
export const check = (page) => new AxeBuilder({ page }).analyze()
`,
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
    `test: { maxWorkers: CAP, sequence: { shuffle: true }, expect: { requireAssertions: true } }`,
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
  for (const [name, target] of [
    ['typescript', 'typescript'],
    ['eslint', 'eslint10'],
  ])
    symlinkSync(
      join(ROOT, 'node_modules', target),
      join(app, 'node_modules', name),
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
/** Settings that leave the other rules on a script or a config out of a test. */
const without = (...rules) => ({
  rules: Object.fromEntries(
    rules.map((rule) => [`standards/${rule}`, { off: 'not under test' }]),
  ),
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
const SHUFFLE =
  'expect: { requireAssertions: true }, sequence: { shuffle: true }'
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
  // The arguments and the warnings have rules of their own.
  const own = without('lint-warnings', 'gate-arguments')
  const accepts = async (files, settings) =>
    assert.deepEqual(await found(files, { ...own, ...settings }), [])
  const refuses = async (files, expected, settings) =>
    assert.deepEqual(await found(files, { ...own, ...settings }), [expected])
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
    'cross-env CI=1 pnpm exec eslint --format "a || b; c"',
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
      `environment: 'node', maxWorkers: process.env.CI ? 2 : 4, expect: { requireAssertions: true }, sequence: { shuffle: { files: true, tests: true } }`,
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
    vitestWith(
      'maxWorkers: 8, expect: { requireAssertions: true }, sequence: { shuffle: { files: true } }',
    ),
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
    'require-assertions vitest.config.ts#test.expect.requireAssertions',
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

test('a write to a parameter or a variable of the same name changes no config', async () => {
  const vite = ({ before = '', after = '' }) => ({
    ...scripts({ dev: 'vite dev' }),
    'vite.config.ts': `import { defineConfig } from 'vite'
function tidy() {
  return {
    name: 'tidy',
    config(config) {
      if (config.ssr) config.ssr.external = ['pg']
    },
    configResolved: (config) => { delete config.ssr },
  }
}
${before}
const config = defineConfig({ server: { strictPort: true }, plugins: [tidy()] })
${after}
export default config
`,
  })
  await accepts(vite({}))
  await accepts(vite({ after: '{ const config = {}; config.server = 1 }' }))
  const harden = 'function harden(config) { config.server.strictPort = false }'
  await accepts(vite({ before: harden }))
  for (const files of [
    vite({ after: 'config.server = {}' }),
    vite({
      after: 'if (process.env.LAN) { config.server.strictPort = false }',
    }),
    vite({ after: 'function lan() { delete config.server }\nlan()' }),
    vite({ after: 'Object.assign(config, extra)' }),
    // The function gets the config itself.
    vite({ before: harden, after: 'harden(config)' }),
    vite({ after: '[config].forEach((config) => { config.server = {} })' }),
  ])
    await throws(files, /"at":"vite\.config\.ts#server\.strictPort"/)
})

test('gate-arguments', async () => {
  const off = without('lint-warnings', 'gate-script')
  const at = (step) => `gate-arguments package.json#scripts.${step}`
  for (const [step, script] of [
    ['check', 'prettier . --check --log-level warn'],
    ['lint', 'eslint ./ --cache --format json --max-warnings=0 > out.json'],
    ['lint', 'NODE_OPTIONS="--max-old-space-size=4096" eslint . 2>&1'],
    ['lint', 'eslint src && eslint .'],
    ['typecheck', 'tsc --noEmit -p tsconfig.json --pretty false'],
    ['typecheck', 'node node_modules/ts7/bin/tsc -b tsconfig.app.json'],
    ['test', 'CI=1 vitest run --coverage --reporter=dot'],
    ['test', 'vitest'],
    ['test', 'vitest run --sequence.shuffle --sequence.seed 7 --maxWorkers=4'],
    ['test', 'vitest --expect.requireAssertions=true --max-workers 50%'],
    ['typecheck', 'tsc -NoEmit --STRICT --extendedDiagnostics'],
    ['lint', 'NODE_OPTIONS=--max-old-space-size=3584 eslint --color'],
    ['check', 'prettier -c . --cache --cache-location .cache/prettier'],
    ['test:e2e', 'bddgen && playwright test --reporter list -x'],
    ['test:e2e', 'bddgen test --verbose && playwright test --retries 0 -j 2'],
    // gate-script reports this one.
    ['test:e2e', 'bddgen && playwright test --grep @smoke'],
  ])
    await accepts(scripts({ [step]: script }), off)
  for (const [step, script] of [
    ['check', 'prettier --check src'],
    ['check', 'prettier --check . --ignore-path .other'],
    ['lint', 'eslint src/routes'],
    ['lint', 'eslint --version'],
    ['lint', 'eslint -c other.config.js'],
    ['lint', 'eslint --rule "no-var: off"'],
    ['lint', 'eslint --ignore-pattern src/order'],
    ['lint', 'eslint --quiet'],
    ['lint', 'eslint --fix'],
    ['lint', 'pnpm rules src/order'],
    ['typecheck', 'tsc --noEmit src/one.ts'],
    ['typecheck', 'tsc --showConfig'],
    ['test', 'vitest --exclude src/order/order.test.ts'],
    ['test', 'vitest run src/order'],
    ['test', 'vitest list'],
    ['test', 'vitest run --test-name-pattern order'],
    ['test', 'STANDARDS_FINDINGS=/dev/null vitest'],
    ['test', 'cross-env SKIP_DB=1 vitest'],
    ['test', 'export SKIP_DB=1 && vitest'],
    ['test', 'NODE_OPTIONS="--require ./stop.cjs" vitest'],
    ['test:e2e', 'bddgen && playwright test --list'],
    ['test:e2e', 'bddgen && playwright test features/order'],
    ['test:e2e', 'bddgen && E2E_SERVER=dev playwright test'],
    // Each undoes on the command line what a config file sets.
    ['typecheck', 'tsc --noEmit --strict false'],
    ['typecheck', 'tsc --noEmit --skipLibCheck --noImplicitAny false'],
    ['typecheck', 'tsc --noEmit --exactOptionalPropertyTypes false'],
    ['typecheck', 'tsc -noEmit -strict false'],
    ['typecheck', 'tsc --build --dry'],
    ['typecheck', 'tsc --build --clean'],
    ['test', 'vitest --typecheck.only'],
    ['test', 'vitest --expect.requireAssertions=false'],
    ['test', 'vitest --expect.requireAssertions false'],
    ['test', 'vitest --sequence.shuffle=false'],
    ['test', 'vitest --no-sequence.shuffle'],
    ['test', 'vitest --mode skip'],
    ['test', 'vitest --retry 5'],
    ['lint', 'eslint --inspect-config'],
    ['test:e2e', 'bddgen --tags @none && playwright test'],
    ['test:e2e', 'bddgen && bddgen --tags @none && playwright test'],
    ['test:e2e', 'bddgen && playwright test --retries 20'],
    ['test:e2e', 'bddgen && playwright test --repeat-each=0'],
    // A flag that nobody has heard of yet.
    ['lint', 'eslint --some-new-flag'],
  ])
    await refuses(scripts({ [step]: script, rules: 'eslint' }), at(step), off)
  // An app can say why its command still covers everything.
  const stated = (expression) => ({
    ...off,
    values: [
      {
        at: 'package.json#scripts.lint',
        expression,
        value: 'eslint',
        reason: 'the two folders are all the code there is',
      },
    ],
  })
  const folders = scripts({ lint: 'eslint src features' })
  await accepts(folders, stated('eslint src features'))
  const [finding] = (
    await run({
      app: appWith(scripts({ lint: 'eslint --inspect-config' })),
      settings: off,
    })
  ).findings
  assert.match(
    finding.message,
    /not on this check's list.*Remove `--inspect-config`.*"values": \{"at":"package\.json#scripts\.lint","expression":"eslint --inspect-config","value":"eslint","reason":"\?"\}/,
  )
  await throws(folders, /does not hold that expression/, stated('eslint src'))
})

test('lint-warnings', async () => {
  const at = 'lint-warnings '
  await accepts(scripts({ lint: 'eslint . --max-warnings=0' }))
  await refuses(scripts({ lint: 'eslint' }), `${at}package.json#scripts.lint`)
  await refuses(
    scripts({ lint: 'eslint --max-warnings 10' }),
    `${at}package.json#scripts.lint`,
  )
  const unset = {
    'eslint.config.js': eslintConfig().replace("'error'", "'warn'"),
  }
  await refuses(
    unset,
    `${at}eslint.config.js#linterOptions.reportUnusedDisableDirectives`,
  )
  await accepts({
    ...unset,
    ...scripts({
      lint: 'eslint --max-warnings 0 --report-unused-disable-directives',
    }),
  })
})

test('framework-rule', async () => {
  const at = (rule) => `framework-rule eslint.config.js#${rule}`
  const config = (blocks) => ({ 'eslint.config.js': eslintConfig(blocks) })
  // Higher, unknown to the framework, off there too, or one of the four style rules.
  await accepts(
    config(
      "{ rules: { 'no-shadow': 'error', 'no-eval': 'off', 'no-empty': 'off', 'sort-imports': 'off' } }",
    ),
  )
  await refuses(config("{ rules: { 'no-var': 'off' } }"), at('no-var'))
  await refuses(config("{ rules: { 'no-var': 1 } }"), at('no-var'))
  await refuses(
    config("{ rules: { 'no-shadow': ['off', {}] } }"),
    at('no-shadow'),
  )
  const folder = config(
    "{ files: ['src/ui/**'], rules: { 'no-shadow': 'off' } }",
  )
  const files = { ...folder, 'src/ui/badge.tsx': '', 'src/ui/card.tsx': '' }
  await accepts(folder)
  await refuses(files, at('no-shadow'))
  const allow = (...frameworkRules) => ({ frameworkRules })
  const generated = {
    rule: 'no-shadow',
    files: ['src/ui/**'],
    reason: 'generated files',
  }
  await accepts(files, allow(generated))
  // The entry covers its own folder and no other.
  await refuses(
    { ...files, ...config("{ rules: { 'no-shadow': 'off' } }") },
    at('no-shadow'),
    allow(generated),
  )
  await throws({}, /nothing lowers it there/, allow(generated))
  await throws(
    files,
    /needs a "rule" and a "reason"/,
    allow({ rule: 'no-shadow' }),
  )
  // A folder that ESLint leaves out has every rule off.
  await accepts(config("{ ignores: ['src/router.gen.ts'] }"))
  await refuses(
    { ...files, ...config("{ ignores: ['src/ui/**'] }") },
    at('ignores'),
  )
  await refuses({ 'eslint.config.js': null }, 'framework-rule eslint.config.js')
  await refuses(
    {
      'package.json': {
        ...PACKAGE,
        devDependencies: { '@axe-core/playwright': '1.0.0' },
      },
    },
    at('@tanstack/eslint-config'),
  )
  await throws(config('nonsense('), /eslint\.config\.js does not load/)
  await throws(
    {
      'node_modules/@tanstack/eslint-config/package.json': null,
      'node_modules/@tanstack/eslint-config/index.js': null,
    },
    /@tanstack\/eslint-config is not installed/,
  )
})

test('second-library', async () => {
  const needs = (dependencies) => ({
    'package.json': { ...PACKAGE, dependencies },
  })
  await accepts(needs({ 'date-fns': '4.0.0', zod: '4.0.0' }))
  await refuses(needs({ dayjs: '1.0.0' }), 'second-library package.json#dayjs')
})

test('error-codes', async () => {
  const at = 'error-codes src/error/app-error.ts'
  const codes = (type, before) => ({
    'src/error/app-error.ts': ERROR(type, before),
  })
  await accepts(codes("'REAUTH_REQUIRED' | ('RATE_LIMITED' | 'FORBIDDEN')"))
  await accepts(
    codes(
      '(typeof CODES)[number]',
      "export const CODES = ['UNKNOWN', 'VALIDATION'] as const",
    ),
  )
  await accepts(
    codes('keyof typeof STATUS', 'const STATUS = { NOT_FOUND: 404 }'),
  )
  await refuses(codes("'UNKNOWN' | 'TEAPOT'"), `${at}#TEAPOT`)
  await refuses(
    {
      'src/error/app-error.ts': `import type { ErrorCode } from './codes'
export class AppError extends Error {
  constructor(readonly code: ErrorCode) { super(code) }
}
`,
      'src/error/codes.ts': "export type ErrorCode = 'TEAPOT'\n",
    },
    `${at}#TEAPOT`,
  )
  await refuses({ 'src/error/app-error.ts': null }, at)
  await throws(codes('string'), /is not one this check can read/)
})

test('pool-options', async () => {
  const at = (key) => `pool-options src/db/index.ts#${key}`
  const pool = (body, before = '') => ({
    'src/db/index.ts': `import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
${before}
${body}
`,
  })
  const both = 'idleTimeoutMillis: 300_000, connectionTimeoutMillis: 5_000'
  await accepts(pool(`export const db = drizzle(new Pool({ ${both} }))`))
  // standards/pool-config reports a bare connection string.
  await accepts(pool('export const db = drizzle(process.env.DATABASE_URL!)'))
  await accepts(
    pool(
      'const pool = new Pool({ ...sizing(), max: 5 })',
      `const IDLE = { idleTimeoutMillis: 300_000 } as const
function sizing() {
  if (process.env.TEST) return { connectionTimeoutMillis: 1 }
  return { ...IDLE, connectionTimeoutMillis: Number(process.env.WAIT) }
}`,
    ),
  )
  await refuses(pool('new Pool()'), [
    at('idleTimeoutMillis'),
    at('connectionTimeoutMillis'),
  ])
  await refuses(
    pool('new Pool({ idleTimeoutMillis: 1, connectionTimeoutMillis: 0 })'),
    at('connectionTimeoutMillis'),
  )
  await refuses(
    pool('drizzle({ connection: { idleTimeoutMillis: 1 } })'),
    at('connectionTimeoutMillis'),
  )
  await throws(
    pool('export const make = (options) => new Pool(options)'),
    /"at":"src\/db\/index\.ts#idleTimeoutMillis","expression":"options"/,
  )
  // A test's own pool, and a Pool of another package.
  await accepts({
    'src/test/provision.ts': "import { Pool } from 'pg'\nnew Pool({})\n",
    'src/lib/threads.ts': "import { Pool } from 'tinypool'\nnew Pool({})\n",
  })
})

test('accessibility-check', async () => {
  const at = 'accessibility-check '
  await refuses({ 'features/steps/a11y.ts': null }, `${at}features#axe`)
  await refuses(
    {
      'features/steps/a11y.ts':
        "import AxeBuilder from '@axe-core/playwright'\n",
    },
    `${at}features#axe`,
  )
  await refuses({ 'src/styles.contrast.test.ts': null }, `${at}src#contrast`)
})

test('design-system-page', async () => {
  const at = 'design-system-page src/routes/design-system.tsx#'
  const route = (options, path = '/design-system') =>
    `import { createFileRoute, notFound } from '@tanstack/react-router'
import { refuse } from '../lib/refuse'
export const Route = createFileRoute('${path}')({ ${options} })
`
  const guard = 'beforeLoad: () => { if (!flag) throw notFound() }'
  const tested = {
    'src/routes/design-system.http.test.ts':
      "test('404', () => fetch(`${origin}/design-system`))\n",
  }
  const page = (options) => ({ 'src/routes/design-system.tsx': route(options) })
  await accepts({ ...page(guard), ...tested })
  await accepts({
    ...page('beforeLoad: refuse'),
    ...tested,
    'src/lib/refuse.ts':
      "import { notFound } from '@tanstack/react-router'\nexport async function refuse() { throw notFound() }\n",
  })
  await refuses({ ...page('component: Page'), ...tested }, `${at}beforeLoad`)
  await refuses(
    { ...page('beforeLoad: () => signIn() // notFound()\n'), ...tested },
    `${at}beforeLoad`,
  )
  await refuses(page(guard), `${at}test`)
  // A comment or an import of a folder with that name is no request.
  await refuses(
    {
      ...page(guard),
      'features/design.feature': 'Feature: Design\n  # /design-system\n',
      'src/lib/demo.test.ts':
        "import { x } from '#/components/design-system'\n",
    },
    `${at}test`,
  )
  // A parent's guard covers its children, and an open parent is reported once.
  const nested = (parent) => ({
    ...tested,
    'src/routes/_app/design-system/route.tsx': route(
      parent,
      '/_app/design-system',
    ),
    'src/routes/_app/design-system/index.tsx': route(
      'component: Page',
      '/_app/design-system/',
    ),
  })
  await accepts(nested(guard))
  await refuses(
    nested('component: Page'),
    'design-system-page src/routes/_app/design-system/route.tsx#beforeLoad',
  )
})

test('require-assertions and forbid-only', async () => {
  const at = 'require-assertions vitest.config.ts#test.expect.requireAssertions'
  const shuffle = 'maxWorkers: 8, sequence: { shuffle: true }'
  const on = 'expect: { requireAssertions: true }'
  await refuses(vitestWith(shuffle), at)
  await refuses(
    vitestWith(`${shuffle}, expect: { requireAssertions: false }`),
    at,
  )
  await refuses(
    vitestWith(
      `${shuffle}, ${on}, projects: [{ test: { expect: { requireAssertions: false } } }]`,
    ),
    at,
  )
  const only = 'forbid-only playwright.config.ts#forbidOnly'
  const config = (value) => ({
    'playwright.config.ts': playwright({}).replace(
      'forbidOnly: !!process.env.CI,',
      value,
    ),
  })
  for (const value of [
    'forbidOnly: Boolean(process.env.CI),',
    'forbidOnly: true,',
    'forbidOnly: process.env.CI !== undefined,',
  ])
    await accepts(config(value))
  for (const value of [
    '',
    'forbidOnly: false,',
    'forbidOnly: !process.env.CI,',
  ])
    await refuses(config(value), only)
})

test('built-server', async () => {
  const at = 'built-server playwright.config.ts#webServer'
  const serves = (webServer, before = '') =>
    playwrightWith({
      before,
      config: `workers: 1, ${MOTION}, webServer: ${webServer}`,
    })
  const dev = "const dev = process.env.E2E_SERVER === 'dev'\n"
  await accepts(serves("{ command: 'node .output/server/index.mjs' }"))
  await accepts(serves("{ command: 'vite build && vite preview' }"))
  await accepts(
    serves("{ command: dev ? 'vite dev' : 'node server.mjs' }", dev),
  )
  // One server for each worker, from functions that read the variable.
  const perWorker = (test) =>
    serves(
      `[
        ...Array.from({ length: 2 }, (_, worker) => ({ command: serve(worker) })),
      ]`,
      `import { kind } from './src/test/kind.ts'
function serve(worker: number): string {
  if (${test}) {
    return \`vite dev --port \${worker}\`
  }
  return worker === 0 ? 'node build.mjs && node server.mjs' : \`PORT=\${port(worker)} node server.mjs\`
}`,
    )
  const kind = {
    'src/test/kind.ts': `export function kind(env: NodeJS.ProcessEnv = process.env): string {
  return env.E2E_SERVER?.trim().toLowerCase() === 'dev' ? 'dev' : 'built'
}
`,
  }
  await accepts({ ...kind, ...perWorker("kind() === 'dev'") })
  await refuses({ ...kind, ...perWorker("kind() !== 'dev'") }, at)
  await refuses(serves("{ command: 'vite dev' }"), at)
  await refuses(
    serves("[{ command: 'node fake.ts' }, { command: 'vite' }]"),
    at,
  )
  // The default is the server that counts, and so is the one in CI.
  await refuses(
    serves("{ command: process.env.CI ? 'node server.mjs' : 'vite dev' }"),
    at,
  )
  await refuses(
    serves("{ command: process.env.CI ? 'vite dev' : 'node server.mjs' }"),
    at,
  )
  await refuses(
    {
      ...serves("{ command: 'tsx provision.ts && pnpm serve' }"),
      ...scripts({ serve: 'vite dev --strictPort' }),
    },
    at,
  )
  // Set in one branch or the other, and read through a script file.
  await refuses(
    serves(
      'webServer',
      `let webServer
if (isolated()) { webServer = { command: 'node server.mjs' } } else { webServer = { command: 'vite dev' } }`,
    ),
    at,
  )
  await refuses(
    {
      ...serves("{ command: 'bash scripts/serve.sh' }"),
      'scripts/serve.sh': '# starts it\nexec vite dev\n',
    },
    at,
  )
  await accepts({
    ...serves("{ command: 'tsx scripts/serve.ts' }"),
    'scripts/serve.ts': '// Never `vite dev` here.\nserve()\n',
  })
  const hidden = serves('{ command: pick() }')
  await throws(hidden, /"expression":"webServer\.command"/)
  const stated = (value) => ({
    values: [
      {
        at: 'playwright.config.ts#webServer',
        expression: 'webServer.command',
        value,
        reason: 'it starts the built server',
      },
    ],
  })
  await accepts(hidden, stated('build'))
  await refuses(hidden, at, stated('dev'))
})

test('literal-port', async () => {
  await accepts({
    // Data in a unit test, a comment, a shared service, a port from elsewhere.
    'src/lib/address.test.ts':
      "parse('http://localhost:3000')\nserver.listen(0)\n",
    'features/steps/open.ts':
      "// http://localhost:3000\nconst origin = `http://localhost:${port}`\nconst mail = 'http://localhost:8025'\n",
    'src/config/origins.ts': "export const LOCAL = 'http://localhost:3000'\n",
    'scripts/serve.ts':
      "run(`vite preview --port ${port}`)\nconsole.error('set PORT, such as PORT=3000')\nthrow new Error('no PORT=3000')\n",
    'scripts/db.sh': 'PORT=5432 # not --port 3000\n',
  })
  const at = (file) => `literal-port ${file}`
  await refuses(
    scripts({ dev: 'vite dev --strictPort --port 3000' }),
    at('package.json#scripts.dev'),
  )
  await refuses(
    {
      'features/steps/open.ts':
        "const origin = process.env.E2E_URL ?? 'http://localhost:3000'\nconst api = 'http://127.0.0.1:4000/api'\n",
    },
    [at('features/steps/open.ts'), at('features/steps/open.ts')],
  )
  await refuses(
    { 'scripts/serve.sh': 'vite preview --port 3000\n' },
    at('scripts/serve.sh'),
  )
  await refuses(
    { 'scripts/serve.ts': 'createServer().listen(3000)\n' },
    at('scripts/serve.ts'),
  )
  await refuses(
    { 'src/lib/fake.test.ts': 'createServer().listen({ port: 3000 })\n' },
    at('src/lib/fake.test.ts'),
  )
  await refuses(
    {
      ...playwrightWith({
        config: `workers: 1, ${MOTION}, projects: [{ name: 'a', testDir: './checks' }]`,
      }),
      'checks/open.spec.ts': "page.goto('http://localhost:3000')\n",
    },
    at('checks/open.spec.ts'),
  )
})

test('a stated value is asked for again when the code behind it changes', async () => {
  const at = 'playwright.config.ts#workers'
  const files = (cap, body = '') => ({
    ...playwrightWith({
      before: "import { count } from './src/test/count.ts'",
      config: `workers: count(process.env.WORKERS), ${MOTION}`,
    }),
    'src/test/count.ts': `import { MAX } from './max.ts'
export function count(raw?: string) {
  ${body}return Math.min(MAX, Number(raw ?? 1))
}
`,
    'src/test/max.ts': `export const MAX = ${cap}\nexport const OTHER = 1\n`,
  })
  const stated = (source) => ({
    values: [
      {
        at,
        expression: 'count(process.env.WORKERS)',
        value: 4,
        reason: 'it stops at MAX',
        source,
      },
    ],
  })
  // The check prints the entry whole, with the hash to write.
  const printed = await run({ app: appWith(files(4)) }).catch(
    (err) => err.message,
  )
  const [, source] = printed.match(/"source":"([0-9a-f]{12})"/) ?? []
  assert.ok(source, printed)
  await accepts(files(4), stated(source))
  // A comment, the layout and other code of the file say nothing about the value.
  await accepts(files(4, '// one for each core\n\n  '), stated(source))
  await accepts(
    {
      ...files(4),
      'src/test/max.ts': 'export const MAX = 4\nexport const OTHER = 2\n',
    },
    stated(source),
  )
  // The constant two files away has.
  const [changed] = await found(files(64), stated(source))
  assert.match(
    changed,
    /^stated-value playwright\.config\.ts#workers [0-9a-f]{12}$/,
  )
  await refuses(files(4), `stated-value ${at}`, stated())
  // So does the script behind a gate step.
  const script = (text) => ({
    ...scripts({ typecheck: 'bash scripts/types.sh' }),
    'scripts/types.sh': text,
  })
  const entry = (hash) => ({
    values: [
      {
        at: 'package.json#scripts.typecheck',
        expression: 'bash scripts/types.sh',
        value: 'tsc',
        reason: 'it runs tsc in each folder',
        source: hash,
      },
    ],
  })
  const [first] = await found(script('tsc --noEmit\n'), entry('0'))
  const hash = first.split(' ').at(-1)
  await accepts(script('tsc --noEmit\n'), entry(hash))
  assert.equal((await found(script('true\n'), entry(hash))).length, 1)
})

const VITE = ({
  start = '',
  server = 'server: { port: port(), strictPort: true },',
}) => `import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { port } from './scripts/port.ts'
const config = defineConfig(({ command }) => {
  if (command === 'serve') port()
  return { ${server} plugins: [tanstackStart(${start})] }
})
export default config
`
const SLICE = {
  'src/db/index.ts': `import { Pool } from 'pg'
export const db = new Pool({ idleTimeoutMillis: 1, connectionTimeoutMillis: 1 })
`,
  'src/db/schema.ts': 'export const states = []\n',
  'src/order/order-repo.ts': 'export const readOrder = () => null\n',
  'src/order/order.ts': 'export const order = () => null\n',
  'src/order/order-validators.ts': 'export const isOrder = () => true\n',
  'src/theme/theme.ts': 'export const theme = () => null\n',
}

test('import-protection', async () => {
  const at = 'import-protection vite.config.ts#importProtection'
  const denies = (files, more = '') => ({
    ...SLICE,
    'vite.config.ts': VITE({
      start: `{ importProtection: { client: { files: ${files} } ${more} } }`,
    }),
  })
  const all = "['src/db/index.ts', '**/*-repo.ts', 'src/order/order.ts']"
  await accepts(denies(all))
  await accepts(denies("['src/db/**', /src\\/order\\/order(-repo)?\\.ts$/]"))
  await accepts(denies(all, ", behavior: { dev: 'mock', build: 'error' }"))
  // Only a slice with data access has something to keep from the browser.
  await accepts({
    'vite.config.ts': VITE({}),
    'src/theme/theme.ts': SLICE['src/theme/theme.ts'],
  })
  // The plugin set up in a file of its own.
  await accepts({
    ...SLICE,
    'vite.config.ts': `import { plugins } from './vite/plugins.ts'
export default { plugins, server: { strictPort: true } }
`,
    'vite/plugins.ts': `import { tanstackStart } from '@tanstack/react-start/plugin/vite'
export const plugins = [tanstackStart({ importProtection: { client: { files: ${all} } } })]
`,
  })
  await refuses({ ...SLICE, 'vite.config.ts': VITE({}) }, `${at}.client.files`)
  await refuses(
    denies("['src/db/**', '**/*-repo.ts']"),
    `${at}.client.files src/order/order.ts`,
  )
  await refuses(denies(all, ', enabled: false'), at)
  await refuses(denies(all, ", behavior: 'mock'"), at)
  await refuses(denies(all, ", behavior: { build: 'mock' }"), at)
})

test('dev-engines', async () => {
  const at = 'dev-engines package.json#devEngines'
  const engines = (packageManager) => ({
    'package.json': { ...PACKAGE, devEngines: { packageManager } },
  })
  await accepts(engines({ name: 'pnpm' }))
  await accepts(engines([{ name: 'pnpm', version: '11', onFail: 'error' }]))
  await refuses(engines(undefined), at)
  await refuses(engines({ name: 'pnpm', onFail: 'warn' }), at)
  await refuses(engines([{ name: 'pnpm' }, { name: 'npm' }]), at)
})

test('strict-port', async () => {
  const at = 'strict-port vite.config.ts#server.strictPort'
  const dev = (command) => scripts({ dev: command })
  const open = { 'vite.config.ts': VITE({ server: 'server: { host: true },' }) }
  await accepts({ 'vite.config.ts': VITE({}), ...dev('vite dev') })
  await accepts({ ...open, ...dev('vite dev --host --strictPort') })
  await accepts({
    ...open,
    ...dev('node scripts/dev.mjs'),
    'scripts/dev.mjs': "spawn('vite', ['dev', '--strictPort'])\n",
  })
  // A Vite config that only the tests read.
  await accepts({ ...open, 'scripts/build.mjs': "spawn('vite', ['build'])\n" })
  await refuses({ ...open, ...dev('vite dev') }, at)
  await refuses(
    {
      ...open,
      ...dev('node scripts/dev.mjs'),
      'scripts/dev.mjs': "spawn('vite', ['dev'])\n",
    },
    at,
  )
  await refuses(dev('vite dev'), at)
  await refuses(
    {
      ...open,
      ...scripts({ dev: 'vite dev --strictPort', 'dev:lan': 'vite --host' }),
    },
    at,
  )
})

test('smoke-limit', async () => {
  const at = 'smoke-limit package.json#scripts.test:smoke'
  const smoke = (command) => scripts({ 'test:smoke': command })
  const run = 'bddgen && playwright test --grep @smoke'
  await accepts(smoke(`${run} --global-timeout=180000`))
  await accepts(smoke(`${run} --global-timeout 180000`))
  await accepts(smoke('pnpm test:e2e --grep=@smoke --global-timeout=180000'))
  await accepts({
    ...smoke(run),
    ...playwrightWith({
      config: `globalTimeout: process.env.CI ? 180_000 : 0, workers: 1, ${MOTION}`,
    }),
  })
  await refuses(smoke(run), at)
  await refuses(smoke('pnpm test:e2e --grep=@smoke'), at)
  await refuses(smoke(`${run} --global-timeout=0`), at)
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
      'node_modules/@axe-core/playwright/package.json': {},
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
