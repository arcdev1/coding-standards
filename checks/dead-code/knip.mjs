// The knip settings of every app (§2, §11): what starts by its name, and what does not count.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand
// edit. index.mjs runs knip with this file, in place of a knip.json of the app.
//
// An app adds only `entry` and `env`, in .standards.json. What has to stay unused is an
// "exempt" entry in standards-baseline.json, with its reason. The owner approves both.

import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitIgnored } from './git-ignored.mjs'
import { resolverOf } from './imports.mjs'

const EXTENSIONS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts']
const CODE = `{${EXTENSIONS}}`
const TESTS = [
  '{features,e2e,playwright,test,tests}/**',
  'src/test/**',
  '**/{__tests__,__mocks__,__fixtures__}/**',
  `**/*.{test,spec}{,-d}.${CODE}`,
]
const NOT_SOURCE = [
  '.*/**',
  '{dist,build,coverage,public}/**',
  '{ios,android}/**',
  'standards/**',
  'scripts/standards-sync.mjs',
  // The compiler finds these by the tsconfig.
  '**/*.d.{ts,mts,cts}',
]
// The folders beside src/ that do not count as a user of it: tests, and what is no source.
const NO_USER =
  /^(\..*|node_modules|src|standards|features|e2e|playwright|tests?|dist|build|coverage|public|ios|android)$/
const TREE = 'src/routeTree.gen.ts'

const not = (patterns) => patterns.map((pattern) => `!${pattern}`)
/**
 * Patterns that are no entry, in both runs. In production knip takes one without the last
 * `!` out of the files that it judges too.
 */
const notEntry = (patterns) =>
  not(patterns.flatMap((pattern) => [pattern, `${pattern}!`]))
const readJson = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const settingsOf = (app) => readJson(join(app, '.standards.json')).checks ?? {}

/** The package folders that the app's settings name, or the app alone. */
export function packagesOf(app) {
  const { packages } = settingsOf(app)['import-loops'] ?? {}
  return Array.isArray(packages) ? packages : ['.']
}

const leftOutOf = (app) =>
  (settingsOf(app)['import-loops']?.leftOut ?? []).flatMap(
    ({ folders }) => folders,
  )

/** Whether a path is in a package that is judged, and not in one that the app leaves out. */
export function isJudged(app) {
  const packages = packagesOf(app)
  const folders = [...packages, ...leftOutOf(app)]
  return (path) => {
    const [nearest] = folders
      .filter((folder) => folder === '.' || path.startsWith(`${folder}/`))
      .sort((a, b) => b.length - a.length)
    return packages.includes(nearest)
  }
}

const RUNNER =
  /^(?:.*\/)?(?:node|nodemon|tsx|ts-node(?:-dev|-esm)?|tsnd|vite-node|bun|deno|jiti|electron|pm2)$/
const LOADED = /^(?:--import|--require|--loader|-r)(?:=(.+))?$/
const SCRIPT = /\.[cm]?[jt]sx?$/

/** The files that a command starts, and not those that it reads: a formatter runs none. */
function startedBy({ app, folder = '.', command }) {
  const pathOf = (word) => posix.join(folder, word)
  const isScript = (word) =>
    SCRIPT.test(word) &&
    statSync(join(app, pathOf(word)), { throwIfNoEntry: false })?.isFile()
  return String(command)
    .split(/&&|\|\||[;|&]/)
    .flatMap((part) => {
      const words = part.replace(/["']/g, '').trim().split(/\s+/)
      const at = words.findIndex((word) => RUNNER.test(word))
      const given = at < 0 ? [] : words.slice(at + 1)
      if (given.includes('--test')) return []
      const loaded = given.flatMap((word, i) => {
        const [flag, value] = LOADED.exec(word) ?? []
        return flag ? [value ?? given[i + 1]] : []
      })
      const main = given.find(
        (word) => isScript(word) && !loaded.includes(word),
      )
      return [...loaded, main].filter((word) => word && isScript(word))
    })
    .map(pathOf)
}

/** The files that a script of the package in `folder` starts, unless it is there for tests. */
const startedByScripts = ({ app, folder }) =>
  Object.entries(readJson(join(app, folder, 'package.json')).scripts ?? {})
    .filter(
      ([name]) => !/(^|[:_-])(pre|post)?(tests?|e2e|bdd)([:_-]|$)/.test(name),
    )
    .flatMap(([, command]) => startedBy({ app, folder, command }))

/** The files that `bin` and `main` of a package.json name. */
function programsOf({ app, folder }) {
  const { bin, main } = readJson(join(app, folder, 'package.json'))
  const named = typeof bin === 'string' ? [bin] : Object.values(bin ?? {})
  return [...named, main]
    .filter((path) => typeof path === 'string')
    .map((path) => posix.join(folder, path))
    .filter((path) => SCRIPT.test(path) && existsSync(join(app, path)))
}

/** The variable in which index.mjs hands over the files that another file names. */
export const NAMED = 'STANDARDS_DEAD_CODE_NAMED'

/** The files and folders that start by their name, as the app's settings and scripts say. */
export function entriesOf(app) {
  const checks = settingsOf(app)
  const named = checks['dead-code']?.entry ?? []
  // `standards:check` runs these commands itself.
  const commands = Object.values(checks['bdd-coverage']?.surfaces ?? {})
  const folders = [...new Set(['.', ...packagesOf(app)])]
  return [
    // What another file names, as named.mjs found it in the run before.
    ...JSON.parse(process.env[NAMED] ?? '[]'),
    ...named.flatMap(({ files }) => files),
    ...commands.flatMap((command) => startedBy({ app, command })),
    ...folders.flatMap((folder) => startedByScripts({ app, folder })),
    ...folders.flatMap((folder) => programsOf({ app, folder })),
  ]
}

/**
 * Whether the routes of a package start by their names. The generated tree names each one,
 * but a fresh checkout may not have it yet.
 */
export function areRoutesNamed({ app, folder }) {
  const { dependencies, devDependencies } = readJson(
    join(app, folder, 'package.json'),
  )
  const listed = { ...dependencies, ...devDependencies }
  return (
    !existsSync(join(app, folder, TREE)) &&
    ['@tanstack/react-start', '@tanstack/react-router'].some(
      (name) => listed[name] !== undefined,
    )
  )
}
// The router reads no file or folder whose name starts with a dash.
const ROUTES = [`src/routes/**/*.${CODE}!`, ...notEntry(['src/routes/**/-*'])]

/** The folders beside src/ whose code uses the app's, such as scripts/ and server/. */
const foldersBeside = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NO_USER.test(entry.name))
    .map(({ name }) => name)

/**
 * What git ignores in a package, such as the output of a build: it is on this machine only,
 * so it uses nothing. knip does not ask git itself, because it would also pass over a file
 * that git tracks and .gitignore names.
 */
function onlyHere({ app, folder }) {
  const { ignores } = gitIgnored(app)
  const within = (inside) =>
    readdirSync(join(app, folder, inside), { withFileTypes: true }).flatMap(
      (entry) => {
        const path = posix.join(inside, entry.name)
        const isFolder = entry.isDirectory()
        if (entry.name === 'node_modules' || entry.name === '.git') return []
        if (ignores(posix.join(folder, isFolder ? `${path}/x` : path)))
          return [path.replace(/[^\w/.-]/g, '\\$&') + (isFolder ? '/**' : '')]
        return isFolder ? within(path) : []
      },
    )
  return within('')
}

const CONFIG = /\.config\.[cm]?[jt]sx?$/
// It takes in no letter after the first quote, so the end of one text can start the next.
const PATH = String.raw`(['"\x60])(?=([^'"\x60*$\n]+)\1)`
const IMPORTED = new RegExp(String.raw`\b(?:from|import)\s*\(?\s*${PATH}`, 'g')
const QUOTED = new RegExp(PATH, 'g')
const LOADED_BY_VITE = new RegExp(
  String.raw`\bssrLoadModule\s*\(\s*${PATH}`,
  'g',
)

/**
 * The files that a config file of the package in `folder` names by a quoted path, or that a
 * script loads through Vite, as paths without their extension. knip knows some of the first
 * and none of the second. In production mode it counts no config file as a user at all.
 */
export function namedByPath({ app, folder, production }) {
  const dir = join(app, folder)
  const { ignores } = gitIgnored(app)
  const read = (path) =>
    existsSync(join(app, path)) ? readFileSync(join(app, path), 'utf8') : null
  const resolve = resolverOf({ read, folder: posix.join(folder, '/') })
  /** Where a quoted path leads, from the package's folder: a path from there, or an alias. */
  const leadsTo = ({ path, by }) => {
    const [, plain] = /^(?:\.\/|\/?(?=src\/))(.+)$/.exec(path) ?? []
    if (plain) return [plain]
    if (path.startsWith('.')) return []
    return resolve({ from: path, by: posix.join(folder, by) })
      .map((to) => posix.relative(folder, to))
      .filter((to) => !to.startsWith('..'))
  }
  const top = readdirSync(dir).filter((name) => SCRIPT.test(name))
  const beside = foldersBeside(dir).flatMap((name) =>
    readdirSync(join(dir, name), { recursive: true })
      .map((path) => posix.join(name, path.replaceAll('\\', '/')))
      .filter((path) => SCRIPT.test(path) && !/\bnode_modules\//.test(path)),
  )
  // A test, and the config of a test runner, use a file for tests only.
  const isLeftOut = (path) =>
    (production &&
      /^(vitest|playwright)\b.*\.config\.|\.(test|spec)\.\w+$/.test(path)) ||
    ignores(posix.join(folder, path)) ||
    !statSync(join(dir, path)).isFile()
  return [...top, ...beside]
    .filter((path) => !isLeftOut(path))
    .flatMap((path) => {
      const whole = readFileSync(join(dir, path), 'utf8')
      // A line of a comment names nothing.
      const code = whole.replace(/^\s*(\/\/|\/?\*).*$/gm, '')
      const isConfig = CONFIG.test(path) && !path.includes('/')
      return [
        ...code.matchAll(LOADED_BY_VITE),
        // ESLint's config names the files that its rules are for.
        ...(isConfig && !path.startsWith('eslint.')
          ? code.matchAll(QUOTED)
          : []),
        // An import, also one of a type in a comment, which knip sees in its default mode.
        ...(isConfig && production ? whole.matchAll(IMPORTED) : []),
      ].flatMap(([, , named]) => leadsTo({ path: named, by: path }))
    })
    .map((path) => path.replace(SCRIPT, ''))
}

/** What starts by its name in the package in `folder`. */
function startsIn({ app, folder, production }) {
  const dir = join(app, folder)
  const named = entriesOf(app)
    .map((path) => posix.relative(folder, path))
    .filter((path) => !path.startsWith('..'))
    .map((path) =>
      statSync(join(dir, path)).isDirectory()
        ? `${path}/**/*.${CODE}!`
        : `${path.replace(/[^\w/.-]/g, '\\$&')}!`,
    )
  const byName = [
    `{,src/}{index,cli,main}.${CODE}!`,
    ...(areRoutesNamed({ app, folder }) ? ROUTES : []),
    ...named,
    ...namedByPath({ app, folder, production }).flatMap((path) => [
      `${path}.${CODE}!`,
      `${path}/index.${CODE}!`,
    ]),
  ]
  return production
    ? [...byName, ...foldersBeside(dir).map((name) => `${name}/**/*.${CODE}!`)]
    : [
        ...byName,
        `{features,e2e}/**/*.${CODE}`,
        `**/*.{test,spec}{,-d}.${CODE}`,
        `*.config.${CODE}`,
      ]
}

const doesOffer = ({ app, folder }) =>
  readJson(join(app, folder, 'package.json')).exports !== undefined

/** The settings for the package in `folder`. */
function configFor({ app, folder, production }) {
  return {
    // knip starts from a file that another package imports by the name of this one, and
    // judges no export of such a file without this.
    includeEntryExports: doesOffer({ app, folder }),
    entry: [
      ...startsIn({ app, folder, production }),
      ...notEntry(onlyHere({ app, folder })),
    ],
    // What ships has to be in this list as a whole. knip judges no file that one outside
    // the list imports, and says nothing. CSS brings in packages.
    project: [
      `**/*.{${EXTENSIONS},css}!`,
      ...not(NOT_SOURCE),
      ...(production ? not(TESTS) : []),
    ],
  }
}

/** The files that `includeEntryExports` judges too, and that no import has to use. */
const startsWhereOffered = ({ app, production }) =>
  packagesOf(app)
    .filter((folder) => doesOffer({ app, folder }))
    .flatMap((folder) =>
      startsIn({ app, folder, production })
        .filter((pattern) => !pattern.startsWith('!'))
        .map((pattern) => posix.join(folder, pattern.replace(/!$/, ''))),
    )

/**
 * A package that is left out: nothing in it is judged, and it uses the others. No plugin of
 * knip reads it, because each one loads a config file, and a package that is on its own may
 * not be installed.
 */
function leftOut({ app, folder, production }) {
  const plugins = join(
    dirname(realpathSync(process.argv[1])),
    '../dist/plugins',
  )
  const patterns = [
    `**/*.${CODE}!`,
    ...not(NOT_SOURCE),
    ...(production ? not(TESTS) : []),
  ]
  return {
    ...Object.fromEntries(
      readdirSync(plugins, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
        .map(({ name }) => [name, false]),
    ),
    entry: [...patterns, ...notEntry(onlyHere({ app, folder }))],
    project: patterns,
  }
}

/** The packages that the vendored checks need. No file of the app imports them. */
function packagesOfChecks() {
  const checks = join(dirname(fileURLToPath(import.meta.url)), '..')
  return readdirSync(checks).flatMap((name) =>
    (readJson(join(checks, name, 'check.json')).packages ?? []).map((entry) =>
      entry.replace(/(?<=.)@.*$/, ''),
    ),
  )
}

// `@public` and three more tags hide an export from knip, from any place in a comment, so
// knip sees none of them. index.mjs reads the hooks for tests. In TypeScript, where code
// names its types itself, an import in a comment is taken away too. The text keeps its
// length, and so the line numbers.
const TAG = /@(?=(?:public|beta|alias|internal)(?!\w))/g
const IMPORT = /\bimport(?=\s*\()|@import\b/g
const LANGUAGE = { ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx' }

/**
 * An unused export at the end of a file, in what knip reads and not on the disk. index.mjs
 * asks for it, and a run that does not report it did not judge that file.
 */
export const PLANTED = 'plantedByTheDeadCodeCheck'

/** What knip reads of a file. Its own parser says where the comments are. */
function readerFor(extension) {
  const { parseSync } = createRequire(realpathSync(process.argv[1]))(
    'oxc-parser',
  )
  const lang = LANGUAGE[extension] ?? 'jsx'
  const blank = (found) => ' '.repeat(found.length)
  const commentsOf = (text) =>
    text.includes('@')
      ? parseSync(`file.${extension}`, text, { lang }).comments
      : []
  return (text) => {
    let out = ''
    let last = 0
    // In JavaScript a comment can import from a package named @internal/kit. It stands once
    // more at the end, where no export follows it.
    const importing = []
    for (const { start, end } of commentsOf(text)) {
      const comment = text.slice(start, end)
      const isImporting = lang === 'jsx' && comment.search(IMPORT) >= 0
      if (isImporting && comment.search(TAG) >= 0) importing.push(comment)
      const plain = lang === 'jsx' ? comment : comment.replace(IMPORT, blank)
      out += text.slice(last, start) + plain.replace(TAG, ' ')
      last = end
    }
    return [
      out + text.slice(last),
      `export const ${PLANTED} = 0`,
      ...importing,
    ].join('\n')
  }
}

export default function knipConfig({ production = false } = {}) {
  const app = process.cwd()
  // knip loads the configs of the app's tools next, in this process.
  Object.assign(process.env, settingsOf(app)['dead-code']?.env)
  return {
    workspaces: Object.fromEntries([
      ...leftOutOf(app).map((folder) => [
        folder,
        leftOut({ app, folder, production }),
      ]),
      ...packagesOf(app).map((folder) => [
        folder,
        configFor({ app, folder, production }),
      ]),
    ]),
    // What a package offers under "exports" is used when another one imports it.
    includeSubpathExports: true,
    include: ['files', 'dependencies', 'exports', 'types'],
    ignoreDependencies: packagesOfChecks(),
    // §4: a pure rule stays in the file that uses it, and its own test imports it there.
    ignoreExportsUsedInFile: production,
    ignoreIssues: {
      // Generated, and never edited by hand (§0).
      '**/src/components/ui/**': ['exports', 'types'],
      '**/*.gen.*': ['exports', 'types'],
      // It ships in the server, and it is for tests (§4).
      ...(production && { '**/src/test-support/**': ['exports', 'files'] }),
      ...Object.fromEntries(
        startsWhereOffered({ app, production }).map((pattern) => [
          pattern,
          ['exports', 'types'],
        ]),
      ),
    },
    compilers: Object.fromEntries(
      EXTENSIONS.map((extension) => [extension, readerFor(extension)]),
    ),
  }
}
