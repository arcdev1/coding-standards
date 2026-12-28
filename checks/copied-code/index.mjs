// Copied code (§5): 100 tokens or more that stand at two places in src/, which jscpd finds.
// The baseline names an old copy by its two files, so an edit near it makes it no new one.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand
// edit. The check has no setting. A copy that has to stay is an "exempt" entry in
// standards-baseline.json, with its reason, and the owner approves it.

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { gitIgnored } from './git-ignored.mjs'

const RULE = 'standards/copied-code'
const CODE = /(?<!\.d)\.[cm]?([jt]sx?)$/
// The files of a package that may repeat code.
const LEFT_OUT = [
  // For tests: test files, their helpers, and the endpoints that only tests call.
  /\.(test|spec)(-d)?\.\w+$|(^|\/)(__tests__|__mocks__|__fixtures__)\//,
  /^src\/(test|test-support|routes\/api\/test)\//,
  // Generated.
  /\.gen\.\w+$|^src\/components\/ui\//,
  // Declarations and samples, which look alike and change on their own.
  /^src\/db\/schema(\.\w+$|\/)|^src\/design-system\//,
]
const OPTIONS = [
  ...['--min-tokens', '100', '--min-lines', '1', '--max-size', '1gb'],
  // The same imports are no copy.
  ...['--ignore-pattern', String.raw`(?m)^import\s[^'"]*['"][^'"]+['"]`],
  ...['--cross-formats', 'typescript,tsx;javascript,jsx'],
  // A copy with an edit in the middle stays one copy.
  ...['--max-gap-lines', '10'],
]

/** The source files that are judged, as paths from the app's root. */
function sourcesOf(app) {
  const { checks } = JSON.parse(
    readFileSync(join(app, '.standards.json'), 'utf8'),
  )
  const { ignores } = gitIgnored(app)
  return (checks?.['import-loops']?.packages ?? ['.'])
    .filter((folder) => existsSync(join(app, folder, 'src')))
    .flatMap((folder) =>
      readdirSync(join(app, folder, 'src'), { recursive: true })
        .map((path) => posix.join('src', path.replaceAll('\\', '/')))
        .filter((path) => CODE.test(path))
        .filter((path) => !LEFT_OUT.some((names) => names.test(path)))
        .map((path) => posix.join(folder, path)),
    )
    .filter((path) => !ignores(path) && statSync(join(app, path)).isFile())
}

/** The files that share code, in groups. */
function groupsOf(copies) {
  let groups = []
  for (const copy of copies) {
    const files = copy.map(({ name }) => name)
    const isNear = (group) => files.some((file) => group.includes(file))
    groups = [
      ...groups.filter((group) => !isNear(group)),
      [...new Set([...groups.filter(isNear).flat(), ...files])],
    ]
  }
  return groups
}

/**
 * The copies in the app, each as two places { file, start, end }.
 *
 * jscpd names a copy together with one file of its group only, and the other files decide
 * which one. So it reads all the files to find the groups, and then each two of a group
 * alone: what it says about two files changes only with those two.
 *
 * It reads a second set of the files, so that no .jscpd.json, no .gitignore and no comment
 * of the app counts.
 */
function copiesIn(app) {
  const { getJscpdReport } = createRequire(join(app, 'package.json'))('jscpd')
  const cwd = mkdtempSync(join(tmpdir(), 'standards-jscpd-'))
  const files = new Map()
  const read = (...names) =>
    getJscpdReport([...OPTIONS, ...names], { cwd }).duplicates.map(
      ({ firstFile, secondFile }) =>
        [firstFile, secondFile].map(({ name, start, end }) => ({
          ...{ name, start, end, file: files.get(name) },
        })),
    )
  try {
    for (const [i, file] of sourcesOf(app).sort().entries()) {
      // One width, so that jscpd takes the files in this order.
      const name = `${1e6 + i}.${CODE.exec(file)[1]}`
      const text = readFileSync(join(app, file), 'utf8')
      writeFileSync(join(cwd, name), text.replaceAll('jscpd:', 'jscpd '))
      files.set(name, file)
    }
    return groupsOf(read('.')).flatMap((group) =>
      group.sort().flatMap((one, i) => [
        ...read(one),
        ...group
          .slice(i + 1)
          .flatMap((two) => read(one, two))
          .filter(([a, b]) => a.name !== b.name),
      ]),
    )
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const inOrder = (a, b) =>
  a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1
const linesOf = ({ file, start, end }) => `${file}:${start}-${end}`

/** Runs the check on the app in the folder `app`: each pair of files, as { rule, at }. */
export async function run({ app, settings = {} }) {
  const [unknown] = Object.keys(settings)
  if (unknown !== undefined)
    throw new Error(
      `.standards.json, copied-code: "${unknown}" is no setting. This check has none`,
    )
  const pairs = copiesIn(app).map((pair) => pair.sort(inOrder))
  return {
    findings: pairs.map((pair) => ({
      rule: RULE,
      at: pair.map(({ file }) => file).join(' <-> '),
      places: pair.map(linesOf).join(' and '),
    })),
    explain: (fresh) =>
      fresh.map(
        ({ places }) =>
          `${RULE} (§5): ${places} hold the same code. Write it once, in a place that both may import. When a file with an old copy only has a new name, change that name in standards-baseline.json.`,
      ),
  }
}
