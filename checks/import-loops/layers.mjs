// Which imports point up the layers (§4), for the import-loop check.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. index.mjs runs it over the imports that it read.

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SHARED = ['lib', 'db', 'error']
// Folders under src/ that are no slice. Any other folder there is one.
const HOMES = new Set([
  ...SHARED,
  ...['routes', 'components', 'hooks', 'config', 'context', 'domain'],
  ...['integrations', 'test', 'test-support', 'testsupport', 'devsupport'],
])
const INTERFACE = ['routes', 'components', 'hooks']
export const TEST =
  /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|test|test-support|testsupport|devsupport)\//
const GENERATED = /\.gen\.[cm]?[jt]sx?$/
const EDGE = /-(fns|queries|middleware)\.[cm]?[jt]sx?$/
const HOOK = /(^|\/)use-[^/]+\.[cm]?[jt]sx?$/
const REPO = /-repo\.[cm]?[jt]s$/
const SCHEMAS = /-validators\.[cm]?[jt]s$/
const ROUTE = /(^|\/)src\/routes\//
const GENERAL = /(^|\/)src\/(utils|helpers|shared|common|misc)\//
const TEST_ROUTE = /^(.*?\/)??src\/routes\/api\/test\//

const RULES = [
  {
    rule: 'standards/shared-home-import',
    breaks: ({ from, to }) => from.shared && to.slice,
    why: 'A shared home is below every slice and imports none. Move what it needs into the shared home, move this file into the slice, or pass the value in as an argument. A module that wires slices together goes in "compositionRoots" of import-loops in .standards.json, and another shared home in "sharedHomes".',
  },
  {
    rule: 'standards/repo-layer-import',
    breaks: ({ from, to }) =>
      REPO.test(from.path) && (to.shown || EDGE.test(to.path)),
    why: 'Data access is below the transport edge and the interface. Move what both need into a module of the slice.',
  },
  {
    rule: 'standards/slice-logic-import',
    breaks: ({ from, to }) =>
      from.slice &&
      /\.[cm]?[jt]s$/.test(from.path) &&
      ![REPO, EDGE, HOOK].some((name) => name.test(from.path)) &&
      to.shown,
    why: "A slice's logic is below the interface. Move what both need into a module of the slice, and let the component import it.",
  },
  {
    rule: 'standards/slice-repo-import',
    breaks: ({ from, to, typeOnly }) =>
      from.inSlice &&
      !from.shared &&
      from.folder !== to.folder &&
      !typeOnly &&
      to.served,
    why: 'Call the service of that slice, so that nothing passes its rules by. Where the service does not offer it yet, add it there.',
  },
  {
    // Under an ID of its own, so that a baseline made with the rule above stays true.
    rule: 'standards/renamed-service-repo-import',
    breaks: ({ from, to, typeOnly }) =>
      from.inSlice &&
      !from.shared &&
      from.folder !== to.folder &&
      !typeOnly &&
      to.service !== undefined,
    why: ({ to }) =>
      `${to.service} is the service of that slice: it reads this repository, and the transport edge calls it. Call it, so that nothing passes its rules by. Where it does not offer this yet, add it there.`,
  },
]

// These read the two paths alone, and hold test code too.
const PATH_RULES = [
  {
    rule: 'standards/general-folder',
    section: '4',
    breaks: ({ to }) => GENERAL.test(to),
    why: 'A folder for anything has no owner. Move the code into the slice that owns it, or into the shared home for its kind, such as src/lib, src/db or src/error.',
  },
  {
    rule: 'standards/test-route-logic',
    section: '11.1',
    breaks: ({ from, to, typeOnly }) => {
      const [route, prefix = ''] = from.match(TEST_ROUTE) ?? []
      if (!route || typeOnly || !to.startsWith(`${prefix}src/`)) return false
      return (
        !TEST.test(to) &&
        !/^(routes|db)\//.test(to.slice(`${prefix}src/`.length))
      )
    },
    why: 'A test route only calls into src/test-support/. Move what it does with this module into a service there.',
  },
]

/** The paths a setting lists. Each must exist, so a moved file is not forgotten. */
function pathsFrom({ app, settings, name, example, isKind }) {
  const paths = settings[name] ?? []
  if (!Array.isArray(paths))
    throw new Error(
      `.standards.json: "${name}" is a list of paths, such as ["${example}"]`,
    )
  for (const path of paths)
    if (
      typeof path !== 'string' ||
      !existsSync(join(app, path)) ||
      !isKind({ path, stat: statSync(join(app, path)) })
    )
      throw new Error(
        `.standards.json: "${name}" names ${JSON.stringify(path)}. Write a path from the app's root that exists, such as "${example}"`,
      )
  return new Set(paths)
}

/**
 * Whether a file is a repository with a service above it: `line.ts` beside `line-repo.ts`,
 * or the service of the slice. With no service, the repository is all there is to call.
 */
const isServed = ({ app, path, sliceService }) =>
  REPO.test(path) &&
  [path.replace(REPO, ''), sliceService].some((service) =>
    ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].some((extension) =>
      existsSync(join(app, `${service}.${extension}`)),
    ),
  )

/**
 * The repositories whose service has another name than the slice, each with that file:
 * a logic file of the same folder that reads the repository, and that a transport edge
 * or a route calls. A file that neither calls is no service.
 */
function renamedServices({ imports, place }) {
  const values = imports.filter(({ typeOnly }) => !typeOnly)
  const called = new Set(
    values
      .filter(
        ({ from }) => (EDGE.test(from) || ROUTE.test(from)) && place(from),
      )
      .map(({ to }) => to),
  )
  const isLogic = (path) =>
    /\.[cm]?[jt]s$/.test(path) &&
    ![REPO, EDGE, HOOK, SCHEMAS].some((name) => name.test(path))
  return new Map(
    values.flatMap(({ from, to }) => {
      if (!called.has(from) || !isLogic(from) || !REPO.test(to)) return []
      const [service, repo] = [place(from), place(to)]
      const together =
        service?.inSlice &&
        repo?.inSlice &&
        service.prefix === repo.prefix &&
        service.folder === repo.folder
      return together ? [[to, from]] : []
    }),
  )
}

/** `place(path)`: where a file of the app stands, by its path and the settings. */
export function placer({ app, settings }) {
  const homes = pathsFrom({
    ...{ app, settings, name: 'sharedHomes', example: 'src/i18n' },
    // A folder directly under src/, or one file of a slice.
    isKind: ({ path, stat }) =>
      stat.isFile() || /^(.+\/)?src\/[^/]+$/.test(path),
  })
  const roots = pathsFrom({
    ...{ app, settings, name: 'compositionRoots', example: 'src/lib/auth.ts' },
    isKind: ({ stat }) => stat.isFile(),
  })
  // Null outside a folder of src/ and for test code.
  return (path) => {
    const [, prefix = '', folder] =
      path.match(/^(.*?\/)??src\/([^/]+)\/./) ?? []
    if (!folder || TEST.test(path) || GENERATED.test(path)) return null
    const isHome = homes.has(`${prefix}src/${folder}`)
    const named = isHome || homes.has(path)
    // No setting for one file opens a repository.
    const inSlice = !HOMES.has(folder) && !isHome
    const sliceService = `${prefix}src/${folder}/${folder}`
    return {
      path,
      prefix,
      root: roots.has(path),
      shared: (SHARED.includes(folder) || named) && !roots.has(path),
      folder,
      slice: !HOMES.has(folder) && !named,
      inSlice,
      served: inSlice && isServed({ app, path, sliceService }),
      shown: INTERFACE.includes(folder) || HOOK.test(path),
    }
  }
}

/** The imports that break a rule on layers: [{ rule, section, at, why, ...import }]. */
export function upwardImports({ imports, place }) {
  const services = renamedServices({ imports, place })
  const byPlace = (i) => {
    const [from, to] = [place(i.from), place(i.to)]
    if (!from || !to || from.prefix !== to.prefix) return []
    const { typeOnly } = i
    // Where the service has the expected name, `slice-repo-import` judges.
    const service = to.served ? undefined : services.get(to.path)
    const seen = { from, to: { ...to, service }, typeOnly }
    return RULES.filter(({ breaks }) => breaks(seen)).map(({ rule, why }) => ({
      ...i,
      rule,
      section: '4',
      why: typeof why === 'function' ? why(seen) : why,
    }))
  }
  const byPath = (i) =>
    GENERATED.test(i.from)
      ? []
      : PATH_RULES.filter(({ breaks }) => breaks(i)).map(
          ({ rule, section, why }) => ({ ...i, rule, section, why }),
        )
  return imports.flatMap((i) => [...byPlace(i), ...byPath(i)])
}
