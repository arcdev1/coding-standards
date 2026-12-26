// Which config file a tool loads. A file that a change adds can take the place of the one
// that was there, so the state before and the state after are both read.
import { posix } from 'node:path'

import { bare } from './code.mjs'
import { selectionChanges } from './selection.mjs'
import { testSettingChanges } from './test-settings.mjs'
import { contentOf } from './text.mjs'

const named = (names, extensions) =>
  names.flatMap((name) => extensions.map((extension) => `${name}.${extension}`))

// `loads` is what the tool finds by itself, first the one that wins. `walks` says that it
// looks in the folders above as well, and `gate` is the name of its command.
const TOOLS = [
  {
    title: 'Vitest',
    gate: 'vitest',
    file: /^(vitest|vite)[\w.-]*\.(config\.[cm]?[jt]s|(workspace|projects)\.([cm]?[jt]s|json))$|^vitest\.(workspace|projects)\.([cm]?[jt]s|json)$/,
    loads: [
      ...named(
        ['vitest.workspace', 'vitest.projects'],
        ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs', 'json'],
      ),
      ...named(
        ['vitest.config', 'vite.config'],
        ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'],
      ),
    ],
    walks: true,
  },
  {
    title: 'Playwright',
    gate: 'playwright',
    file: /^playwright[\w.-]*\.config\.[cm]?[jt]s$/,
    loads: named(
      ['playwright.config'],
      ['ts', 'js', 'mts', 'mjs', 'cts', 'cjs'],
    ),
    walks: false,
  },
  {
    title: 'ESLint',
    file: /^eslint\.config\.[cm]?[jt]s$/,
    loads: named(['eslint.config'], ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts']),
    walks: true,
  },
]

const { basename, dirname } = posix

/** The place of a config in the order its tool looks for one, or Infinity. */
function rankOf(file, { loads }) {
  const at = loads.indexOf(basename(file))
  return at === -1 ? Infinity : at
}

/** True when a run in the folder of `file` could load `other`. */
const reaches = (file, other, { walks }) =>
  dirname(file) === dirname(other) ||
  (walks && (dirname(other) === '.' || file.startsWith(`${dirname(other)}/`)))

/** The file that `file` became: itself, one with another extension, or a plain rename. */
function successorOf({ file, tool, before, after, now, renamed }) {
  if (now.includes(file)) return file
  const stem = (path) => path.replace(/\.\w+$/, '')
  // Its folder stayed, so it left its app, and the tool runs there without it.
  const manifest = posix.join(dirname(file), 'package.json')
  const stays = before.read(manifest) !== null && after.read(manifest) !== null
  const isFound = (path) => rankOf(path, tool) !== Infinity
  const isRenamed = (path) =>
    renamed.get(path) === file &&
    isFound(path) === isFound(file) &&
    (dirname(path) === dirname(file) || !stays)
  const hasItsName = (path) => stem(path) === stem(file)
  return (
    now.find(isRenamed) ??
    now.find((path) => hasItsName(path) && !before.files.includes(path)) ??
    now.find(hasItsName)
  )
}

const ENDS = ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json'].flatMap(
  (end) => [end, `/index${end}`],
)
/** What a file that `config` imports holds, with what that imports. A config is told by itself. */
const importReader = (tree, config) => {
  const seen = new Set()
  const read = (from, by) => {
    if (!/^\.\.?(\/|$)/.test(from)) return ''
    const path = posix.join(dirname(by), from)
    const file = [path, path.replace(/\.([cm]?)js$/, '.$1ts')]
      .concat(ENDS.map((end) => path + end))
      .find((name) => tree.files.includes(name))
    const isConfig =
      file && TOOLS.some((tool) => tool.file.test(basename(file)))
    if (!file || isConfig || seen.has(file)) return ''
    seen.add(file)
    const text = tree.read(file)
    const inner = [...bare(text).matchAll(/\bfrom\s*(['"])(.*?)\1/g)]
    return [text, ...inner.map(([, , next]) => read(next, file))].join('\n')
  }
  return (from) => {
    seen.clear()
    return contentOf(read(from, config))
  }
}

function changesOfTool({ tool, before, after, renamed, ran }) {
  const lines = []
  const notes = []
  const configs = ({ files }) =>
    files.filter(
      (file) =>
        tool.file.test(basename(file)) &&
        !/(^|\/)(node_modules|standards)\//.test(file),
    )
  const [old, now] = [configs(before), configs(after)]
  const compare = (file, from) => {
    if (!tool.gate) return
    const changes = testSettingChanges({
      file,
      before: from && before.read(from),
      after: after.read(file),
    })
    lines.push(...changes.lines)
    notes.push(...changes.notes)
  }

  const sources = new Map()
  for (const file of old) {
    const next = successorOf({ file, tool, before, after, now, renamed })
    if (next === undefined) {
      const what = tool.gate ? 'test settings' : 'rules'
      lines.push(`${file} is gone, with its ${what}`)
      continue
    }
    sources.set(next, [...(sources.get(next) ?? []), file])
    if (after.read(next) !== before.read(file)) compare(next, file)
    if (tool.gate) {
      const sideOf = (tree, path) => ({
        text: tree.read(path),
        readImport: importReader(tree, path),
      })
      const chosen = selectionChanges({
        file: next,
        gate: tool.gate,
        before: sideOf(before, file),
        after: sideOf(after, next),
      })
      // What `testSettingChanges` has told of an exclude is not told again.
      const told = lines.map((line) => line.replaceAll('"', "'"))
      lines.push(...chosen.lines.filter((line) => !told.includes(line)))
      notes.push(...chosen.notes)
    }
  }

  for (const file of now) {
    if (old.includes(file)) continue
    const from = sources.get(file) ?? []
    const near = from.filter((path) => dirname(path) === dirname(file))
    const others = old.filter(
      (path) =>
        !from.includes(path) &&
        reaches(file, path, tool) &&
        // One above the old place and the new one was replaced already.
        (near.length > 0 ||
          !from.some((source) => reaches(source, path, tool))),
    )
    // A rename keeps its place, unless it now comes before one that came before it.
    const place = Math.min(...near.map((path) => rankOf(path, tool)))
    const replaced =
      near.length === 0
        ? others
        : others.filter(
            (path) =>
              dirname(path) === dirname(file) &&
              rankOf(file, tool) < rankOf(path, tool) &&
              rankOf(path, tool) < place,
          )
    if (replaced.length > 0) {
      const beside = replaced.join(', ')
      const change =
        rankOf(file, tool) === Infinity
          ? `${file} is new beside ${beside}, and ${tool.title} loads it where something names it`
          : `${file} is new, and ${tool.title} may load it instead of ${beside}`
      lines.push(`${change} (${contentOf(after.read(file))})`)
    } else if (from.length === 0) {
      notes.push(`${file} is new, and ${tool.title} had no config there`)
      // With no config at all, the tool ran on its defaults.
      if (old.length === 0 && ran.has(tool.gate)) compare(file, null)
    }
  }
  return { lines, notes }
}

/** What a change does to the configs of each tool. `ran` holds the gates that ran before. */
export const toolConfigChanges = (input) =>
  TOOLS.map((tool) => changesOfTool({ tool, ...input }))
