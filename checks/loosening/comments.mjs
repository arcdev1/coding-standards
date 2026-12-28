// The comments that silence a tool, such as `eslint-disable-next-line`. Only the owner
// approves one (core §5.3, §12), so each new one gives a line.
//
// They are read as text, because the approval job has no parser for each language. One in a
// string is listed too: that costs a look, and one that is missed hides an exception.

import { GITLEAKS, KINDS } from './comment-kinds.mjs'
import { contentOf, given, kindOf } from './text.mjs'

const LINE_END = /\r\n|[\n\r\u2028\u2029]/

/** Files that hold no text, and lock files, which no comment stands in. */
const NO_TEXT =
  /\.(png|jpe?g|gif|webp|avif|ico|pdf|woff2?|ttf|otf|eot|mp[34]|webm|zip|t?gz|wasm)$|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|uv\.lock)$/i

// ---- the place of a comment, by the layout of the formatter ----

const DECLARES = /\b(?:function\b\*?|const|let|var|class|def)\s+([\w$]+)/
const PROPERTY = /^\s*([\w$]+)\s*[:=]/
const indentOf = (line) => line.search(/\S/)
const closes = (line) => /^\s*[)}\]]/.test(line)
const isComment = (line) =>
  /^\s*(\/[/*]|\*(\s|\/|$)|\{\/\*|<!--|#(\s|$))/.test(line)
const withoutComment = (line) => line.replace(/\/[/*].*/, '').trim()
/** True for a line whose next lines are a part of their own, such as a body. */
const opens = (line) =>
  [line.trim(), withoutComment(line)].some((l) => /([{[]|=>)$/.test(l))
/** A longer expression counts by the line that the comment covers. */
const LONG = 8

/** The line that holds the line `at`, or undefined: the next one up that is further out. */
function lineAround({ lines, at }) {
  let depth = indentOf(lines[at] ?? '')
  // A line such as `}: Args) {` ends a part that a line further up opens.
  let isOpen = false
  for (let i = at - 1; i >= 0 && (depth > 0 || isOpen); i--) {
    const indent = indentOf(lines[i])
    if (indent < 0 || isComment(lines[i])) continue
    if (indent > depth || (indent === depth && !isOpen)) continue
    depth = indent
    isOpen = closes(lines[i])
    if (!isOpen) return i
  }
}

/** The last line of what `at` starts: those further in, and the one that closes it. */
function lastLine({ lines, at }) {
  const depth = indentOf(lines[at] ?? '')
  let last = at
  for (let i = at + 1; i < lines.length; i++) {
    const indent = indentOf(lines[i])
    if (indent < 0 || isComment(lines[i])) continue
    if (indent < depth || (indent === depth && !closes(lines[i]))) break
    last = i
  }
  return last
}

/** The lines of the expression or property around the line `at`, when they are not many. */
function expressionAt({ lines, at }) {
  const around = (line) => lineAround({ lines, at: line })
  let first = at
  for (let i = around(at); i !== undefined && !opens(lines[i]); i = around(i))
    first = i
  const last = Math.max(at, lastLine({ lines, at: first }))
  return last - first < LONG ? { first, last } : { first: at, last: at }
}

/**
 * What holds the line `at`, from the outside in: `where` says it, and `names` holds only
 * the parts that have a name.
 */
function placeOf({ lines, at }) {
  const where = []
  const names = []
  let i = at
  while ((i = lineAround({ lines, at: i })) !== undefined) {
    const [, name] = DECLARES.exec(lines[i]) ?? PROPERTY.exec(lines[i]) ?? []
    if (name) names.unshift(name)
    const text = withoutComment(lines[i])
    // The entries of a list differ by their first line.
    const next = /^[{[(]$/.test(text) ? (lines[i + 1] ?? '').trim() : ''
    where.unshift(name ?? `${text} ${next}`.trim())
  }
  return { where: where.join(' > '), names: names.join(' > ') }
}

/** The expression around the line `at`: its first line, and its text on one line. */
function codeAt({ lines, at }) {
  const { first, last } = expressionAt({ lines, at })
  const text = lines.slice(first, last + 1).join(' ')
  return { first, text: text.replace(/\s+/g, ' ').trim() }
}

/** The code without what a formatter changes: spaces, the last comma, and the quotes. */
const unformatted = (code) =>
  code.replace(
    /"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'|`(?:\\.|[^\\`])*`|\s+|,(?=\s*(?:[)\]}]|$))|;(?=\s*$)/g,
    (part) => {
      if (/^[\s,;]/.test(part)) return ''
      return part.replace(/^'([^"'\\]*)'$/, '"$1"')
    },
  )

// ---- the comments of a file ----

const OPENING = /(?:\/\/+|\/\*+|<!--|#+|^[^\S\n]*\*+)\s*/
const CLOSING = new RegExp(String.raw`\*\/|-->|${LINE_END.source}`)

const patternOf = ({ words, isBare, isAnywhere }) => {
  const opening = isBare ? `(?:${OPENING.source}|^\\s*)` : OPENING.source
  const start = isAnywhere ? `(?:${opening})?` : opening
  return new RegExp(`${start}(${words.source})(?![\\w-])`, `gm${words.flags}`)
}
/** What closes a comment that opens with `start`, or '' for one that ends with its line. */
function closeOf(start) {
  if (/^\s*(\/\*|\*)/.test(start)) return '*/'
  return /^\s*<!--/.test(start) ? '-->' : ''
}

/**
 * The silencing comments of a file, and its lines without them: { found, lines }. A line
 * that gitleaks passes over may hold a secret, so `lines` names it by its content and nothing
 * after this can print it.
 */
function readFile({ file, text }) {
  const kinds = [...KINDS.filter(({ files }) => files.test(file)), GITLEAKS]
  const original = text.split(LINE_END)
  if (NO_TEXT.test(file) || !kinds.some(({ words }) => words.test(text)))
    return { found: [], lines: original }

  const found = kinds.flatMap((kind) =>
    [...text.matchAll(patternOf(kind))].map(({ index, 0: start, 1: words }) => {
      const rest = text.slice(index + start.length)
      const close = closeOf(start)
      const [body] = rest.split(close || CLOSING, 1)
      const end = index + start.length + body.length + close.length
      return { kind, words, body, index, end }
    }),
  )
  let bare = text
  for (const { index, body, end: close } of found) {
    // Text such as `// see /* eslint-disable` seems to go on over code and real comments.
    const isAround = found.some((one) => one.index > index && one.index < close)
    const end = isAround ? close - body.length : close
    // `{` and `}` hold a comment in JSX.
    const more = text[index - 1] === '{' && text[end] === '}' ? 1 : 0
    const [from, to] = [index - more, end + more]
    const blank = bare.slice(from, to).replace(/[^\n\r\u2028\u2029]/g, ' ')
    bare = bare.slice(0, from) + blank + bare.slice(to)
  }
  const lines = bare.split(LINE_END).map((line, i) => {
    if (!GITLEAKS.words.test(original[i]) || !line.trim()) return line
    const [indent] = /^\s*/.exec(line)
    return `${indent}a line that is not shown (${contentOf(line.trim())})`
  })
  return { found, lines }
}

/** The text of a comment without its marks. */
const textOf = (comment) =>
  comment
    .replace(/^\s*(\{?\/\*+|\/\/+|<!--|#+|\*+)/, '')
    .replace(/(\*+\/\}?|-->)\s*$/, '')
    .trim()
const isOneLine = (line) =>
  /^\s*(\/\/|#\s|<!--.*-->\s*$|\{?\/\*.*\*\/\}?\s*$)/.test(line)

/** The reason in the comment lines right above a directive that has none itself. */
function reasonAbove({ lines, at }) {
  let first = at
  while (first > 0 && isOneLine(lines[first - 1])) first--
  return lines.slice(first, at).map(textOf).join(' ')
}
const readPlain = (body) => ({
  rules: [],
  reason: body.replace(/^[\s#:–—-]+/, '').replace(/(\*+\/\}?|-->)\s*$/, ''),
})

/** The first line that a comment covers: `behind` is what follows the comment on its line. */
function lineBelow({ lines, covers, last, behind }) {
  // `}` closes the comment in JSX.
  if (covers === 'here' && !/^\}?$/.test(behind.trim())) return last
  let at = last + 1
  while (at < lines.length - 1 && (isComment(lines[at]) || !lines[at].trim()))
    at++
  return at
}

/** Where a part ends for `rule`: at the end of the same tool that names it, or names none. */
function endOf({ kind, words, rule, rest }) {
  const toolOf = (text) => /^\w+/.exec(text)[0]
  const end = [...rest.matchAll(new RegExp(kind.end, 'g'))].find((found) => {
    const [body] = rest.slice(found.index + found[0].length).split(CLOSING, 1)
    const { rules } = (kind.read ?? readPlain)(body)
    const isOfRule = rules.length === 0 || rules.includes(rule)
    return toolOf(found[0]) === toolOf(words) && isOfRule
  })
  return end?.index
}

/**
 * What a comment silences: { at, code, text, size }. `at` is a line of it, `code` says it
 * in the list, and `text` is the code itself, or undefined for more than one place. `size`
 * tells whether a part with an end grows. The comment is on the lines `own` to `last`, and
 * `rest` is the text of the file after it.
 */
function coveredBy({ kind, words, rule, lines, own, last, rest }) {
  if (kind.end) {
    const end = endOf({ kind, words, rule, rest })
    if (end === undefined)
      return { at: own, code: 'the rest of the file', size: Infinity }
    const part = rest.slice(0, end)
    const count = part.split(LINE_END).slice(1, -1).length
    const size = unformatted(part).length
    return { at: own, code: `the ${count} lines down to its end`, size }
  }
  const covers = kind.covers(words)
  if (covers === 'file') return { at: own, code: 'the whole file' }
  const [behind] = rest.split(LINE_END, 1)
  const at =
    covers === 'line' ? last : lineBelow({ lines, covers, last, behind })
  // `c8 ignore next 3` counts lines.
  const [, count] = /next\s+(\d+)$/.exec(words) ?? []
  if (count) {
    const next = lines.slice(at, at + Number(count)).join('\n')
    return { at: own, code: `the next ${count} lines (${contentOf(next)})` }
  }
  // Alone on a line at the top, `# type: ignore` is for the whole file.
  if (!lines[at]?.trim())
    return { at: own, code: 'its own line only, or the whole file' }
  const { first, text } = codeAt({ lines, at })
  return { at: first, code: `\`${text}\``, text }
}

/**
 * [{ rule, code, text, size, reason, where, names, index }] of one file, an entry for each
 * rule that a comment names. See `coveredBy` and `placeOf`.
 */
export function silencersIn({ file, text }) {
  const { found, lines } = readFile({ file, text })
  const starts = [0]
  for (const { index, 0: end } of text.matchAll(new RegExp(LINE_END, 'g')))
    starts.push(index + end.length)
  const lineAt = (index) => starts.findLastIndex((start) => start <= index)

  return found.flatMap(({ kind, words, body, index, end }) => {
    const [own, last] = [lineAt(index), lineAt(end - 1)]
    const said = (kind.read ?? readPlain)(body.replace(/\s*\*\s/g, ' '))
    const reason = said.reason.trim() || reasonAbove({ lines, at: own })
    const name = words.replace(/\s+/g, ' ')
    const rules = said.rules.length > 0 ? said.rules : [kind.every ?? name]
    return rules.map((rule) => {
      const { at, ...covered } = coveredBy({
        ...{ kind, words, rule, lines, own, last, rest: text.slice(end) },
      })
      return {
        ...{ rule, index, ...covered, ...placeOf({ lines, at }) },
        reason: reason.replace(/\s+/g, ' ').trim(),
      }
    })
  })
}

/** True when the file holds the code of `one` at its place, with or without a comment. */
function holds({ file, text, one }) {
  const { lines } = readFile({ file, text })
  return lines.some((line, at) => {
    const part = line.replace(/\s+/g, ' ').trim()
    if (part === '' || !one.text.includes(part)) return false
    const { first, text: code } = codeAt({ lines, at })
    return (
      unformatted(code) === unformatted(one.text) &&
      placeOf({ lines, at: first }).where === one.where
    )
  })
}

// ---- what a change does to them ----

const placeIn = ({ path, where }) => (where ? `\`${where}\` in ${path}` : path)

/**
 * An exception is its rule, its code and its reason, so it stays the same one when its code
 * moves or gets another layout. One for more than one place belongs to its file.
 */
const exceptionOf = ({ rule, path, code, text, size, reason }) => {
  const place = size === undefined ? code : 'a part'
  const what = text === undefined ? `${path}: ${place}` : unformatted(text)
  return [rule, what, reason].join('\n')
}

/**
 * A line for each comment that a change adds, or gives another rule, reason or code.
 * `isWritten` says which files a sync or a generator writes. The `keys` of a line name its
 * exceptions for an approval that stands. One for more than one place has none.
 */
export function commentChanges({ trees, changes, isWritten }) {
  const { changed, renamed } = changes
  const read = (tree, files) =>
    files
      .filter((file) => !isWritten(file))
      .flatMap((path) =>
        silencersIn({ file: path, text: tree.read(path) }).map((found) => ({
          ...found,
          path,
        })),
      )
  const known = new Set(trees.after.files)
  const nameNow = new Map([...renamed].map(([now, was]) => [was, now]))
  const old = read(
    trees.before,
    trees.before.files.filter((file) => changed.has(file) || !known.has(file)),
  ).map((one) => ({ ...one, path: nameNow.get(one.path) ?? one.path }))
  const now = read(
    trees.after,
    trees.after.files.filter((file) => changed.has(file) || renamed.has(file)),
  )

  /** Takes from `old` the one that is `one`, and is the same in `keys`. */
  const takeOld = (one, ...keys) => {
    const at = old.findIndex(
      (was) =>
        exceptionOf(was) === exceptionOf(one) &&
        (was.size ?? 0) >= (one.size ?? 0) &&
        keys.every((key) => was[key] === one[key]),
    )
    return at < 0 ? undefined : old.splice(at, 1)[0]
  }
  // The code was there before, and only the comment is new to it.
  const wasBare = (one) => {
    const file = renamed.get(one.path) ?? one.path
    const text = trees.before.read(file)
    return one.text !== undefined && text !== null && holds({ file, text, one })
  }
  const elsewhere = now.filter((one) => !takeOld(one, 'path', 'where'))
  const notes = []
  const fresh = elsewhere.filter((one) => {
    const was = wasBare(one) ? undefined : takeOld(one)
    if (was)
      notes.push(
        `${one.rule}: a comment moved with its code from ${placeIn(was)} to ${placeIn(one)}. Read whether its reason still holds there: "${one.reason}"`,
      )
    return !was
  })

  const comments = Map.groupBy(fresh, ({ path, index, code }) =>
    [path, index, code].join('\n'),
  )
  const lines = Map.groupBy(comments.values(), (all) => {
    const [{ path, where, text, code, reason }] = all
    const rules = all.map(({ rule }) => rule).join(', ')
    const place = where ? ` in \`${where}\`` : ''
    const what = `${text === undefined ? 'for' : 'on'} ${code}`
    return `${rules}: ${path}, a comment${place} silences it ${what}.${given(reason)}`
  })
  const exceptions = [...lines].map(([line, all]) => ({
    line: all.length > 1 ? `${line} (${all.length} comments)` : line,
    kind: kindOf(all[0][0].reason),
    keys: all
      .flat()
      .filter(({ text }) => text !== undefined)
      .map((one) => `${exceptionOf(one)}\n${one.names}`),
  }))
  return { lines: [], notes, exceptions }
}
