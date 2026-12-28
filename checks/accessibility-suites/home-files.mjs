// Rule: the checks stand in the files that the standard names. A check that is nowhere is a
// finding of app-config, and accessibility-exemptions.json is not asked for: an app without it has no
// exemption.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { BROWSER_CHECK, TOKEN_TEST, filesUnder } from './suite-read.mjs'

export const RULE = 'standards/accessibility-files'
const COLORS = 'src/test/contrast.ts'

/** True when code that ships imports what the token test measures with. */
function isShared({ app, reader, test }) {
  const uses = (path) =>
    reader
      .factsAt(path)
      .imports.map((name) => reader.resolve(path, name))
      .filter((file) => /contrast|colou?r/.test(file ?? ''))
  const helpers = uses(test)
  return filesUnder(app, 'src')
    .filter((path) => !/\.(test|spec)\.|^src\/test\//.test(path))
    .some((path) => uses(path).some((file) => helpers.includes(file)))
}

export function find({ app, reader, browser }) {
  const missing = (file) => !existsSync(join(app, file))
  // contrast.test.ts tests the color code itself, and is no token test.
  const [test] = filesUnder(app, 'src').filter((file) =>
    /[^/]contrast[^/]*\.(test|spec)\.\w+$/.test(file),
  )
  return [
    test &&
      !isShared({ app, reader, test }) && [
        COLORS,
        `the color parsing and the WCAG ratio that ${test} uses`,
      ],
    test && [TOKEN_TEST, `what ${test} holds`],
    browser && [BROWSER_CHECK, `what ${browser.at} holds`],
  ]
    .filter((one) => one && missing(one[0]))
    .map(([file, holds]) => ({
      rule: RULE,
      at: file,
      why: `${file} is not there. Move ${holds} into it`,
    }))
}
