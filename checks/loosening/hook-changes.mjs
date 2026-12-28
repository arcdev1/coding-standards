// The hooks for tests that a change adds. The check `dead-code` lets the export of each one
// through, so only the owner accepts it.
import { hooksIn } from './hooks.mjs'

const CODE = /(^|\/)src\/.*\.[cm]?[jt]sx?$/
const TEST = /(^|\/)src\/test\/|\.(test|spec)\.\w+$/

/** Each hook with another name, reason or file than before. One that goes gives no line. */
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
  const lines = trees.after.files
    .filter(
      (file) => file.startsWith(folder) && CODE.test(file) && !TEST.test(file),
    )
    .filter((file) => isNew || changed.has(file))
    .flatMap((file) => {
      const was = trees.before.read(renamed.get(file) ?? file)
      const old = isNew || was === null ? [] : hooksIn(was)
      return hooksIn(trees.after.read(file))
        .filter(
          ({ name, reason }) =>
            !old.some((hook) => hook.name === name && hook.reason === reason),
        )
        .map(
          ({ name, reason }) =>
            `${rule}: ${file.slice(folder.length)}, \`${name}\` is a hook for tests. Reason given: "${reason}"`,
        )
    })
  return { lines, notes: [] }
}
