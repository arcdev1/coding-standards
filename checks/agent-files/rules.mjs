// The rules in .claude/rules/ of a folder, and which of them wait for a matching file.
//
// Claude Code loads a rule at the start of a session unless its front matter has `paths`
// (https://code.claude.com/docs/en/memory#path-specific-rules). It loads the rule at the
// start all the same when that front matter is not valid YAML, or when `paths` is empty or
// names everything. This reads the forms of `paths` in those docs without a YAML parser. A
// rule in any other form counts, so a mistake in it does not hide its size.

import { readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every rule under `dir`, through links, by the path that leads to it. A folder that two
 * links lead to is read once, so a link to a folder above it ends there.
 */
export function rulesIn(dir, seen = new Set()) {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return []
  const real = realpathSync(dir)
  if (seen.has(real)) return []
  seen.add(real)
  return readdirSync(dir)
    .sort()
    .map((name) => join(dir, name))
    .flatMap((path) => {
      const stat = statSync(path, { throwIfNoEntry: false })
      if (stat?.isDirectory()) return rulesIn(path, seen)
      return stat?.isFile() && path.endsWith('.md') ? [path] : []
    })
}

const FRONT_MATTER = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/
const FIELD = /^([ \t]*)([\w-]+)[ \t]*:(?:[ \t]+(.*))?$/
const ITEM = /^[ \t]*-[ \t]+(.*)$/
// An item in quotes, or one that YAML reads as text without them.
const READABLE =
  /^(?:"[^"]*"|'[^']*'|[^\s"'*&!|>%@`{[#-](?:(?!:[ \t]|#).)*)[ \t]*(?:#.*)?$/
const NOT_TEXT = /^(?:null|~|true|false|[\d.]+)$/i

/** What `paths` holds in the front matter of a rule, or nothing where that is in doubt. */
function pathsOf(text) {
  const [, head = ''] = FRONT_MATTER.exec(text) ?? []
  const lines = head
    .replace(/\[[^\]]*\]/g, (list) => list.replace(/\n/g, ' '))
    .split('\n')
    .filter((line) => !/^[ \t]*(#.*)?$/.test(line))
  const paths = []
  let field
  for (const line of lines) {
    const [, item] = ITEM.exec(line) ?? []
    const [, indent, name, value = ''] = FIELD.exec(line) ?? []
    if (item !== undefined) {
      if (!READABLE.test(item)) return []
      if (field === 'paths') paths.push(item)
    } else if (name === undefined) return []
    else if (indent) {
      if (field === 'paths') return []
    } else {
      // The same field twice is not valid.
      if (name === 'paths' && paths.length > 0) return []
      field = name
      if (name === 'paths') paths.push(...value.split(','))
    }
  }
  return paths
}

/** True when a rule waits for a file that its `paths` match. */
export const waits = (text) =>
  pathsOf(text)
    .map((path) =>
      path
        .replace(/(^|[ \t])#.*$/, '')
        .replace(/["'[\]]/g, '')
        .trim(),
    )
    .filter((path) => !NOT_TEXT.test(path))
    // Everything below a folder is that folder, so `/**` alone is no path.
    .map((path) => path.replace(/\/\*\*$/, ''))
    .some((path) => path !== '' && path !== '**')
