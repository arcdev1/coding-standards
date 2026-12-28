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
import { hooksIn } from './hooks.mjs'
import { usersOf } from './imports.mjs'
import { startedByGlob } from './late-imports.mjs'
import {
  areRoutesNamed,
  entriesOf,
  isJudged,
  NAMED,
  namedByPath,
  packagesOf,
  PLANTED,
} from './knip.mjs'
import { isLoadedByHooks, namedIn, treeIn } from './named.mjs'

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
async function runKnip({ app, production, named }) {
  const home = join(app, 'node_modules/knip')
  const { bin } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'))
  const dir = mkdtempSync(join(tmpdir(), 'standards-knip-'))
  const file = join(dir, 'found.json')
  const args = [
    ...[join(home, bin.knip), '--config', CONFIG],
    ...(production ? ['--production'] : []),
    // Only the baseline of `standards:check` allows what is there.
    ...['--no-suppressions', '--no-progress', '--no-config-hints'],
    // A line in .gitignore would hide a file that git tracks.
    '--no-gitignore',
    // A config file that knip loads can print, so the result goes to a file.
    ...['--reporter', 'json', '--output-file', `json=${file}`],
  ]
  const env = {
    ...process.env,
    [NAMED]: JSON.stringify(named),
    // Else its parser reserves a buffer of some gigabytes, and a CI runner has no room for it.
    KNIP_DISABLE_RAW_TRANSFER: '1',
  }
  const options = { cwd: app, encoding: 'utf8', env, maxBuffer: 1024 ** 3 }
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

/**
 * What knip says when each file that another one names counts as used, with all that it
 * imports. A file that is unused itself names nothing, so knip runs again after each find.
 */
async function judge({ app, production, tree }) {
  const named = []
  for (;;) {
    const issues = await runKnip({ app, production, named })
    const unused = issues
      .filter(({ type, file }) => type === 'files' && !named.includes(file))
      .map(({ file }) => file)
    const more = namedIn({ tree, unused, production })
    if (more.length === 0)
      return {
        issues: issues.filter(({ file }) => !named.includes(file)),
        named,
      }
    named.push(...more)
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

// As in knip.mjs.
const ROUTE = /^src\/routes\/(?!(.*\/)?-)/

/** The paths under src/ that a tool's config in `dir` names. */
const namedByConfigs = (dir) =>
  readdirSync(dir)
    .filter((name) => /^(?!eslint).*\.config\.\w+$/.test(name))
    .flatMap((name) => [
      ...readFileSync(join(dir, name), 'utf8').matchAll(
        /['"](?:\.\/src|src|#)\/([^'"*]+)/g,
      ),
    ])
    .map(([, path]) => `src/${path.replace(CODE, '')}`)

/** Throws when `issues` does not hold the export planted in the files of a package. */
function assertLooked({ app, production, issues, named: byOthers }) {
  const seen = new Set(
    issues
      .filter(({ type, name }) => type === 'files' || name === PLANTED)
      .map(({ file }) => file),
  )
  const entries = [...entriesOf(app), ...byOthers]
  for (const folder of packagesOf(app)) {
    const src = join(app, folder, 'src')
    if (!existsSync(src)) continue
    const named = namedByConfigs(join(app, folder))
    // Each is one file, or the index of a folder. A name such as './src' stands for no more.
    const started = new Set(
      namedByPath({ app, folder }).flatMap((path) => [path, `${path}/index`]),
    )
    const isRoute = areRoutesNamed({ app, folder }) ? ROUTE : /^$/
    const inSrc = readdirSync(src, { recursive: true })
      .map((path) => posix.join('src', path.replaceAll('\\', '/')))
      .filter((path) => CODE.test(path))
    // knip takes each file of a glob for a start, and judges none of its exports.
    const globbed = startedByGlob({
      app,
      folder,
      // Production mode reads no test.
      sources: inSrc.filter((path) => !production || !NOT_JUDGED[0].test(path)),
      files: inSrc,
    })
    const byGlob = new Set(globbed.map((path) => posix.join(folder, path)))
    const toJudge = inSrc
      .filter((path) => !NOT_JUDGED.some((names) => names.test(path)))
      .filter((path) => !named.some((start) => path.startsWith(start)))
      .filter((path) => !started.has(path.replace(CODE, '')))
      .filter((path) => !isRoute.test(path))
      .map((path) => posix.join(folder, path))
      .filter((path) => !entries.some((e) => `${path}/`.startsWith(`${e}/`)))
    const inNoGlob = toJudge.filter((path) => !byGlob.has(path))
    // Globs excuse nothing when knip judged no file beside theirs.
    const files = inNoGlob.some((path) => seen.has(path)) ? inNoGlob : toJudge
    const missed = files.filter((path) => !seen.has(path))
    // knip also passes over a file whose exports it cannot tell apart, such as one that is
    // imported as a namespace and handed on. So a few may be missing.
    if (missed.length > Math.max(5, files.length * 0.1))
      throw new Error(
        `knip did not judge ${missed.length} of ${files.length} files, such as ${missed.slice(0, 3).join(', ')}. When a tool starts them by name, name them under "entry" of dead-code in .standards.json, with the reason. The owner approves each entry.`,
      )
  }
}

// ---- the check ----

/** Whether an export says why the tests need it. `loosening` lists each one that needs this. */
const isHook = ({ tree, type, file, name }) =>
  type === 'exports' &&
  hooksIn(tree.read(file)).some((hook) => hook.name === name)

const placeOf = ({ type, file, name }) =>
  type === 'files' ? file : `${file}#${name}`

const MESSAGES = {
  [FILE]: ({ file }) =>
    `${FILE} (§2): nothing uses ${file}. Delete it. When people run it by hand, give it a script in package.json that starts it, such as "node ${file}". When a framework or a tool finds it by its name, name it under "entry" of dead-code in .standards.json, with the reason, and the owner approves that.`,
  [EXPORT]: ({ type, file, name, line }) =>
    `${EXPORT} (§2): ${file}:${line} exports ${type === 'types' ? 'the type ' : ''}${name}, and no other file imports it. Delete it. When its own file uses it, delete only the word export.`,
  [DEPENDENCY]: ({ file, name }) =>
    `${DEPENDENCY} (§2): ${file} lists ${name}, and nothing uses it. Remove it.`,
  [TEST_ONLY]: ({ type, file, name, line }) =>
    type === 'files'
      ? `${TEST_ONLY} (§11): only tests use ${file}. Delete it with its tests, or move a test helper to src/test/.`
      : `${TEST_ONLY} (§11): ${file}:${line} exports ${name}, and only tests use it. Delete it with its tests, or move a test helper to src/test/. Where a test needs a hook, pass it in through \`context\`. Where that is not possible, write /** @internal and the reason */ above the export, and the owner approves that.`,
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
  const tree = treeIn(app)
  const runs = await Promise.all(
    [false, true].map((production) => judge({ app, production, tree })),
  )
  for (const [i, found] of runs.entries())
    assertLooked({ app, production: i === 1, ...found })
  const [all, shipped] = runs.map(({ issues }) =>
    issues.filter((issue) => !isLoadedByHooks({ tree, ...issue })),
  )
  const { ignores } = gitIgnored(app)
  const { isTested } = usersOf({ tree })
  const inApp = isJudged(app)
  const unused = new Set(all.map((issue) => `${issue.type} ${placeOf(issue)}`))
  const findings = [
    ...all.map((issue) => ({ rule: RULE_OF[issue.type], ...issue })),
    ...shipped
      // A type does not count: a fake in a test needs the type of what it replaces.
      .filter(({ type }) => type === 'files' || type === 'exports')
      .filter(({ file }) => /(^|\/)src\//.test(file) && CODE.test(file))
      .filter((issue) => !unused.has(`${issue.type} ${placeOf(issue)}`))
      .flatMap((issue) => {
        if (!isHook({ tree, ...issue })) return [{ rule: TEST_ONLY, ...issue }]
        // knip counts every export of a module that a test hands on as a whole. A hook that
        // no test imports is dead code.
        return isTested(issue) ? [] : [{ rule: EXPORT, ...issue }]
      }),
  ]
    .filter(({ name, file }) => name !== PLANTED && inApp(file))
    .filter(({ file }) => !ignores(file))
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
