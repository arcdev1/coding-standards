// The dead-code check of the Arcnovus coding standard: no unused file, export, type or
// dependency (§2), and no export that only tests use (§11).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. `standards:check` runs it, so the app wires in nothing.
//
// knip finds the unused code, twice. Its default mode counts every user. Its production
// mode counts no test, so what only that run reports is there for the tests alone.
//
// Settings that do not fit an app make knip silent, not loud. So each run plants an unused
// export in every file that knip reads, and fails when knip does not report them.

import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitIgnored } from './git-ignored.mjs'
import {
  entriesOf,
  isJudged,
  packagesOf,
  PLANTED,
  routesStart,
} from './knip.mjs'

const CONFIG = join(dirname(fileURLToPath(import.meta.url)), 'knip.mjs')
const FILE = 'standards/unused-file'
const EXPORT = 'standards/unused-export'
const DEPENDENCY = 'standards/unused-dependency'
const TEST_ONLY = 'standards/test-only-export'
const RULE_OF = {
  files: FILE,
  exports: EXPORT,
  types: EXPORT,
  dependencies: DEPENDENCY,
  devDependencies: DEPENDENCY,
}

// ---- settings ----

const refuse = (text) => {
  throw new Error(`.standards.json, dead-code: ${text}`)
}

/** Throws on a setting that would hide more than it says. */
function checkSettings({ app, settings }) {
  const unknown = Object.keys(settings).find(
    (key) => !['entry', 'env'].includes(key),
  )
  if (unknown) refuse(`"${unknown}" is no setting`)
  const { entry = [], env = {} } = settings
  if (!Array.isArray(entry)) refuse('"entry" is a list')
  for (const { files, reason } of entry) {
    if (!Array.isArray(files) || files.length === 0)
      refuse('an "entry" names no "files"')
    if (typeof reason !== 'string' || !reason.trim())
      refuse(`the "entry" for ${files.join(', ')} has no reason`)
    for (const file of files) checkEntry({ app, file })
  }
  if (Object.values(env).some((value) => typeof value !== 'string'))
    refuse('each value in "env" is a text')
  // knip adds these to the settings that it is given, whatever `--config` says.
  if (JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).knip)
    throw new Error(
      'package.json holds settings for knip, and they would change this check. Move them to knip.json, which only your own runs of knip read.',
    )
}

function checkEntry({ app, file }) {
  const isPlain =
    typeof file === 'string' &&
    posix.normalize(file).replace(/\/$/, '') === file &&
    !file.startsWith('..')
  if (!isPlain || !existsSync(join(app, file)))
    refuse(
      `"entry" names ${JSON.stringify(file)}. Write the path of a file or a folder that exists, from the app's root, such as "src/jobs"`,
    )
  const isWhole = packagesOf(app).some((folder) =>
    [folder, posix.join(folder, 'src')].some(
      (path) => relative(resolve(app, path), resolve(app, file)) === '',
    ),
  )
  if (isWhole)
    refuse(
      `"entry" names ${file}, which switches the check off. Name the files that a tool finds by name`,
    )
}

// ---- knip ----

/** What knip says of the app in one mode: [{ type, file, name, line }]. */
async function runKnip({ app, production }) {
  const home = join(app, 'node_modules/knip')
  const { bin } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'))
  const dir = mkdtempSync(join(tmpdir(), 'standards-knip-'))
  const file = join(dir, 'found.json')
  const args = [
    ...[join(home, bin.knip), '--config', CONFIG],
    ...(production ? ['--production'] : []),
    // Only the baseline of `standards:check` allows what is there.
    ...['--no-suppressions', '--no-progress', '--no-config-hints'],
    // A config file that knip loads can print, so the result goes to a file.
    ...['--reporter', 'json', '--output-file', `json=${file}`],
  ]
  const options = {
    cwd: app,
    encoding: 'utf8',
    maxBuffer: 1024 ** 3,
    env: { ...process.env, STANDARDS_PLANT: '1' },
  }
  try {
    const { code, out } = await new Promise((done) =>
      execFile(process.execPath, args, options, (error, stdout, stderr) =>
        done({ code: error ? error.code : 0, out: stdout + stderr }),
      ),
    )
    // 1 says that it found something, and 2 that it could not read the app.
    if (![0, 1].includes(code) || !existsSync(file))
      throw new Error(whyNot(out))
    const { issues } = JSON.parse(readFileSync(file, 'utf8'))
    return issues.flatMap(({ file: path, ...types }) =>
      Object.keys(RULE_OF).flatMap((type) =>
        (types[type] ?? []).map(({ name, line }) => ({
          ...{ type, file: path, name, line },
        })),
      ),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function whyNot(out) {
  const lines = out
    .split('\n')
    .filter((line) => line.startsWith('ERROR: '))
    .map((line) => line.slice('ERROR: '.length))
    .filter((line) => !line.startsWith('Please fix or visit'))
  const hint = lines.some((line) => line.startsWith('Error loading '))
    ? '\n  knip loads the config files of the app\'s tools. One that stops because a variable is missing gets a value under "env" of dead-code in .standards.json. The value only has to let the file load.'
    : ''
  return `knip did not read the app: ${lines.join('\n    ') || out.trim()}${hint}`
}

// ---- the proof that knip looked ----

const CODE = /(?<!\.d)\.[cm]?[jt]sx?$/
const NOT_JUDGED = [
  // Tests, and what they use.
  /\.(test|spec)(-d)?\.\w+$|(^|\/)(__tests__|__mocks__|__fixtures__)\/|^src\/(test|test-support)\//,
  // Generated.
  /\.gen\.\w+$|^src\/components\/ui\//,
  // They start by their names, so nothing has to import what they export.
  /^src\/(index|cli|main|router|start|client|server)\.\w+$/,
]

const withoutExtension = (path) => path.replace(/(\.d)?\.[cm]?[jt]sx?$/, '')

/** The paths under src/ that a tool's config in `dir` names. */
const namedByConfigs = (dir) =>
  readdirSync(dir)
    .filter((name) => /^(?!eslint).*\.config\.\w+$/.test(name))
    .flatMap((name) => [
      ...readFileSync(join(dir, name), 'utf8').matchAll(
        /['"](?:\.\/src|src|#)\/([^'"*]+)/g,
      ),
    ])
    .map(([, path]) => `src/${withoutExtension(path)}`)

const textsIn = (value) =>
  value && typeof value === 'object'
    ? Object.values(value).flatMap(textsIn)
    : [value].filter((text) => typeof text === 'string')

/** Whether the package in `dir` offers a file to others, by its name or by a pattern. */
function offeredBy(dir) {
  const { exports, main, module, browser, bin, types, typings } = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8'),
  )
  const offered = textsIn([exports, main, module, browser, bin, types, typings])
    .map((path) => withoutExtension(posix.normalize(path)))
    // The build writes dist/a.js from src/a.ts.
    .flatMap((path) => [path, path.replace(/^[^/]+/, 'src')])
    .map((path) =>
      path.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')),
    )
    .map((parts) => new RegExp(`^${parts.join('.*')}$`))
  return (path) =>
    offered.some((pattern) => pattern.test(withoutExtension(path)))
}

/** Throws when `issues` does not hold the export planted in the files of a package. */
function assertLooked({ app, issues }) {
  const seen = new Set(
    issues
      .filter(({ type, name }) => type === 'files' || name === PLANTED)
      .map(({ file }) => file),
  )
  const { ignores } = gitIgnored(app)
  const entries = entriesOf(app)
  for (const folder of packagesOf(app)) {
    const src = join(app, folder, 'src')
    if (!existsSync(src)) continue
    const named = namedByConfigs(join(app, folder))
    const isOffered = offeredBy(join(app, folder))
    const areRoutesNamed = routesStart({ app, folder })
    const files = readdirSync(src, { recursive: true })
      .map((path) => posix.join('src', path.replaceAll('\\', '/')))
      .filter((path) => CODE.test(path))
      .filter((path) => !NOT_JUDGED.some((names) => names.test(path)))
      .filter((path) => !named.some((start) => path.startsWith(start)))
      .filter((path) => !isOffered(path))
      .filter((path) => !(areRoutesNamed && path.startsWith('src/routes/')))
      .map((path) => posix.join(folder, path))
      .filter((path) => !entries.some((e) => `${path}/`.startsWith(`${e}/`)))
      .filter((path) => !ignores(path))
    const missed = files.filter((path) => !seen.has(path))
    // knip also passes over a file whose exports it cannot tell apart, such as one that is
    // imported as a namespace and handed on. So a few may be missing.
    if (missed.length > Math.max(5, files.length * 0.1))
      throw new Error(
        `knip did not judge ${missed.length} of ${files.length} files, such as ${missed.slice(0, 3).join(', ')}. When a tool starts them by name, name them under "entry" of dead-code in .standards.json, with the reason.`,
      )
  }
}

// ---- the check ----

const placeOf = ({ type, file, name }) =>
  type === 'files' ? file : `${file}#${name}`

const MESSAGES = {
  [FILE]: ({ file }) =>
    `${FILE} (§2): nothing uses ${file}. Delete it. When a framework or a tool finds it by its name, name it under "entry" of dead-code in .standards.json, with the reason.`,
  [EXPORT]: ({ type, file, name, line }) =>
    `${EXPORT} (§2): ${file}:${line} exports ${type === 'types' ? 'the type ' : ''}${name}, and no other file imports it. Delete it. When its own file uses it, delete only the word export.`,
  [DEPENDENCY]: ({ file, name }) =>
    `${DEPENDENCY} (§2): ${file} lists ${name}, and nothing uses it. Remove it.`,
  [TEST_ONLY]: ({ type, file, name, line }) =>
    type === 'files'
      ? `${TEST_ONLY} (§11): only tests use ${file}. Delete it with its tests, or move a test helper to src/test/.`
      : `${TEST_ONLY} (§11): ${file}:${line} exports ${name}, and only tests use it. Delete it with its tests, or move a test helper to src/test/. A hook that a test needs has the tag @internal, with the reason on the same line.`,
}

/**
 * Runs the check on the app in the folder `app`. Returns what is unused, as { rule, at },
 * and `explain(fresh)`: the messages for what the baseline does not allow. Throws when
 * knip did not read the app, or did not judge its files.
 */
export async function run({ app, settings = {} }) {
  checkSettings({ app, settings })
  if (!packagesOf(app).some((folder) => existsSync(join(app, folder, 'src'))))
    throw new Error('the app has no src/ folder, so there is nothing to judge')
  const [all, shipped] = await Promise.all(
    [false, true].map((production) => runKnip({ app, production })),
  )
  assertLooked({ app, issues: all })
  assertLooked({ app, issues: shipped })
  const inApp = isJudged(app)
  const unused = new Set(all.map((issue) => `${issue.type} ${placeOf(issue)}`))
  const findings = [
    ...all.map((issue) => ({ rule: RULE_OF[issue.type], ...issue })),
    ...shipped
      // A type does not count: a fake in a test needs the type of what it replaces.
      .filter(({ type }) => type === 'files' || type === 'exports')
      .filter(({ file }) => /(^|\/)src\//.test(file) && CODE.test(file))
      .filter((issue) => !unused.has(`${issue.type} ${placeOf(issue)}`))
      .map((issue) => ({ rule: TEST_ONLY, ...issue })),
  ]
    .filter(({ name, file }) => name !== PLANTED && inApp(file))
    .map((issue) => ({ ...issue, at: placeOf(issue) }))
  return {
    findings,
    explain: (fresh) => fresh.map((issue) => MESSAGES[issue.rule](issue)),
  }
}

// By hand, from the app's root: everything that the check finds, whatever the baseline allows.
if (
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const app = process.cwd()
  const { checks } = JSON.parse(
    readFileSync(join(app, '.standards.json'), 'utf8'),
  )
  const { findings, explain } = await run({
    app,
    settings: checks?.['dead-code'],
  })
  console.log(explain(findings).join('\n') || 'dead-code: nothing is unused.')
}
