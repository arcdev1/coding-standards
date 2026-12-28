// The commands that Claude Code refuses, as `permissions.deny` in its settings names them,
// for the checks of the Arcnovus coding standard: `host-rules` asks for some of them, and
// `loosening` asks the owner about each one that is taken out.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/claude-rules.mjs there, and `pnpm build` copies
// it into the folder of each check that lists it in its check.json.

export const SETTINGS = '.claude/settings.json'

/** The deny rules in the text of a settings file. */
export function denyRules(text) {
  let settings
  try {
    settings = JSON.parse(text)
  } catch {
    throw new Error(`${SETTINGS} is not valid JSON`)
  }
  const deny = settings?.permissions?.deny
  return Array.isArray(deny) ? deny.filter((r) => typeof r === 'string') : []
}

/** The pattern of a rule for commands, or undefined for another rule. `:*` at the end is ` *`. */
const patternOf = (rule) =>
  rule === 'Bash'
    ? '*'
    : rule.match(/^Bash\((.*)\)$/s)?.[1].replace(/:\*$/, ' *')

/** Whether Claude Code's rule covers the command: `*` is any text, and ` *` at the end also none. */
export function covers(rule, command) {
  const glob = patternOf(rule)
  if (glob === undefined) return false
  const [body, end] = glob.endsWith(' *')
    ? [glob.slice(0, -2), '( .*)?']
    : [glob, '']
  const pattern = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${pattern}${end}$`, 's').test(command)
}

/**
 * Whether `rules` still refuse all that the rule `old` did. A `*` in `old` is read as that
 * character, which only a `*` in another rule covers, so what covers it covers any text there.
 */
export function stillRefuse(rules, old) {
  const tool = old.replace(/\(.*$/s, '')
  if (rules.includes(old) || rules.includes(tool)) return true
  const glob = patternOf(old)
  if (glob === undefined) return false
  return [glob, glob.replace(/ \*$/, '')].every((command) =>
    rules.some((rule) => covers(rule, command)),
  )
}
