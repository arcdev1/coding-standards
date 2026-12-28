// Rule: the browser check is @axe-core/playwright, with the tags of WCAG 2.2 A and AA.
export const RULE = 'standards/accessibility-axe'
const PACKAGE = '@axe-core/playwright'
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

export function find({ browser }) {
  const finding = (at, why) => [{ rule: RULE, at, why }]
  // An app without any browser check is a finding of app-config.
  if (!browser) return []
  const { at, code } = browser
  if (!code.imports.includes(PACKAGE))
    return finding(at, `${at} does not use ${PACKAGE}`)
  // Tags that the code puts together, such as `wcag${version}aa`, cannot be read here.
  if (code.names('${}') && code.writes('wcag')) return []
  const missing = TAGS.filter((tag) => !code.writes(tag))
  return missing.length === 0
    ? []
    : finding(
        `${at}: tags`,
        `${at} runs axe without the tags ${missing.join(', ')}. Give all six to \`withTags\``,
      )
}
