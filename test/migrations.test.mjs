// The migrations check, on throwaway apps in throwaway git repositories. Each app is
// built with the real drizzle-kit, so a new version of it is tested as apps have it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { devNull } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { run } from '../checks/migrations/index.mjs'
import {
  ROOT,
  commitAll,
  leftovers,
  readJson,
  tempDir,
  write,
} from './support.mjs'

const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

// Loading it would throw, as it does in an app whose CI has no DATABASE_URL.
const CONFIG = `import { defineConfig } from 'drizzle-kit'
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
export default defineConfig({
  out: './drizzle',
  schema: ['./src/db/schema.ts'],
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL },
})
`

const schema = (columns = '', rest = '') => `
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
export const team = pgTable('team', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  ${columns}
})
${rest}`

/** Drizzle Kit as the app's own \`db:generate\` runs it. */
function generate(dir, name, ...flags) {
  execFileSync(
    process.execPath,
    ['node_modules/drizzle-kit/bin.cjs', 'generate', '--name', name, ...flags],
    {
      cwd: dir,
      env: { ...process.env, DATABASE_URL: 'postgresql://unused' },
      stdio: 'pipe',
    },
  )
}

/** An app on main with two merged migrations; `inside` puts it in a subfolder. */
function makeApp({ inside = '.', config = CONFIG } = {}) {
  const repo = tempDir('migrations')
  const app = join(repo, inside)
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    'drizzle.config.ts': CONFIG,
    'src/db/schema.ts': schema(),
  })
  write(repo, { '.gitignore': 'node_modules\n' })
  symlinkSync(join(ROOT, 'node_modules'), join(app, 'node_modules'))
  git(repo, 'init', '-q', '-b', 'main')
  generate(app, 'first')
  write(app, { 'src/db/schema.ts': schema("city: text('city'),") })
  generate(app, 'second')
  write(app, { 'drizzle.config.ts': config })
  commitAll(repo)
  return { repo, app }
}

const found = (app, settings = {}) =>
  run({ app, settings }).findings.map(({ rule, at }) => `${rule} ${at}`)

const edit = (path, change) =>
  writeFileSync(path, change(readFileSync(path, 'utf8')))

const editJournal = (app, change) =>
  edit(join(app, 'drizzle/meta/_journal.json'), (text) => {
    const journal = JSON.parse(text)
    change(journal.entries)
    return JSON.stringify(journal, null, 2)
  })

const JOURNAL = 'standards/migration-journal'
const SNAPSHOT = 'standards/migration-snapshot'
const ORDER = 'standards/migration-order'
const DRIFT = 'standards/migration-drift'
const CHANGED = 'standards/migration-changed'
const PUSH = 'standards/migration-push'

test('generated and committed migrations pass, and the check writes nothing', () => {
  const { repo, app } = makeApp()
  assert.deepEqual(found(app), [])
  assert.equal(git(repo, 'status', '--porcelain'), '')
})

test('what a test run or a build leaves behind is not read', () => {
  const { app } = makeApp()
  write(
    app,
    leftovers({
      '0009_old.sql': 'select 1;\n',
      'drizzle/0009_old.sql': 'select 1;\n',
      'drizzle/meta/_journal.json': '{',
      'schema.ts': schema("old: text('old'),"),
    }),
  )
  assert.deepEqual(found(app), [])
})

test('an app in a subfolder of its repository is judged the same way', () => {
  const { app } = makeApp({ inside: 'app' })
  assert.deepEqual(found(app), [])
  edit(join(app, 'drizzle/0001_second.sql'), (sql) => `${sql}\n-- edited`)
  assert.deepEqual(found(app), [`${CHANGED} drizzle/0001_second.sql`])
})

test('a config elsewhere in the workspace locates the migrations there', () => {
  const { repo } = makeApp({ inside: 'db' })
  const app = join(repo, 'frontend')
  write(app, { 'package.json': { name: 'frontend' } })
  const outside = { config: '../db/drizzle.config.ts' }
  assert.deepEqual(found(app, outside), [])
  assert.deepEqual(found(repo, { config: 'db/drizzle.config.ts' }), [])
  edit(join(repo, 'db/drizzle/0001_second.sql'), (sql) => `${sql}\n-- edited`)
  assert.deepEqual(found(app, outside), [
    `${CHANGED} ../db/drizzle/0001_second.sql`,
  ])
  assert.throws(
    () => found(app, { config: '../data/drizzle.config.ts' }),
    /\.\.\/data\/drizzle\.config\.ts is missing/,
  )
})

test('a custom migration made with the tool passes', () => {
  const { app } = makeApp()
  generate(app, 'backfill', '--custom')
  write(app, {
    'drizzle/0002_backfill.sql': "UPDATE team SET city = 'Ottawa';\n",
  })
  assert.deepEqual(found(app), [])
})

test('a migration outside the journal is reported, and another .sql file is not', () => {
  const { app } = makeApp()
  write(app, {
    'drizzle/0002_by_hand.sql': 'SELECT 1;\n',
    'drizzle/schema.full.sql': '-- a dump kept for reading\n',
  })
  assert.deepEqual(found(app), [`${JOURNAL} drizzle/0002_by_hand.sql`])
})

test('a journal entry whose file is missing is reported', () => {
  const { app } = makeApp()
  generate(app, 'third', '--custom')
  rmSync(join(app, 'drizzle/0002_third.sql'))
  assert.deepEqual(found(app), [`${JOURNAL} drizzle/0002_third.sql`])
})

test('a missing snapshot is reported, and so is one that no entry owns', () => {
  const { app } = makeApp()
  const meta = join(app, 'drizzle/meta')
  renameSync(join(meta, '0000_snapshot.json'), join(meta, '0009_snapshot.json'))
  const snapshots = found(app).filter((line) => line.startsWith(SNAPSHOT))
  assert.deepEqual(snapshots, [
    `${SNAPSHOT} drizzle/meta/0000_snapshot.json`,
    `${SNAPSHOT} drizzle/meta/0009_snapshot.json`,
  ])
})

test('two migrations from the same snapshot, or with one number, are reported', () => {
  const { app } = makeApp()
  generate(app, 'third', '--custom')
  const second = readJson(app, 'drizzle/meta/0001_snapshot.json')
  edit(join(app, 'drizzle/meta/0002_snapshot.json'), (text) =>
    JSON.stringify({ ...JSON.parse(text), prevId: second.prevId }),
  )
  assert.deepEqual(found(app), [`${SNAPSHOT} drizzle/meta/0002_snapshot.json`])

  const twin = makeApp().app
  write(twin, { 'drizzle/0001_twin.sql': 'SELECT 1;\n' })
  editJournal(twin, (entries) =>
    entries.push({ ...entries[1], tag: '0001_twin', when: Date.now() + 1000 }),
  )
  assert.deepEqual(found(twin), [`${SNAPSHOT} drizzle/0001_twin.sql`])
})

test('each entry that is not after every one before it is reported', () => {
  const { app } = makeApp()
  generate(app, 'third', '--custom')
  generate(app, 'fourth', '--custom')
  // The last two are in order between themselves, and both come before the second.
  editJournal(app, (entries) => {
    entries[2].when = entries[0].when - 20
    entries[3].when = entries[0].when - 10
  })
  assert.deepEqual(found(app), [
    `${ORDER} drizzle/0002_third.sql`,
    `${ORDER} drizzle/0003_fourth.sql`,
  ])
})

test('drift names the column, index or table, and stays put when lines move', () => {
  const { app } = makeApp()
  const drifted = schema(
    "city: text('city').notNull(),\n  size: integer('size'),",
    "export const badge = pgTable('badge', { id: integer('id').primaryKey() })",
  )
  write(app, { 'src/db/schema.ts': drifted })
  const expected = [
    `${DRIFT} tables/public.badge`,
    `${DRIFT} tables/public.team/columns/city`,
    `${DRIFT} tables/public.team/columns/size`,
  ]
  assert.deepEqual(found(app), expected)
  write(app, { 'src/db/schema.ts': `// one more line\n\n${drifted}` })
  assert.deepEqual(found(app), expected)
  generate(app, 'third')
  assert.deepEqual(found(app), [])
})

test('a renamed column is drift, though drizzle-kit stops to ask about it', () => {
  const { app } = makeApp()
  write(app, { 'src/db/schema.ts': schema("town: text('town'),") })
  assert.deepEqual(found(app), [
    `${DRIFT} tables/public.team/columns/city`,
    `${DRIFT} tables/public.team/columns/town`,
  ])
})

test('a renamed column is drift with a drizzle-kit that asks and then exits 0', () => {
  const { app } = makeApp()
  write(app, { 'src/db/schema.ts': schema("town: text('town'),") })
  // What 0.31.8 does: this one asks when there is a snapshot to compare with.
  rmSync(join(app, 'node_modules'))
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/drizzle-orm'),
    join(app, 'node_modules/drizzle-orm'),
  )
  const real = JSON.stringify(join(ROOT, 'node_modules/drizzle-kit/bin.cjs'))
  write(app, {
    'node_modules/drizzle-kit/package.json': {
      name: 'drizzle-kit',
      version: '0.31.8',
      main: 'index.js',
    },
    'node_modules/drizzle-kit/index.js': '',
    'node_modules/drizzle-kit/bin.cjs': `
const { dirname, join } = require('node:path')
const { existsSync } = require('node:fs')
const config = process.argv[process.argv.indexOf('--config') + 1]
if (existsSync(join(dirname(config), 'meta/0000_snapshot.json')))
  console.log('Is town column in team table created or renamed from another column?')
else require(${real})
`,
  })
  assert.deepEqual(found(app), [
    `${DRIFT} tables/public.team/columns/city`,
    `${DRIFT} tables/public.team/columns/town`,
  ])
})

test('a change that needs no SQL is not drift', () => {
  const { app } = makeApp()
  write(app, {
    'src/db/schema.ts': schema(
      "// the city\n  city: text('city').$type<'Ottawa' | 'Regina'>(),",
    ),
  })
  assert.deepEqual(found(app), [])
})

test("the app's .env file and the caller's variables do not reach the schema", () => {
  const { app } = makeApp()
  write(app, {
    '.env': 'EXTRA=from-the-file\n',
    'src/db/schema.ts': schema(
      "city: text('city'),\n  ...(process.env.EXTRA ? { extra: text('extra') } : {}),",
    ),
  })
  process.env.EXTRA = 'from-the-caller'
  try {
    assert.deepEqual(found(app), [])
  } finally {
    delete process.env.EXTRA
  }
})

test('a merged migration that was edited is reported until it is restored', () => {
  const { repo, app } = makeApp()
  const file = join(app, 'drizzle/0001_second.sql')
  const original = readFileSync(file, 'utf8')
  git(repo, 'switch', '-qc', 'feature')
  writeFileSync(file, `${original}\n-- edited`)
  const expected = [`${CHANGED} drizzle/0001_second.sql`]
  assert.deepEqual(found(app), expected)
  // It stays reported after the edit is merged, so an exempt entry stays valid.
  commitAll(repo)
  git(repo, 'switch', '-q', 'main')
  git(repo, 'merge', '-q', '--ff-only', 'feature')
  assert.deepEqual(found(app), expected)
  writeFileSync(file, original)
  assert.deepEqual(found(app), [])
})

test('a migration edited before its branch is merged passes', () => {
  const { repo, app } = makeApp()
  git(repo, 'switch', '-qc', 'feature')
  generate(app, 'third', '--custom')
  commitAll(repo)
  edit(join(app, 'drizzle/0002_third.sql'), () => 'SELECT 2;\n')
  assert.deepEqual(found(app), [])
  commitAll(repo)
  git(repo, 'switch', '-q', 'main')
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']
  git(repo, ...who, 'merge', '-q', '--no-ff', '-m', 'merge', 'feature')
  assert.deepEqual(found(app), [])
})

test('a merged migration that was removed is reported, and a branch that is behind passes', () => {
  const { repo, app } = makeApp()
  git(repo, 'branch', 'behind')
  generate(app, 'third', '--custom')
  commitAll(repo)
  git(repo, 'switch', '-q', 'behind')
  assert.deepEqual(found(app), [])

  git(repo, 'switch', '-q', 'main')
  rmSync(join(app, 'drizzle/0002_third.sql'))
  rmSync(join(app, 'drizzle/meta/0002_snapshot.json'))
  editJournal(app, (entries) => entries.pop())
  assert.deepEqual(found(app), [`${CHANGED} drizzle/0002_third.sql`])
})

test('a migration removed in one merge and added again has to be the first one', () => {
  const { repo, app } = makeApp()
  const file = join(app, 'drizzle/0001_second.sql')
  const original = readFileSync(file, 'utf8')
  rmSync(file)
  commitAll(repo)
  writeFileSync(file, `${original}\n-- edited`)
  commitAll(repo)
  assert.deepEqual(found(app), [`${CHANGED} drizzle/0001_second.sql`])
  writeFileSync(file, original)
  assert.deepEqual(found(app), [])
})

const WHO = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']

/** Merges what stands in the folder into main as a pull request does, and names the merge. */
function mergeChange(repo) {
  git(repo, 'switch', '-qc', 'feature')
  commitAll(repo)
  const own = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'switch', '-q', 'main')
  git(repo, ...WHO, 'merge', '-q', '--no-ff', '-m', 'merge', 'feature')
  git(repo, 'branch', '-qD', 'feature')
  return { own, merge: git(repo, 'rev-parse', 'HEAD') }
}

/**
 * An app whose third merge replaced every migration with a new first one called `name`, and
 * whose fourth added one. Each value is a commit of main, and `own` one of the merged branch.
 */
function begunAgain({ inside, name = 'begin' } = {}) {
  const { repo, app } = makeApp({ inside })
  const first = git(repo, 'rev-parse', 'HEAD')
  generate(app, 'third', '--custom')
  const { merge: before } = mergeChange(repo)
  rmSync(join(app, 'drizzle'), { recursive: true })
  generate(app, name)
  const { own, merge: restart } = mergeChange(repo)
  generate(app, 'later', '--custom')
  const { merge: after } = mergeChange(repo)
  return { repo, app, first, before, own, restart, after }
}

test('without "restart", each migration that a new first one replaced is a finding', () => {
  const { app } = begunAgain()
  assert.deepEqual(found(app), [
    `${CHANGED} drizzle/0000_first.sql`,
    `${CHANGED} drizzle/0001_second.sql`,
    `${CHANGED} drizzle/0002_third.sql`,
  ])
})

for (const inside of ['.', 'app'])
  test(`"restart" frees the migrations before it and freezes the others, in ${inside}`, () => {
    const { repo, app, restart } = begunAgain({ inside })
    const changed = () =>
      found(app, { restart }).filter((f) => f.startsWith(CHANGED))
    assert.deepEqual(found(app, { restart }), [])
    for (const file of ['drizzle/0000_begin.sql', 'drizzle/0001_later.sql']) {
      const path = join(app, file)
      const original = readFileSync(path, 'utf8')
      writeFileSync(path, `${original}\n-- edited`)
      assert.deepEqual(changed(), [`${CHANGED} ${file}`])
      rmSync(path)
      assert.deepEqual(changed(), [`${CHANGED} ${file}`])
      writeFileSync(path, original)
    }
    assert.deepEqual(found(app, { restart }), [])
    // An edit stays a finding after it is merged.
    edit(join(app, 'drizzle/0000_begin.sql'), (sql) => `${sql}\n-- edited`)
    mergeChange(repo)
    assert.deepEqual(changed(), [`${CHANGED} drizzle/0000_begin.sql`])
  })

test('a new first migration with the name of an old one is frozen as it came', () => {
  const { repo, app, restart } = begunAgain({ name: 'first' })
  // Git calls it changed, and not added.
  const status = ['diff', '--name-status', `${restart}^`, restart, '--']
  assert.match(git(repo, ...status, 'drizzle/0000_first.sql'), /^M/)
  assert.deepEqual(found(app, { restart }), [])
  edit(join(app, 'drizzle/0000_first.sql'), (sql) => `${sql}\n-- edited`)
  assert.deepEqual(found(app, { restart }), [
    `${CHANGED} drizzle/0000_first.sql`,
  ])
  const [{ message }] = run({ app, settings: { restart } }).findings
  const [, command] = message.match(/`(git show [^`]+)`/)
  execFileSync('sh', ['-c', command], { cwd: app })
  assert.deepEqual(found(app, { restart }), [])
})

test('"restart" at the first migrations of all frees nothing', () => {
  const { app, first } = begunAgain()
  assert.deepEqual(found(app, { restart: first }), found(app))
})

test('"restart" takes the one merge that replaced every migration', () => {
  const { repo, app, before, own, restart, after } = begunAgain()
  const refused = (value, why) =>
    assert.throws(
      () => found(app, { restart: value }),
      ({ message }) => {
        assert.match(message, why)
        assert.match(message, /git log --first-parent .* -- drizzle`/)
        return true
      },
    )
  const NO_HASH = /"restart" has to be the full hash/
  for (const value of ['', restart.slice(0, 10), 'main', null, 7, [restart]])
    refused(value, NO_HASH)
  refused(`${restart}\n`, NO_HASH)
  const NOT_THERE = /is no commit of main's own line/
  refused(own, NOT_THERE)
  refused('1'.repeat(40), NOT_THERE)
  refused(git(repo, 'rev-parse', `${restart}^{tree}`), NOT_THERE)
  refused(after, /kept drizzle\/0000_begin\.sql/)
  refused(before, /kept drizzle\/0000_first\.sql/)

  // One that a merge only gave another name is kept too.
  renameSync(
    join(app, 'drizzle/0000_begin.sql'),
    join(app, 'drizzle/0000_other.sql'),
  )
  edit(join(app, 'drizzle/0001_later.sql'), () => 'SELECT 2;\n')
  refused(mergeChange(repo).merge, /kept drizzle\/0000_other\.sql/)

  // The old ones can go in a merge of their own.
  rmSync(join(app, 'drizzle'), { recursive: true })
  const { merge: emptied } = mergeChange(repo)
  generate(app, 'again')
  const { merge: again } = mergeChange(repo)
  refused(emptied, /has no migration in drizzle/)
  assert.deepEqual(found(app, { restart: again }), [])
})

test('a checkout without the full history, or the base branch, is not judged', () => {
  const { repo, app } = makeApp()
  write(app, { 'note.txt': 'a second commit\n' })
  commitAll(repo)
  const clone = join(tempDir('shallow'), 'clone')
  git(repo, 'clone', '-q', '--depth', '1', pathToFileURL(repo).href, clone)
  symlinkSync(join(ROOT, 'node_modules'), join(clone, 'node_modules'))
  assert.throws(() => found(clone), /fetch-depth: 0/)
  git(clone, 'fetch', '-q', '--unshallow')
  assert.deepEqual(found(clone), [])

  assert.throws(() => found(app, { base: 'trunk' }), /"trunk" is not in this/)
  rmSync(join(repo, '.git'), { recursive: true })
  assert.throws(() => found(app), /git rev-parse failed/)
})

test('a script that pushes the schema is reported by name', () => {
  const { app } = makeApp()
  const scripts = {
    'db:generate': 'drizzle-kit generate --name push_tokens',
    'db:migrate': 'drizzle-kit migrate && node scripts/push.mjs',
    'db:push': 'drizzle-kit push',
    'db:force': 'dotenv -- drizzle-kit --config=db.ts push --force',
    'db:older': 'pnpm dlx drizzle-kit@0.31.10 push:pg',
    'test:db': 'pnpm run db:push && vitest',
  }
  write(app, { 'package.json': { name: 'app', type: 'module', scripts } })
  assert.deepEqual(found(app), [
    `${PUSH} package.json#db:push`,
    `${PUSH} package.json#db:force`,
    `${PUSH} package.json#db:older`,
  ])
})

test('a push in a shell script, a workflow, a Dockerfile or a program is reported', () => {
  const { repo, app } = makeApp({ inside: 'app' })
  write(app, {
    'scripts/db-reset.sh':
      '#!/usr/bin/env bash\nif x; then\n  pnpm drizzle-kit push --force\nfi\npnpm drizzle-kit \\\n  push --force\n',
    'scripts/setup': '#!/bin/sh\nnpx drizzle-kit push\n',
    'scripts/seed.mjs':
      "import { spawnSync } from 'node:child_process'\nspawnSync('pnpm', ['drizzle-kit', 'push'])\n",
    'test/global-setup.ts':
      "import { pushSchema } from 'drizzle-kit/api'\nawait pushSchema(schema, db)\n",
    Dockerfile: 'RUN node node_modules/drizzle-kit/bin.cjs push\n',
  })
  write(repo, {
    '.github/workflows/ci.yml':
      'jobs:\n  test:\n    steps:\n      - run: pnpm exec drizzle-kit push\n',
  })
  assert.deepEqual(found(app).sort(), [
    `${PUSH} ../.github/workflows/ci.yml`,
    `${PUSH} Dockerfile`,
    `${PUSH} scripts/db-reset.sh`,
    `${PUSH} scripts/db-reset.sh`,
    `${PUSH} scripts/seed.mjs`,
    `${PUSH} scripts/setup`,
    `${PUSH} test/global-setup.ts`,
  ])
  const { findings, explain } = run({ app, settings: {} })
  assert.match(
    explain(findings).join('\n'),
    /scripts\/db-reset\.sh runs `drizzle-kit push` \(line 3\).*db:migrate/,
  )
})

test('words about a push are not a push', () => {
  const { app } = makeApp()
  write(app, {
    'README.md': 'Never run `drizzle-kit push`.\n',
    'docs/plan.html': '<code>drizzle-kit push</code>\n',
    'scripts/reset.sh':
      '#!/bin/sh\n# Was drizzle-kit push\npnpm db:migrate  # not drizzle-kit push\n',
    'scripts/fix.ts':
      '/**\n * Made by hand (e.g., drizzle-kit push)\n */\n// drizzle-kit push\nexport const x = 1\n',
    'src/push.ts': 'export const pushSchema = () => 1\npushSchema()\n',
    // The standard's own files say it too, in every app.
    'standards/migrations/index.mjs': "const a = 'drizzle-kit push'\n",
    'scripts/standards-sync.mjs': "const a = 'drizzle-kit push'\n",
  })
  write(app, leftovers({ 'run.sh': 'drizzle-kit push\n' }))
  assert.deepEqual(found(app), [])
})

test('a long line of flags takes no time to read', () => {
  const { app } = makeApp()
  const flags = '--flag value '.repeat(20_000)
  write(app, {
    'a.sh': `drizzle-kit ${flags}\ndrizzle-kit${' '.repeat(100_000)}\n`,
    'b.sh': `drizzle-kit ${flags} push\n`,
  })
  const start = performance.now()
  assert.deepEqual(found(app), [`${PUSH} b.sh`])
  assert.ok(performance.now() - start < 20_000)
})

test('a push in a file git ignores is not read', () => {
  const { repo, app } = makeApp()
  write(repo, { '.gitignore': 'node_modules\nlocal.sh\n' })
  write(app, { 'local.sh': 'drizzle-kit push\n' })
  assert.deepEqual(found(app), [])
})

test("a git hook's variables do not point the check at another repository", () => {
  const { app } = makeApp()
  process.env.GIT_DIR = '/nowhere'
  try {
    assert.deepEqual(found(app), [])
  } finally {
    delete process.env.GIT_DIR
  }
})

test('the safe.directory of a CI container reaches git', () => {
  const { app } = makeApp()
  const container = {
    // Another user owns the checkout, and no file of settings says that it is safe.
    GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const safe = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: '*',
  }
  const before = { ...process.env }
  try {
    Object.assign(process.env, container)
    assert.throws(() => found(app), /dubious ownership/)
    Object.assign(process.env, safe)
    assert.deepEqual(found(app), [])
  } finally {
    process.env = before
  }
})

test('an app it cannot read makes it throw', () => {
  assert.throws(() => found(tempDir('empty')), /drizzle\.config\.ts is missing/)

  const { app } = makeApp()
  const journal = join(app, 'drizzle/meta/_journal.json')
  // Root reads any file, so this has nothing to show there.
  if (process.getuid?.() !== 0) {
    const { mode } = statSync(journal)
    chmodSync(journal, 0o000)
    assert.throws(() => found(app), /_journal\.json cannot be read/)
    chmodSync(journal, mode)
  }
  edit(journal, () => '{}')
  assert.throws(() => found(app), /no list of entries/)
  rmSync(journal)
  assert.throws(() => found(app), /_journal\.json is missing/)
})

test('a schema that does not load, or holds no table, makes it throw', () => {
  const { app } = makeApp()
  write(app, { 'src/db/schema.ts': "throw new Error('broken schema')\n" })
  assert.throws(() => found(app), /broken schema/)
  write(app, { 'src/db/schema.ts': 'export const nothing = 1\n' })
  assert.throws(() => found(app), /found no table/)
})

test('a config it can read passes in any usual form', () => {
  const values =
    "{ schema: './src/db/schema.ts', dialect: 'postgresql', out: 'drizzle/' }"
  for (const config of [
    `export default ${values}\n`,
    `const config = ${values} as const\nexport default config\n`,
    `export default ${values} satisfies Config\n`,
  ])
    assert.deepEqual(found(makeApp({ config }).app), [], config)
})

test('a computed config needs settings, and an unknown setting is refused', () => {
  const { app } = makeApp({
    config: CONFIG.replace("'./drizzle'", 'process.env.OUT'),
  })
  assert.throws(() => found(app), /computes "out"/)
  assert.deepEqual(found(app, { out: './drizzle' }), [])
  assert.throws(() => found(app, { ouput: 'x' }), /sets "ouput"/)
})

test('the casing of the config reaches drizzle-kit', () => {
  const { app } = makeApp()
  const columns = "city: text('city'),\n  postalCode: text(),"
  write(app, {
    'src/db/schema.ts': schema(columns),
    'drizzle.config.ts': CONFIG.replace(
      'out:',
      "casing: 'snake_case',\n  out:",
    ),
  })
  assert.deepEqual(found(app), [
    `${DRIFT} tables/public.team/columns/postal_code`,
  ])
})

test('each message names the file, the rule and the fix', () => {
  const { app } = makeApp()
  write(app, { 'drizzle/0002_by_hand.sql': 'SELECT 1;\n' })
  const { findings, explain } = run({ app, settings: {} })
  const [message] = explain(findings)
  assert.match(message, /^standards\/migration-journal: drizzle\/0002_by_hand/)
  assert.match(message, /pnpm db:generate --custom/)
})
