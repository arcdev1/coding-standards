// Rule: the browser check and the token test go through each theme that the app ships.
import { TOKEN_TEST, themeOf } from './suite-read.mjs'

export const RULE = 'standards/accessibility-themes'

export function find({ styles, browser, tokenTest }) {
  const themes = new Set((styles ?? []).map(themeOf))
  return [...themes]
    .filter((theme) => theme && theme !== 'light')
    .flatMap((theme) =>
      [
        [browser?.at, browser?.code],
        [TOKEN_TEST, tokenTest],
      ]
        .filter(([, code]) => code && !code.names(theme))
        .map(([file]) => ({
          rule: RULE,
          at: `${file}: ${theme}`,
          why: `src/styles.css ships the theme "${theme}", and ${file} never names it. Check each page and each token pair in that theme too`,
        })),
    )
}
