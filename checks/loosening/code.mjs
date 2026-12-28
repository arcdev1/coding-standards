// Reads the text of a config file or of code as tokens, without running it.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/code.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

const PIECE =
  /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"|[\p{ID_Continue}$]+|=>|\.\.\.|&&|\|\||\?\?|[\s\S]/uy
const PATTERN = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y
// A template, from its start or from the end of a value in it, up to the next value or its end.
const TEMPLATE = /[`}](?:\\[\s\S]|\$(?!\{)|[^`\\$])*(?:`|\$\{)/y
// After one of these a slash starts a regular expression. Elsewhere it divides.
const BEFORE_PATTERN =
  /^([(,=:[!&|?{};+\-*%~^<>]|=>|\.\.\.|&&|\|\||\?\?|return|typeof|case|in|of|void|delete|do|else)$/

const isComment = (piece) => /^\/[/*]/.test(piece)

/** The text in pieces, spaces and comments among them. */
function piecesOf(text) {
  const pieces = []
  const open = []
  let last = ';'
  for (let at = 0; at < text.length;) {
    const next = text.slice(at, at + 2)
    const isPattern =
      next[0] === '/' && !isComment(next) && BEFORE_PATTERN.test(last)
    const isTemplate =
      next[0] === '`' || (next[0] === '}' && open.pop() === '`')
    PATTERN.lastIndex = TEMPLATE.lastIndex = PIECE.lastIndex = at
    const [piece] =
      (isPattern && PATTERN.exec(text)) ||
      (isTemplate && TEMPLATE.exec(text)) ||
      PIECE.exec(text)
    if (isTemplate ? piece.endsWith('${') : piece === '{')
      open.push(isTemplate ? '`' : '{')
    pieces.push(piece)
    at += piece.length
    if (!/^\s/.test(piece) && !isComment(piece)) last = piece
  }
  return pieces
}

/** Code without its comments. */
export const bare = (text) =>
  piecesOf(text)
    .map((piece) => (isComment(piece) ? ' ' : piece))
    .join('')

const PAIRS = { '(': ')', '[': ']', '{': '}' }
const opens = (piece) =>
  Object.hasOwn(PAIRS, piece) || /^[`}][^]*\$\{$/.test(piece)
const closes = (piece) => /^[)\]}]/.test(piece)

/** [{ text, line, depth }], where `line` says that a new line comes before it. */
export function tokensOf(text) {
  const tokens = []
  const open = []
  let line = true
  for (const piece of piecesOf(text)) {
    if (/^\s/.test(piece) || isComment(piece)) {
      line ||= piece.includes('\n')
      continue
    }
    if (closes(piece) && (PAIRS[open.pop()] ?? '}') !== piece[0]) return null
    tokens.push({ text: piece, line, depth: open.length })
    if (opens(piece)) open.push(piece)
    line = false
  }
  return open.length === 0 ? tokens : null
}

/** The tokens as one text, the same however the code is laid out. */
export const textOf = (tokens) =>
  tokens
    .filter(({ text }, i) => text !== ',' || !closes(tokens[i + 1]?.text ?? ''))
    .map(({ text }) => text.replace(/^"([^"'\\]*)"$/, "'$1'"))
    .join(' ')

/** The tokens cut at each `separator` that stands in no bracket. */
export function cut(tokens, separator) {
  const parts = [[]]
  for (const token of tokens)
    if (token.text === separator && token.depth === tokens[0].depth)
      parts.push([])
    else parts.at(-1).push(token)
  return parts.filter((part) => part.length > 0)
}

/** What stands between the first bracket and its end, when that is all there is. */
export function inside(tokens, bracket) {
  const [first] = tokens
  if (first?.text !== bracket) return null
  const end = tokens.findIndex(
    ({ text, depth }, i) =>
      i > 0 && depth === first.depth && text === PAIRS[bracket],
  )
  return end === tokens.length - 1 ? tokens.slice(1, -1) : null
}

const GOES_ON_BEFORE =
  /^([.,(=:?[+\-*/%&|^<>]|=>|&&|\|\||\?\?|as|satisfies)$|^`/
const GOES_ON_AFTER = /^([.,=:?+\-*/%&|^<>!~]|=>|&&|\|\||\?\?|\.\.\.)$/

/** The statements of a file or a block. A new line ends one where the language says so. */
export function statementsOf(tokens) {
  const list = [[]]
  tokens.forEach((token, i) => {
    const isOuter = token.depth === tokens[0].depth
    const last = tokens[i - 1]?.text ?? ';'
    if (isOuter && token.text === ';') return list.push([])
    if (
      isOuter &&
      token.line &&
      !closes(token.text) &&
      !GOES_ON_BEFORE.test(token.text) &&
      !GOES_ON_AFTER.test(last)
    )
      list.push([])
    list.at(-1).push(token)
  })
  return list.filter((statement) => statement.length > 0)
}
