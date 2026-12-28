// Holds the compiler to say when a looked-up item may be missing: the option
// noUncheckedIndexedAccess is on in each tsconfig that compiles the app's code, and no
// `!` on such an item stands in place of a test.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { assertedLookups } from './lookups.mjs'
import {
  compiledProjects,
  ownFiles,
  packagesIn,
  typecheckOverrides,
} from './projects.mjs'

const OPTION = 'noUncheckedIndexedAccess'

export async function run({ app }) {
  const files = ownFiles(app)
  const packages = packagesIn({ app, files })
  const ts = loadTypeScript({ app, packages })
  const projects = compiledProjects({ ts, app, files, packages })
  if (projects.length === 0)
    throw new Error('no tsconfig here compiles a file of this app')

  const findings = []
  const option = (at, message) =>
    findings.push({ rule: 'standards/index-option', at, message })
  for (const { file, options, broken } of projects) {
    if (options[OPTION] !== true) {
      // What the config extends could turn it on.
      if (broken)
        throw new Error(
          `${broken} Correct that. When git ignores the file that it extends, set ${OPTION} to true in ${file} itself`,
        )
      option(
        `${file}#${OPTION}`,
        `${file}: ${OPTION} is not on. Set it to true in this file or in one that it extends, and handle each missing item that the compiler then shows (§2)`,
      )
    } else if (!checksNull({ ts, options, broken }))
      option(
        `${file}#${OPTION}`,
        `${file}: ${OPTION} does nothing while strictNullChecks is off. Set "strict" to true (§2)`,
      )
  }
  for (const { file, option: name } of typecheckOverrides({
    packages,
    options: [OPTION, 'strict', 'strictNullChecks'],
  }))
    option(
      `${file}#scripts.typecheck`,
      `${file}: the script "typecheck" turns ${name} off. Remove that argument (§2)`,
    )

  for (const { file, line, text } of assertedLookups({ ts, app, files }))
    findings.push({
      rule: 'standards/index-assertion',
      // An exemption is for this code, and the owner reads it in the list.
      at: `${file}#${withoutLayout(text)}`,
      message: `${file}:${line} \`${text}\` takes undefined and null out of the type, and nothing tests for them. Test the item, then use it, and go through a list with for … of (§2)`,
    })
  return {
    findings,
    explain: (fresh) => fresh.map((f) => `${f.rule}: ${f.message}`),
  }
}

/** The code as it stays when a formatter moves it: no space beside a sign, no last comma. */
const withoutLayout = (code) =>
  code.replace(/ ?([^\w$ ]) ?/g, '$1').replace(/,(?=[)\]}])/g, '')

/**
 * TypeScript turns strict on by itself from version 6. In a `broken` config, the file that
 * is not here may turn it on.
 */
const checksNull = ({ ts, options, broken }) =>
  options.strictNullChecks ??
  options.strict ??
  (broken !== undefined || Number(ts.version.split('.')[0]) >= 6)

/** The app's TypeScript or, in a workspace whose root has none, that of a package. */
function loadTypeScript({ app, packages }) {
  for (const file of ['package.json', ...packages.map((p) => p.file)]) {
    let ts
    try {
      ts = createRequire(join(app, file))('typescript')
    } catch (err) {
      if (err.code !== 'MODULE_NOT_FOUND') throw err
      continue
    }
    if (typeof ts.createProgram === 'function') return ts
    throw new Error(
      `typescript ${ts.version ?? ''} has no JavaScript API: install one that has it under the name typescript, and the other under an alias`,
    )
  }
  throw new Error(
    'the package typescript is not installed here: run `pnpm install`',
  )
}
