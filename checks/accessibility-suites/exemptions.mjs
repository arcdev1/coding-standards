// Rule: exemptions stand in accessibility-exemptions.json, each with its reason. `loosening` lists each
// new entry, so this rule does not compare the file with an older one.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const RULE = 'standards/accessibility-exemptions'
export const FILE = 'accessibility-exemptions.json'
const LISTS = ['tokens', 'pages']

export function readExemptions(app) {
  if (!existsSync(join(app, FILE))) return {}
  try {
    return Object(JSON.parse(readFileSync(join(app, FILE), 'utf8')))
  } catch (cause) {
    throw new Error(`${FILE} is not valid JSON`, { cause })
  }
}

/** The calls that make axe pass over something which the code itself names. */
function passedOver({ ts, browser }) {
  return (browser?.code.files ?? [])
    .filter(({ imports }) => imports.some((name) => /^@?axe-/.test(name)))
    .flatMap(({ path, source }) => {
      const found = []
      const visit = (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ['exclude', 'disableRules'].includes(node.expression.name.text)
        )
          for (const arg of node.arguments)
            for (const one of ts.isArrayLiteralExpression(arg)
              ? arg.elements
              : [arg])
              if (ts.isStringLiteralLike(one))
                found.push({
                  rule: RULE,
                  at: `${path}: ${node.expression.name.text} ${one.text}`,
                  why: `${path} makes axe pass over "${one.text}" in the code. Move it to ${FILE}, with its reason`,
                })
        ts.forEachChild(node, visit)
      }
      visit(source)
      return found
    })
}

export function find({ ts, exemptions, browser }) {
  const noReason = LISTS.flatMap((list) =>
    [exemptions[list] ?? []]
      .flat()
      .filter((entry) => !String(Object(entry).reason ?? '').trim())
      .map((entry) => {
        const { reason: _, ...rest } =
          typeof entry === 'object' ? { ...entry } : { entry }
        return {
          rule: RULE,
          at: `${FILE}: ${list} ${JSON.stringify(rest)}`,
          why: `${FILE} has an entry in ${list} without a "reason": ${JSON.stringify(rest)}`,
        }
      }),
  )
  return [...noReason, ...passedOver({ ts, browser })]
}
