// Rule: a page whose context has scripts turned off is skipped, and the test records it.
export const RULE = 'standards/accessibility-no-script'

export function find({ browser }) {
  if (!browser) return []
  const { at, code, otherSteps } = browser
  const NAME = 'javaScriptEnabled'
  // An app that never turns scripts off has nothing to skip.
  if (!code.names(NAME) && !otherSteps.names(NAME)) return []
  if (code.names(NAME) && code.names('annotations')) return []
  return [
    {
      rule: RULE,
      at,
      why: code.names(NAME)
        ? `${at} skips a page without scripts and records it nowhere. Add an entry to \`test.info().annotations\``
        : `a step opens a context with \`javaScriptEnabled: false\`, and ${at} does not skip its pages. axe runs inside the page, so it cannot check them`,
    },
  ]
}
