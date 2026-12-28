// The knip settings of every app (§2, §11): what starts by its name, and what does not count.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand
// edit. index.mjs runs knip with this file, in place of a knip.json of the app. By hand:
//
//   pnpm exec knip --config standards/dead-code/knip.mjs
//
// An app adds only `entry` and `env`, in .standards.json. What has to stay unused is an
// "exempt" entry in standards-baseline.json, with its reason.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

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
const readJson = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const settingsOf = (app) => readJson(join(app, '.standards.json')).checks ?? {}

/** The package folders that the app's settings name, or the app alone. */
export function packagesOf(app) {
  const { packages } = settingsOf(app)['import-loops'] ?? {}
  return Array.isArray(packages) ? packages : ['.']
}

/** Whether a path is in a package that is judged, and not in one that the app leaves out. */
export function isJudged(app) {
  const { leftOut = [] } = settingsOf(app)['import-loops'] ?? {}
  const packages = packagesOf(app)
  const folders = [...packages, ...leftOut.flatMap(({ folders }) => folders)]
  return (path) => {
    const [nearest] = folders
      .filter((folder) => folder === '.' || path.startsWith(`${folder}/`))
      .sort((a, b) => b.length - a.length)
    return packages.includes(nearest)
  }
}

/** The files and folders that start by their name, as the app's settings say. */
export function entriesOf(app) {
  const checks = settingsOf(app)
  const named = checks['dead-code']?.entry ?? []
  // `standards:check` runs these commands itself.
  const commands = Object.values(checks['bdd-coverage']?.surfaces ?? {})
  return [
    ...named.flatMap(({ files }) => files),
    ...commands
      .flatMap((command) => String(command).split(/\s+/))
      .filter((word) => /\w\.\w+$/.test(word) && existsSync(join(app, word)))
      .map((word) => posix.normalize(word)),
  ]
}

/** The folders beside src/ whose code uses the app's, such as scripts/ and server/. */
const usersBeside = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NO_USER.test(entry.name))
    .map(({ name }) => `${name}/**/*.${CODE}!`)

/**
 * The files of the app that its tools' config files import. In production mode knip counts
 * no config file as a user, so what only vite.config.ts uses would seem to be for tests.
 */
function usedByConfigs(dir) {
  const files = readdirSync(dir).filter(
    (name) =>
      /\.config\.[cm]?[jt]s$/.test(name) &&
      !/^(vitest|playwright)\b/.test(name),
  )
  const imports = files.flatMap((file) => [
    ...readFileSync(join(dir, file), 'utf8').matchAll(
      /\b(?:from|import)\s*\(?\s*['"](\.|#)\/([^'"]+)['"]/g,
    ),
  ])
  return imports.flatMap(([, from, path]) => {
    const file = from === '#' ? `src/${path}` : path
    return [
      `${file.replace(/\.[cm]?[jt]sx?$/, '')}.${CODE}!`,
      `${file}/index.${CODE}!`,
    ]
  })
}

/** The settings for the package in `folder`. */
function configFor({ app, folder, production }) {
  const dir = join(app, folder)
  const named = entriesOf(app)
    .map((path) => posix.relative(folder, path))
    .filter((path) => !path.startsWith('..'))
    .map((path) =>
      statSync(join(dir, path)).isDirectory()
        ? `${path}/**/*.${CODE}!`
        : `${path}!`,
    )
  const byName = [
    `{,src/}{index,cli,main}.${CODE}!`,
    // The generated tree names every route. A fresh checkout may not have it yet.
    ...(existsSync(join(dir, TREE)) ? [] : [`src/routes/**/*.${CODE}!`]),
    ...named,
  ]
  return {
    entry: production
      ? [...byName, ...usersBeside(dir), ...usedByConfigs(dir)]
      : [
          ...byName,
          `{features,e2e}/**/*.${CODE}`,
          `**/*.{test,spec}{,-d}.${CODE}`,
          `*.config.${CODE}`,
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

/** The packages that the vendored checks need. No file of the app imports them. */
function packagesOfChecks() {
  const checks = join(dirname(fileURLToPath(import.meta.url)), '..')
  return readdirSync(checks).flatMap((name) =>
    (readJson(join(checks, name, 'check.json')).packages ?? []).map((entry) =>
      entry.replace(/(?<=.)@.*$/, ''),
    ),
  )
}

// `@public` and two more tags hide an export from knip, and so does `@internal` in
// production mode. `@internal` with a reason on its line marks a hook for tests. knip does
// not see the others. The text keeps its length, and so the line numbers.
const TAG =
  /(?<=[\s*])@(?=(?:public|beta|alias)\b(?![/\w-])|internal\b(?![/\w-])(?![ \t]+[^\s*]))/g
const withoutTags = (text) =>
  text.replace(/\/\*\*[\s\S]*?\*\//g, (comment) => comment.replace(TAG, ' '))

/**
 * An unused export at the end of a file, in what knip reads and not on the disk. index.mjs
 * asks for it, and a run that does not report it did not judge that file.
 */
export const PLANTED = 'plantedByTheDeadCodeCheck'
const planted = (text) => `${withoutTags(text)}\nexport const ${PLANTED} = 0\n`

export default function knipConfig({ production = false } = {}) {
  const app = process.cwd()
  // knip loads the configs of the app's tools next, in this process.
  Object.assign(process.env, settingsOf(app)['dead-code']?.env)
  const read = process.env.STANDARDS_PLANT ? planted : withoutTags
  return {
    workspaces: Object.fromEntries(
      packagesOf(app).map((folder) => [
        folder,
        configFor({ app, folder, production }),
      ]),
    ),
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
    },
    compilers: Object.fromEntries(
      EXTENSIONS.map((extension) => [extension, read]),
    ),
  }
}
