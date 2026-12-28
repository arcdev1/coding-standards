// The rules in .claude/rules/ of a folder, and which of them wait for a matching file.
//
// Claude Code loads a rule at the start of a session unless its front matter has `paths`
// (https://code.claude.com/docs/en/memory#path-specific-rules). It loads the rule at the
// start all the same when that front matter is not valid YAML, or when `paths` is empty or
// names everything. This reads the forms of `paths` in those docs without a YAML parser. A
// rule in any other form counts, so a mistake in it does not hide its size.

import { readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Nothing for a link that leads nowhere, or to itself. */
function statOf(path) {
  try {
    return statSync(path)
  } catch {
    return undefined
  }
}

/**
 * Every rule under `dir`, through links, by the path that leads to it. A folder that two
 * links lead to is read once, so a link to a folder above it ends there.
 */
export function rulesIn(dir, seen = new Set()) {
  if (!statOf(dir)?.isDirectory()) return []
  const real = realpathSync(dir)
  if (seen.has(real)) return []
  seen.add(real)
  return readdirSync(dir)
    .sort()
    .map((name) => join(dir, name))
    .flatMap((path) => {
      const stat = statOf(path)
      if (stat?.isDirectory()) return rulesIn(path, seen)
      return stat?.isFile() && path.endsWith('.md') ? [path] : []
    })
}

// It ends at the first three dashes, also in the middle of a line.
const FRONT_MATTER = /^\uFEFF?---\s*\n([\s\S]*?)---/
const FIELD = /^(["']?)([\w.-]+)\1:(?:[ \t]+(.*))?$/
const COMMENT = /^\s*#/
const QUOTED = /^(?:"(?:[^"\\]|\\["\\])*"|'(?:[^']|'')*')/
// What YAML reads as text without quotes, and the same inside a list in brackets.
const PLAIN = /^[^\s"'*&!|>%@`{}[\],#?-](?:(?!:(?:[ \t]|$)|[ \t]#).)*$/
const PLAIN_IN_BRACKETS = /^[^{}[\]]*$/
// YAML reads these as no text, and each number.
const NOT_TEXT = /^(?:null|~|true|false|[-+]?\.(?:inf|nan))$/i
const isText = (value) => !NOT_TEXT.test(value) && Number.isNaN(Number(value))

/** The fields of the front matter, each with the lines below it. None where it has none. */
function fieldsOf(text) {
  const [, head = ''] = FRONT_MATTER.exec(text) ?? []
  const fields = []
  for (const line of head.split('\n')) {
    const [, quote, name, value = ''] = FIELD.exec(line) ?? []
    const last = fields[fields.length - 1]
    if (line.trim() === '' || (COMMENT.test(line) && !last)) continue
    if (name) fields.push({ quote, name, value: value.trim(), below: [] })
    else if (last && /^[ \t\]#-]/.test(line)) last.below.push(line)
    else return []
  }
  // A comment at the end belongs to no field.
  for (const { below } of fields)
    while (COMMENT.test(below[below.length - 1] ?? '')) below.pop()
  return fields
}

/** `value` without the comment behind it. */
function withoutComment(value) {
  const text = value.trim()
  const [quoted = ''] = QUOTED.exec(text) ?? []
  // A space stands before it, unless it is all there is.
  if (text.startsWith('#')) return ''
  return quoted + text.slice(quoted.length).replace(/[ \t]#.*$/, '')
}

/** `values` as texts, or null when one of them is in doubt. */
function allText(values, plain = PLAIN) {
  const isText = (text) =>
    text === '' ||
    QUOTED.exec(text)?.[0] === text ||
    (PLAIN.test(text) && plain.test(text))
  const texts = values.map((value) => value.trim())
  return texts.every(isText) ? texts : null
}

/** The text or the list of texts that a field holds, or null where that is in doubt. */
function textsOf({ value, below }) {
  const own = withoutComment(value)
  const lines = below.filter((line) => !COMMENT.test(line))
  const list = /^\[(.*?),?[ \t]*\]$/.exec(
    [own, ...lines.map(withoutComment)].join(' ').trim(),
  )
  // At each comma outside quotes.
  if (list) {
    const items = list[1].split(/,(?=(?:[^"']|"[^"]*"|'[^']*')*$)/)
    if (items.length === 1 && items[0].trim() === '') return []
    if (items.some((item) => item.trim() === '')) return null
    return allText(items, PLAIN_IN_BRACKETS)
  }
  if (lines.length === 0) return allText([own])
  const items = lines.map((line) => /^( *)- +(.*)$/.exec(line))
  if (own || items.some((item) => !item || item[1] !== items[0][1])) return null
  return allText(items.map(([, , item]) => withoutComment(item)))
}

/** True for a field that is surely valid YAML, with a text or fields of its own below it. */
function isValid({ value, below }) {
  if (textsOf({ value, below })) return true
  if (below.length === 0) return false
  const [indent] = /^ */.exec(below[0])
  if (!indent || !below.every((line) => line.startsWith(indent))) return false
  if (/^[|>][+-]?$/.test(value)) return true
  if (value) return !QUOTED.test(value) && allText([value, ...below]) !== null
  return below.every((line) => {
    const field = FIELD.exec(line.slice(indent.length))
    return field && allText([withoutComment(field[3] ?? '')]) !== null
  })
}

/**
 * The patterns in `paths`. Claude Code reads the front matter as YAML. When that fails, it
 * puts quotes round each value on the line of its field and tries again, so `paths: *.ts`
 * works. That breaks a value that starts there and goes on below.
 */
function pathsOf(text) {
  const fields = fieldsOf(text)
  const [paths, twin] = fields.filter(({ name }) => name === 'paths')
  if (!paths || twin) return []
  const invalid = fields.filter((field) => !isValid(field))
  const isRepaired =
    invalid.every(
      ({ quote, value, below }) =>
        !quote &&
        below.length === 0 &&
        !/^(?:["']|[?-][ \t]|\[.*[^\]]$|\[$)/.test(value),
    ) && fields.every(({ value, below }) => !value || below.length === 0)
  if (invalid.length > 0 && !isRepaired) return []
  if (invalid.includes(paths))
    // Braces round all of it are no text, but a map.
    return /^(?!\{[^}]*\}$)[*{[](?!.*:[ \t])/.test(paths.value)
      ? [paths.value]
      : []
  return textsOf(paths) ?? []
}

/** True when a rule waits for a file that its `paths` match. */
export const waits = (text) =>
  pathsOf(text)
    .filter(isText)
    .flatMap((path) => path.replace(/["'{}]/g, '').split(','))
    // Everything below a folder is that folder, so `/**` alone is no path.
    .map((path) => path.trim().replace(/\/\*\*$/, ''))
    .some((path) => path !== '' && path !== '**')
