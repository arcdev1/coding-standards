// The hooks for tests that a change adds. The check `dead-code` lets the export of each one
// through, so only the owner accepts it. A hook that production imports too needs no such
// help, so it gives no line until production stops to import it.
import { hooksIn } from './hooks.mjs'
import { mayHoldHook, usersOf } from './imports.mjs'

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
  const mayHold = (file) => file.startsWith(folder) && mayHoldHook(file)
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
    usersOf({ tree, folder }),
  )
  const lost = then.production.filter(
    (by) => changed.has(by) || !trees.after.files.includes(by),
  )
  const placeNow = new Map([...renamed].map(([to, from]) => [from, to]))
  const left = trees.before.files
    .filter((file) => lost.length > 0 && mayHold(file))
    .flatMap((file) => {
      const to = placeNow.get(file) ?? file
      if (!trees.after.files.includes(to)) return []
      return hooksAt(to).filter(({ name }) =>
        lost.some((by) => then.doesImport({ by, name, file })),
      )
    })

  const lines = [...added, ...left]
    // `dead-code` reports one that no test imports: it is unused, and not a hook.
    .filter((hook) => !now.isUsed(hook) && now.isTested(hook))
    .map(
      ({ file, name, reason }) =>
        `${rule}: ${file.slice(folder.length)}, \`${name}\` is a hook for tests. Reason given: "${reason}"`,
    )
  return { lines: [...new Set(lines)], notes: [] }
}
