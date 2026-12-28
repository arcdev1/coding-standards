// What a change adds that the check `dead-code` counts as used by its name alone, or does not
// judge. Such a file or package hides what is unused, so only the owner accepts it.
const FILE = 'standards/unused-file'
const DEPENDENCY = 'standards/unused-dependency'
// As in dead-code/knip.mjs.
const BY_NAME = /^([^/.][^/]*\.config|(src\/)?(index|cli|main))\.[cm]?[jt]sx?$/
const NOT_JUDGED = ['optionalDependencies', 'peerDependencies']

const manifestOf = (tree, dir) =>
  JSON.parse(tree.read(`${dir}package.json`) ?? '{}')
/** The files that a package.json names as a start: [key, path]. */
const startsOf = ({ main, module, bin }) =>
  Object.entries({ main, module, bin }).flatMap(([key, named]) =>
    (typeof named === 'object' ? Object.values(named ?? {}) : [named])
      .filter((path) => path !== undefined)
      .map((path) => [key, path]),
  )

/** What is new of these. One that goes gives no line. */
export function entryChanges({ trees, folder, after, changes }) {
  if (!after.rules.has(FILE)) return { lines: [], notes: [] }
  const { packages = [] } = after.checks['import-loops'] ?? {}
  const names = new Set(['.', ...packages])
  const lines = [...names].flatMap((name) => {
    const inApp = name === '.' ? '' : `${name}/`
    const dir = folder + inApp
    const isByName = (file) =>
      file.startsWith(dir) && BY_NAME.test(file.slice(dir.length))
    const files = trees.after.files.filter(
      (file) =>
        isByName(file) &&
        !trees.before.files.includes(file) &&
        !isByName(changes.renamed.get(file) ?? ''),
    )
    const [was, is] = [trees.before, trees.after].map((tree) =>
      manifestOf(tree, dir),
    )
    const old = startsOf(was).map(String)
    return [
      ...files.map(
        (file) =>
          `${FILE}: ${file.slice(folder.length)} is new, and the check counts it as used for its name`,
      ),
      ...startsOf(is)
        .filter((start) => !old.includes(String(start)))
        .map(
          ([key, path]) =>
            `${FILE}: "${key}" in ${inApp}package.json now names ${path}, and the check counts it as used`,
        ),
      ...NOT_JUDGED.flatMap((kind) =>
        Object.keys(is[kind] ?? {})
          .filter((listed) => !Object.hasOwn(was[kind] ?? {}, listed))
          .map(
            (listed) =>
              `${DEPENDENCY}: ${inApp}package.json lists ${listed} under ${kind}, and the check does not ask whether anything uses it`,
          ),
      ),
    ]
  })
  return { lines, notes: [] }
}
