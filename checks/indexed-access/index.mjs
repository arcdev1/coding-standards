// Holds the compiler to say when a looked-up item may be missing: the option
// noUncheckedIndexedAccess is on in each tsconfig that compiles the app's code, and no
// `!` hides what it says.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { assertedLookups } from './lookups.mjs'
import { compiledProjects, typecheckOverrides } from './projects.mjs'

const OPTION = 'noUncheckedIndexedAccess'

export async function run({ app }) {
  if (!existsSync(join(app, 'package.json')))
    throw new Error('there is no package.json here')
  const { scripts = {} } = JSON.parse(
    readFileSync(join(app, 'package.json'), 'utf8'),
  )
  const ts = loadTypeScript(app)
  const projects = compiledProjects({ ts, app, scripts })
  if (projects.length === 0)
    throw new Error('no tsconfig here compiles a file of this app')

  const findings = []
  const option = (at, message) =>
    findings.push({ rule: 'standards/index-option', at, message })
  for (const { file, options, broken } of projects) {
    if (options[OPTION] !== true) {
      // What the config extends could turn it on.
      if (broken) throw new Error(broken)
      option(
        `${file}#${OPTION}`,
        `${file}: ${OPTION} is not on. Set it to true in this file or in one that it extends, and handle each missing item that the compiler then shows (§2)`,
      )
    } else if (!broken && !checksNull({ ts, options }))
      option(
        `${file}#${OPTION}`,
        `${file}: ${OPTION} does nothing while strictNullChecks is off. Set "strict" to true (§2)`,
      )
  }
  for (const flag of typecheckOverrides({
    scripts,
    options: [OPTION, 'strict', 'strictNullChecks'],
  }))
    option(
      'package.json#scripts.typecheck',
      `package.json: the script "typecheck" turns ${flag} off. Remove that argument (§2)`,
    )

  const files = [...new Set(projects.flatMap((project) => project.files))]
  for (const { file, line, text } of assertedLookups({ ts, app, files }))
    findings.push({
      rule: 'standards/index-assertion',
      at: file,
      message: `${file}:${line} \`${text}\` hides a missing item from the compiler. Test the item, then use it, and go through a list with for … of (§2)`,
    })
  return {
    findings,
    explain: (fresh) => fresh.map((f) => `${f.rule}: ${f.message}`),
  }
}

/** TypeScript turns strict on by itself from version 6. */
const checksNull = ({ ts, options }) =>
  options.strictNullChecks ??
  options.strict ??
  Number(ts.version.split('.')[0]) >= 6

function loadTypeScript(app) {
  let ts
  try {
    ts = createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err
    throw new Error(
      'the package typescript is not installed here: run `pnpm install`',
    )
  }
  if (typeof ts.createProgram !== 'function')
    throw new Error(
      `typescript ${ts.version ?? ''} has no JavaScript API: install one that has it under the name typescript, and the other under an alias`,
    )
  return ts
}
