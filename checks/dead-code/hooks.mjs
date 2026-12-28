// The exports of a file that are hooks for tests, for the checks of the Arcnovus coding
// standard: `dead-code` accepts exactly these, and `loosening` asks the owner about each.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/hooks.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

const DOC = /(?<![^\s;{}(,])\/\*\*(?=\s)[^]*?\*\//g
// The tag starts its line, and the reason starts on that line and may go on.
const REASON =
  /(?:^\/\*\*|\n[ \t]*\*?)[ \t]*@internal[ \t]+([^\s*@][^]*?)(?=\r?\n[ \t]*\*?[ \t]*@|\*\/$)/
const BETWEEN = /^(?:\s+|\/\/.*|\/\*[^]*?\*\/)+/
const EXPORTED =
  /^export\s+(default\b)?\s*(?:async\s+|abstract\s+)?(?:(?:function\b\s*\*?|const|let|var|class|enum)\s*([\w$]+))?/

/** [{ name, reason }]: each export right below a doc comment with `@internal` and a reason. */
export function hooksIn(text) {
  return [...text.matchAll(DOC)].flatMap(({ 0: comment, index }) => {
    const [, reason] = REASON.exec(comment) ?? []
    if (!reason) return []
    const rest = text.slice(index + comment.length).replace(BETWEEN, '')
    const [, isDefault, declared] = EXPORTED.exec(rest) ?? []
    const name = isDefault ? 'default' : declared
    if (!name) return []
    return [{ name, reason: reason.replace(/\s*\n[ \t]*\*?\s*/g, ' ').trim() }]
  })
}
