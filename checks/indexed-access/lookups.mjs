// Finds each `!` on an item that was looked up by its place or its key: `rows[0]!`,
// `rows.at(0)!`, and `row!` after `const [row] = rows`.
import { join } from 'node:path'

// A generator writes these, and nobody edits them by hand.
const GENERATED = /\.d\.[cm]?ts$|\.gen\.tsx?$|(^|\/)components\/ui\//

/** [{ file, line, text }] for the `files` of the app, paths from its folder. */
export function assertedLookups({ ts, app, files }) {
  const own = files.filter((file) => !GENERATED.test(file)).sort()
  // The names alone: no types, no packages and no library.
  const program = ts.createProgram(
    own.map((file) => join(app, file)),
    { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve },
  )
  const checker = program.getTypeChecker()
  const isLookup = lookupReader({ ts, checker })
  return own.flatMap((file) => {
    const source = program.getSourceFile(join(app, file))
    const found = []
    const visit = (node) => {
      if (ts.isNonNullExpression(node) && isLookup(node.expression)) {
        const { line } = source.getLineAndCharacterOfPosition(
          node.getStart(source),
        )
        const text = node.getText(source).replace(/\s+/g, ' ')
        found.push({ file, line: line + 1, text })
      }
      ts.forEachChild(node, visit)
    }
    if (source) visit(source)
    return found
  })
}

function lookupReader({ ts, checker }) {
  const bare = (node) =>
    node && (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node))
      ? bare(node.expression)
      : node

  /** True for a call whose list has a type for each item: a hook, and Promise.all. */
  function givesTuple(node) {
    const call = bare(node)
    return (
      ts.isCallExpression(call) &&
      /(^|\.)use[A-Z]\w*$|^Promise\.all(Settled)?$/.test(
        call.expression.getText(),
      )
    )
  }

  /** True for `row` in `const [row] = rows`, also inside a larger pattern. */
  function isItem(binding) {
    if (!ts.isBindingElement(binding)) return false
    if (!ts.isArrayBindingPattern(binding.parent)) return false
    if (binding.initializer || binding.dotDotDotToken) return false
    const holder = binding.parent.parent
    if (ts.isBindingElement(holder)) return true
    return (
      ts.isVariableDeclaration(holder) &&
      holder.initializer !== undefined &&
      !givesTuple(holder.initializer)
    )
  }

  return function isLookup(expression) {
    const node = bare(expression)
    // A fixed name in brackets is a property, not a key that may be missing.
    if (ts.isElementAccessExpression(node))
      return !ts.isStringLiteralLike(node.argumentExpression)
    if (ts.isCallExpression(node))
      return (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'at'
      )
    if (!ts.isIdentifier(node)) return false
    const [declared] = checker.getSymbolAtLocation(node)?.declarations ?? []
    if (!declared) return false
    if (ts.isVariableDeclaration(declared) && declared.initializer)
      return isLookup(declared.initializer)
    return isItem(declared)
  }
}
