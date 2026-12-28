// The files that list what a tool passes over. Each new entry lets a finding through, so
// only the owner approves it (core §5.3, §12).

import { basename, dirname } from 'node:path/posix'

import { contentOf } from './text.mjs'

/** One path or one finding on a line, and the reason in the `#` lines above it. */
const LINES = /(^|\/)\.(eslint|oxlint|prettier|stylelint|gitleaks)ignore$/
/** ESLint's own list of old findings: { file: { rule: { count } } }. */
const SUPPRESSIONS = /(^|\/)eslint-suppressions\.json$/
/** The app's list of accessibility faults: { tokens: [], pages: [] } (§10.2). */
const ENTRIES = /(^|\/)a11y-exemptions\.json$/
/** It can hold an allowlist, and nothing here reads TOML. */
const UNREAD = /(^|\/)\.?gitleaks\.toml$/

const isIgnoreList = (file) =>
  [LINES, SUPPRESSIONS, ENTRIES, UNREAD].some((name) => name.test(file))

const quoted = (reason) =>
  reason ? `Reason given: "${reason}"` : 'It gives no reason'

/** [{ entry, reason }] of a list with an entry on each line. */
function entriesOf(text) {
  const entries = []
  let above = []
  let isEntry = false
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    const isReason = line.startsWith('#')
    if (!line || (isReason && isEntry)) above = []
    if (isReason) above.push(line.replace(/^#+\s*/, ''))
    isEntry = Boolean(line) && !isReason
    if (isEntry) entries.push({ entry: line, reason: above.join(' ').trim() })
  }
  return entries
}

/** The entries that stand behind the last `entry` of a list, and so can undo it. */
function behind(text, entry) {
  const all = entriesOf(text).map((one) => one.entry)
  return all.slice(all.lastIndexOf(entry) + 1).filter((one) => one[0] !== '!')
}

function lineChanges({ file, was, is }) {
  const key = ({ entry, reason }) => `${entry}\n${reason}`
  const known = new Set(entriesOf(was).map(key))
  const kept = new Set(entriesOf(is).map(({ entry }) => entry))
  // `!src/generated` takes a path back out of the list.
  const isBack = ({ entry }) => entry.startsWith('!')
  return [
    ...entriesOf(is)
      .filter((one) => !isBack(one) && !known.has(key(one)))
      .map(
        ({ entry, reason }) =>
          `${file} passes over \`${entry}\`. ${quoted(reason)}`,
      ),
    ...entriesOf(was)
      .filter((one) => isBack(one) && !kept.has(one.entry))
      .map(({ entry }) => `${file} no longer holds \`${entry}\``),
    ...entriesOf(is)
      .filter(isBack)
      .flatMap(({ entry }) =>
        behind(is, entry)
          .filter((one) => !behind(was, entry).includes(one))
          .filter((one) => entriesOf(was).some((old) => old.entry === one))
          .map(
            (one) =>
              `${file} has \`${one}\` behind \`${entry}\` now, and the last one counts`,
          ),
      ),
  ]
}

const parse = ({ file, text }) => {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${file} is not valid JSON, so it cannot be compared`)
  }
}

function suppressionChanges({ file, was, is, renamed }) {
  const folder = file.slice(0, -basename(file).length)
  const nameBefore = (path) =>
    (renamed.get(folder + path) ?? folder + path).slice(folder.length)
  const old = parse({ file, text: was })
  return Object.entries(parse({ file, text: is })).flatMap(([path, rules]) =>
    Object.entries(rules).flatMap(([rule, { count }]) => {
      const more = count - (old[nameBefore(path)]?.[rule]?.count ?? 0)
      return more > 0
        ? [`${rule}: ${path}, ${more} more in ${file}, which holds no reason`]
        : []
    }),
  )
}

function entryChanges({ file, was, is }) {
  const all = (text) =>
    Object.entries(parse({ file, text })).flatMap(([kind, list]) =>
      [].concat(list).map((entry) => ({ kind, entry })),
    )
  const key = (one) => JSON.stringify(one)
  const known = new Set(all(was).map(key))
  return all(is)
    .filter((one) => !known.has(key(one)))
    .map(({ kind, entry }) => {
      const { reason, ...rest } = Object(entry)
      return `${file} has a new or changed entry in ${kind}: ${JSON.stringify(rest)}. ${quoted(reason)}`
    })
}

/** A list that is new holds what a tool finds on the day that the app takes it. */
const newList = ({ file, is }) =>
  `${file} is new, and lets through what it lists (${contentOf(is)})`

/** True when a list keeps its tool and its folder, or moves to a folder that held nothing. */
function isSameList({ was, is, before }) {
  const folder = is.slice(0, -basename(is).length)
  return (
    basename(was) === basename(is) &&
    (dirname(was) === dirname(is) ||
      !before.files.some((file) => file.startsWith(folder)))
  )
}

/** A line for each entry that a change adds, or gives another reason. */
export function ignoreListChanges({ trees, changes }) {
  const { changed, renamed } = changes
  const lines = trees.after.files
    .filter(isIgnoreList)
    .filter((file) => changed.has(file) || renamed.has(file))
    .flatMap((file) => {
      const is = trees.after.read(file)
      const from = renamed.get(file) ?? file
      const isSame = isSameList({ was: from, is: file, before: trees.before })
      const was = isSame ? trees.before.read(from) : null
      if (was === is) return []
      if (LINES.test(file)) return lineChanges({ file, was: was ?? '', is })
      if (UNREAD.test(file))
        return [
          `${file} changed, and it can hold an allowlist (${contentOf(is)})`,
        ]
      if (was === null) return [newList({ file, is })]
      return SUPPRESSIONS.test(file)
        ? suppressionChanges({ file, was, is, renamed })
        : entryChanges({ file, was, is })
    })
  const isGone = (file) =>
    UNREAD.test(file) && !trees.after.files.includes(file)
  return {
    lines,
    notes: trees.before.files.filter(isGone).map((file) => `${file} is gone`),
  }
}
