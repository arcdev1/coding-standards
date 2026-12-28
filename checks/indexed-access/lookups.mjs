// Finds each `!` on an item that was looked up by its place or its key: `rows[0]!`,
// `rows.at(0)!`, `rows[0]?.id!`, and `row!` after `const [row] = rows`.
import { join } from 'node:path'

const TYPESCRIPT = /\.[cm]?tsx?$/
// A generator writes these, and nobody edits them by hand.
const GENERATED = /\.d\.[cm]?ts$|\.gen\.tsx?$|(^|\/)components\/ui\//
// A hook returns an object or a tuple, whose type says what each item is. These return rows.
const HOOK = /(^|\.)use[A-Z]\w*$/
const ROWS_HOOK = /(^|\.)use(LiveQuery|LoaderData)$/

/** [{ file, line, text }] for the `files` of the app, paths from its folder. */
export function assertedLookups({ ts, app, files }) {
  const own = files
    .filter((file) => TYPESCRIPT.test(file) && !GENERATED.test(file))
    .sort()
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

/**
 * A function that says whether an expression is an item that may be missing. It reads the
 * text and no types, so it takes a list for a list only where the text shows one.
 */
function lookupReader({ ts, checker, source }) {
  const { SyntaxKind } = ts
  const FALLBACKS = [
    SyntaxKind.QuestionQuestionToken,
    SyntaxKind.BarBarToken,
    SyntaxKind.AmpersandAmpersandToken,
  ]
  const WRAPPERS = [
    SyntaxKind.ParenthesizedExpression,
    SyntaxKind.AwaitExpression,
    SyntaxKind.AsExpression,
    SyntaxKind.SatisfiesExpression,
  ]
  const bare = (node) =>
    WRAPPERS.includes(node.kind) ? bare(node.expression) : node

  /** True for a call that returns a tuple, such as `useState()` or `Promise.all([a, b])`. */
  function givesTuple(node) {
    const call = bare(node)
    if (!ts.isCallExpression(call)) return false
    const name = call.expression.getText(source)
    if (HOOK.test(name)) return !ROWS_HOOK.test(name)
    const [list] = call.arguments
    return (
      /^Promise\.all(Settled)?$/.test(name) &&
      list !== undefined &&
      ts.isArrayLiteralExpression(list) &&
      !list.elements.some((element) => ts.isSpreadElement(element))
    )
  }

  // A fixed name in brackets is a property, not a key that may be missing.
  const isKey = (node) => !ts.isStringLiteralLike(node)
  const isKeyName = (name) =>
    name !== undefined &&
    (ts.isNumericLiteral(name) ||
      (ts.isComputedPropertyName(name) && isKey(name.expression)))

  /** True for `row` in `const [row] = rows` and `const { [id]: row } = byId`. */
  function isDeclaredItem(binding) {
    if (binding.initializer || binding.dotDotDotToken) return false
    const { parent: pattern, propertyName } = binding
    let holder = pattern.parent
    const isNested = ts.isBindingElement(holder)
    while (ts.isBindingElement(holder)) holder = holder.parent.parent
    // A loop or a parameter does not show whether it takes a tuple apart.
    if (!ts.isVariableDeclaration(holder) || !holder.initializer) return false
    if (ts.isObjectBindingPattern(pattern)) return isKeyName(propertyName)
    return isNested || !givesTuple(holder.initializer)
  }

  /** The names in `left` that `left = right` gives an item that may be missing. */
  function itemsGiven({ left, right }) {
    if (ts.isIdentifier(left)) return isLookup(right) ? [left] : []
    const inPattern = (pattern, isTuple) => {
      const parts = ts.isArrayLiteralExpression(pattern)
        ? pattern.elements.map((to) => ({ to, isItem: !isTuple }))
        : ts.isObjectLiteralExpression(pattern)
          ? pattern.properties
              .filter((property) => ts.isPropertyAssignment(property))
              .map(({ name, initializer: to }) => ({
                to,
                isItem: isKeyName(name),
              }))
          : []
      return parts.flatMap(({ to, isItem }) =>
        ts.isIdentifier(to) ? (isItem ? [to] : []) : inPattern(to, false),
      )
    }
    return inPattern(left, givesTuple(right))
  }

  /** The variables of the file that an assignment gives an item that may be missing. */
  function readAssigned() {
    const names = nodesIn(ts, source)
      .filter((node) => ts.isBinaryExpression(node))
      .filter((node) => node.operatorToken.kind === SyntaxKind.EqualsToken)
      .flatMap(itemsGiven)
    return new Set(names.map((name) => checker.getSymbolAtLocation(name)))
  }
  let assigned
  // `var a = a` leads back to itself, and so may a name that is assigned.
  const reading = new Set()

  /** True for a variable that holds an item, from its declaration or from later on. */
  function holdsItem(name) {
    const symbol = checker.getSymbolAtLocation(name)
    const declared = symbol?.declarations?.[0]
    if (!declared || reading.has(declared)) return false
    reading.add(declared)
    try {
      if (ts.isBindingElement(declared) && isDeclaredItem(declared)) return true
      if (
        ts.isVariableDeclaration(declared) &&
        declared.initializer &&
        isLookup(declared.initializer)
      )
        return true
      if (!assigned) {
        assigned = new Set()
        assigned = readAssigned()
      }
      return assigned.has(symbol)
    } finally {
      reading.delete(declared)
    }
  }

  /** True for `rows[0]?.id`, which is missing when the row is. */
  function chainsFromLookup(node) {
    if (
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node) &&
      !ts.isCallExpression(node)
    )
      return false
    if (node.questionDotToken && isLookup(node.expression)) return true
    return chainsFromLookup(node.expression)
  }

  function isLookup(expression) {
    const node = bare(expression)
    if (ts.isIdentifier(node)) return holdsItem(node)
    if (ts.isConditionalExpression(node))
      return isLookup(node.whenTrue) || isLookup(node.whenFalse)
    if (ts.isBinaryExpression(node))
      return FALLBACKS.includes(node.operatorToken.kind) && isLookup(node.right)
    if (ts.isElementAccessExpression(node) && isKey(node.argumentExpression))
      return true
    const isAt =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'at'
    return isAt || chainsFromLookup(node)
  }
  return isLookup
}
