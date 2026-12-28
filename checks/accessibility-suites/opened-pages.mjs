// Rule: an automatic fixture tracks each page that a scenario opens, in each context.
export const RULE = 'standards/accessibility-opened-pages'

export function find({ browser }) {
  if (!browser) return []
  const { at, code, otherSteps } = browser
  const finding = (part, why) => ({
    rule: RULE,
    at: `${at}: ${part}`,
    why: `${at} ${why}`,
  })
  return [
    !code.names('auto: true') &&
      finding(
        'auto',
        'has no fixture with `{ auto: true }`, so it misses each page that a scenario opens beside the first',
      ),
    // Only where a step opens a context is there one to miss.
    otherSteps.names('newContext') &&
      !code.names('newContext') &&
      finding(
        'newContext',
        'does not wrap `browser.newContext`, and a step opens a context with it, whose pages nobody checks',
      ),
  ].filter(Boolean)
}
