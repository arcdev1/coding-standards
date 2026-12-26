// Every page of the app, and whatever else the app names, has a scenario that runs
// (§11.1).
//
// The pages come from the route tree that TanStack Router generates. A scenario covers a
// page by its tag, `@route:/about`, or by an address that it or a step names. A scenario
// that is skipped or written ahead of its code covers nothing.
// A finding's `at` is the tag that is missing, which no other line moves.

import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, posix } from 'node:path'
import { readFeature } from './features.mjs'
import { asAddress, makeRouteOf, readRoutes } from './routes.mjs'
import { addressesIn, addressesOf } from './steps.mjs'

const PAGE = 'standards/page-scenario'
const SURFACE = 'standards/surface-scenario'
const TAG = 'standards/scenario-tag'
const SETTINGS = ['tagged', 'surfaces', 'features']
const TREE = 'src/routeTree.gen.ts'
const SCRIPT = /(?<!\.d)\.[cm]?[jt]sx?$/
// Tags of playwright-bdd that have the form of ours.
const OF_RUNNER = ['mode', 'retries', 'timeout']

export function run({ app, settings }) {
  const { tagged, surfaces, folder } = readSettings(settings)
  const ts = appTypeScript(app)
  const files = filesUnder(app, folder)
  const scenarios = files
    .filter((path) => path.endsWith('.feature'))
    .flatMap((path) =>
      readFeature({ path, text: read(app, path) }).map((scenario) => ({
        ...scenario,
        path,
      })),
    )
  if (scenarios.length === 0)
    throw new Error(
      `there is no scenario in ${folder}/. Name the folder of the feature files in "features"`,
    )
  const routes = readRoutes({
    ts,
    tree: read(app, TREE),
    treePath: TREE,
    readRoute: (from) => {
      const path = scriptAt(app, posix.join('src', from))
      return { path, text: read(app, path) }
    },
  })
  const kinds = new Map([
    ['route', routes.map(({ address }) => address)],
    ...surfaces.map(([kind, command]) => [
      kind,
      idsFrom({ app, kind, command }),
    ]),
  ])

  const tags = scenarios.flatMap(({ tags: all, ...scenario }) =>
    all.flatMap(({ tag, line }) => {
      const [, kind, id] = tag.match(/^@([A-Za-z][\w-]*):(.+)$/) ?? []
      if (!kind || OF_RUNNER.includes(kind)) return []
      return [
        {
          kind,
          id: kind === 'route' ? asAddress(id) : id,
          tag,
          line,
          scenario,
        },
      ]
    }),
  )
  stopAtUnknownKinds({ tags, kinds, surfaces })
  const covered = new Set()
  const idle = new Map()
  for (const { kind, id, scenario } of tags)
    if (scenario.idle) idle.set(`@${kind}:${id}`, scenario)
    else covered.add(`@${kind}:${id}`)
  if (!tagged) {
    const routeOf = makeRouteOf(routes)
    const named = [
      ...files
        .filter((path) => SCRIPT.test(path))
        .flatMap((path) => addressesIn({ ts, path, text: read(app, path) })),
      ...scenarios
        .filter((scenario) => !scenario.idle)
        .flatMap(({ steps, tables }) =>
          [...steps, ...tables].flatMap(addressesOf),
        ),
    ]
    for (const address of named) {
      const route = routeOf(address)
      if (route) covered.add(`@route:${route.address}`)
    }
  }

  const needed = [
    ...routes
      .filter(({ isPage }) => isPage)
      .map(({ address }) => ({ rule: PAGE, at: `@route:${address}` })),
    ...surfaces.flatMap(([kind]) =>
      kinds.get(kind).map((id) => ({ rule: SURFACE, at: `@${kind}:${id}` })),
    ),
  ]
  const findings = [
    ...needed.filter(({ at }) => !covered.has(at)),
    ...strayTags({ tags, kinds }),
  ]
  return { findings, explain: (fresh) => explain({ fresh, idle, tagged }) }
}

function explain({ fresh, idle, tagged }) {
  return fresh.map(({ rule, at, why }) => {
    if (rule === TAG)
      return `${why} (${rule}, §11.1). A tag that names nothing covers nothing, so correct it or take it out.`
    const by = idle.get(at)
    const reason = by
      ? ` The scenario at ${by.path}:${by.line} has the tag and ${by.idle}, so it shows nothing.`
      : ''
    const id = at.slice(at.indexOf(':') + 1)
    const what =
      rule !== PAGE
        ? `no scenario that runs has the tag ${at}`
        : tagged
          ? `no scenario that runs has the tag of the page ${id}`
          : `no scenario that runs, and no step, names the page ${id}`
    const how = `Write one, or, if a scenario ${rule === PAGE ? 'gets there through a link' : 'shows it already'}, give that one the tag ${at}.`
    return `${what} (${rule}, §11.1).${reason} ${how}`
  })
}

/**
 * Tags of a kind that "surfaces" does not name. They may all be right, so none of them is a
 * finding that a baseline could record as wrong: the app has a setting to write.
 */
function stopAtUnknownKinds({ tags, kinds, surfaces }) {
  const first = new Map()
  for (const { kind, line, scenario } of tags)
    if (!kinds.has(kind) && !first.has(kind))
      first.set(kind, `@${kind}: (${scenario.path}:${line})`)
  if (first.size === 0) return
  const commands = [
    ...surfaces,
    ...[...first.keys()].map((kind) => [kind, '<command>']),
  ].map((entry) => entry.map((text) => JSON.stringify(text)).join(': '))
  throw new Error(
    `the scenarios have tags of a kind that it does not know: ${[...first.values()].join(', ')}. For each kind, name the command that lists them under "surfaces" in .standards.json, one ID on each line: "bdd-coverage": { "surfaces": { ${commands.join(', ')} } }. If such a tag names nothing in the app, write it without the colon`,
  )
}

/** The tags that name no route, or no ID that the app lists. */
function strayTags({ tags, kinds }) {
  const found = new Map()
  for (const { kind, id, tag, line, scenario } of tags) {
    const at = `${scenario.path}#${tag}`
    if (!kinds.get(kind).includes(id))
      found.set(at, {
        rule: TAG,
        at,
        why: `${scenario.path}:${line} has the tag ${tag}, and the app has no such ${kind}`,
      })
  }
  return [...found.values()]
}

/** What an app's own command lists, one ID on each line. */
function idsFrom({ app, kind, command }) {
  let out
  try {
    out = execSync(command, {
      cwd: app,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    throw new Error(
      `the command of "${kind}" failed (${command}): ${(err.stderr || err.message).trim()}`,
    )
  }
  const ids = [...new Set(out.split(/\r?\n/).map((id) => id.trim()))].filter(
    Boolean,
  )
  if (ids.length === 0)
    throw new Error(
      `the command of "${kind}" printed no ID (${command}), so nothing would be checked`,
    )
  return ids
}

// ---- settings and files ----

function readSettings(settings = {}) {
  const unknown = Object.keys(settings).find((key) => !SETTINGS.includes(key))
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". Its settings are ${SETTINGS.join(', ')}`,
    )
  const { tagged = false, surfaces = {}, features = 'features' } = settings
  if (typeof tagged !== 'boolean')
    throw new Error('its setting "tagged" is true or false')
  if (!features || typeof features !== 'string')
    throw new Error('its setting "features" is the name of a folder')
  const listed =
    surfaces && typeof surfaces === 'object' && !Array.isArray(surfaces)
      ? Object.entries(surfaces)
      : [[]]
  for (const [kind, command] of listed)
    if (
      !/^[A-Za-z][\w-]*$/.test(kind ?? '') ||
      typeof command !== 'string' ||
      !command.trim()
    )
      throw new Error(
        'its setting "surfaces" gives a command to each kind: { "rule": "node scripts/bdd/enum-rules.mjs" }',
      )
  const taken = listed.find(([kind]) => ['route', ...OF_RUNNER].includes(kind))
  if (taken)
    throw new Error(
      `its setting "surfaces" cannot have the kind "${taken[0]}", which ${taken[0] === 'route' ? 'the check reads from the route tree' : 'playwright-bdd uses for itself'}`,
    )
  return { tagged, surfaces: listed, folder: features.replace(/\/+$/, '') }
}

function appTypeScript(app) {
  let ts
  try {
    ts = createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    throw new Error(
      `it reads the source with the app's own typescript, which does not load (${err.code ?? err.message}): run \`pnpm install\``,
    )
  }
  if (typeof ts.createSourceFile !== 'function')
    throw new Error(
      `typescript ${ts.version} has no JavaScript API to parse with: install a version that has`,
    )
  return ts
}

function read(app, path) {
  try {
    return readFileSync(join(app, path), 'utf8')
  } catch (err) {
    throw new Error(`${path} cannot be read (${err.code})`)
  }
}

function filesUnder(app, dir) {
  let names
  try {
    names = readdirSync(join(app, dir))
  } catch (err) {
    throw new Error(`the folder ${dir} cannot be read (${err.code})`)
  }
  return names.sort().flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return []
    const path = `${dir}/${name}`
    return statSync(join(app, path)).isDirectory()
      ? filesUnder(app, path)
      : [path]
  })
}

/** The file of an import that the route tree writes without its ending. */
function scriptAt(app, path) {
  const found = ['.tsx', '.ts', '.jsx', '.js', '']
    .map((end) => path + end)
    .find((file) => existsSync(join(app, file)))
  if (!found)
    throw new Error(
      `${TREE} names ${path}, and there is no such file: generate it again, as the dev server and the build do`,
    )
  return found
}
