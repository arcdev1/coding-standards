// Which files of an app import a name, by a relative path or an alias of its tsconfig.json,
// for the checks of the Arcnovus coding standard: `dead-code` and `loosening` ask it whether
// a test or production uses a hook, so both give the same answer.
//
// TypeScript's own resolver does not fit: the approval job installs no package of the app.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/imports.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

import { posix } from 'node:path'

import { bare, tokensOf } from './code.mjs'

const CODE = /\.[cm]?[jt]sx?$/
const SRC = /(^|\/)src\//
const TEST =
  /(^|\/)(src\/test|__tests__|__mocks__|__fixtures__)\/|\.(test|spec)(-d)?\.\w+$/
// Beside src/, what does not count as a user of it, as in dead-code/knip.mjs.
const NO_USER =
  /(^|\/)(\.[^/]*|node_modules|standards|features|e2e|playwright|tests?|dist|build|coverage|public|ios|android)\/|^[^/]*$/
const NO_SOURCE =
  /(^|\/)(\.[^/]*|node_modules|standards|dist|build|coverage|public|ios|android)\//
const NAMES = String.raw`([\w$\s{},*]+?)\s*from\s*['"]([^'"]+)['"]`
const IMPORT = new RegExp(String.raw`^import\s+(?!type\s)${NAMES}`, 'gm')
const IMPORT_OR_EXPORT = new RegExp(
  String.raw`\b(?:import|export)\s+(?!type\s)${NAMES}`,
  'g',
)
const LATE =
  /\b(?:import|require|importActual|importOriginal)\s*(?:<[^()]*(?:\([^()]*\)[^()]*)?>)?\(\s*['"]([^'"]+)['"]/g
const HANDS_ON = /^export\s+(?:\*|\{[^}]*\})[^'"\n;]*from\s*['"]/m

const withoutEnd = (path) => path.replace(CODE, '').replace(/\/index$/, '')
const literal = (text) => text.replace(/[^\w]/g, '\\$&')

/** Whether a file holds code that may have a hook for tests. */
export const mayHoldHook = (file) =>
  CODE.test(file) && SRC.test(file) && !TEST.test(file)

/** A tsconfig may hold comments, and a comma after the last entry. */
function readSettings(text) {
  const tokens = (tokensOf(text) ?? []).map((token) => token.text)
  const isKept = (token, i) => token !== ',' || !/^[\]}]/.test(tokens[i + 1])
  try {
    return JSON.parse(tokens.filter(isKept).join(''))
  } catch {
    return {}
  }
}

/** The aliases under `paths` of a tsconfig or of one that it extends: [{ start, end, targets }]. */
function aliasesOf({ file, read, seen = [] }) {
  const text = seen.includes(file) ? null : read(file)
  if (text === null) return []
  const { compilerOptions = {}, extends: above = [] } = readSettings(text)
  const { paths, baseUrl = '.' } = compilerOptions
  const dir = posix.dirname(file)
  if (paths)
    return Object.entries(paths).map(([pattern, targets]) => {
      const [start, end] = pattern.split('*')
      const from = targets.map((target) => posix.join(dir, baseUrl, target))
      return { start, end, targets: from }
    })
  const lists = [above]
    .flat()
    .filter((path) => /^\.\.?\//.test(path))
    .map((path) => posix.join(dir, path.replace(/(\.json)?$/, '.json')))
    .map((path) => aliasesOf({ file: path, read, seen: [...seen, file] }))
  return lists.findLast((list) => list.length > 0) ?? []
}

/**
 * Says where an import leads: `({ from, by })` gives the paths that `from` may stand for in
 * the file `by`, without their ending. It gives none for a package. `read` gives the text of
 * a file or null, and `folder` is the app's own, with a slash at the end.
 */
export function resolverOf({ read, folder = '' }) {
  const known = new Map()
  const aliasesAt = (dir) => {
    if (!known.has(dir)) {
      const file = posix.join(dir, 'tsconfig.json')
      const above = () => (dir === '.' ? [] : aliasesAt(posix.dirname(dir)))
      known.set(dir, read(file) === null ? above() : aliasesOf({ file, read }))
    }
    return known.get(dir)
  }
  return ({ from, by }) => {
    if (/^\.\.?(\/|$)/.test(from))
      return [withoutEnd(posix.join(posix.dirname(by), from))]
    const [alias] = aliasesAt(posix.dirname(by))
      .filter(({ start, end }) =>
        end === undefined
          ? from === start
          : start && from.startsWith(start) && from.endsWith(end),
      )
      .sort((a, b) => b.start.length - a.start.length)
    if (alias) {
      const { start, end = '', targets } = alias
      const rest = from.slice(start.length, from.length - end.length)
      return targets.map((target) =>
        withoutEnd(target.replace('*', () => rest)),
      )
    }
    if (!from.startsWith('#/')) return []
    const [src] = /^(?:.*?\/)?src\//.exec(by) ?? [`${folder}src/`]
    return [withoutEnd(src + from.slice(2))]
  }
}

/** Whether code reads `name` from the whole module that it calls `whole`. */
const takes = ({ code, whole, name }) =>
  new RegExp(
    String.raw`(?<![\w$.])${literal(whole)}\s*(?:\??\.\s*|,\s*['"])${literal(name)}(?![\w$])|\{[^{}]*(?<![\w$])${literal(name)}(?![\w$])[^{}]*\}\s*=\s*${literal(whole)}(?![\w$.])`,
  ).test(code)

/** What stands between `import` and `from`: { names, whole }. The default one is `default`. */
function partsOf(what) {
  const [, first, whole, inner = ''] =
    /^\s*([\w$]*)[^{*]*(?:\*(?:\s*as\s+([\w$]+))?)?[^{]*(?:\{([^}]*)\})?/.exec(
      what,
    )
  const names = inner
    .split(',')
    .map((part) => /^\s*(?!type\s)([\w$]+)/.exec(part)?.[1])
  return { names: [first && 'default', ...names].filter(Boolean), whole }
}

/** Who uses what, in a tree of files: { files, read }, for the app at `folder`. */
export function usersOf({ tree, folder = '' }) {
  const { read } = tree
  const code = tree.files.filter(
    (file) => file.startsWith(folder) && CODE.test(file),
  )
  const isProduction = (file) =>
    !TEST.test(file) &&
    (SRC.test(file) || !NO_USER.test(file.slice(folder.length)))
  const production = code.filter(isProduction)
  const tests = code.filter(
    (file) => !isProduction(file) && !NO_SOURCE.test(file.slice(folder.length)),
  )
  const resolve = resolverOf({ read, folder })
  const known = new Map()
  /** What production code imports at its top: [{ names, whole, code, files }]. */
  const importsIn = (by) => {
    if (!known.has(by)) {
      const text = bare(read(by) ?? '')
      // An import stands above the first template, and the text of one can look like an import.
      const [top] = text.split('`')
      known.set(
        by,
        [...top.matchAll(IMPORT)].map(([, what, from]) => ({
          ...partsOf(what),
          ...{ code: text, files: resolve({ from, by }) },
        })),
      )
    }
    return known.get(by)
  }
  const doesImport = ({ by, name, file }) =>
    importsIn(by).some(
      ({ names, whole, code: text, files }) =>
        files.includes(withoutEnd(file)) &&
        (names.includes(name) ||
          (whole !== undefined && takes({ code: text, whole, name }))),
    )

  const handsOn = (path) =>
    code.some(
      (file) => withoutEnd(file) === path && HANDS_ON.test(read(file) ?? ''),
    )
  /** Whether an import leads to `file`, or to one that hands on what others export. */
  const leadsTo = ({ from, by, file }) =>
    resolve({ from, by }).some(
      (path) => path === withoutEnd(file) || handsOn(path),
    )
  const doesTestImport = ({ by, name, file }) => {
    const text = bare(read(by) ?? '')
    const isNamed = new RegExp(
      String.raw`(?<![\w$])${literal(name)}(?![\w$])`,
    ).test(text)
    const isTaken = ([, what, from]) => {
      const { names, whole } = partsOf(what)
      // Another package of the workspace may offer it, and its name says no file.
      if (names.includes(name))
        return resolve({ from, by }).length === 0 || leadsTo({ from, by, file })
      if (!what.includes('*') || !leadsTo({ from, by, file })) return false
      return whole === undefined || takes({ code: text, whole, name })
    }
    return (
      [...text.matchAll(IMPORT_OR_EXPORT)].some(isTaken) ||
      (isNamed &&
        [...text.matchAll(LATE)].some(([, from]) =>
          leadsTo({ from, by, file }),
        ))
    )
  }
  const uses = (list, does) => (hook) =>
    list.some(
      (by) =>
        by !== hook.file &&
        (hook.name === 'default' || (read(by) ?? '').includes(hook.name)) &&
        does({ by, ...hook }),
    )
  return {
    production,
    doesImport,
    /** Whether a test imports what `file` exports as `name`. A comment or a string is no use. */
    isTested: uses(tests, doesTestImport),
    isUsed: uses(production, doesImport),
  }
}
