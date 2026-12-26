// The addresses that step code and scenarios name.

/** The addresses in the strings, templates and regular expressions of a file. */
export function addressesIn({ ts, path, text }) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const found = []
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (ts.isStringLiteralLike(node)) add(node.text)
    else if (ts.isTemplateExpression(node))
      add(
        node.head.text +
          node.templateSpans.map(({ literal }) => `\0${literal.text}`).join(''),
      )
    else if (ts.isRegularExpressionLiteral(node))
      add(
        node.text
          .replace(/^\/\^?|\$?\/[a-z]*$/g, '')
          .replace(/\\([/.?-])/g, '$1')
          .replace(/\[\^[^\]]*\][+*]|\\w\+|\.[+*]/g, '\0'),
      )
    ts.forEachChild(node, visit)
  }
  const add = (value) => found.push(...addressesOf(value))
  visit(file)
  return found
}

/** The addresses in a text, as [{ address, isEnd }]: `/a/b`, also after a host or a value. */
export function addressesOf(text) {
  return [
    ...text
      .replace(/https?:\/\/[^/\s"'`]*/g, ' ')
      .matchAll(/(?<![\w.#@~/*-])\/(?:[\w\0$.~%*:-]+\/?)*/g),
  ].map(({ 0: address, index, input }) => ({
    address: address
      // `/help${query}`: what follows a name without a slash is no part of the path.
      .replace(/([^/\0])\0[^/]*$/, '$1')
      .replace(/[.:$]+$/, ''),
    isEnd: input[index - 1] === '\0',
  }))
}
