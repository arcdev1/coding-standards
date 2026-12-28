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
  const mayHold = (file) =>
    file.startsWith(folder) && CODE.test(file) && !TEST.test(file)
  const lines = trees.after.files
    .filter(mayHold)
    .filter((file) => isNew || changed.has(file) || renamed.has(file))
    .flatMap((file) => {
      const from = renamed.get(file) ?? file
      // Nobody was asked about a tag in a script or a test.
      const was = isNew || !mayHold(from) ? null : trees.before.read(from)
      const old = was === null ? [] : hooksIn(was)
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
