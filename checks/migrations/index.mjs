// Checks the Drizzle migrations of an app against §7.4 of the standard. It opens no
// database, makes no network call, reads no .env file and writes only to a temporary
// folder: the Drizzle config is read as text, and `drizzle-kit generate` runs on a copy.
//
// Four things it cannot see:
// - `restart` in the settings frees the migrations before one merge, and the owner approves
//   its value. It has to be a merge that kept none of them. One that edited each of them, or
//   put them back after another merge had removed them, passes for a new beginning.
// - Moving the whole migrations folder starts its history anew, so an edit made in the
//   same commit as the move is not reported.
// - A snapshot edited by hand to match the schema hides drift, because no database runs
//   the SQL to compare the two.
// - A push behind a variable (`$KIT push`), or in a tool other than Drizzle Kit.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { devNull, tmpdir } from 'node:os'
import { dirname, join, posix, relative, sep } from 'node:path'

import ts from 'typescript'

import { gitEnv } from './git-ignored.mjs'

const FROM_CONFIG = ['out', 'schema', 'dialect', 'casing']
const SETTINGS = ['base', 'restart', 'config', ...FROM_CONFIG]
const MIGRATION = /^\d+_.*\.sql$/
const SNAPSHOT = /_snapshot\.json$/
const REDO =
  'If it is not on the base branch yet, delete it with its snapshot and journal entry, and run `pnpm db:generate` again. If it is, leave it, and add an "exempt" entry with the reason.'

export function run({ app, settings }) {
  const unknown = Object.keys(settings).find((key) => !SETTINGS.includes(key))
  if (unknown)
    throw new Error(
      `.standards.json sets "${unknown}", and the settings are ${SETTINGS.join(', ')}`,
    )
  const configFile = settings.config ?? 'drizzle.config.ts'
  const config = readConfig({
    path: join(app, configFile),
    configFile,
    settings,
  })
  // Drizzle Kit takes the paths in its config from the folder it runs in.
  const cwd = realpathSync(dirname(join(app, configFile)))
  const migrations = readMigrations({ cwd, out: config.out })
  const place = (file) =>
    posix.join(slashes(dirname(configFile)), slashes(config.out), file)

  const findings = [
    ...journalFindings({ migrations, place }),
    ...snapshotFindings({ migrations, place }),
    ...orderFindings({ migrations, place }),
    ...driftFindings({ cwd, config, migrations }),
    ...changedFindings({
      cwd,
      out: config.out,
      base: settings.base ?? 'main',
      restart: settings.restart,
      place,
    }),
    ...pushFindings({ app }),
  ]
  return { findings, explain: (fresh) => fresh.map(({ message }) => message) }
}

const slashes = (path) => path.split(sep).join('/')

const finding = (rule, at, text) => ({
  rule: `standards/migration-${rule}`,
  at,
  message: `standards/migration-${rule}: ${at} ${text}`,
})

// ---- reading the app ----

/**
 * The settings `generate` needs, from the text of the Drizzle config. Running the config
 * would load the app's .env files, and some configs throw when DATABASE_URL is not set.
 */
function readConfig({ path, configFile, settings }) {
  if (!existsSync(path))
    throw new Error(
      `${configFile} is missing. Name the Drizzle config in "config", or switch this check off with a reason if the app has no Drizzle migrations`,
    )
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const object = exportedObject(source)
  const config = { out: 'drizzle' }
  for (const key of FROM_CONFIG) {
    const property = object?.properties.find(
      (p) => p.name && (p.name.text ?? p.name.getText()) === key,
    )
    let value = settings[key]
    if (value === undefined && property && ts.isPropertyAssignment(property))
      value = literal(property.initializer)
    if (value !== undefined) {
      config[key] = value
      continue
    }
    // A config that is not one plain object may set the key where this cannot see it.
    // Few apps set `casing`, so an absent one is not worth stopping for.
    const partial = !object || object.properties.some(ts.isSpreadAssignment)
    if (property || (partial && key !== 'casing'))
      throw new Error(
        `${configFile} computes "${key}", and this check does not run it. Write it as a plain string there, or set "${key}" for this check in .standards.json`,
      )
  }
  for (const key of ['schema', 'dialect'])
    if (!config[key]?.length)
      throw new Error(`${configFile} has no "${key}". Add it`)
  return config
}

/** The object literal a config file exports by default, or undefined. */
function exportedObject(source) {
  const exported = source.statements.find(
    (s) => ts.isExportAssignment(s) && !s.isExportEquals,
  )
  let node = exported?.expression
  while (node) {
    if (ts.isObjectLiteralExpression(node)) return node
    if (ts.isCallExpression(node)) node = node.arguments[0]
    else if (ts.isIdentifier(node)) node = constant(source, node.text)
    else node = node.expression
  }
}

function constant(source, name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const { name: id, initializer } of statement.declarationList
      .declarations)
      if (ts.isIdentifier(id) && id.text === name) return initializer
  }
}

/** A string, or a list of strings, written out in full; undefined for anything else. */
function literal(node) {
  if (ts.isStringLiteralLike(node)) return node.text
  if (!ts.isArrayLiteralExpression(node)) return undefined
  const items = node.elements.map(literal)
  return items.every((item) => typeof item === 'string') ? items : undefined
}

function readJson(path, name) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new Error(`${name} cannot be read: ${err.message}`)
  }
}

function readMigrations({ cwd, out }) {
  const folder = join(cwd, out)
  const meta = join(folder, 'meta')
  const journalPath = join(meta, '_journal.json')
  if (!existsSync(journalPath))
    throw new Error(
      `${out}/meta/_journal.json is missing. Run \`pnpm db:generate\` and commit what it writes. A folder that drizzle-kit 1.x made has no journal, and this check does not read it`,
    )
  const { entries } = readJson(journalPath, `${out}/meta/_journal.json`)
  if (
    !Array.isArray(entries) ||
    !entries.every((e) => typeof e?.tag === 'string' && Number.isFinite(e.when))
  )
    throw new Error(
      `${out}/meta/_journal.json has no list of entries with a tag and a time`,
    )
  return {
    meta,
    entries,
    files: readdirSync(folder)
      .filter((name) => MIGRATION.test(name))
      .sort(),
    // Drizzle Kit compares the schema with the last of these, in this order.
    snapshots: readdirSync(meta)
      .filter((name) => SNAPSHOT.test(name))
      .sort(),
  }
}

// ---- the files agree with each other ----

function journalFindings({ migrations: { entries, files }, place }) {
  const tags = new Set(entries.map(({ tag }) => `${tag}.sql`))
  return [
    ...files
      .filter((file) => !tags.has(file))
      .map((file) =>
        finding(
          'journal',
          place(file),
          'is not in meta/_journal.json, so it never runs. Delete it, run `pnpm db:generate --custom`, and put its SQL in the file that writes.',
        ),
      ),
    ...[...tags]
      .filter((file) => !files.includes(file))
      .map((file) =>
        finding(
          'journal',
          place(file),
          'is in meta/_journal.json and the file is missing, so migrating a new database fails. Restore the file from git.',
        ),
      ),
  ]
}

/** Drizzle Kit names a snapshot by the part of the tag before the first "_". */
const snapshotOf = (tag) => `${tag.split('_')[0]}_snapshot.json`

function snapshotFindings({ migrations: { meta, entries, snapshots }, place }) {
  const findings = []
  const owner = new Map()
  for (const { tag } of entries) {
    const file = snapshotOf(tag)
    if (owner.has(file))
      findings.push(
        finding(
          'snapshot',
          place(`${tag}.sql`),
          `has the same number as ${owner.get(file)}.sql, so the two share one snapshot. ${REDO}`,
        ),
      )
    else if (!snapshots.includes(file))
      findings.push(
        finding(
          'snapshot',
          place(`meta/${file}`),
          `is missing: ${tag}.sql was not generated, or its snapshot was not committed. Restore it from git, or write the migration again with \`pnpm db:generate\`.`,
        ),
      )
    if (!owner.has(file)) owner.set(file, tag)
  }
  const parents = new Map()
  for (const file of snapshots) {
    if (!owner.has(file)) {
      findings.push(
        finding(
          'snapshot',
          place(`meta/${file}`),
          'belongs to no entry of meta/_journal.json, and the next `pnpm db:generate` may compare the schema with it. Delete it.',
        ),
      )
      continue
    }
    const { prevId } = readJson(join(meta, file), place(`meta/${file}`))
    if (parents.has(prevId))
      findings.push(
        finding(
          'snapshot',
          place(`meta/${file}`),
          `follows the same snapshot as ${parents.get(prevId)}: two branches each generated a migration, and Drizzle Kit refuses to generate the next one. ${REDO}`,
        ),
      )
    else parents.set(prevId, file)
  }
  return findings
}

/** The migrator runs an entry only when its time is after the last one it applied. */
function orderFindings({ migrations: { entries }, place }) {
  const findings = []
  let latest
  for (const entry of entries) {
    if (latest && entry.when <= latest.when)
      findings.push(
        finding(
          'order',
          place(`${entry.tag}.sql`),
          `has a journal time that is not after ${latest.tag}, so a database that has ${latest.tag} skips it in silence. ${REDO}`,
        ),
      )
    else latest = entry
  }
  return findings
}

// ---- the schema agrees with the migrations ----

/**
 * Asks Drizzle Kit for a snapshot of the whole schema, by generating into an empty
 * folder, and compares it with the last committed snapshot. That names each column or
 * index that differs. Generating from the last snapshot then has the final word, because
 * two snapshots can differ in ways that need no SQL.
 */
function driftFindings({ cwd, config, migrations: { meta, snapshots } }) {
  const last = snapshots.at(-1)
  const before = last ? readJson(join(meta, last), `meta/${last}`) : {}
  const work = realpathSync(
    mkdtempSync(join(tmpdir(), 'standards-migrations-')),
  )
  try {
    const whole = generate({ cwd, config, folder: join(work, 'whole') })
    if (!whole.snapshot)
      throw new Error(
        `drizzle-kit found no table in ${[config.schema].flat().join(', ')}: ${lastLines(whole.output)}`,
      )
    const differences = compare(before, whole.snapshot)
    if (differences.length === 0) return []
    if (last) {
      const next = generate({
        cwd,
        config,
        folder: join(work, 'next'),
        from: join(meta, last),
      })
      if (/No schema changes/.test(next.output)) return []
      // It asks whether a name is new or a rename, which it does only when one differs.
      // With nobody to answer, 0.31.10 fails, and 0.31.8 ends as if all were well.
      const asks =
        /Interactive prompts require a TTY|created or renamed from another/.test(
          next.output,
        )
      if (!next.snapshot && !asks)
        throw new Error(
          `drizzle-kit generate failed: ${lastLines(next.output)}`,
        )
    }
    return differences.map(({ at, how }) =>
      finding(
        'drift',
        at,
        `${how}. Run \`pnpm db:generate\` and commit the migration it writes.`,
      ),
    )
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Runs `drizzle-kit generate` into `folder`: { snapshot?, output }. */
function generate({ cwd, config, folder, from }) {
  const meta = join(folder, 'meta')
  mkdirSync(meta, { recursive: true })
  if (from) copyFileSync(from, join(meta, '0000_snapshot.json'))
  const entry = { idx: 0, version: '7', when: 0, tag: '0000_last' }
  writeFileSync(
    join(meta, '_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: config.dialect,
      entries: from ? [{ ...entry, breakpoints: true }] : [],
    }),
  )
  const configPath = join(folder, 'drizzle.config.json')
  // Drizzle Kit puts "./" before the folder, so an absolute path does not work.
  const out = slashes(relative(cwd, folder))
  const { schema, dialect, casing } = config
  writeFileSync(configPath, JSON.stringify({ schema, dialect, casing, out }))

  const result = spawnSync(
    process.execPath,
    [
      drizzleKit(cwd),
      'generate',
      '--config',
      slashes(relative(cwd, configPath)),
      '--name',
      'check',
    ],
    {
      cwd,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      // No variable of the caller's reaches the schema, so none can change the answer.
      // Drizzle Kit loads ./.env by itself unless this names another file.
      env: {
        PATH: process.env.PATH,
        TMPDIR: tmpdir(),
        NO_COLOR: '1',
        DOTENV_CONFIG_PATH: devNull,
      },
    },
  )
  if (result.error)
    throw new Error(`drizzle-kit did not run: ${result.error.message}`)
  const written = join(meta, `${from ? '0001' : '0000'}_snapshot.json`)
  return {
    snapshot: existsSync(written)
      ? readJson(written, 'the new snapshot')
      : null,
    output: `${result.stdout}${result.stderr}`,
  }
}

/** The lines that say what went wrong, or the last few when none does. */
function lastLines(output) {
  const lines = output.split('\n').filter((line) => line.trim())
  const errors = lines.filter((line) => /error|drizzle-kit up/i.test(line))
  return (errors.length > 0 ? errors : lines).slice(-5).join('\n')
}

function drizzleKit(cwd) {
  let folder
  try {
    folder = dirname(
      createRequire(join(cwd, 'package.json')).resolve('drizzle-kit'),
    )
  } catch {
    throw new Error('drizzle-kit is not installed: run `pnpm install`')
  }
  const { version } = readJson(join(folder, 'package.json'), 'drizzle-kit')
  if (!version.startsWith('0.'))
    throw new Error(
      `drizzle-kit ${version} is installed, and this check reads the folders of 0.x only`,
    )
  return join(folder, 'bin.cjs')
}

const keys = Object.keys
const isObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One text for equal values: keys sorted, and what an older snapshot left out dropped. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`
  if (!isObject(value)) return JSON.stringify(value ?? null)
  const parts = keys(value)
    .sort()
    .map((key) => [key, canonical(value[key])])
    .filter(([, text]) => !['null', 'false', '{}', '[]'].includes(text))
  return parts.length === 0
    ? '{}'
    : `{${parts.map(([key, text]) => `${key}:${text}`).join()}}`
}

/** Where two snapshots differ: "tables/public.user/columns/email", or a whole table. */
function compare(before, after) {
  const found = []
  const differs = 'differs between the schema and the migrations'
  // Calls `both` for a name that is in the two, and reports a name that is in one.
  const each = (path, a = {}, b = {}, both) => {
    for (const name of [...new Set([...keys(a), ...keys(b)])].sort()) {
      const at = `${path}/${name}`
      if (!(name in a))
        found.push({ at, how: 'is in the schema and in no migration' })
      else if (!(name in b))
        found.push({ at, how: 'is in the migrations and not in the schema' })
      else if (canonical(a[name]) !== canonical(b[name]))
        both(at, a[name], b[name])
    }
  }
  const report = (at) => found.push({ at, how: differs })
  // A table's columns, indexes and keys are objects, and the rest are its own values.
  const table = (at, a, b) => {
    const parts = [...new Set([...keys(a), ...keys(b)])].sort()
    const isPart = (key) => isObject(a[key] ?? b[key])
    for (const key of parts.filter(isPart))
      each(`${at}/${key}`, a[key], b[key], report)
    const own = (value) =>
      canonical(parts.filter((key) => !isPart(key)).map((key) => value[key]))
    if (own(a) !== own(b)) report(at)
  }
  for (const kind of [...new Set([...keys(before), ...keys(after)])].sort())
    if (kind !== '_meta' && isObject(before[kind] ?? after[kind]))
      each(kind, before[kind], after[kind], kind === 'tables' ? table : report)
  return found
}

// ---- a migration on the base branch stays as it is ----

/** The migrations that stand in `out` at `commit`: Map(file -> { path, commit, hash }). */
function migrationsAt({ git, out, commit }) {
  const folder = `${posix.normalize(slashes(out)).replace(/\/$/, '')}/`
  const entries = git('ls-tree', '-z', commit, '--', folder).split('\0')
  return new Map(
    entries.flatMap((entry) => {
      const [, hash, path = ''] = /^\d+ blob (\w+)\t([^]+)$/.exec(entry) ?? []
      const file = posix.basename(path)
      return MIGRATION.test(file) ? [[file, { path, commit, hash }]] : []
    }),
  )
}

/**
 * The migrations that the merge `restart` brought in place of all that were there before.
 * They are read from the folder and not from the log: git calls a new first migration with
 * the name of an old one changed, and not added.
 */
function begunAgain({ git, out, base, ref, restart, place }) {
  const refuse = (why) => {
    throw new Error(
      `"restart" ${why}. Write the full hash of the merge on ${base} that brought the new first migration in place of every one before it. This prints the merges to choose from: \`git log --first-parent --format='%H %s' ${ref} -- ${place('')}\``,
    )
  }
  if (typeof restart !== 'string' || !/^[0-9a-f]{40,64}$/.test(restart))
    refuse(
      `has to be the full hash of a commit, and it is ${JSON.stringify(restart)}`,
    )
  const steps = git('rev-list', '--first-parent', '--parents', ref).split('\n')
  const step = steps.map((s) => s.split(' ')).find(([own]) => own === restart)
  if (!step)
    refuse(`names ${restart}, which is no commit of ${base}'s own line`)
  const [, before] = step
  const brought = migrationsAt({ git, out, commit: restart })
  if (brought.size === 0)
    refuse(`names a merge that has no migration in ${place('')}`)
  const old = before ? migrationsAt({ git, out, commit: before }) : new Map()
  // By content alone, because a new name does not make a new migration.
  const known = new Set([...old.values()].map(({ hash }) => hash))
  const kept = [...brought].find(([, { hash }]) => known.has(hash))
  if (kept)
    refuse(
      `names a merge that kept ${place(kept[0])} from before it, so it did not replace every migration`,
    )
  return brought
}

/**
 * Compares each migration with its content on the day it reached the base branch. The
 * base branch's own line of commits (first parents) has one step per merge, so edits
 * made on a feature branch before its merge do not count. `restart` is the merge where the
 * migrations began again: what was there before it no longer counts.
 */
function changedFindings({ cwd, out, base, restart, place }) {
  const git = gitIn(cwd)
  if (git('rev-parse', '--is-shallow-repository') !== 'false')
    throw new Error(
      'this checkout does not have the full git history, so an edited migration cannot be seen. In the CI job that runs `standards:check`, set `fetch-depth: 0` on actions/checkout (`fetchDepth: 0` on Azure DevOps). On your machine, run `git fetch --unshallow`',
    )
  const ref = [`refs/remotes/origin/${base}`, `refs/heads/${base}`].find(
    (name) => git('for-each-ref', '--format=%(refname)', name) === name,
  )
  if (!ref)
    throw new Error(
      `the base branch "${base}" is not in this checkout. Fetch it, or name the right branch in "base"`,
    )

  const arrived =
    restart === undefined
      ? new Map()
      : begunAgain({ git, out, base, ref, restart, place })
  const log = git(
    'log',
    '--first-parent',
    '-m',
    '--reverse',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--relative',
    '--format=commit %H',
    restart === undefined ? ref : `${restart}..${ref}`,
    '--',
    out,
  )
  let commit
  for (const line of log.split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7)
    if (!line.startsWith(':')) continue
    const [fields, path] = line.split('\t')
    const [, , , hash, status] = fields.split(' ')
    const file = posix.basename(path)
    if (status !== 'A' || !MIGRATION.test(file)) continue
    if (
      posix.dirname(path) !== posix.normalize(slashes(out)).replace(/\/$/, '')
    )
      continue
    // Removed and added again, it still has to match what databases ran the first time.
    if (!arrived.has(file)) arrived.set(file, { path, commit, hash })
  }

  const here = [...arrived].filter(([, { path }]) =>
    existsSync(join(cwd, path)),
  )
  const hashes = here.length
    ? git('hash-object', '--', ...here.map(([, { path }]) => path)).split('\n')
    : []
  const edited = here.filter(([, { hash }], i) => hash !== hashes[i])
  // A branch that is behind the base does not have its newest migrations yet.
  const removed = [...arrived].filter(
    ([, { path, commit: added }]) =>
      !existsSync(join(cwd, path)) && contains(git, added),
  )
  const restore = ({ commit: from, path }) =>
    `Restore it with \`git show ${from.slice(0, 10)}:./${path} > ${path}\``
  return [
    ...edited.map(([file, was]) =>
      finding(
        'changed',
        place(file),
        `changed after it reached ${base}, and a database that ran it never runs it again. ${restore(was)}, and put the change in a new migration.`,
      ),
    ),
    ...removed.map(([file, was]) =>
      finding(
        'changed',
        place(file),
        `was removed after it reached ${base}, so a new database and an old one differ. ${restore(was)}, and undo it in a new migration.`,
      ),
    ),
  ]
}

// ---- nothing changes a database past the migrations ----

const QUOTES = '\\s\'"`,\\[\\]\\\\'
// `drizzle-kit push`, with a version, a path to its program, or flags before the
// command, and the same words as separate strings in a list of arguments.
const PUSH = new RegExp(
  `drizzle-kit(?:[/@][^${QUOTES}]*)?[${QUOTES}]+` +
    `(?:-[\\w-]+(?:=[^${QUOTES}]*)?[${QUOTES}]+(?:(?!push\\b)[^-${QUOTES}][^${QUOTES}]*[${QUOTES}]+)?)*` +
    'push\\b',
  'g',
)
const PUSH_CALL = /\bpush(?:SQLite|MySQL|SingleStore)?Schema\s*\(/g
const PROGRAM = /\.[cm]?[jt]s$/
// Shell scripts, workflows, and files with no extension, which are scripts or a Dockerfile.
const COMMANDS =
  /\.(?:sh|bash|zsh|ya?ml|toml|mk)$|(?:^|\/)(?:Dockerfile[^/]*|\.?[^/.]+)$/
// What a test run or a build leaves outside src/, packages, and this file.
const NOT_READ =
  /^(?!(?:.*\/)?src\/)(?:.*\/)?(?:(?:node_modules|playwright-report|test-results|blob-report|storybook-static|dist|dist-[^/]*|coverage|coverage-[^/]*)\/|standards\/migrations\/|scripts\/standards-sync\.mjs$)/

/** Every place in the repository that would run `drizzle-kit push`. */
function pushFindings({ app }) {
  const git = gitIn(app)
  const top = git('rev-parse', '--show-toplevel')
  const inside = git('rev-parse', '--show-prefix') || '.'
  // New files count before they are added, and files that git ignores do not.
  const files = gitIn(top)('grep', '--untracked', '-lzIF', 'drizzle-kit')
  return files.split('\0').flatMap((file) => {
    if (!file || NOT_READ.test(file)) return []
    const at = posix.relative(inside, file)
    const report = (where, line) =>
      finding(
        'push',
        where,
        `runs \`drizzle-kit push\`${line ? ` (line ${line})` : ''}, which changes a database that then has no record of it. Delete it. Build every database, a test database too, with \`pnpm db:migrate\`, so the tests run the migrations.`,
      )
    const text = readFileSync(join(top, file), 'utf8')
    if (posix.basename(file) === 'package.json')
      return Object.entries(readJson(join(top, file), at).scripts ?? {})
        .filter(([, command]) => command.search(PUSH) !== -1)
        .map(([name]) => report(`${at}#${name}`))
    const program = PROGRAM.test(file)
    if (!program && !COMMANDS.test(file)) return []
    const code = withoutComments(text, program)
    const calls = /drizzle-kit\/api/.test(code) ? code.matchAll(PUSH_CALL) : []
    return [...code.matchAll(PUSH), ...calls].map(({ index }) =>
      report(at, code.slice(0, index).split('\n').length),
    )
  })
}

/** The text with its comments blank and its lines in place. */
function withoutComments(text, program) {
  const comment = program
    ? /(?<=^|\s)(?:\/\*[\s\S]*?\*\/|\/\/.*)/gm
    : /(?<=^|\s)#.*/gm
  return text.replace(comment, (words) => words.replace(/[^\n]/g, ' '))
}

function contains(git, commit) {
  return git('rev-list', '--max-count=1', commit, '^HEAD') === ''
}

function gitIn(cwd) {
  // Without the first, a partial clone downloads what it lacks.
  const env = { ...gitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }
  return (...args) => {
    try {
      return execFileSync(
        'git',
        [
          '-c',
          'core.quotePath=false',
          '-c',
          'log.showSignature=false',
          ...args,
        ],
        {
          cwd,
          env,
          encoding: 'utf8',
          maxBuffer: 256 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ).trim()
    } catch (err) {
      // It is how `git grep` says that it found nothing.
      if (args[0] === 'grep' && err.status === 1 && !err.stderr) return ''
      throw new Error(
        `git ${args[0]} failed, so this check cannot judge the migrations: ${(err.stderr || err.message).trim()}`,
      )
    }
  }
}
