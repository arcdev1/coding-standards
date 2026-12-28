// The files that knip calls unused and that another file of the app names: a script that a
// hook starts, a function that Terraform packs, a module that a plugin loads (§2).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand
// edit. knip follows imports and the settings of the tools that it knows, and no path that
// stands in code, JSON or Terraform.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

import { bare } from './code.mjs'
import { gitEnv } from './git-ignored.mjs'

const SCRIPT = /\.([cm]?[jt]sx?|json[c5]?)$/
const OTHER_CODE = /\.(tf|sh|bash|zsh|py|rb|rs|go|swift|kt|java)$/
// These list files, and start none. package.json is read in knip.mjs, by what its scripts run.
const NAMES_NOTHING =
  /(^|\/)(standards|node_modules)\/|(^|\/)(standards-baseline\.json|\.standards[^/]*|package\.json|[^/]*lock\.json|eslint\.config\.\w+|\.eslintrc[^/]*|tsconfig[^/]*\.json|\.?knip[^/]*|\.jscpd\.json|biome\.jsonc?|\.prettierrc[^/]*)$/
const TEST =
  /(^|\/)(src\/test|__tests__|__mocks__|__fixtures__)\/|\.(test|spec)(-d)?\.\w+$|^(features|e2e|playwright|tests?)\/|^(vitest|playwright)\b.*\.config\./
const LARGEST = 2_000_000

/** The files of the app that git does not ignore, with their text: { files, read }. */
export function treeIn(app) {
  const listed = () => {
    try {
      const args = ['ls-files', '-zco', '--exclude-standard']
      const options = { cwd: app, encoding: 'utf8', env: gitEnv() }
      return execFileSync('git', args, {
        ...options,
        ...{ maxBuffer: 1024 ** 3, stdio: ['ignore', 'pipe', 'ignore'] },
      }).split('\0')
    } catch {
      // No repository, as in a copy of the app.
      return readdirSync(app, { recursive: true })
        .map((path) => path.replaceAll('\\', '/'))
        .filter((path) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(path))
    }
  }
  const isFile = (path) =>
    statSync(join(app, path), { throwIfNoEntry: false })?.isFile() ?? false
  const files = [...new Set(listed())].filter((path) => path && isFile(path))
  const texts = new Map()
  const read = (path) => {
    if (!texts.has(path))
      texts.set(
        path,
        existsSync(join(app, path)) && isFile(path)
          ? readFileSync(join(app, path), 'utf8')
          : null,
      )
    return texts.get(path)
  }
  return { files, read }
}

/** The text of a file without its comments, or nothing when it is no code. */
function codeOf({ tree, file }) {
  if (NAMES_NOTHING.test(file)) return ''
  const isScript = SCRIPT.test(file)
  if (!isScript && !OTHER_CODE.test(file)) return ''
  const text = tree.read(file) ?? ''
  if (text.length > LARGEST) return ''
  return isScript
    ? bare(text)
    : text.replace(/^\s*(\/\/|\/?\*|#(?!!)).*$/gm, '')
}

const literal = (text) => text.replace(/[^\w]/g, '\\$&')

/** Whether the code of `by` holds a quoted path to `file`, with its ending. */
function namesFile({ code, by, file, isCommon }) {
  const base = posix.basename(file)
  if (!code.includes(base)) return false
  const quoted = new RegExp(
    String.raw`["'\x60](?=([^"'\x60\n]*(?<![\w.-])${literal(base)})["'\x60])`,
    'g',
  )
  const inFolder = posix.join(posix.basename(posix.dirname(file)), base)
  return [...code.matchAll(quoted)].some(([, path]) => {
    if (!isCommon) return true
    const places = [posix.join(posix.dirname(by), path), posix.normalize(path)]
    return places.includes(file) || `/${path}`.endsWith(`/${inFolder}`)
  })
}

/** Whether Terraform holds a quoted path to the folder of `file`, which it packs as a whole. */
function namesFolder({ code, by, file }) {
  const folder = posix.dirname(file)
  if (!by.endsWith('.tf') || folder === '.') return false
  return [...code.matchAll(/"([^"\n]*\/[^"\n]*)"/g)].some(([, path]) => {
    const [tail] = /[^}]*$/.exec(path)
    const plain = tail.replace(/^\/+|\/+$/g, '')
    if (!plain) return false
    const isBelow = folder.startsWith(posix.join(posix.dirname(by), '/'))
    return (
      posix.join(posix.dirname(by), plain) === folder ||
      (isBelow && `/${folder}`.endsWith(`/${plain}`))
    )
  })
}

/**
 * The files of `unused` that a file which is used names. Where only production counts, a
 * test names nothing.
 */
export function namedIn({ tree, unused, production }) {
  if (unused.length === 0) return []
  const places = Map.groupBy(tree.files, (file) => posix.basename(file))
  const codes = tree.files
    .filter((by) => !production || !TEST.test(by))
    .map((by) => ({ by, code: codeOf({ tree, file: by }) }))
    .filter(({ code }) => code !== '')
  const isNamed = (file) => {
    const base = posix.basename(file)
    const isCommon =
      /^(index|main)\./.test(base) || (places.get(base)?.length ?? 0) > 1
    // herdr loads main.js beside a mod.json by its name.
    const mod = posix.join(posix.dirname(file), 'mod.json')
    if (base === 'main.js' && tree.files.includes(mod)) return true
    return codes.some(
      ({ by, code }) =>
        by !== file &&
        !unused.includes(by) &&
        (namesFile({ code, by, file, isCommon }) ||
          namesFolder({ code, by, file })),
    )
  }
  return unused.filter(isNamed)
}

/** Whether Claude Code calls the export: `register`, in a file under "modules" of a hooks.json. */
export const isLoadedByHooks = ({ tree, type, file, name }) =>
  type === 'exports' &&
  name === 'register' &&
  tree.files
    .filter((path) => posix.basename(path) === 'hooks.json')
    .some((path) => {
      try {
        const { modules = [] } = JSON.parse(tree.read(path))
        return modules.some(
          (named) => posix.join(posix.dirname(path), named) === file,
        )
      } catch {
        return false
      }
    })
