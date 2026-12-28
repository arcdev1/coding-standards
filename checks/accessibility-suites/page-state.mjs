// Rule: the browser check holds transitions still, and puts back what it changes on the page.
export const RULE = 'standards/accessibility-page-state'

const PARTS = [
  [
    'transitions',
    ['adoptedStyleSheets', 'CSSStyleSheet'],
    'does not hold transitions still with a constructed stylesheet, so it reads a color in the middle of a fade',
  ],
  [
    'viewport',
    ['viewportSize', 'innerWidth'],
    'never reads the viewport, so it cannot put it back after the check at 390px',
  ],
  [
    'focus',
    ['activeElement', 'focus'],
    'does not put the focus back, so the next step starts at another place',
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
