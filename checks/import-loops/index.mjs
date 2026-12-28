// The import-loop check of the Arcnovus coding standard: no file imports itself back
// through other files, and no import points up the layers (§4).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. `standards:check` runs it, so the app wires in nothing.
//
// dependency-cruiser reads the imports. Without TypeScript or the app's tsconfig it
// finds almost none and still exits 0, so this check compares what it read with the
// files on disk, and fails when the two do not agree.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitIgnored } from './git-ignored.mjs'
import { addLateImports } from './late-imports.mjs'
import { TEST, placer, upwardImports } from './layers.mjs'
import { explainSliceLoops, sliceLoops } from './slice-loops.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RULE = 'standards/import-loop'
// A loop that the first releases of this check did not see, under an ID of its own, so
// that a baseline made with them stays true.
const INDIRECT = 'standards/indirect-loop'
const COMPUTED = 'standards/computed-import'
const SCRIPT = /\.[cm]?[jt]sx?$/
const GENERATED = /\.gen\.[cm]?[jt]sx?$/
const NOT_SOURCE = new RegExp(
  [
    /(^|\/)node_modules(\/|$)/,
    // Under src/ such a name is the app's own. dependency-cruiser refuses a repetition
    // inside another, so this is two conditions.
    /(?<!(?:^|\/)src)(?<!(?:^|\/)src\/.*)(?:^|\/)(\.[^./][^/]*|dist|build|coverage)(\/|$)/,
    /^standards\//,
    // What a test run or a build leaves behind.
    /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|(dist|coverage)-[^/]*)\//,
    // The web bundle that `cap copy` puts in the native projects.
    /(^|\/)(ios|android)\/(.*\/|)public\//,
  ]
    .map(({ source }) => source)
    .join('|'),
)

// Read since `standards/indirect-loop`.
const HIDDEN_FOLDER =
  /(^|\/)src\/(.*\/)?(\.[^./][^/]*|dist|build|coverage)(\/|$)/

/**
 * The files of `app` that `wanted` accepts, as paths relative to it with forward
 * slashes. Leaves out the folders in `skip`.
 */
function filesIn({ app, wanted, skip = [] }) {
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      const at = relative(app, path).split(sep).join('/')
      if (NOT_SOURCE.test(entry.isDirectory() ? `${at}/` : at)) return []
      if (entry.isDirectory()) return skip.includes(at) ? [] : walk(path)
      return entry.isFile() && wanted.test(at) ? [at] : []
    })
  return walk(app)
}

/**
 * The ignored files that no other file of the app leads to by imports, such as a
 * bundle a build wrote beside the source. An ignored file that the source does import,
 * such as a generated route tree, is not among them, so no loop through it is lost.
 */
function strayFiles({ modules, ignores }) {
  const imports = new Map(modules.map((m) => [m.source, m.dependencies]))
  const reached = new Set(
    [...imports.keys()].filter((source) => !ignores(source)),
  )
  // A Set also visits what is added to it during the walk.
  for (const source of reached)
    for (const { resolved } of imports.get(source) ?? []) reached.add(resolved)
  return (path) => ignores(path) && !reached.has(path)
}

/** The modules that are no stray, each `late` when only a late import reaches it. */
function ownModules({ modules, isStray, ignores }) {
  const early = modules.map(({ source, dependencies }) => ({
    source,
    dependencies: dependencies.filter((d) => !d.late),
  }))
  const isLate = strayFiles({ modules: early, ignores })
  return modules
    .filter(({ source }) => !isStray(source))
    .map((m) => ({ ...m, late: isLate(m.source) }))
}

const SOURCES = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx', '.ts', '.d.ts'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts'],
}

/**
 * The same modules, with each import of an ignored build led to the source beside it,
 * as TypeScript does. dependency-cruiser takes the build, which hides a loop.
 */
function preferSource({ modules, ignores }) {
  const read = new Set(modules.map((m) => m.source))
  const sourceOf = ({ resolved, module }) => {
    const [ending] = resolved.match(/\.[cm]?jsx?$/) ?? []
    if (!ending || !ignores(resolved)) return undefined
    const [written] = module.match(/\.[cm]?jsx?$/) ?? ['.js']
    return SOURCES[written]
      .map((source) => resolved.slice(0, -ending.length) + source)
      .find((file) => read.has(file))
  }
  return modules.map(({ source, dependencies }) => ({
    source,
    dependencies: dependencies.map((d) => ({
      ...d,
      resolved: sourceOf(d) ?? d.resolved,
    })),
  }))
}

const isConfig = (file) => /^[^/]+\.config\./.test(file)

/**
 * The scripts of the root package: those outside the other packages, without the config
 * files of tools and the vendored runner.
 */
function rootScripts({ app, others }) {
  return filesIn({ app, wanted: SCRIPT, skip: others }).filter(
    (file) => file !== 'scripts/standards-sync.mjs' && !isConfig(file),
  )
}

/** Whether git ignores every script in `folder`, outside the other packages. */
function ignoresScripts({ app, folder, others, ignores }) {
  return filesIn({
    app: join(app, folder),
    wanted: SCRIPT,
    skip: others.map((other) => posix.relative(folder, other)),
  }).every((file) => ignores(posix.join(folder, file)))
}

/**
 * The package folders the settings list, or null when they list none and the app is
 * one package. Throws on a package folder the settings do not account for, so a new
 * package cannot go unread.
 */
function packageFolders({ app, settings, ignores }) {
  const unknown = Object.keys(settings).find(
    (key) =>
      !['packages', 'leftOut', 'sharedHomes', 'compositionRoots'].includes(key),
  )
  if (unknown) throw new Error(`.standards.json: "${unknown}" is no setting`)
  const { packages, leftOut = [] } = settings
  if (packages === undefined && leftOut.length === 0) return null
  if (!Array.isArray(packages) || packages.length === 0)
    throw new Error('.standards.json: "packages" lists no folder')
  if (
    leftOut.some(({ reason }) => typeof reason !== 'string' || !reason.trim())
  )
    throw new Error('.standards.json: a "leftOut" entry has no reason')
  // An app whose root is left out has switched the check off.
  const coversRoot = (folder) => relative(app, resolve(app, folder)) === ''
  if (leftOut.flatMap(({ folders }) => folders).some(coversRoot))
    throw new Error(
      '.standards.json: "leftOut" names the root package, which every app reads. Put "." in "packages", or name it nowhere if it holds no source file. To record the loops it already has, run `node scripts/standards-sync.mjs --baseline`',
    )
  const named = [...packages, ...leftOut.flatMap(({ folders }) => folders)]
  const others = filesIn({ app, wanted: /\/package\.json$/ }).map((file) =>
    posix.dirname(file),
  )
  // The root counts also when it has no package.json.
  const present = ['.', ...others]
  for (const folder of named) {
    if (named.indexOf(folder) !== named.lastIndexOf(folder))
      throw new Error(`.standards.json names the folder ${folder} twice`)
    if (!present.includes(folder))
      throw new Error(
        `.standards.json names ${folder}, and ${existsSync(join(app, folder)) ? 'it holds no package.json, or is not written as a plain path from the root' : 'there is no such folder'}`,
      )
  }
  const extra = others.filter((folder) => !named.includes(folder))
  // Ignored as a whole, so the settings need not name it. A file that counts may not
  // import from it: see `refuseUnnamed`.
  const unnamed = extra.filter(
    (folder) =>
      ignores(`${folder}/package.json`) &&
      ignoresScripts({ app, folder, others, ignores }),
  )
  const missed = extra.filter((folder) => !unnamed.includes(folder))
  if (missed.length > 0)
    throw new Error(
      `.standards.json does not name the package ${missed.join(', ')}: add it to "packages", or to "leftOut" with a reason`,
    )
  if (!named.includes('.')) {
    const scripts = rootScripts({ app, others })
    if (scripts.some((file) => !ignores(file)))
      throw new Error(
        '.standards.json does not name the root package, and it holds source files: add "." to "packages"',
      )
    if (scripts.length > 0 || unnamed.length > 0)
      assertConfigsStayOut({ app, others, unnamed, ignores })
  }
  // The settings name such a package on purpose, so all of it is the app's: an ignored
  // one, or one whose scripts are all generated. A package inside it is judged alone.
  const kept = packages.filter(
    (folder) =>
      ignores(`${folder}/package.json`) ||
      ignoresScripts({ app, folder, others, ignores }),
  )
  const packageOf = (path) =>
    others
      .filter((folder) => path.startsWith(`${folder}/`))
      .sort((a, b) => b.length - a.length)[0] ?? '.'
  return {
    packages,
    present,
    unnamed,
    ignores: (path) => ignores(path) && !kept.includes(packageOf(path)),
  }
}

/** Throws for an import by `source` of a file in a package that git ignores. */
function refuseUnnamed({ source, resolved, unnamed }) {
  const [folder] = unnamed
    .filter((name) => resolved.startsWith(`${name}/`))
    .sort((a, b) => b.length - a.length)
  if (folder)
    throw new Error(
      `${source} imports ${resolved}, and .standards.json does not name the package ${folder}: add it to "packages", or to "leftOut" with a reason`,
    )
}

/** Throws for an import by `source` that only the root package can answer for. */
function refuseRoot({ source, target }) {
  throw new Error(
    `${source} imports ${target}, and .standards.json does not name the root package: add "." to "packages"`,
  )
}

/** An ignored script. A config file in the root is none: the root may hold those. */
const isIgnoredScript = ({ path, ignores }) =>
  SCRIPT.test(path) &&
  !NOT_SOURCE.test(path) &&
  !isConfig(path) &&
  ignores(path)

/**
 * Throws when a config file in the root leads to an ignored script or package. Nothing
 * else reads the root when the settings do not name it.
 */
function assertConfigsStayOut({ app, others, unnamed, ignores }) {
  const configs = filesIn({ app, wanted: SCRIPT, skip: others }).filter(
    isConfig,
  )
  if (configs.length === 0) return
  const read = cruise({ app, others, start: configs }).filter(
    ({ source }) => !others.some((o) => source.startsWith(`${o}/`)),
  )
  for (const { source, dependencies } of read)
    for (const { resolved, module, couldNotResolve } of dependencies) {
      refuseUnnamed({ source, resolved, unnamed })
      if (isIgnoredScript({ path: resolved, ignores }))
        refuseRoot({ source, target: `${resolved}, which git ignores` })
      if (couldNotResolve && mustResolve({ app, specifier: module }))
        refuseRoot({ source, target: `${module}, which leads to no file` })
    }
}

const inFolder = (folder) =>
  `^${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`

/**
 * What dependency-cruiser reads in `folder`: [{ source, dependencies }]. In a
 * workspace, it names a file of another package and does not open it. `start` holds
 * files to begin at, in place of all of them; then a tsconfig.json is optional.
 */
function cruise({ app, folder = '.', others, start }) {
  const home = join(app, 'node_modules/dependency-cruiser')
  const cwd = join(app, folder)
  const hasTsconfig = existsSync(join(cwd, 'tsconfig.json'))
  if (!hasTsconfig && !start)
    throw new Error('there is no tsconfig.json, so no alias can be followed')
  const { bin } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'))
  const out = execFileSync(
    process.execPath,
    [
      join(home, bin.depcruise),
      ...(others
        ? [
            ...['--config', join(HERE, 'workspace.json')],
            '--do-not-follow',
            ['^\\.\\./', ...others.map(inFolder)].join('|'),
          ]
        : ['--no-config']),
      ...(hasTsconfig ? ['--ts-config', 'tsconfig.json'] : []),
      // Type-only imports count too.
      '--ts-pre-compilation-deps',
      ...['--exclude', NOT_SOURCE.source],
      ...['--output-type', 'json'],
      // A name can start with a dash.
      ...(start?.map((file) => `./${file}`) ?? ['.']),
    ],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: 1024 ** 3,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  return JSON.parse(out).modules
}

/**
 * True for an import that has to lead to a file of the app: a relative path, or what
 * looks like an alias. The host of a plugin may supply a bare name such as `gpui`.
 */
function mustResolve({ app, specifier }) {
  // `virtual:x`, `node:x` and `cloudflare:x` belong to a tool or the runtime.
  if (/^[\w-]+:/.test(specifier)) return false
  if (!/^[@a-z0-9]/i.test(specifier)) return true
  const [name] = specifier.match(/^(@[^/]*\/)?[^/]*/)
  const isInstalled = createRequire(join(app, 'package.json'))
    .resolve.paths(name)
    ?.some((folder) => existsSync(join(folder, name)))
  // `null` paths: a module built into Node.
  if (isInstalled !== false) return false
  if (name.startsWith('@')) return true
  // `components/x`, from a `baseUrl` or an alias named after a folder.
  return (
    specifier !== name &&
    [name, join('src', name)].some((folder) => existsSync(join(app, folder)))
  )
}

const LOCAL_IMPORT =
  /^(?:import|export)\b[^'"`;]*?\bfrom\s*['"]((?:\.{1,2}|#[\w-]*|[@~])\/[^'"]+)['"]/gm

/**
 * Throws when dependency-cruiser missed files or imports of the package in `app`,
 * naming some of them. `skip` holds the packages inside it, and `isStray` tells which
 * files are not the app's.
 */
function assertComplete({ app, modules, skip, isStray }) {
  const read = new Map(modules.map((m) => [m.source, m.dependencies]))
  const some = (list) =>
    list
      .slice(0, 5)
      .map((line) => `\n      ${line}`)
      .join('') + (list.length > 5 ? `\n      and ${list.length - 5} more` : '')

  const files = filesIn({ app, wanted: SCRIPT, skip }).filter(
    (file) => !isStray(file),
  )
  const unread = files.filter((file) => !read.has(file))
  if (files.length === 0) throw new Error('the app has no source file')
  if (unread.length > 0)
    throw new Error(
      `dependency-cruiser did not read ${unread.length} of ${files.length} files. Is typescript installed?${some(unread)}`,
    )

  const lost = modules.flatMap(({ source, dependencies }) =>
    dependencies
      .filter(
        (d) => d.couldNotResolve && mustResolve({ app, specifier: d.module }),
      )
      .map((d) => `${source} imports ${d.module}`),
  )
  if (lost.length > 0)
    throw new Error(
      `${lost.length} imports lead to no file. Correct the import, or the alias in tsconfig.json:${some(lost)}`,
    )

  // The text of the files is a second opinion on what was read. An excluded target
  // or an import inside a string can differ, so a few may.
  let written = 0
  const unseen = []
  for (const file of files) {
    const seen = new Set(read.get(file).map((d) => d.module))
    const text = readFileSync(join(app, file), 'utf8')
    for (const [, specifier] of text.matchAll(LOCAL_IMPORT)) {
      written++
      if (!seen.has(specifier)) unseen.push(`${file} imports ${specifier}`)
    }
  }
  if (unseen.length > Math.max(5, written * 0.02))
    throw new Error(
      `dependency-cruiser missed ${unseen.length} of ${written} imports:${some(unseen)}`,
    )
}

/**
 * What was read in each package, as one list with paths from the app's root:
 * { modules, unknown }, where `unknown` holds the imports that lead to no known file.
 */
function readPackages({ app, packages, present, unnamed, ignores }) {
  const inPackage = (folder, work) => {
    try {
      return work()
    } catch (err) {
      throw new Error(`in ${folder}: ${err.message}`)
    }
  }
  const read = packages.map((folder) => {
    const others = present
      .filter((other) => other !== folder)
      .map((other) => posix.relative(folder, other))
      .filter((other) => other && !other.startsWith('..'))
    const modules = inPackage(folder, () => cruise({ app, folder, others }))
    return {
      folder,
      others,
      modules: modules.filter(
        ({ source }) =>
          !source.startsWith('../') &&
          !others.some((other) => source.startsWith(`${other}/`)),
      ),
    }
  })

  const unknown = []
  const cruised = read.flatMap(({ folder, modules }) => {
    const fromRoot = (path) => posix.join(folder, path)
    const late = inPackage(folder, () =>
      addLateImports({ app, folder, modules }),
    )
    unknown.push(
      ...late.unknown.map((u) => ({ ...u, source: fromRoot(u.source) })),
    )
    return late.modules.map(({ source, dependencies }) => ({
      source: fromRoot(source),
      dependencies: dependencies.map((d) => ({
        ...d,
        resolved: fromRoot(d.resolved),
      })),
    }))
  })
  const all = preferSource({ modules: cruised, ignores })
  // One package can import what a build wrote in another, so this looks at them all.
  const isStray = strayFiles({ modules: all, ignores })
  for (const { folder, others, modules } of read) {
    const strayHere = (path) => isStray(posix.join(folder, path))
    inPackage(folder, () =>
      assertComplete({
        app: join(app, folder),
        modules: modules.filter(({ source }) => !strayHere(source)),
        skip: others,
        isStray: strayHere,
      }),
    )
  }
  const own = ownModules({ modules: all, isStray, ignores })
  assertAllHeld({ modules: own, packages, present, unnamed, ignores })
  return { modules: own, unknown: unknown.filter((u) => !isStray(u.source)) }
}

/**
 * Throws when a file imports an ignored one that is in no package the settings name.
 * The settings need not account for an ignored file until then.
 */
function assertAllHeld({ modules, packages, present, unnamed, ignores }) {
  const inRoot = (path) =>
    !present.some((folder) => folder !== '.' && path.startsWith(`${folder}/`))
  for (const { source, dependencies } of modules)
    for (const { resolved } of dependencies) {
      refuseUnnamed({ source, resolved, unnamed })
      if (
        !packages.includes('.') &&
        inRoot(resolved) &&
        isIgnoredScript({ path: resolved, ignores })
      )
        refuseRoot({ source, target: `${resolved}, which git ignores` })
    }
}

/** What was read in an app that is one package, as `readPackages` gives it. */
function readApp({ app, ignores }) {
  const { modules: cruised, unknown } = addLateImports({
    ...{ app, folder: '.' },
    modules: cruise({ app }),
  })
  const modules = preferSource({ modules: cruised, ignores })
  const isStray = strayFiles({ modules, ignores })
  const own = ownModules({ modules, isStray, ignores })
  assertComplete({ app, modules: own, isStray })
  return { modules: own, unknown: unknown.filter((u) => !isStray(u.source)) }
}

/**
 * The app's imports of its own files: [{ at, from, to, specifier, line?, typeOnly, late }].
 * `late` marks one that only `standards/indirect-loop` counts.
 */
function importsOf(modules) {
  const own = new Set(modules.map((m) => m.source))
  const imports = new Map()
  for (const { source: from, dependencies, late: lateFile } of modules)
    for (const d of dependencies) {
      const to = d.resolved
      // `?raw` and `?url` read a file's text or address, not the module.
      if (!own.has(to) || !SCRIPT.test(to) || /\?(raw|url)\b/.test(d.module))
        continue
      const typeOnly = d.dependencyTypes.some((t) =>
        ['type-only', 'type-import'].includes(t),
      )
      // The router's generated tree names the router's type, and nobody can edit it.
      if (typeOnly && GENERATED.test(from)) continue
      const at = `${from} -> ${to}`
      const before = imports.get(at)
      const late =
        Boolean(d.late || lateFile) ||
        [from, to].some((f) => HIDDEN_FOLDER.test(f))
      imports.set(at, {
        at,
        from,
        to,
        specifier: d.module,
        line: d.line,
        typeOnly: typeOnly && (before?.typeOnly ?? true),
        late: late && (before?.late ?? true),
      })
    }
  return [...imports.values()].sort((a, b) => (a.at < b.at ? -1 : 1))
}

/** The imports that are part of a loop, grouped by the set of files that loop. */
function loopsIn(imports) {
  const next = new Map()
  for (const { from, to } of imports) {
    if (!next.has(from)) next.set(from, [])
    next.get(from).push(to)
  }
  // Tarjan's algorithm: files that can all reach each other share a group.
  const index = new Map()
  const low = new Map()
  const group = new Map()
  const stack = []
  const visit = (file) => {
    index.set(file, index.size)
    low.set(file, index.get(file))
    stack.push(file)
    for (const to of next.get(file) ?? []) {
      if (!index.has(to)) visit(to)
      if (!group.has(to)) low.set(file, Math.min(low.get(file), low.get(to)))
    }
    if (low.get(file) !== index.get(file)) return
    let member
    do {
      member = stack.pop()
      group.set(member, file)
    } while (member !== file)
  }
  for (const file of next.keys()) if (!index.has(file)) visit(file)
  const loops = new Map()
  for (const i of imports) {
    const id = group.get(i.from)
    if (group.get(i.to) !== id) continue
    if (!loops.has(id)) loops.set(id, [])
    loops.get(id).push(i)
  }
  return [...loops.values()]
}

/** The shortest loop through `cut`, starting with it. */
function shortestLoop({ loop, cut }) {
  const cameBy = new Map([[cut.to, null]])
  const queue = [cut.to]
  for (const file of queue) {
    if (file === cut.from) break
    for (const i of loop)
      if (i.from === file && !cameBy.has(i.to)) {
        cameBy.set(i.to, i)
        queue.push(i.to)
      }
  }
  const path = []
  for (let i = cameBy.get(cut.from); i; i = cameBy.get(i.from)) path.unshift(i)
  return [cut, ...path]
}

/**
 * The new import whose removal leaves the fewest new imports in a loop. On a tie, a
 * type-only one, because a type moves to another file without changing what runs.
 */
function cheapestCut({ loop, isNew }) {
  const left = (cut) =>
    loopsIn(loop.filter((i) => i !== cut))
      .flat()
      .filter(isNew).length
  return loop
    .filter(isNew)
    .map((cut) => ({ cut, left: left(cut) }))
    .reduce((best, one) =>
      one.left < best.left ||
      (one.left === best.left && one.cut.typeOnly && !best.cut.typeOnly)
        ? one
        : best,
    ).cut
}

/** "a.ts:3 imports b.ts", for a message. */
function placeOf({ app, from, to, specifier, line, typeOnly }) {
  const at =
    line ??
    readFileSync(join(app, from), 'utf8')
      .split('\n')
      .findIndex(
        (l) => l.includes(`'${specifier}'`) || l.includes(`"${specifier}"`),
      ) + 1
  return `${from}:${at} imports ${to}${typeOnly ? ' (types only)' : ''}`
}

function describe({ app, rule, loop, cut, isNew }) {
  const place = (i) => placeOf({ app, ...i })
  const path = shortestLoop({ loop, cut })
  const files = new Set(loop.flatMap((i) => [i.from, i.to])).size
  const old = loop.filter((i) => !isNew(i)).length
  return [
    `${rule} (§4): a loop of ${path.length} ${path.length === 1 ? 'file' : 'files'}:`,
    ...path.map((i) => `    ${place(i)}`),
    `  Cheapest to cut: ${place(cut)}.`,
    cut.typeOnly
      ? '  Move the type to a file that both can import.'
      : '  Move what it needs to a file that both can import, or pass it in as an argument.',
    ...(old > 0
      ? [
          `  It adds to an old loop. The baseline allows the ${old} imports already there, and no other. With the new ones, ${files} files are in the loop.`,
        ]
      : []),
  ].join('\n')
}

/** The message for each loop with a new import, one cut at a time. */
function explainLoops({ app, rule, imports, fresh }) {
  const news = new Set(fresh.map(({ at }) => at))
  const isNew = ({ at }) => news.has(at)
  const messages = []
  let left = imports
  for (;;) {
    const loop = loopsIn(left).find((l) => l.some(isNew))
    if (!loop) return messages
    const cut = cheapestCut({ loop, isNew })
    messages.push(describe({ app, rule, loop, cut, isNew }))
    left = left.filter((i) => i !== cut)
  }
}

/** The imports in the app's source, outside tests, whose path nothing can follow. */
const computedImports = (unknown) =>
  unknown
    .filter(({ source }) => /(^|\/)src\//.test(source) && !TEST.test(source))
    .map(({ source, line, written }) => ({
      rule: COMPUTED,
      at: `${source} -> ${written}`,
      message: `${COMPUTED} (§4): ${source}:${line} imports ${written}, and no check can tell which file that is. Write a path that starts with ./ and has one part that varies, or an object with one import() for each file.`,
    }))

/**
 * Runs the check on the app in the folder `app`. Returns every import that is part of
 * a loop or points up the layers, as { rule, at }, and `explain(fresh)`: the messages
 * for the ones the baseline does not allow. Throws when it cannot vouch for what it read.
 */
export function run({ app, settings = {} }) {
  const { ignores, silence } = gitIgnored(app)
  const note = silence
    ? `\n  Git did not say which files it ignores, so a build counts as source here: ${silence}`
    : ''
  let imports, computed, upward, place
  try {
    const workspace = packageFolders({ app, settings, ignores })
    const { modules, unknown } = workspace
      ? readPackages({ app, ...workspace })
      : readApp({ app, ignores })
    imports = importsOf(modules)
    computed = computedImports(unknown)
    place = placer({ app, settings })
    upward = upwardImports({ imports, place })
  } catch (err) {
    throw new Error(`${err.message}${note}`)
  }
  const early = imports.filter(({ late }) => !late)
  const direct = loopsIn(early)
    .flat()
    .map(({ at }) => at)
  const known = new Set(direct)
  const indirect = loopsIn(imports)
    .flat()
    .map(({ at }) => at)
    .filter((at) => !known.has(at))
  const slices = sliceLoops({
    ...{ imports, place, loopsIn, shortestLoop },
    inFileLoop: new Set([...direct, ...indirect]),
  })
  return {
    findings: [
      ...direct.map((at) => ({ rule: RULE, at })),
      ...indirect.map((at) => ({ rule: INDIRECT, at })),
      ...[...upward, ...computed, ...slices].map(({ rule, at }) => ({
        rule,
        at,
      })),
    ],
    explain(fresh) {
      const of = (rule) => fresh.filter((f) => f.rule === rule)
      const isFresh = ({ rule, at }) => of(rule).some((f) => f.at === at)
      return [
        ...explainLoops({ app, rule: RULE, imports: early, fresh: of(RULE) }),
        ...explainLoops({ app, rule: INDIRECT, imports, fresh: of(INDIRECT) }),
        ...upward
          .filter(isFresh)
          .map(
            (i) =>
              `${i.rule} (§${i.section}): ${placeOf({ app, ...i })}.\n  ${i.why}`,
          ),
        ...explainSliceLoops({
          fresh: slices.filter(isFresh),
          placeOf: (i) => placeOf({ app, ...i }),
        }),
        ...computed.filter(isFresh).map(({ message }) => message),
      ].map((message) => `${message}${note}`)
    },
  }
}
