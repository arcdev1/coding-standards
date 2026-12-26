import assert from 'node:assert/strict'
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  commitAll,
  ESLINTS,
  lint,
  makeApp,
  makeSource,
  only,
  profileChecks,
  readJson,
  runner,
  WIRED,
  write,
} from './support.mjs'

const source = makeSource()
const sync = (app, from = source) => {
  const { code, out } = runner(app, ['--source', from])
  assert.equal(code, 0, out)
  return out
}
const RULES = [...Object.keys(WIRED), 'import-loops'].flatMap((name) =>
  readJson(source, `checks/${name}/check.json`).rules.map((r) => r.id),
)
const CLEAN = {
  adopted: Object.fromEntries(RULES.map((id) => [id, 0])),
  seeded: {},
  exempt: [],
}

const LINT_ALONE = only({ 'tanstack-lint': {} })

/** An app that has adopted the WIRED checks, so --check passes until a test breaks it. */
function adopted({ eslint, files, from } = {}) {
  const app = makeApp({
    eslint,
    files: { 'standards-baseline.json': CLEAN, ...files },
  })
  sync(app, from)
  return app
}

function assertCheck(app, expected) {
  const { code, out } = runner(app, ['--check'])
  if (expected === undefined) assert.equal(code, 0, out)
  else {
    assert.equal(code, 1, `passed, expected ${expected}`)
    assert.match(out, expected)
  }
}

/** Rewrites one of the app's files. */
function edit(app, file, change) {
  const text = readFileSync(join(app, file), 'utf8')
  const next = change(text)
  assert.notEqual(next, text, `the edit of ${file} changed nothing`)
  writeFileSync(join(app, file), next)
}

for (const eslint of ESLINTS) {
  test(`${eslint}: --check passes once the checks are wired in`, () => {
    assertCheck(adopted({ eslint }))
  })

  test(`${eslint}: --check fails when the lint rules are not imported`, () => {
    const app = adopted({ eslint })
    write(app, { 'eslint.config.js': 'export default []\n' })
    assertCheck(app, /tanstack-lint is not wired in/)
  })

  test(`${eslint}: --check fails when a later block turns a rule off or down`, () => {
    for (const level of ['off', 'warn']) {
      const app = adopted({ eslint })
      edit(app, 'eslint.config.js', (text) =>
        text.replace(
          '...standards,',
          `...standards,\n  { files: ['src/**/*.ts'], rules: { 'standards/no-todo': '${level}' } },`,
        ),
      )
      assertCheck(app, /standards\/no-todo is not an error/)
    }
  })

  test(`${eslint}: --check fails when the app ignores a folder a rule covers`, () => {
    const app = adopted({ eslint })
    edit(app, 'eslint.config.js', (text) =>
      text.replace(
        '...standards,',
        "...standards,\n  { ignores: ['features/**'] },",
      ),
    )
    assertCheck(app, /standards\/fixed-wait reaches no file/)
  })
}

test('--check says to install when eslint is missing', () => {
  const app = adopted()
  rmSync(join(app, 'node_modules/eslint'))
  assertCheck(app, /needs eslint, which is not installed/)
})

test('--check fails when no test calls the schema check, or the test is skipped', () => {
  const file = 'src/db/schema-standard.test.ts'
  const app = adopted()
  const wired = readFileSync(join(app, file), 'utf8')
  const set = (text) => writeFileSync(join(app, file), text)

  set('export {}\n')
  assertCheck(app, /postgres-schema is not wired in/)
  set(
    wired.replace(
      'await assertSchemaStandard(',
      '// await assertSchemaStandard(',
    ),
  )
  assertCheck(app, /postgres-schema is not wired in/)
  for (const skipped of [
    'test.skip(',
    'test.todo(',
    'describe.skip(',
    'xtest(',
  ]) {
    set(wired.replace(/^test\(/m, skipped))
    assertCheck(app, /skips the test/)
  }
  set(wired.replace("'schema', async", "'schema', { skip: true }, async"))
  assertCheck(app, /skips the test/)
  // A database-free lane guards its tests this way (2257etc).
  set(wired.replace(/^test\(/m, 'test.skipIf(!process.env.DATABASE_URL)('))
  assertCheck(app)
})

test('--check fails on a hand-edited, missing or extra file in standards/', () => {
  const file = 'standards/tanstack-lint/index.mjs'
  const app = adopted()
  const original = readFileSync(join(app, file), 'utf8')
  edit(app, file, (text) => text.replace("'no-todo'", "'no-todos'"))
  assertCheck(app, /standards\/tanstack-lint\/index\.mjs is hand-edited/)
  rmSync(join(app, file))
  assertCheck(app, /standards\/tanstack-lint\/index\.mjs is missing/)
  writeFileSync(join(app, file), original)
  write(app, { 'standards/mine.mjs': 'export {}\n' })
  assertCheck(app, /standards\/mine\.mjs is not part of the standard/)
})

test('a sync repairs a hand-edited check file', () => {
  const file = 'standards/postgres-schema/schema.sql'
  const app = adopted()
  edit(app, file, (text) => text + '-- mine\n')
  sync(app)
  assertCheck(app)
  assert.match(sync(app), /already up to date/)
})

test('line endings do not count as a hand edit', () => {
  const app = adopted()
  edit(app, 'standards/tanstack-lint/index.mjs', (text) =>
    text.replaceAll('\n', '\r\n'),
  )
  assertCheck(app)
})

test('a check is switched off with a reason, and its files go', () => {
  const app = adopted()
  const off = (value) => {
    write(app, {
      '.standards.json': {
        checks: only({ ...WIRED, 'postgres-schema': { off: value } }),
      },
    })
    return runner(app, ['--source', source])
  }
  assert.match(off('').out, /"off" of check postgres-schema is the reason/)
  assert.match(off(true).out, /"off" of check postgres-schema is the reason/)
  assert.equal(off('DynamoDB, no PostgreSQL').code, 0)
  assert.ok(!existsSync(join(app, 'standards/postgres-schema')))
  // The test that called it goes too, and so do its baseline entries.
  const caller = 'src/db/schema-standard.test.ts'
  write(app, { [caller]: 'export {}\n' })
  assertCheck(app, /names standards\/schema-boolean, which no check here has/)
  assert.equal(runner(app, ['--baseline']).code, 0)
  assertCheck(app)
  // Turned back on, it needs a sync.
  write(app, { '.standards.json': { checks: only(WIRED) } })
  sync(app)
  assert.ok(existsSync(join(app, 'standards/postgres-schema/index.mjs')))
})

test('a check every app runs cannot be switched off, and --baseline records loops', () => {
  const app = adopted({
    files: {
      'src/a.ts': `import './b'\n`,
      'src/b.ts': `import './a'\n`,
      'standards-baseline.json': {},
    },
  })
  write(app, {
    '.standards.json': {
      checks: { ...only(WIRED), 'import-loops': { off: 'too many loops' } },
    },
  })
  const refused = runner(app, ['--source', source])
  assert.equal(refused.code, 1)
  assert.match(
    refused.out,
    /switches off import-loops, which every app runs[^]*--baseline/,
  )
  assert.ok(existsSync(join(app, 'standards/import-loops/index.mjs')))
  assertCheck(app, /changed check import-loops since the last sync/)

  // Another check may still be off, and the loops go in the baseline.
  write(app, { '.standards.json': { checks: LINT_ALONE } })
  write(app, { 'src/db/schema-standard.test.ts': 'export {}\n' })
  sync(app)
  assert.ok(!existsSync(join(app, 'standards/postgres-schema')))
  const seeded = runner(app, ['--baseline'])
  assert.equal(seeded.code, 0, seeded.out)
  assert.match(seeded.out, /import-loop: adopted with 2/)
  assertCheck(app)
})

test('--init says how to switch off a check, unless every app runs it', () => {
  const app = makeApp({ files: { '.standards.json': {} } })
  for (const name of ['dependency-cruiser', 'typescript'])
    rmSync(join(app, 'node_modules', name))
  const { out } = runner(app, ['--init', '--source', source])
  assert.match(out, /\[to do\] import-loops/)
  assert.doesNotMatch(out, /"import-loops": \{ "off"/)
  assert.match(out, /"ci-workflows": \{ "off"/)
})

test('--check asks for a sync when .standards.json switched a check off since', () => {
  const app = adopted()
  write(app, {
    '.standards.json': {
      checks: only({ ...WIRED, 'postgres-schema': { off: 'none' } }),
    },
  })
  assertCheck(app, /changed check postgres-schema since the last sync/)
})

test('a check no profile has, or a typo in "off", stops the sync', () => {
  const app = adopted()
  write(app, {
    '.standards.json': { checks: { 'postgres-shema': { off: 'x' } } },
  })
  assert.match(runner(app, ['--source', source]).out, /no profile names/)
  write(app, { '.standards.json': { checks: { nothing: {} } } })
  assert.match(
    runner(app, ['--source', source]).out,
    /check "nothing" does not exist/,
  )
})

test('a file upstream drops is removed from the app', () => {
  const from = makeSource()
  write(from, { 'checks/postgres-schema/extra.sql': 'SELECT 1\n' })
  const manifest = 'checks/postgres-schema/check.json'
  const { files, ...rest } = readJson(from, manifest)
  write(from, { [manifest]: { ...rest, files: [...files, 'extra.sql'] } })
  commitAll(from)
  const app = makeApp()
  sync(app, from)
  assert.ok(existsSync(join(app, 'standards/postgres-schema/extra.sql')))
  sync(app)
  assert.ok(!existsSync(join(app, 'standards/postgres-schema/extra.sql')))
})

test('a manifest cannot name Markdown, or a file outside its folder', () => {
  for (const file of ['notes.md', 'README.MD', '../core.mjs', 'a/b.mjs']) {
    const from = makeSource()
    const manifest = 'checks/postgres-schema/check.json'
    write(from, { [manifest]: { ...readJson(from, manifest), files: [file] } })
    commitAll(from)
    assert.match(
      runner(makeApp(), ['--source', from]).out,
      /lists a file it cannot ship/,
      file,
    )
  }
})

test('a change to a check moves the pinned commit', () => {
  const from = makeSource()
  const app = makeApp()
  sync(app, from)
  const before = readJson(app, '.standards-version').sha
  edit(from, 'checks/tanstack-lint/index.mjs', (text) => text + '// v2\n')
  commitAll(from)
  sync(app, from)
  assert.notEqual(readJson(app, '.standards-version').sha, before)
})

test('the baseline refuses growth, a missing reason, and a file that is gone', () => {
  const app = adopted({ files: { 'src/a.ts': 'export const a = 1\n' } })
  const rule = 'standards/no-todo'
  const baseline = (change) =>
    write(app, { 'standards-baseline.json': { ...CLEAN, ...change } })

  baseline({ seeded: { [rule]: { 'src/a.ts': 1 } } })
  assertCheck(app, /lists 1 seeded violations and was adopted with 0/)
  baseline({ exempt: [{ rule, at: 'src/a.ts', count: 1 }] })
  assertCheck(app, /has no reason/)
  baseline({
    exempt: [{ rule, at: 'src/gone.ts', count: 1, reason: 'a tool writes it' }],
  })
  assertCheck(app, /lists src\/gone\.ts, which is gone/)
  baseline({ adopted: {} })
  assertCheck(app, /does not record any rule yet/)
})

for (const eslint of ESLINTS) {
  test(`${eslint}: --baseline seeds a rule once, then only lowers it`, () => {
    const app = makeApp({
      eslint,
      files: {
        '.standards.json': { checks: LINT_ALONE },
        'src/a.ts': '// TODO: one\n// TODO: two\nexport const a = 1\n',
      },
    })
    sync(app)
    const rule = 'standards/no-todo'
    const read = () => readJson(app, 'standards-baseline.json')

    assert.match(runner(app, ['--baseline']).out, /no-todo: adopted with 2/)
    assert.equal(read().adopted[rule], 2)
    assert.deepEqual(read().seeded, { [rule]: { 'src/a.ts': 2 } })
    assertCheck(app)

    // New code is not seeded, in a new file or an old one.
    write(app, {
      'src/a.ts':
        '// TODO: one\n// TODO: two\n// TODO: three\nexport const a = 1\n',
      'src/b.ts': '// TODO: new\nexport const b = 1\n',
    })
    runner(app, ['--baseline'])
    assert.deepEqual(read().seeded, { [rule]: { 'src/a.ts': 2 } })

    write(app, { 'src/a.ts': '// TODO: one\nexport const a = 1\n' })
    assert.match(runner(app, ['--baseline']).out, /no-todo: 2 → 1/)
    assert.deepEqual(read().seeded, { [rule]: { 'src/a.ts': 1 } })
    assert.equal(read().adopted[rule], 2)

    // An exempt entry covers its count, so it is not seeded as well.
    write(app, { 'src/a.ts': 'export const a = 1\n' })
    runner(app, ['--baseline'])
    assert.deepEqual(read().seeded, {})
  })
}

test('an exempt entry written before the first --baseline is not seeded too', () => {
  const rule = 'standards/named-export'
  const exempt = [
    { rule, at: 'src/plugin.ts', count: 1, reason: 'Nitro loads the default' },
  ]
  const app = makeApp({
    files: {
      '.standards.json': { checks: LINT_ALONE },
      'standards-baseline.json': { exempt },
      'src/plugin.ts': 'export default function plugin() {}\n',
      'src/order.ts': 'export default function order() {}\n',
    },
  })
  sync(app)
  assert.equal(runner(app, ['--baseline']).code, 0)
  const baseline = readJson(app, 'standards-baseline.json')
  assert.equal(baseline.adopted[rule], 1)
  assert.deepEqual(baseline.seeded, { [rule]: { 'src/order.ts': 1 } })
  assert.deepEqual(baseline.exempt, exempt)
  assertCheck(app)
  assert.equal(lint(app)[rule], undefined)
})

test('--init on a new app syncs, says what to do, and edits nothing of its own', () => {
  const app = makeApp({
    files: {
      'eslint.config.js': 'export default []\n',
      'src/db/schema-standard.test.ts': 'export {}\n',
      '.prettierignore': 'dist\n',
    },
  })
  const own = ['package.json', 'eslint.config.js', '.prettierignore']
  const before = own.map((f) => readFileSync(join(app, f), 'utf8'))
  const { code, out } = runner(app, ['--init', '--source', source])
  assert.equal(code, 0, out)
  assert.ok(existsSync(join(app, 'standards/tanstack-lint/index.mjs')))
  assert.deepEqual(
    own.map((f) => readFileSync(join(app, f), 'utf8')),
    before,
  )
  for (const line of [
    '"standards:check": "node scripts/standards-sync.mjs --check"',
    'pnpm add -D eslint pg vitest',
    '/standards/',
    "import standards from './standards/tanstack-lint/index.mjs'",
    'await assertSchemaStandard({ client: db.$client })',
    'node scripts/standards-sync.mjs --baseline',
    'pnpm standards:check',
  ])
    assert.ok(out.includes(line), `missing: ${line}\n${out}`)
})

test('--init syncs an app the runner before 5.0 set up', () => {
  const app = adopted()
  const { checks, ...old } = readJson(app, '.standards-version')
  assert.ok(checks)
  write(app, { '.standards-version': old })
  rmSync(join(app, 'standards'), { recursive: true })
  const { out } = runner(app, ['--init', '--source', source])
  assert.match(out, /tanstack-lint: ESLint rules/)
  assert.ok(existsSync(join(app, 'standards/tanstack-lint/index.mjs')))
})

test('--init reports an adopted app as done', () => {
  const app = adopted({
    files: {
      'package.json': {
        name: 'app',
        type: 'module',
        scripts: {
          'standards:sync': 'node scripts/standards-sync.mjs',
          'standards:check': 'node scripts/standards-sync.mjs --check',
        },
        devDependencies: {
          eslint: '1',
          pg: '1',
          vitest: '1',
          'dependency-cruiser': '1',
          typescript: '1',
        },
      },
      '.prettierignore':
        'CODING_STANDARDS.md\nCODING_STANDARDS.*.md\n.standards-version\nscripts/standards-sync.mjs\nstandards/\n',
      '.github/workflows/ci.yml': '- run: pnpm standards:check\n',
    },
  })
  const { out } = runner(app, ['--init'])
  assert.doesNotMatch(out, /\[to do\]/)
  assert.match(out, /Everything is in place/)
})

// What a sync brings to an app of each stack, whatever its other tests switch off.
for (const [profile, names] of Object.entries({
  'tanstack-start': [
    'tanstack-lint',
    'postgres-schema',
    'import-loops',
    'ci-workflows',
    'migrations',
    'permission-census',
    'app-config',
  ],
  'capacitor-pwa': ['import-loops', 'ci-workflows', 'migrations'],
  'python-fastapi': ['ci-workflows'],
  'kotlin-spring': [],
  'rust-cli': [],
}))
  test(`${profile}: a sync brings its checks, and --init names their packages`, () => {
    assert.deepEqual(profileChecks(profile), names)
    const app = makeApp({
      files: { '.standards.json': { profiles: [profile] } },
    })
    sync(app)
    const folder = join(app, 'standards')
    assert.deepEqual(
      existsSync(folder) ? readdirSync(folder).sort() : [],
      [...names].sort(),
    )
    const { out } = runner(app, ['--init'])
    const install = out.match(/pnpm add -D (.*)/)?.[1].split(' ') ?? []
    for (const name of names) {
      const { files, packages } = readJson(source, `checks/${name}/check.json`)
      for (const file of files)
        assert.ok(existsSync(join(folder, name, file)), `${name}/${file}`)
      for (const pkg of packages)
        assert.ok(install.includes(pkg), `${pkg} is not in: ${install}`)
    }
  })

/** A source with one more check, of the kind --check runs itself. */
function withRunCheck({ packages = [], code } = {}) {
  const from = makeSource()
  write(from, {
    'checks/words/check.json': {
      name: 'words',
      title: 'No forbidden word',
      files: ['index.mjs'],
      packages,
      wiring: { kind: 'run' },
      settings: [],
      rules: [{ id: 'standards/word', section: '3' }],
    },
    'checks/words/index.mjs':
      code ??
      `import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
export function run({ app, settings }) {
  const file = join(app, 'words.txt')
  if (!existsSync(file)) throw new Error('there is no words.txt')
  const findings = readFileSync(file, 'utf8').split(/\\s+/)
    .filter((word) => word.startsWith(settings.prefix))
    .map((at) => ({ rule: 'standards/word', at }))
  return { findings, explain: (fresh) => [\`new: \${fresh.map((f) => f.at)}\`] }
}
`,
  })
  commitAll(from)
  return from
}

test('--check runs a check of the "run" kind and holds it to the baseline', () => {
  const app = adopted({
    files: {
      '.standards.json': {
        checks: { ...LINT_ALONE, words: { prefix: 'x' } },
      },
      'words.txt': 'a xa xb xb',
    },
    from: withRunCheck(),
  })
  assertCheck(app, /does not record standards\/word/)
  assert.match(
    runner(app, ['--baseline']).out,
    /standards\/word: adopted with 3/,
  )
  assertCheck(app)
  write(app, { 'words.txt': 'a xa xb xb xc' })
  assertCheck(app, /new: xc\n/)
  write(app, { 'words.txt': 'a xa xb xb xb' })
  assertCheck(app, /new: xb,xb,xb\n/)
  // One leaving does not make room for another.
  write(app, { 'words.txt': 'a xc xb xb' })
  assertCheck(
    app,
    /new: xc\n[^]*allows more of standards\/word than there is, at xa/,
  )
  assert.equal(runner(app, ['--baseline']).code, 0)
  assertCheck(app, /new: xc\n/)
  const { seeded } = readJson(app, 'standards-baseline.json')
  assert.deepEqual(seeded, { 'standards/word': { xb: 2 } })
  // A check that cannot judge the app fails, and never passes in silence.
  rmSync(join(app, 'words.txt'))
  assertCheck(app, /words could not judge this app: there is no words\.txt/)
  assert.equal(runner(app, ['--baseline']).code, 1)
})

test('a "run" check that breaks its contract fails --check and --baseline', () => {
  const finding = `{ rule: 'standards/wrod', at: 'a' }`
  for (const [returned, expected] of [
    [
      `{ findings: [${finding}] }`,
      /words reported standards\/wrod, which its check\.json does not list/,
    ],
    ['{}', /words returned no findings array/],
    ['undefined', /words returned no findings array/],
  ]) {
    const app = adopted({
      files: {
        '.standards.json': {
          checks: { words: {}, ...LINT_ALONE },
        },
      },
      from: withRunCheck({ code: `export const run = () => (${returned})\n` }),
    })
    assertCheck(app, expected)
    const { code, out } = runner(app, ['--baseline'])
    assert.equal(code, 1)
    assert.match(out, expected)
  }
})

test('--check fails when a pinned package is missing or of another major', () => {
  const app = adopted({
    files: {
      '.standards.json': {
        checks: { words: { prefix: 'x' }, ...LINT_ALONE },
      },
      'words.txt': 'a',
    },
    from: withRunCheck({ packages: ['@scope/tool@2.1.0'] }),
  })
  const { out } = runner(app, ['--init'])
  assert.match(out, /pnpm add -D eslint .*@scope\/tool@2\.1\.0/)
  runner(app, ['--baseline'])
  assertCheck(app, /words needs @scope\/tool@2\.1\.0, and none is installed/)
  const install = (version) =>
    write(app, { 'node_modules/@scope/tool/package.json': { version } })
  install('3.0.0')
  assertCheck(app, /and 3\.0\.0 is installed/)
  install('2.4.0')
  runner(app, ['--baseline'])
  assertCheck(app)
})

test('--check opens no network connection', () => {
  const app = adopted()
  write(app, {
    'no-network.cjs': `const refuse = () => { throw new Error('network used') }
require('node:net').Socket.prototype.connect = refuse
globalThis.fetch = refuse
`,
  })
  const { code, out } = runner(app, ['--check'], {
    NODE_OPTIONS: `--require ${join(app, 'no-network.cjs')}`,
    // No \`gh\` or \`curl\` to shell out to either.
    PATH: '/nonexistent',
  })
  assert.equal(code, 0, out)
})
