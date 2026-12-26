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

/** The imports that point up the layers: [{ rule, at, why, ...import }]. */
export function upwardImports({ app, imports, settings }) {
  const homes = pathsFrom({
    ...{ app, settings, name: 'sharedHomes', example: 'src/copy' },
    // A folder directly under src/, or one file of a slice.
    isKind: ({ path, stat }) =>
      stat.isFile() || /^(.+\/)?src\/[^/]+$/.test(path),
  })
  const roots = pathsFrom({
    ...{ app, settings, name: 'compositionRoots', example: 'src/lib/auth.ts' },
    isKind: ({ stat }) => stat.isFile(),
  })
  /** Where a file stands, or null outside a folder of src/ and for test code. */
  const place = (path) => {
    const [, prefix = '', folder] =
      path.match(/^(.*?\/)??src\/([^/]+)\/./) ?? []
    if (!folder || TEST.test(path) || GENERATED.test(path)) return null
    const named = homes.has(`${prefix}src/${folder}`) || homes.has(path)
    return {
      path,
      prefix,
      shared: SHARED.includes(folder) || named,
      slice: !HOMES.has(folder) && !named,
      shown: INTERFACE.includes(folder) || HOOK.test(path),
    }
  }
  return imports.flatMap((i) => {
    const [from, to] = [place(i.from), place(i.to)]
    if (!from || !to || from.prefix !== to.prefix) return []
    if (roots.has(i.from)) from.shared = false
    return RULES.filter(({ breaks }) => breaks({ from, to })).map(
      ({ rule, why }) => ({ ...i, rule, why }),
    )
  })
}
