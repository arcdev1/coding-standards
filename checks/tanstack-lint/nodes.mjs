// What the rules of index.mjs and owner.mjs ask about a piece of code.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.

/** The expression inside `x!`, `x as T`, `x satisfies T` and `a?.b`. */
export function bare(node) {
  while (
    node &&
    /^(TS(NonNull|As|Satisfies)Expression|ChainExpression)$/.test(node.type)
  )
    node = node.expression
  return node
}

/** The text of a string, or of a template with nothing to fill in. */
export function textOf(node) {
  if (node?.type === 'TemplateLiteral' && node.quasis.length === 1)
    return node.quasis[0].value.cooked
  return typeof node?.value === 'string' ? node.value : undefined
}

export const isFunction = (node) =>
  /^(FunctionDeclaration|(Arrow)?FunctionExpression)$/.test(node.type)

/** The functions around a node, nearest first. */
export function functionsAround(node) {
  const found = []
  for (let parent = node.parent; parent; parent = parent.parent)
    if (isFunction(parent)) found.push(parent)
  return found
}

/** The variable a name stands for, or undefined for a global. */
export function variableOf(node, context) {
  for (
    let scope = context.sourceCode.getScope(node);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name)
    if (variable) return variable
  }
  return undefined
}
