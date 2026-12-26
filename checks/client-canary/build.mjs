// Runs the app's build with a random marker in each server variable, then looks for the
// markers in the files a browser can load (§6 of the coding standard). A marker there
// means that a real build puts the real value there.
//
//   node standards/client-canary/build.mjs pnpm build
//
// CI runs it in place of its build step, so there is no second build.
//
// A variable gets a marker unless marks.mjs lists it as public or "keep" names it: each one
// that CI sets, each one that a file of the app names, and each one that the app's code asks
// for while the build runs (watch.mjs).
//
// Such a build is never deployed. Three things see to that: this script runs in CI only, it
// fails when a marker is anywhere in the output, the server's files included, and
// `standards:check` refuses a deploy job that could take the output (index.mjs).
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { covers, isPublic, markedValue, markerOf } from './marks.mjs'

const APP = realpathSync(resolve(import.meta.dirname, '../..'))
const CLIENT_FOLDERS = ['.output/public', 'dist/client']
const SETTINGS = '.standards.json, under client-canary'
const CODE = /\.[cm]?[jt]sx?$/
const TEST_CODE = /\.(test|spec)\.[cm]?[jt]sx?$/
// Installed, built or written by a tool, and the standard's own files.
const NOT_SOURCE =
  /^(node_modules|standards|dist|coverage|test-results|playwright-report|\.(git|output|nitro|tanstack|vinxi|vite|claude))$/

const command = process.argv.slice(2)
if (!/^pnpm (run )?build$/.test(command.join(' ')))
  stop(
    'it runs the app\'s build script, as `pnpm build`, and nothing else. What the build needs goes into that script. A variable that needs its real value goes under "keep" in ' +
      SETTINGS,
  )

if (!process.env.CI && !process.env.TF_BUILD)
  stop(
    'this build is for CI. Its output must never be deployed, so it is not left on a machine that may deploy it. To try it, set CI=1, and delete the output afterwards',
  )
if (setsNodeOptions('build'))
  stop(
    'the build script sets NODE_OPTIONS, which takes the watch on process.env out of the build. Write NODE_OPTIONS="$NODE_OPTIONS ..." there, or set it in front of this command',
  )

const { keep = {}, dir } = readSettings()
const isKept = (name) =>
  Object.keys(keep).some((pattern) => covers(pattern, name))
const named = namedVariables()
if (named.length === 0)
  stop('no source file or env file names a server variable')
if (named.every(isKept))
  stop(
    `"keep" covers every variable that the app names, so nothing is tested. Name fewer in ${SETTINGS}`,
  )
const unexplained = Object.keys(keep).find((name) => !keep[name])
if (unexplained !== undefined)
  stop(`"keep" gives no reason for ${unexplained}. Add it in ${SETTINGS}`)

const run = randomBytes(8).toString('hex')
const names = new Set(
  [...named, ...Object.keys(process.env)].filter(
    (name) => !isPublic(name) && !isKept(name),
  ),
)

// watch.mjs reads what to do here, and leaves what it saw.
const notes = mkdtempSync(join(tmpdir(), 'client-canary-'))
process.on('exit', () => rmSync(notes, { recursive: true, force: true }))
writeFileSync(
  join(notes, 'run.json'),
  JSON.stringify({ app: APP, run, names: [...names], keep: Object.keys(keep) }),
)
const watch = pathToFileURL(join(import.meta.dirname, 'watch.mjs'))
watch.searchParams.set('run', notes)

const env = {
  ...process.env,
  ...Object.fromEntries(
    [...names].map((name) => [name, markedValue(run, name)]),
  ),
  NODE_OPTIONS:
    `${process.env.NODE_OPTIONS ?? ''} --import ${watch.href}`.trim(),
}
// Set when a package script runs this file. The build's own script sets it again.
delete env.npm_lifecycle_event

const started = Date.now()
const build = spawnSync(command[0], command.slice(1), {
  cwd: APP,
  stdio: 'inherit',
  env,
})
const asked = noted('asked').map((line) => JSON.parse(line))
const markers = new Map(
  [...names, ...asked.filter((name) => !isKept(name))].map((name) => [
    name,
    markerOf(run, name),
  ]),
)
if (build.error)
  stop(`${command.join(' ')} did not start: ${build.error.message}`)
if (build.status !== 0)
  stop(
    `the build failed. It ran with a marker in each server variable. ${advice()}`,
    build.status ?? 1,
  )
if (noted('programs').length === 0)
  stop(
    'the build ran no Node program that this check could watch, so it is not known which variables it read. The build script has to run the build, and no setting of pnpm may replace NODE_OPTIONS',
  )
const known = [...named, ...Object.keys(process.env), ...asked]
const idle = Object.keys(keep).find(
  (pattern) => !known.some((name) => covers(pattern, name)),
)
if (idle !== undefined)
  stop(
    `"keep" names ${idle}, which no source file or env file names, and which the build did not ask for. Delete it in ${SETTINGS}`,
  )

const folder = dir ?? CLIENT_FOLDERS.find((path) => existsSync(join(APP, path)))
if (!folder || !existsSync(join(APP, folder)))
  stop(
    `the build left no client files in ${dir ?? CLIENT_FOLDERS.join(' or ')}. If they are elsewhere, name the folder as "dir" in ${SETTINGS}. ${advice()}`,
  )
const files = filesUnder(join(APP, folder))
if (
  !files.some(
    (path) => /\.m?js$/.test(path) && statSync(path).mtimeMs >= started - 1000,
  )
)
  stop(
    `the build wrote no script to ${folder}, so the files there are from an earlier build. ${advice()}`,
  )

const holding = (paths) =>
  paths.flatMap((path) => {
    const text = readFileSync(path, 'latin1')
    if (!text.includes(run)) return []
    return [...markers]
      .filter(([, marker]) => text.includes(marker))
      .map(([name]) => `  - ${name} is in ${relative(APP, path)}`)
  })
const leaks = holding(files)
if (leaks.length > 0)
  stop(
    `the browser gets the value of a server variable:\n${leaks.join('\n')}\n` +
      `Find what copies it: "define" or "envPrefix" in the Vite config, or a page that is rendered at build time. Read the value in a server module only (§6). If it was ever deployed so, change the secret. If the browser may have it, name it with that reason under "keep" in ${SETTINGS}.`,
  )
// `.output/public` is a part of `.output`.
const output = join(APP, folder.split('/')[0])
const fixed = holding(
  filesUnder(output).filter((path) => !files.includes(path)),
)
if (fixed.length > 0)
  stop(
    `the build writes the value of a variable into the server's files:\n${fixed.join('\n')}\n` +
      `Read it when the server starts (§8). If the build has to fix it, name it with that reason under "keep" in ${SETTINGS}.`,
  )
console.log(
  `client-canary OK: ${files.length} files in ${folder} hold no value of the ${markers.size} variables that got a marker, and nor do the server's files.`,
)

/** What watch.mjs left in one of its files, as lines. */
function noted(file) {
  const path = join(notes, file)
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').filter(Boolean)
}

/**
 * The variables that the app's files name. A package can ask for one of them, as a schema
 * does that parses process.env, so watch.mjs alone would not see that the app wants it.
 * In a file that speaks of `env` each name in capitals counts. A constant among them does
 * no harm.
 */
function namedVariables() {
  const found = new Set()
  const add = (text, pattern) => {
    for (const [, name] of text.matchAll(pattern)) found.add(name)
  }
  for (const path of sourceFiles(APP)) {
    const text = readFileSync(path, 'utf8')
    const isEnvFile = !CODE.test(path)
    if (isEnvFile) add(text, /^[#\s]*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)
    else if (!/env/i.test(text)) continue
    add(text, /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g)
    add(text, /\benv\??\.([A-Za-z_]\w*)/g)
    add(text, /\benv(?:\?\.)?\[\s*['"`]([^'"`$\s=]+)['"`]/g)
    for (const [, names] of text.matchAll(/\{([^{}]*)\}\s*=\s*[\w.]*\benv\b/g))
      add(names, /(?:^|,)\s*['"]?([\w-]+)/g)
  }
  return [...found].filter((name) => !isPublic(name)).sort()
}

/** The app's code outside tests, and its env files. */
function sourceFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory())
      return NOT_SOURCE.test(entry.name) ? [] : sourceFiles(path)
    const counts =
      /^\.env(\.|$)/.test(entry.name) ||
      (CODE.test(entry.name) && !TEST_CODE.test(entry.name))
    return entry.isFile() && counts ? [path] : []
  })
}

/** Whether a package script, or one that it runs, puts its own NODE_OPTIONS in place of this file's. */
function setsNodeOptions(script, seen = new Set()) {
  if (seen.has(script)) return false
  seen.add(script)
  const path = join(APP, 'package.json')
  const scripts = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')).scripts ?? {})
    : {}
  const text = scripts[script] ?? ''
  return (
    /\bNODE_OPTIONS=(?!["']?[^"'\s]*\$\{?NODE_OPTIONS\b)/.test(text) ||
    [...text.matchAll(/\bpnpm\s+(?:run\s+)?([\w:.-]+)/g)].some(([, name]) =>
      setsNodeOptions(name, seen),
    )
  )
}

/** The variables of the Vite config, which are the likely ones that a build needs. */
function advice() {
  const read = readdirSync(APP)
    .filter((name) => /^vite\.config\./.test(name))
    .flatMap((name) => [
      ...readFileSync(join(APP, name), 'utf8').matchAll(
        /\benv\.([A-Za-z_]\w*)/g,
      ),
    ])
    .map(([, name]) => name)
    .filter((name) => names.has(name))
  return (
    `If the build needs a real value, name the variable with the reason under "keep" in ${SETTINGS}` +
    (read.length > 0
      ? `. The Vite config reads ${[...new Set(read)].join(', ')}`
      : '')
  )
}

function readSettings() {
  const path = join(APP, '.standards.json')
  try {
    return (
      JSON.parse(readFileSync(path, 'utf8')).checks?.['client-canary'] ?? {}
    )
  } catch (err) {
    return stop(`.standards.json cannot be read: ${err.message}`)
  }
}

function filesUnder(folder) {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

function stop(message, code = 1) {
  console.error(`client-canary: ${message}`)
  process.exit(code)
}
