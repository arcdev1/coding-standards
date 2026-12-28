// Accessibility (§10.2): the token test and the browser check are there, and hold what the
// standard asks of them. It reads their code and runs neither: the test suites do.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand edit.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import * as axe from './axe.mjs'
import * as browserRun from './browser-run.mjs'
import * as exemptions from './exemptions.mjs'
import * as files from './home-files.mjs'
import * as noScript from './no-script.mjs'
import * as openedPages from './opened-pages.mjs'
import * as pageState from './page-state.mjs'
import {
  TOKEN_TEST,
  browserCheck,
  makeReader,
  readStyles,
  together,
} from './suite-read.mjs'
import * as themes from './themes.mjs'
import * as tokenPairs from './token-pairs.mjs'
import * as tokenTest from './token-test.mjs'

const RULES = [
  ...[themes, tokenPairs, browserRun, exemptions, files, tokenTest],
  ...[axe, openedPages, pageState, noScript],
]

function appTypeScript(app) {
  try {
    return createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    throw new Error(
      `it reads the code with the app's own typescript, which does not load (${err.code ?? err.message}): run \`pnpm install\``,
      { cause: err },
    )
  }
}

export function run({ app, settings = {} }) {
  const [unknown] = Object.keys(settings)
  if (unknown !== undefined)
    throw new Error(
      `.standards.json, accessibility-suites: "${unknown}" is no setting. This check has none`,
    )
  const { checks } = JSON.parse(
    readFileSync(join(app, '.standards.json'), 'utf8'),
  )
  const ts = appTypeScript(app)
  const reader = makeReader({ ts, app })
  const context = {
    app,
    ts,
    reader,
    styles: readStyles(app),
    exemptions: exemptions.readExemptions(app),
    tokenTest: existsSync(join(app, TOKEN_TEST))
      ? together(reader.withImports([TOKEN_TEST]).map(reader.factsAt))
      : undefined,
    browser: browserCheck({
      app,
      reader,
      folder: checks?.['bdd-coverage']?.features ?? 'features',
    }),
  }
  return {
    findings: RULES.flatMap(({ find }) => find(context)),
    explain: (fresh) =>
      fresh.map(({ rule, why }) => `${why} (${rule}, §10.2).`),
  }
}
