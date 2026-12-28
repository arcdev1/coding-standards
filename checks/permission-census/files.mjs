// Which files of the app the census reads.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/files.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { gitIgnored } from './git-ignored.mjs'

const SOURCE = /(?<!\.d)\.[cm]?[jt]sx?$/
// What a test run or a build leaves behind, when "dirs" names a folder that holds it.
// Under src/ such a name is the app's own.
const LEFTOVER =
  /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|dist|(dist|coverage)-[^/]*)\//
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
// A test in src/ is named *.test.*, so a *.spec.* there may be the app's own code.
const SPEC = /\.spec\.[^/]*$/
const IN_SRC = /(^|\/)src\//
export const ROUTE_TREE = /(^|\/)routeTree\.gen\.[jt]s$/

export function read(app, path) {
  try {
    return readFileSync(join(app, path), 'utf8')
  } catch (err) {
    throw new Error(`${path} cannot be read (${err.code})`)
  }
}

/** Every script in a folder: [{ path, plain }]. One that is not `plain` hides. */
function filesIn({ app, dir, plain = true }) {
  let names
  try {
    names = readdirSync(join(app, dir))
  } catch (err) {
    throw new Error(`${dir} cannot be read (${err.code})`)
  }
  return names.flatMap((name) => {
    const path = posix.join(dir, name)
    const isDotted = name.startsWith('.')
    if (name === 'node_modules' || (isDotted && !IN_SRC.test(path))) return []
    let stat
    try {
      stat = statSync(join(app, path))
    } catch (err) {
      if (isDotted) return []
      throw new Error(`${path} cannot be read (${err.code})`)
    }
    if (stat.isDirectory())
      return LEFTOVER.test(`${path}/`)
        ? []
        : filesIn({ app, dir: path, plain: plain && !isDotted })
    if (!SOURCE.test(name)) return []
    if (!TEST.test(name)) return [{ path, plain: plain && !isDotted }]
    return SPEC.test(name) && IN_SRC.test(path) ? [{ path, plain: false }] : []
  })
}

/**
 * The files to read, as { path, text, plain }. The `plain` ones are what "dirs" holds.
 * The others are easy to miss: a *.spec.* file or a dot folder in src/, and what the
 * plain ones import from anywhere else in the repository. A file that git ignores counts
 * only when another file imports it.
 *
 * `fileOf(from, importer)` is the path that an import leads to, or undefined for a
 * package and for a name that leads nowhere. `entries` are the files
 * that are a way into the server by their place alone. `silence` is why git gave no
 * answer, if so.
 */
export function sourceFiles({ ts, app, dirs }) {
  const { ignores, silence } = gitIgnored(app)
  const found = new Map(
    dirs.flatMap((dir) =>
      filesIn({ app, dir }).map(({ path, plain }) => [path, plain]),
    ),
  )
  const fileOf = moduleResolver({ ts, app })
  const texts = new Map()
  // A Set also visits what is added to it during the walk.
  const reached = new Set(
    [...found].flatMap(([path, plain]) =>
      plain && (!ignores(path) || ROUTE_TREE.test(path)) ? [path] : [],
    ),
  )
  for (const path of reached) {
    texts.set(path, read(app, path))
    const { importedFiles } = ts.preProcessFile(texts.get(path), true, true)
    for (const { fileName } of importedFiles) {
      const target = fileOf(fileName, path)
      if (target) reached.add(target)
    }
  }
  for (const [path, plain] of found)
    if (!plain && !ignores(path)) reached.add(path)
  // Start's own entry, and the folder that Nitro serves files from.
  const entries = [
    ...[...found.keys()].filter((path) =>
      dirs.some((dir) => /^server\.[^/]+$/.test(posix.relative(dir, path))),
    ),
    ...(existsSync(join(app, 'server'))
      ? filesIn({ app, dir: 'server' })
      : []
    ).map(({ path }) => path),
  ].filter((path) => !ignores(path))
  const files = [...reached].sort().map((path) => ({
    path,
    text: texts.get(path) ?? read(app, path),
    plain: found.get(path) === true,
  }))
  return { files, fileOf, entries: [...new Set(entries)], silence }
}

/** Resolves an import by the paths and aliases of the app's tsconfig.json. */
function moduleResolver({ ts, app }) {
  const { config = {} } = ts.readConfigFile(
    join(app, 'tsconfig.json'),
    ts.sys.readFile,
  )
  // Only the options are wanted, so no file is listed.
  const host = { ...ts.sys, readDirectory: () => [] }
  const options = {
    ...ts.parseJsonConfigFileContent(config, host, app).options,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    allowJs: true,
    preserveSymlinks: true,
  }
  const cache = ts.createModuleResolutionCache(app, (name) => name, options)
  const resolved = (from, importer) =>
    ts.resolveModuleName(from, join(app, importer), options, ts.sys, cache)
      .resolvedModule
  return (from, importer) => {
    // Vite also adds these two endings, and TypeScript does not.
    const target =
      resolved(from, importer) ??
      resolved(`${from}.mjs`, importer) ??
      resolved(`${from}.mts`, importer)
    if (!target) return
    const path = relative(app, target.resolvedFileName).split(sep).join('/')
    return SOURCE.test(path) && !/(^|\/)node_modules\//.test(path)
      ? path
      : undefined
  }
}
