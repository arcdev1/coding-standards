// Rule: the token test reads the stylesheet as text, because Vitest stubs a stylesheet import.
import { STYLES, TOKEN_TEST } from './suite-read.mjs'

export const RULE = 'standards/accessibility-token-test'

export function find({ styles, tokenTest }) {
  if (!styles || !tokenTest) return []
  const reads =
    tokenTest.names('readFileSync', 'readFile') &&
    tokenTest.texts.some((text) => text.includes('styles.css'))
  if (reads) return []
  const how = tokenTest.imports.some((name) => /\.css(\?|$)/.test(name))
    ? 'imports the stylesheet, which Vitest gives it empty'
    : `never reads ${STYLES}`
  return [
    {
      rule: RULE,
      at: TOKEN_TEST,
      why: `${TOKEN_TEST} ${how}. Read ${STYLES} with readFileSync, so that it measures the colors that ship`,
    },
  ]
}
