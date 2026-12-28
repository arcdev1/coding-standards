// Rule: the browser check runs after each outcome step, also at 390px, and fails the step.
export const RULE = 'standards/accessibility-browser-run'

const PARTS = [
  ['AfterStep', ['AfterStep'], 'runs from no `AfterStep` hook'],
  [
    'Outcome',
    ['Outcome'],
    "never asks whether the step's `keywordType` is 'Outcome', so it runs after the wrong steps",
  ],
  ['390', ['390'], 'never checks a page at 390px'],
  [
    'fails',
    ['expect', 'throw', 'assert'],
    'has no `expect` and no `throw`, so a violation fails no step',
  ],
]

export function find({ browser }) {
  if (!browser) return []
  return PARTS.filter(([, names]) => !browser.code.names(...names)).map(
    ([part, , why]) => ({
      rule: RULE,
      at: `${browser.at}: ${part}`,
      why: `${browser.at} ${why}`,
    }),
  )
}
