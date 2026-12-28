// Finds each `!` on an item that was looked up by its place or its key: `rows[0]!`,
// `rows.at(0)!`, `rows[0]?.id!`, and `row!` after `const [row] = rows`.
import { join } from 'node:path'

// A generator writes these, and nobody edits them by hand.
const GENERATED = /\.d\.[cm]?ts$|\.gen\.tsx?$|(^|\/)components\/ui\//
// React's hooks that return a pair, whose type says what each item is.
const PAIR_HOOK =
  /^(React\.)?use(State|Reducer|Transition|ActionState|FormState|Optimistic)$/

/** [{ file, line, text }] for the `files` of the app, paths from its folder. */
export function assertedLookups({ ts, app, files }) {
  const own = files.filter((file) => !GENERATED.test(file)).sort()
  // The names alone: no types, no packages and no library.
  const program = ts.createProgram(
    own.map((file) => join(app, file)),
    {
      noLib: true,
      noResolve: true,
      types: [],
      jsx: ts.JsxEmit.Preserve,
      // Two scripts with no import would otherwise share their names.
      moduleDetection: ts.ModuleDetectionKind.Force,
    },
  )
  const checker = program.getTypeChecker()
  return own.flatMap((file) => {
    const source = program.getSourceFile(join(app, file))
    // JavaScript, which has no `!`.
    if (!source) return []
    const isLookup = lookupReader({ ts, checker, source })
    return nodesIn(ts, source)
      .filter((node) => ts.isNonNullExpression(node))
      .filter(({ expression }) => isLookup(expression))
      .map((node) => {
        const start = node.getStart(source)
        return {
          file,
          line: source.getLineAndCharacterOfPosition(start).line + 1,
          text: node.getText(source).replace(/\s+/g, ' '),
        }
      })
  })
}

function nodesIn(ts, source) {
  const nodes = []
  const visit = (node) => {
    nodes.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return nodes
}

/** A function that says whether an expression is an item that may be missing. */
function lookupReader({ ts, checker, source }) {
  const bare = (node) =>
    ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)
      ? bare(node.expression)
      : node

  /** True for a call that returns a tuple: a pair of React's, and `Promise.all([…])`. */
  function givesTuple(node) {
    const call = bare(node)
    if (!ts.isCallExpression(call)) return false
    const name = call.expression.getText(source)
    return (
      PAIR_HOOK.test(name) ||
      (/^Promise\.all(Settled)?$/.test(name) &&
        call.arguments.length === 1 &&
        ts.isArrayLiteralExpression(call.arguments[0]))
    )
  }

  // A fixed name in brackets is a property, not a key that may be missing.
  const isKey = (node) => !ts.isStringLiteralLike(node)

  /** True for `row` in `const [row] = rows` and `const { [id]: row } = byId`. */
  function isItem(binding) {
    if (binding.initializer || binding.dotDotDotToken) return false
    const { parent: pattern, propertyName } = binding
    let holder = pattern.parent
    const isNested = ts.isBindingElement(holder)
    while (ts.isBindingElement(holder)) holder = holder.parent.parent
    // A loop or a parameter does not show whether it takes a tuple apart.
    if (!ts.isVariableDeclaration(holder) || !holder.initializer) return false
    if (ts.isObjectBindingPattern(pattern))
      return (
        propertyName !== undefined &&
        ts.isComputedPropertyName(propertyName) &&
        isKey(propertyName.expression)
      )
    return isNested || !givesTuple(holder.initializer)
  }

  /** The names that a statement such as `row = rows[0]` or `[row] = rows` gives an item. */
  function assignedItems() {
    const items = new Set()
    const add = (name) => {
      if (ts.isIdentifier(name)) items.add(checker.getSymbolAtLocation(name))
    }
    for (const node of nodesIn(ts, source)) {
      if (!ts.isBinaryExpression(node)) continue
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue
      const { left, right } = node
      if (ts.isArrayLiteralExpression(left)) {
        if (!givesTuple(right)) left.elements.forEach(add)
      } else if (ts.isIdentifier(left) && isLookup(right)) add(left)
    }
    return items
  }
  let assigned
  const reading = new Set()

  /** True for `rows[0]?.id` too: it is missing when the row is. */
  function chainsFromLookup(node) {
    if (
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node) &&
      !ts.isCallExpression(node)
    )
      return false
    return node.questionDotToken && isLookup(node.expression)
      ? true
      : chainsFromLookup(node.expression)
  }

  function isLookup(expression) {
    const node = bare(expression)
    if (ts.isElementAccessExpression(node) && isKey(node.argumentExpression))
      return true
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'at'
    )
      return true
    if (!ts.isIdentifier(node)) return chainsFromLookup(node)
    const symbol = checker.getSymbolAtLocation(node)
    const declared = symbol?.declarations?.[0]
    if (!declared) return false
    if (ts.isBindingElement(declared)) return isItem(declared)
    if (!ts.isVariableDeclaration(declared)) return false
    if (declared.initializer) {
      // `var a = a` leads back to itself.
      if (reading.has(declared)) return false
      reading.add(declared)
      const found = isLookup(declared.initializer)
      reading.delete(declared)
      return found
    }
    // Set first, so that a name that is assigned from itself ends the search.
    if (!assigned) {
      assigned = new Set()
      assigned = assignedItems()
    }
    return assigned.has(symbol)
  }
  return isLookup
}
