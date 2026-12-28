// What the files of a check import. An app gets the check's folder and nothing around it, so
// an import has to lead into that folder, or to a package that the check's check.json lists.
//
// It needs no package, because the build runs in CI before the packages are installed.

import { isBuiltin } from 'node:module'
import { posix } from 'node:path'

import { tokensOf } from './shared/code.mjs'

// Every app has the runner, at this place beside the folders of its checks.
const RUNNER = '../../scripts/standards-sync.mjs'

const textIn = (token) => /^(['"])(.*)\1$/s.exec(token?.text ?? '')?.[2]

/** The index of the bracket that ends what `tokens[start]` opens. */
const endOf = (tokens, start) =>
  tokens.findIndex(
    ({ text, depth }, i) =>
      i > start && depth === tokens[start].depth && /^[)\]}]/.test(text),
  )

/**
 * The names of what a file imports, where they are written out: in `import` and `export`, in
 * `import()`, and in a `createRequire()`. One that starts at the real place of a tool's own
 * file finds what the tool brings, so its names are left out.
 */
function importsOf(tokens) {
  const names = []
  tokens.forEach(({ text }, i) => {
    const next = tokens[i + 1]
    if (text === 'from' || text === 'import') names.push(textIn(next))
    if (next?.text !== '(') return
    if (text === 'import' || text === 'require')
      names.push(textIn(tokens[i + 2]))
    if (text !== 'createRequire') return
    const end = endOf(tokens, i + 1)
    if (tokens.slice(i, end).some((token) => token.text === 'realpathSync'))
      return
    const isPlace = tokens[end + 2]?.text === 'resolve'
    const call = end + (isPlace ? 3 : 1)
    if (tokens[call]?.text === '(') names.push(textIn(tokens[call + 1]))
  })
  return names.filter((name) => name !== undefined)
}

const packageOf = (name) => name.split('/', name[0] === '@' ? 2 : 1).join('/')

/** Why an app cannot follow each import of `file`, a file of `check` with this text. */
export function importProblems({ check, file, text }) {
  const at = `checks/${check.name}/${file}`
  const tokens = tokensOf(text)
  if (!tokens)
    return [`${at}: a bracket in it has no end, so nobody can read it`]
  const listed = check.packages.map((entry) => entry.replace(/(?<=.)@.*$/, ''))
  return importsOf(tokens).flatMap((name) => {
    if (isBuiltin(name) || name === RUNNER) return []
    if (/^[./#]|^file:/.test(name))
      return name.startsWith('./') &&
        check.files.includes(posix.normalize(name))
        ? []
        : [
            `${at} imports '${name}', which is no file of this check. An app gets the check's folder alone: put the file in it, or in scripts/shared/ when another check needs it too, and list it in check.json.`,
          ]
    const needed = packageOf(name)
    return listed.includes(needed)
      ? []
      : [
          `${at} imports '${name}', and "packages" in its check.json does not list ${needed}. An app would not know that it needs it.`,
        ]
  })
}
