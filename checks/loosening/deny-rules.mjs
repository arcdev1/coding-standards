// The deny rules of Claude Code that a change takes out (§12). They are what stops an agent
// from approving with the owner's account, or from going past the hooks.
import { denyRules, SETTINGS, stillRefuse } from './claude-rules.mjs'

const isSettings = (file) => file === SETTINGS || file.endsWith(`/${SETTINGS}`)

/** The rules in `file`. One that is no JSON holds none, so a change may repair it. */
function rulesBefore(tree, file) {
  try {
    return denyRules(tree.read(file))
  } catch {
    return []
  }
}

/**
 * A line for each rule that nothing in its place refuses as much as. The settings of the
 * repository count for a folder in it too, as `host-rules` reads them.
 */
export function denyChanges({ trees }) {
  const { before, after } = trees
  const rulesNow = (file) => denyRules(after.read(file) ?? '{}')
  const lines = before.files
    .filter(isSettings)
    .filter((file) => before.read(file) !== after.read(file))
    .flatMap((file) => {
      const now = [...rulesNow(file), ...rulesNow(SETTINGS)]
      return rulesBefore(before, file)
        .filter((rule) => !stillRefuse(now, rule))
        .map(
          (rule) =>
            `${file}: Claude Code no longer refuses ${JSON.stringify(rule)}`,
        )
    })
  return { lines, notes: [] }
}
