// The import-loop check of the Arcnovus coding standard: no file imports itself back
// through other files (§4).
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

const HERE = dirname(fileURLToPath(import.meta.url))
const RULE = 'standards/import-loop'
const SCRIPT = /\.[cm]?[jt]sx?$/
const GENERATED = /\.gen\.[cm]?[jt]sx?$/
const NOT_SOURCE = new RegExp(
  [
    /(^|\/)(\.[^./][^/]*|node_modules|dist|build|coverage)(\/|$)/,
    /^standards\//,
    // What a test run or a build leaves behind. Under src/ such a name is the app's own.
    /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|(dist|coverage)-[^/]*)\//,
    // The web bundle that `cap copy` puts in the native projects.
    /(^|\/)(ios|android)\/(.*\/|)public\//,
  ]
    .map(({ source }) => source)
    .join('|'),
)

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

// Set by a git hook for its own repository. GIT_CONFIG_* stays: it can hold the
// `safe.directory` that git needs.
const OTHER_REPOSITORY = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
]

/**
 * What git ignores: `ignores(path)` for a path from `app` with forward slashes, and
 * `silence`, why git gave no answer. A tracked file is never ignored, whatever
 * .gitignore says. No path is where git gives no answer, or where git ignores the app's
 * own folder.
 */
function askGit(app) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !OTHER_REPOSITORY.includes(name),
    ),
  )
  let listed
  try {
    listed = execFileSync(
      'git',
      [
        ...['ls-files', '--others', '--ignored', '--exclude-standard'],
        ...['--directory', '-z'],
      ],
      {
        cwd: app,
        encoding: 'utf8',
        env,
        maxBuffer: 1024 ** 3,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
  } catch (err) {
    const [reason] = (err.stderr || err.message).trim().split('\n')
    return { ignores: () => false, silence: reason }
  }
  const paths = new Set(listed.split('\0').filter(Boolean))
  if (paths.has('./')) return { ignores: () => false }
  // A repository of its own inside the app tracks files that this one ignores.
  const nested = new Map()
  const isNested = (folder) => {
    if (!nested.has(folder))
      nested.set(folder, existsSync(join(app, folder, '.git')))
    return nested.get(folder)
  }
  return {
    ignores(path) {
      const parts = path.split('/')
      const above = parts
        .slice(1)
        .map((_, i) => parts.slice(0, i + 1).join('/'))
      // Git names a folder it ignores as a whole once, with a slash at the end.
      return (
        (paths.has(path) || above.some((folder) => paths.has(`${folder}/`))) &&
        !above.some(isNested)
      )
    },
  }
}

/**
 * Corrects an import that dependency-cruiser led to an ignored `b.js` with the app's own
 * `b.ts` beside it. TypeScript takes `b.ts`, also for './b.js'.
 */
function preferSource({ modules, ignores }) {
  const own = new Set(modules.map((m) => m.source).filter((f) => !ignores(f)))
  const sourceOf = (path) =>
    ignores(path)
      ? ['ts', 'tsx']
          .map((ending) => path.replace(/\.([cm]?)jsx?$/, `.$1${ending}`))
          .find((file) => file !== path && own.has(file))
      : undefined
  return modules.map(({ source, dependencies }) => ({
    source,
    dependencies: dependencies.map((d) => ({
      ...d,
      resolved: sourceOf(d.resolved) ?? d.resolved,
    })),
  }))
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

/**
 * Whether git ignores the whole package in `folder`: its package.json and every script
 * in it, outside the other packages.
 */
function isIgnoredPackage({ app, folder, others, ignores }) {
  const skip = others
    .filter((other) => other.startsWith(`${folder}/`))
    .map((other) => posix.relative(folder, other))
  return [
    'package.json',
    ...filesIn({ app: join(app, folder), wanted: SCRIPT, skip }),
  ].every((file) => ignores(posix.join(folder, file)))
}

/**
 * The package folders the settings list, or null when they list none and the app is
 * one package. Throws on a package folder the settings do not account for, so a new
 * package cannot go unread.
 */
function packageFolders({ app, settings, ignores }) {
  const unknown = Object.keys(settings).find(
    (key) => !['packages', 'leftOut'].includes(key),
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
  // Ignored as a whole, so the settings need not name it. A file that counts may not
  // import from it: see `assertAllHeld`.
  const unnamed = others.filter(
    (folder) =>
      !named.includes(folder) &&
      isIgnoredPackage({ app, folder, others, ignores }),
  )
  const missed = others.filter(
    (folder) => !named.includes(folder) && !unnamed.includes(folder),
  )
  if (missed.length > 0)
    throw new Error(
      `.standards.json does not name the package ${missed.join(', ')}: add it to "packages", or to "leftOut" with a reason`,
    )
  if (!named.includes('.')) {
    const scripts = rootScripts({ app, others })
    if (scripts.some((file) => !ignores(file))) throw new Error(ROOT_UNNAMED)
    if (scripts.length > 0 || unnamed.length > 0)
      assertConfigsStayOut({ app, others, unnamed, ignores })
  }
  // The settings name an ignored package on purpose, so all of it is the app's.
  const kept = packages.filter((folder) => ignores(`${folder}/package.json`))
  return {
    packages,
    present,
    unnamed,
    ignores: (path) =>
      ignores(path) && !kept.some((folder) => path.startsWith(`${folder}/`)),
  }
}

const ROOT_UNNAMED =
  '.standards.json does not name the root package, and it holds source files: add "." to "packages"'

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

/**
 * Throws when a config file in the root leads to an ignored script there, or to an
 * ignored package. Nothing else reads the root when the settings do not name it.
 */
function assertConfigsStayOut({ app, others, unnamed, ignores }) {
  const configs = filesIn({ app, wanted: SCRIPT, skip: others }).filter(
    (file) => isConfig(file) && !ignores(file),
  )
  if (configs.length === 0) return
  const read = preferSource({
    modules: cruise({ app, others, start: configs }),
    ignores,
  }).filter(({ source }) => !others.some((o) => source.startsWith(`${o}/`)))
  for (const { source, dependencies } of read)
    for (const { resolved, module, couldNotResolve } of dependencies) {
      refuseUnnamed({ source, resolved, unnamed })
      const leadsToScript =
        SCRIPT.test(resolved) && !NOT_SOURCE.test(resolved) && ignores(resolved)
      const isLost = couldNotResolve && mustResolve({ app, specifier: module })
      if (leadsToScript || isLost) throw new Error(ROOT_UNNAMED)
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
      ...(start ?? ['.']),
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

/** What was read in each package, as one list with paths from the app's root. */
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

  const found = read.flatMap(({ folder, modules }) => {
    const fromRoot = (path) => posix.join(folder, path)
    return modules.map(({ source, dependencies }) => ({
      source: fromRoot(source),
      dependencies: dependencies.map((d) => ({
        ...d,
        resolved: fromRoot(d.resolved),
      })),
    }))
  })
  const all = preferSource({ modules: found, ignores })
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
  const own = all.filter(({ source }) => !isStray(source))
  assertAllHeld({ modules: own, packages, present, unnamed, ignores })
  return own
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
      if (!SCRIPT.test(resolved) || NOT_SOURCE.test(resolved)) continue
      refuseUnnamed({ source, resolved, unnamed })
      if (ignores(resolved) && inRoot(resolved) && !packages.includes('.'))
        throw new Error(
          `${source} imports ${resolved}, which no package in .standards.json holds: add "." to "packages"`,
        )
    }
}

/** What was read in an app that is one package. */
function readApp({ app, ignores }) {
  const modules = preferSource({ modules: cruise({ app }), ignores })
  const isStray = strayFiles({ modules, ignores })
  const own = modules.filter(({ source }) => !isStray(source))
  assertComplete({ app, modules: own, isStray })
  return own
}

/** The app's imports of its own files: [{ at, from, to, specifier, typeOnly }]. */
function importsOf(modules) {
  const own = new Set(modules.map((m) => m.source))
  const imports = new Map()
  for (const { source: from, dependencies } of modules)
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
      imports.set(at, {
        at,
        from,
        to,
        specifier: d.module,
        typeOnly: typeOnly && (before?.typeOnly ?? true),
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

function describe({ app, loop, cut, isNew }) {
  const place = ({ from, to, specifier, typeOnly }) => {
    const line = readFileSync(join(app, from), 'utf8')
      .split('\n')
      .findIndex(
        (l) => l.includes(`'${specifier}'`) || l.includes(`"${specifier}"`),
      )
    return `${from}:${line + 1} imports ${to}${typeOnly ? ' (types only)' : ''}`
  }
  const path = shortestLoop({ loop, cut })
  const files = new Set(loop.flatMap((i) => [i.from, i.to])).size
  const old = loop.filter((i) => !isNew(i)).length
  return [
    `${RULE} (§4): a loop of ${path.length} ${path.length === 1 ? 'file' : 'files'}:`,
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

/**
 * Runs the check on the app in the folder `app`. Returns every import that is part of
 * a loop, as { rule, at }, and `explain(fresh)`: the messages for the ones the
 * baseline does not allow. Throws when it cannot vouch for what it read.
 */
export function run({ app, settings = {} }) {
  const { ignores, silence } = askGit(app)
  const note = silence
    ? `\n  Git did not say which files it ignores, so a build counts as source here: ${silence}`
    : ''
  let imports
  try {
    const workspace = packageFolders({ app, settings, ignores })
    imports = importsOf(
      workspace
        ? readPackages({ app, ...workspace })
        : readApp({ app, ignores }),
    )
  } catch (err) {
    throw new Error(`${err.message}${note}`)
  }
  return {
    findings: loopsIn(imports)
      .flat()
      .map(({ at }) => ({ rule: RULE, at })),
    explain(fresh) {
      const news = new Set(fresh.map(({ at }) => at))
      const isNew = ({ at }) => news.has(at)
      const messages = []
      // One loop and one cut at a time, until no new import is left in a loop.
      let left = imports
      for (;;) {
        const loop = loopsIn(left).find((l) => l.some(isNew))
        if (!loop) return messages
        const cut = cheapestCut({ loop, isNew })
        messages.push(`${describe({ app, loop, cut, isNew })}${note}`)
        left = left.filter((i) => i !== cut)
      }
    },
  }
}
