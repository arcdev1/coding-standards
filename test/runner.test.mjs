import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  commitAll,
  ESLINTS,
  HEADER_EDITS,
  lint,
  makeApp,
  makeSource,
  only,
  profileChecks,
  readJson,
  ROOT,
  runner,
  tempDir,
  WIRED,
  write,
} from './support.mjs'

const source = makeSource()
const sync = (app, from = source) => {
  const { code, out } = runner(app, ['--source', from])
  assert.equal(code, 0, out)
  return out
}
const RULES = [
  ...Object.keys(WIRED),
  ...['import-loops', 'dead-code', 'agent-files'],
].flatMap((name) =>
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

/** Puts `code` last in the app's ESLint config, after the shipped rules. */
const lastBlock = (app, code) =>
  edit(app, 'eslint.config.js', (text) =>
    text.replace('...standards,', `...standards,\n  ${code},`),
  )

for (const eslint of ESLINTS) {
  // Each of these makes the app's own ESLint pass.
  for (const [name, arrange] of Object.entries({
    'a comment for one line, with a reason': (app) =>
      write(app, {
        'src/a.ts':
          '// eslint-disable-next-line standards/no-todo -- x\n// TODO: one\nexport const a = 1\n',
      }),
    'a comment for the whole file': (app) =>
      write(app, {
        'src/a.ts':
          '/* eslint-disable standards/no-todo -- x */\n// TODO: one\nexport const a = 1\n',
      }),
    'a comment that configures the rule': (app) =>
      write(app, {
        'src/a.ts':
          '/* eslint standards/no-todo: "off" */\n// TODO: one\nexport const a = 1\n',
      }),
    'a later block for one file': (app) => {
      write(app, { 'src/a.ts': '// TODO: one\nexport const a = 1\n' })
      lastBlock(
        app,
        "{ files: ['src/a.ts'], rules: { 'standards/no-todo': 'off' } }",
      )
    },
    'a later block that allows more': (app) => {
      write(app, { 'src/a.ts': '// TODO: one\nexport const a = 1\n' })
      lastBlock(
        app,
        "{ files: ['src/a.ts'], rules: { 'standards/no-todo': ['error', { allowed: { 'src/a.ts': 1 } }] } }",
      )
    },
    'an ignored folder': (app) => {
      write(app, { 'src/old/a.ts': '// TODO: one\nexport const a = 1\n' })
      lastBlock(app, "{ ignores: ['src/old/**'] }")
    },
  }))
    test(`${eslint}: --check finds a violation that ${name} hides from the app's ESLint`, () => {
      const app = adopted({ eslint })
      arrange(app)
      assert.equal(lint(app)['standards/no-todo'], undefined)
      assertCheck(app, /standards\/no-todo: src\/(old\/)?a\.ts:[12]\b/)
      assertCheck(
        app,
        /hides from the app's own lint: standards\/no-todo at src\/(old\/)?a\.ts:[12]\. /,
      )
    })

  test(`${eslint}: --check speaks of a hidden violation only where one is hidden`, () => {
    const app = adopted({ eslint })
    const hides = "hides from the app's own lint"
    const TODO = '// TODO: one\n'
    const allow = '// eslint-disable-next-line'
    for (const text of [
      `${TODO}export const a = 1\n`,
      // A comment for another rule, on another line, or in a string.
      `${allow} no-console -- the entry prints\n${TODO}export const a = 1\n`,
      `${TODO}${allow} standards/no-todo -- x\nexport const a = 1\n`,
      `${TODO}export const a = '/* eslint-disable */'\n`,
    ]) {
      write(app, { 'src/a.ts': text })
      const { code, out } = runner(app, ['--check'])
      assert.equal(code, 1, out)
      assert.match(out, /standards\/no-todo: src\/a\.ts:/)
      assert.ok(!out.includes(hides), out)
    }
    // Of three, only the hidden one is named.
    write(app, {
      'src/a.ts': `${TODO}${allow} standards/no-todo -- x\n${TODO}export const a = 1\n`,
      'src/b.ts': `${TODO}export const b = 1\n`,
    })
    const { out } = runner(app, ['--check'])
    assert.match(out, /own lint: standards\/no-todo at src\/a\.ts:3\. /)
    assert.equal(out.split(hides).length, 2, out)
  })
}

test('an exempt entry covers a violation in --check, and a comment is not needed', () => {
  const rule = 'standards/no-todo'
  const app = adopted({ files: { 'src/a.ts': '// TODO: one\nexport {}\n' } })
  assertCheck(app, /no-todo: src\/a\.ts:1/)
  write(app, {
    'standards-baseline.json': {
      ...CLEAN,
      exempt: [{ rule, at: 'src/a.ts', reason: 'a generator writes it' }],
    },
  })
  assertCheck(app)
  assert.equal(lint(app)[rule], undefined)
  // The violation goes, so the entry must.
  write(app, { 'src/a.ts': 'export {}\n' })
  assertCheck(app, /allows 1 here and the file has 0/)
})

test('--baseline counts what --check finds, also where a comment hides it', () => {
  const app = makeApp({
    files: {
      '.standards.json': { checks: LINT_ALONE },
      'src/a.ts':
        '/* eslint-disable standards/no-todo -- x */\n// TODO: one\nexport {}\n',
      'old/b.ts': '// TODO: two\nexport {}\n',
    },
  })
  lastBlock(app, "{ ignores: ['old/**'] }")
  sync(app)
  const { code, out } = runner(app, ['--baseline'])
  assert.equal(code, 0, out)
  assert.match(out, /no-todo: adopted with 2/)
  assertCheck(app)
})

test('--check refuses a config that ignores a folder in src', () => {
  const app = adopted({ files: { 'src/old/b.ts': 'export {}\n' } })
  lastBlock(app, "{ ignores: ['src/old/**'] }")
  // Only the app's own ESLint has the types these rules need.
  for (const id of ['floating-promise', 'misused-promise'])
    assertCheck(
      app,
      new RegExp(
        `standards/${id} is not run, because the config ignores it, for src/old/b\\.ts`,
      ),
    )
})

test('--check fails on a file that ESLint cannot read, and names it', () => {
  const app = adopted({ files: { 'src/a.ts': 'export const = 1\n' } })
  assertCheck(app, /tanstack-lint could not judge this app: src\/a\.ts:1 /)
  const { code, out } = runner(app, ['--baseline'])
  assert.equal(code, 1)
  assert.match(out, /src\/a\.ts:1 /)
})

test('--check fails when the app gives ESLint no TypeScript parser', () => {
  const app = adopted()
  edit(app, 'eslint.config.js', (text) =>
    text.replace(
      'languageOptions: { parser, parserOptions',
      'languageOptions: { parserOptions',
    ),
  )
  assertCheck(app, /gives .* no TypeScript parser/)
})

// A rule that needs types is not run by --check, so what could switch it off is.
/** A source whose lint check has one rule that needs types. */
function withTypedRule() {
  const from = makeSource()
  edit(from, 'checks/tanstack-lint/check.json', (text) =>
    text.replace(
      '"rules": [',
      '"rules": [{ "id": "standards/typed-word", "section": "2", "probe": "src/order/order.ts", "typed": true },',
    ),
  )
  edit(from, 'checks/tanstack-lint/index.mjs', (text) =>
    text
      .replace(
        'const rules = {',
        `const rules = {
  'typed-word': rule('no word', ({ context, report }) => {
    if (!context.languageOptions.parserOptions.withTypes) throw new Error('no types')
    return { "Identifier[name='word']": report }
  }),`,
      )
      .replace(
        'export default [',
        "export default [\n  block({ files: ['src/**/*.ts'], names: ['typed-word'] }),",
      ),
  )
  commitAll(from)
  return from
}
const typedApp = (files) => {
  const app = makeApp({ files })
  edit(app, 'eslint.config.js', (text) =>
    text.replace('parserOptions: {', 'parserOptions: { withTypes: true,'),
  )
  write(app, {
    'standards-baseline.json': {
      ...CLEAN,
      adopted: { ...CLEAN.adopted, 'standards/typed-word': 0 },
    },
  })
  sync(app, withTypedRule())
  return app
}

test('--check does not run a rule that needs types, and says so', () => {
  const app = typedApp({ 'src/a.ts': 'export const word = 1\n' })
  assertCheck(app)
  const [, typed] = runner(app, ['--check']).out.match(
    /Not run here, because they need types: (.*)\. The app's own `lint` script runs them\./,
  )
  // Every shipped rule that needs types, and the one of this test.
  assert.deepEqual(typed.split(', ').sort(), [
    'standards/floating-promise',
    'standards/misused-promise',
    'standards/switch-exhaustive',
    'standards/timestamp-lock-type',
    'standards/typed-word',
    'standards/unique-key',
    'standards/void-promise',
    'standards/writes-apart',
  ])
  assert.deepEqual(lint(app)['standards/typed-word'], ['src/a.ts:1'])
})

test('--baseline runs a rule that needs types, also where a comment hides it', () => {
  const app = typedApp({
    'src/a.ts': '/* eslint-disable -- x */\nexport const word = 1\n',
    'src/$id/[b].ts': 'export const word = 1\n',
  })
  const { adopted } = readJson(app, 'standards-baseline.json')
  delete adopted['standards/typed-word']
  write(app, { 'standards-baseline.json': { ...CLEAN, adopted } })
  runner(app, ['--baseline'])
  assert.deepEqual(
    readJson(app, 'standards-baseline.json').seeded['standards/typed-word'],
    { 'src/$id/[b].ts': 1, 'src/a.ts': 1 },
  )
})

test('--check refuses a comment that switches off a rule that needs types', () => {
  for (const comment of [
    '// eslint-disable-next-line standards/typed-word -- a reason',
    '// eslint-disable-next-line no-var, standards/typed-word',
    '/* eslint-disable -- a reason */',
    '/* eslint-disable standards/typed-word */',
    '/* eslint standards/typed-word: "off" */',
  ]) {
    const app = typedApp({ 'src/a.ts': `${comment}\nexport const word = 1\n` })
    assertCheck(app, /src\/a\.ts:1 .*standards\/typed-word/)
  }
  // A comment about another rule, or one that only names this one.
  for (const comment of [
    '// eslint-disable-next-line no-var -- not standards/typed-word',
    '// standards/typed-word is why this waits',
  ])
    assertCheck(typedApp({ 'src/a.ts': `${comment}\nexport const a = 1\n` }))
})

test('--check refuses a config that switches off a rule that needs types for one file', () => {
  for (const block of [
    "{ files: ['src/a.ts'], rules: { 'standards/typed-word': 'off' } }",
    "{ files: ['src/a.ts'], rules: { 'standards/typed-word': ['error', { allowed: { 'src/a.ts': 1 } }] } }",
    "{ ignores: ['src/a.ts'] }",
  ]) {
    const app = typedApp({ 'src/a.ts': 'export const word = 1\n' })
    lastBlock(app, block)
    assertCheck(app, /standards\/typed-word is .* for src\/a\.ts/)
  }
})

test('--check fails when a check is deleted together with its record', () => {
  const app = adopted({ files: { '.standards.json': {} } })
  const forget = (name) => {
    const meta = readJson(app, '.standards-version')
    delete meta.checks[name]
    write(app, { '.standards-version': meta })
    rmSync(join(app, 'standards', name), { recursive: true })
  }
  for (const name of ['import-loops', 'migrations']) {
    forget(name)
    assertCheck(app, new RegExp(`the check ${name} is missing`))
  }
})

test('--check refuses an "off" that an older runner accepted for a check every app runs', () => {
  const app = adopted()
  const meta = readJson(app, '.standards-version')
  delete meta.checks['import-loops']
  write(app, {
    '.standards-version': meta,
    '.standards.json': {
      checks: { ...only(WIRED), 'import-loops': { off: 'too many loops' } },
    },
  })
  rmSync(join(app, 'standards/import-loops'), { recursive: true })
  assertCheck(app, /switches off import-loops, which every app runs/)
})

test('--check asks for a sync when .standards.json changed its profiles since', () => {
  const app = adopted()
  write(app, {
    '.standards.json': { profiles: ['rust-cli'], checks: {} },
  })
  assertCheck(app, /changed its profiles since the last sync/)
})

test('a check whose settings are not an object is refused by name', () => {
  const app = adopted()
  for (const value of [null, 'on', []]) {
    write(app, {
      '.standards.json': { checks: { ...only(WIRED), 'import-loops': value } },
    })
    for (const args of [['--source', source], ['--check'], ['--init']]) {
      const { code, out } = runner(app, args)
      assert.equal(code, 1)
      assert.match(out, /"import-loops" .* is not an object/)
    }
  }
})

test('a "run" check receives the owner that .standards.json names', () => {
  const from = withRunCheck({
    code: `export const run = ({ owner, settings }) => ({
  findings: [{ rule: 'standards/word', at: \`\${typeof owner} \${owner}, \${Object.keys(settings)}\` }],
})
`,
  })
  const app = adopted({
    files: {
      '.standards.json': { checks: { ...LINT_ALONE, words: { a: 1 } } },
    },
    from,
  })
  const found = () => {
    write(app, { 'standards-baseline.json': CLEAN })
    runner(app, ['--baseline'])
    const { seeded } = readJson(app, 'standards-baseline.json')
    return Object.keys(seeded['standards/word'])
  }
  const own = (owner) =>
    write(app, {
      '.standards.json': { owner, checks: { ...LINT_ALONE, words: { a: 1 } } },
    })
  assert.deepEqual(found(), ['undefined undefined, a'])
  own(12345)
  assert.deepEqual(found(), ['number 12345, a'])
  for (const wrong of ['12345', 'a-name', 0, -1, 1.5, null, [1]]) {
    own(wrong)
    for (const args of [['--source', from], ['--check'], ['--baseline']]) {
      const { code, out } = runner(app, args)
      assert.equal(code, 1)
      assert.match(out, /"owner" is the number of the owner's account/)
    }
  }
})

test('--init names what a "run" check still needs', () => {
  const app = adopted({
    files: {
      '.standards.json': { checks: { ...LINT_ALONE, words: { prefix: 'x' } } },
    },
    from: withRunCheck(),
  })
  const { code, out } = runner(app, ['--init'])
  assert.equal(code, 0, out)
  assert.match(out, /\[to do\] words[^]*there is no words\.txt/)
  write(app, { 'words.txt': 'a' })
  assert.match(runner(app, ['--init']).out, /\[done\] words/)
})

test('--init takes a package from the workspace package that has it', () => {
  const app = adopted({
    files: {
      'package.json': { name: 'app', type: 'module' },
      'apps/api/package.json': {
        name: 'api',
        devDependencies: { pg: '1', typescript: '1' },
      },
    },
  })
  const install = runner(app, ['--init']).out.match(/pnpm add -D (.*)/)[1]
  assert.doesNotMatch(install, /\bpg\b|typescript/)
  // A pinned one is read from the root.
  assert.match(install, /dependency-cruiser@/)
})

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

test('--check compares the generated header too, and a sync repairs it', () => {
  const app = adopted()
  for (const file of ['CODING_STANDARDS.md', 'CODING_STANDARDS.postgres.md']) {
    const written = readFileSync(join(app, file), 'utf8')
    for (const [what, tamper] of Object.entries(HEADER_EDITS)) {
      edit(app, file, tamper)
      const { code, out } = runner(app, ['--check'])
      assert.equal(code, 1, `${file}, ${what}: passed`)
      assert.ok(out.includes(file), out)
      assert.match(out, /pnpm standards:sync/)
      assert.match(sync(app), /rebuilt/, what)
      assert.equal(readFileSync(join(app, file), 'utf8'), written, what)
    }
  }
  assertCheck(app)
  assert.match(sync(app), /already up to date/)
})

test('a sync repairs the names of the profiles in .standards-version', () => {
  const app = adopted()
  const meta = readJson(app, '.standards-version')
  write(app, { '.standards-version': { ...meta, profiles: ['rust-cli'] } })
  assertCheck(app, /pnpm standards:sync/)
  assert.match(sync(app), /rebuilt/)
  assertCheck(app)
})

test('--check prints a change of the checks that a local profile lists', () => {
  const app = adopted()
  const git = (...args) => execFileSync('git', ['-C', app, ...args])
  write(app, { '.gitignore': 'node_modules\n' })
  commitAll(app)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const { checks } = readJson(app, '.standards.json')
  write(app, {
    '.standards.json': { checks, local: 'docs/own.md' },
    'docs/own.md': '---\nname: own\nchecks: import-loops\n---\n',
  })
  sync(app)
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 0, out)
  assert.match(
    out,
    /local profile docs\/own\.md: added\. It covers the whole app, and lists the checks import-loops/,
  )
})

test('line endings do not count as a hand edit', () => {
  const text = adopted()
  for (const file of ['CODING_STANDARDS.md', 'CODING_STANDARDS.postgres.md'])
    edit(text, file, (lines) => lines.replaceAll('\n', '\r\n'))
  assertCheck(text)
  assert.match(sync(text), /already up to date/)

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

/** A folder with the runner alone, and what stands in it. */
function newFolder() {
  const dir = tempDir('new')
  const file = 'scripts/standards-sync.mjs'
  write(dir, { [file]: readFileSync(join(ROOT, file), 'utf8') })
  return { dir, files: () => readdirSync(dir, { recursive: true }).sort() }
}
const FLAGS = [
  ...['--check', '--init', '--baseline', '--exceptions'],
  ...['--dest', '--source', '--help'],
]

test('a flag that the runner does not know is refused before it writes', () => {
  const { dir, files } = newFolder()
  const before = files()
  for (const flag of ['--chek', '--dry-run', '-h', '--dest=/x', '--no-check']) {
    for (const args of [[flag], [flag, '--init'], ['--help', flag]]) {
      const { code, out } = runner(dir, ['--source', source, ...args])
      assert.equal(code, 1, out)
      assert.ok(out.includes(`does not know ${flag}.`), out)
      for (const known of FLAGS) assert.ok(out.includes(known), out)
    }
    assert.deepEqual(files(), before)
  }
})

test('--help names each flag and changes nothing', () => {
  const { dir, files } = newFolder()
  const before = files()
  for (const more of [[], ['--init'], ['--baseline']]) {
    const args = ['--source', source, '--help', ...more]
    const { code, out } = runner(dir, args)
    assert.equal(code, 0, out)
    for (const flag of FLAGS)
      assert.match(out, new RegExp(`^  ${flag}\\b.* \\w+`, 'm'))
    assert.match(out, /Without a flag/)
    assert.deepEqual(files(), before)
  }
})

test('the calls that apps make still work', () => {
  // The first sync of an app needs no file of its own.
  const { dir, files } = newFolder()
  sync(dir)
  assert.ok(files().includes('.standards-version'))
  // pnpm hands on the `--` of `pnpm standards:sync -- --init`.
  assert.match(runner(dir, ['--', '--init']).out, /left\. Do them in order/)

  const other = tempDir('other')
  const args = ['--source', source, '--dest', other]
  assert.equal(runner(dir, args).code, 0)
  assert.ok(existsSync(join(other, '.standards-version')))
  assert.match(runner(dir, ['--source', source, '.']).out, /up to date/)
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
    'pnpm add -D eslint typescript pg vitest drizzle-kit',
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
          'drizzle-kit': '1',
          eslint: '1',
          pg: '1',
          vitest: '1',
          'dependency-cruiser': '1',
          knip: '1',
          typescript: '1',
          yaml: '1',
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
    'dead-code',
    'copied-code',
    'generated-code',
    'ci-workflows',
    'migrations',
    'permission-census',
    'app-config',
    'indexed-access',
    'text-entries',
    'bdd-coverage',
    'statement-counts',
    'other-owner',
    'owner-scope',
    'test-isolation',
    'signed-in',
    'accessibility-suites',
    'host-rules',
    'client-canary',
    'agent-files',
    'loosening',
  ],
  'capacitor-pwa': [
    'import-loops',
    'dead-code',
    'copied-code',
    'ci-workflows',
    'migrations',
    'indexed-access',
    'agent-files',
    'loosening',
  ],
  'python-fastapi': ['ci-workflows', 'agent-files', 'loosening'],
  'kotlin-spring': ['agent-files'],
  'rust-cli': ['agent-files'],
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

for (const profile of ['kotlin-spring', 'rust-cli'])
  test(`${profile}: --check does not ask for a required check that the profile does not name`, () => {
    const app = makeApp({
      files: { '.standards.json': { profiles: [profile] } },
    })
    sync(app)
    assert.equal(runner(app, ['--baseline']).code, 0)
    assertCheck(app)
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
  // Git, which `loosening` asks, and no `gh` or `curl` to shell out to.
  const bin = tempDir('bin')
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
  }).trim()
  symlinkSync(git, join(bin, 'git'))
  const { code, out } = runner(app, ['--check'], {
    NODE_OPTIONS: `--require ${join(app, 'no-network.cjs')}`,
    PATH: bin,
  })
  assert.equal(code, 0, out)
})
