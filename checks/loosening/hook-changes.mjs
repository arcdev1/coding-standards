// The hooks for tests that a change adds. The check `dead-code` lets the export of each one
// through, so only the owner accepts it. A hook that production imports too needs no such
// help, so it gives no line until production stops to import it.
import { posix } from 'node:path'

import { bare } from './code.mjs'
import { hooksIn } from './hooks.mjs'

const CODE = /\.[cm]?[jt]sx?$/
const SRC = /(^|\/)src\//
const TEST =
  /(^|\/)(src\/test|__tests__|__mocks__|__fixtures__)\/|\.(test|spec)(-d)?\.\w+$/
// Beside src/, what does not count as a user of it, as in dead-code/knip.mjs.
const NO_USER =
  /(^|\/)(\.[^/]*|node_modules|standards|features|e2e|playwright|tests?|dist|build|coverage|public|ios|android)\/|^[^/]*$/
const IMPORT = /^import\s+(?!type\s)([\w$\s{},]+?)\s*from\s*['"]([^'"]+)['"]/gm

const withoutEnd = (path) => path.replace(CODE, '').replace(/\/index$/, '')

/** The values that a file imports by name: [{ name, from }]. The default one is `default`. */
function importsOf(text) {
  // An import stands above the first template, and the text of one can look like an import.
  const [top] = bare(text).split('`')
  return [...top.matchAll(IMPORT)].flatMap(([, what, from]) => {
    const [, first, inner = ''] = /^([\w$]*)[^{]*(?:\{([^}]*)\})?/.exec(what)
    const names = inner
      .split(',')
      .map((part) => /^\s*(?!type\s)([\w$]+)/.exec(part)?.[1])
    return [first && 'default', ...names]
      .filter(Boolean)
      .map((name) => ({ name, from }))
  })
}

/** What production imports in one tree of the app at `folder`. */
function productionOf({ tree, folder }) {
  const files = tree.files
    .filter((file) => file.startsWith(folder) && CODE.test(file))
    .filter((file) => !TEST.test(file))
    .filter(
      (file) => SRC.test(file) || !NO_USER.test(file.slice(folder.length)),
    )
  const known = new Map()
  /** [{ name, file }], where `file` has no extension. */
  const importsIn = (by) => {
    if (!known.has(by)) {
      const [src] = /^(?:.*?\/)?src\//.exec(by) ?? [`${folder}src/`]
      const fileOf = (from) =>
        from.startsWith('#/')
          ? src + from.slice(2)
          : posix.join(posix.dirname(by), from)
      known.set(
        by,
        importsOf(tree.read(by))
          .filter(({ from }) => /^(#|\.\.?)\//.test(from))
          .map(({ name, from }) => ({ name, file: withoutEnd(fileOf(from)) })),
      )
    }
    return known.get(by)
  }
  return { files, importsIn }
}

/**
 * Each hook that lets an export through, with another name, reason or file than before. One
 * that goes gives no line.
 */
export function hookChanges({ trees, folder, before, after, changes }) {
  const ruleOf = ({ manifests }) =>
    Object.values(manifests)
      .flatMap(({ rules }) => rules)
      .find(({ takesHooks }) => takesHooks)?.id
  const rule = ruleOf(after)
  if (!rule) return { lines: [], notes: [] }
  // Where the check is new, nobody has seen the hooks that are there.
  const isNew = !ruleOf(before)
  const { changed, renamed } = changes
  const isTouched = (file) => changed.has(file) || renamed.has(file)
  const mayHold = (file) =>
    file.startsWith(folder) &&
    CODE.test(file) &&
    SRC.test(file) &&
    !TEST.test(file)
  const hooksAt = (file) =>
    hooksIn(trees.after.read(file)).map((hook) => ({ ...hook, file }))
  const added = trees.after.files
    .filter(mayHold)
    .filter((file) => isNew || isTouched(file))
    .flatMap((file) => {
      const from = renamed.get(file) ?? file
      // Nobody was asked about a tag in a script or a test.
      const was = isNew || !mayHold(from) ? null : trees.before.read(from)
      const old = was === null ? [] : hooksIn(was)
      return hooksAt(file).filter(
        ({ name, reason }) =>
          !old.some((hook) => hook.name === name && hook.reason === reason),
      )
    })

  // The hooks that a file imported which is gone, or holds something else now.
  const [then, now] = [trees.before, trees.after].map((tree) =>
    productionOf({ tree, folder }),
  )
  const lost = then.files
    .filter((by) => changed.has(by) || !trees.after.files.includes(by))
    .flatMap(then.importsIn)
  const placeNow = new Map([...renamed].map(([to, from]) => [from, to]))
  const left = trees.before.files
    .filter((file) => lost.length > 0 && mayHold(file))
    .flatMap((file) => {
      const names = lost
        .filter((one) => one.file === withoutEnd(file))
        .map(({ name }) => name)
      const to = placeNow.get(file) ?? file
      if (names.length === 0 || !trees.after.files.includes(to)) return []
      return hooksAt(to).filter(({ name }) => names.includes(name))
    })

  // The files of the change come first: they are few, and one of them is often the user.
  const users = [
    ...now.files.filter(isTouched),
    ...now.files.filter((file) => !isTouched(file)),
  ]
  const isUsed = ({ name, file }) =>
    users.some(
      (by) =>
        by !== file &&
        (name === 'default' || trees.after.read(by).includes(name)) &&
        now
          .importsIn(by)
          .some((one) => one.name === name && one.file === withoutEnd(file)),
    )
  const lines = [...added, ...left]
    .filter((hook) => !isUsed(hook))
    .map(
      ({ file, name, reason }) =>
        `${rule}: ${file.slice(folder.length)}, \`${name}\` is a hook for tests. Reason given: "${reason}"`,
    )
  return { lines: [...new Set(lines)], notes: [] }
}
