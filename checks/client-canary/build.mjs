// Runs the app's build with a random marker in each server variable, then looks for the
// markers in the files a browser can load (§6 of the coding standard). A marker there
// means that a real build puts the real value there.
//
//   node standards/client-canary/build.mjs pnpm build
//
// CI runs it in place of its build step, so there is no second build.
//
// Such a build is never deployed. Three things see to that: this script runs in CI only, it
// fails when a marker is anywhere in the output, the server's files included, and
// `standards:check` refuses a deploy job that could take the output (index.mjs).
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const APP = resolve(import.meta.dirname, '../..')
const CLIENT_FOLDERS = ['.output/public', 'dist/client']
const SETTINGS = '.standards.json, under client-canary'
const CODE = /\.[cm]?[jt]sx?$/
const TEST_CODE = /\.(test|spec)\.[cm]?[jt]sx?$/
// Vite puts each VITE_ variable in the client on purpose. The others steer the tools.
const NEVER =
  /^(VITE|NODE|NITRO|NPM|PNPM|COREPACK)_|^(CI|HOME|PATH|PWD|SHELL|TMPDIR|USER)$/

const command = process.argv.slice(2)
if (command.length === 0)
  stop(
    'name the build command, as in `node standards/client-canary/build.mjs pnpm build`',
  )

if (!process.env.CI && !process.env.TF_BUILD)
  stop(
    'this build is for CI. Its output must never be deployed, so it is not left on a machine that may deploy it. To try it, set CI=1, and delete the output afterwards',
  )

const { keep = {}, dir } = readSettings()
const names = serverVariables()
// A `*` stands for any part of a name, as in APP_*_PARAM.
const matches = (pattern, name) =>
  new RegExp(`^${pattern.replaceAll('*', '\\w+')}$`).test(name)
const idle = Object.keys(keep).find(
  (pattern) => ![...names].some((name) => matches(pattern, name)),
)
if (idle !== undefined)
  stop(
    `"keep" names ${idle}, which no source file or example env file names. Delete it in ${SETTINGS}`,
  )
const unexplained = Object.keys(keep).find((name) => !keep[name])
if (unexplained !== undefined)
  stop(`"keep" gives no reason for ${unexplained}. Add it in ${SETTINGS}`)

const run = randomBytes(8).toString('hex')
const markers = new Map(
  [...names]
    .filter(
      (name) => !Object.keys(keep).some((pattern) => matches(pattern, name)),
    )
    .map((name, i) => [name, `canary${run}n${i}z`]),
)
if (markers.size === 0)
  stop('no source file or example env file names a server variable')

const started = Date.now()
const build = spawnSync(command[0], command.slice(1), {
  cwd: APP,
  stdio: 'inherit',
  env: {
    ...process.env,
    ...Object.fromEntries(
      [...markers].map(([name, marker]) => [name, shaped(name, marker)]),
    ),
  },
})
if (build.error)
  stop(`${command.join(' ')} did not start: ${build.error.message}`)
if (build.status !== 0)
  stop(
    `the build failed. It ran with a marker in each server variable. ${advice()}`,
    build.status ?? 1,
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
  `client-canary OK: ${files.length} files in ${folder} hold no value of the ${markers.size} names that got a marker, and nor do the server's files.`,
)

/** The names in capitals of each file that speaks of `env`. A constant among them does no harm. */
function serverVariables() {
  const found = new Set()
  const configs = readdirSync(APP).filter(
    (name) => /^vite\.config\./.test(name) || /^\.env.*example$/.test(name),
  )
  const source = filesUnder(join(APP, 'src')).filter(
    (path) => CODE.test(path) && !TEST_CODE.test(path),
  )
  for (const path of [...configs.map((name) => join(APP, name)), ...source]) {
    const text = readFileSync(path, 'utf8')
    if (!/env/i.test(text) && !path.endsWith('example')) continue
    for (const [name] of text.matchAll(/\b[A-Z][A-Z0-9]*(_[A-Z0-9]+)+\b/g))
      found.add(name)
    for (const [, name] of text.matchAll(/\benv\.([A-Z][A-Z0-9]*)\b/g))
      found.add(name)
  }
  return new Set([...found].filter((name) => !NEVER.test(name)).sort())
}

/** A build that renders pages may refuse an address that is none. */
function shaped(name, marker) {
  if (/(DATABASE|POSTGRES|PG)\w*_UR[IL]/.test(name))
    return `postgresql://${marker}:${marker}@127.0.0.1:1/${marker}`
  if (!/_(UR[IL]|ORIGIN|ENDPOINT)$/.test(name)) return marker
  return `${/SMTP/.test(name) ? 'smtp' : 'https'}://${marker}.invalid`
}

/** The variables of the Vite config, which are the likely ones that a build needs. */
function advice() {
  const read = readdirSync(APP)
    .filter((name) => /^vite\.config\./.test(name))
    .flatMap((name) => [
      ...readFileSync(join(APP, name), 'utf8').matchAll(/\benv\.([A-Z]\w*)/g),
    ])
    .map(([, name]) => name)
    .filter((name) => markers.has(name))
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
