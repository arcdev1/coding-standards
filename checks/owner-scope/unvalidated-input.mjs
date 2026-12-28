// An entry whose input nobody checks (§8): its validator only gives its argument back, or
// a route handler hands the body on, and no function behind it checks the input either.
//
// `.validator((data: OrderPayload) => data)` type-checks and checks nothing, because a
// type is gone when the request arrives. An entry with a schema is left alone, and so is
// one whose service parses the input itself.

const METHODS =
  /^((safeP|p)arse(Async)?|validate\w*|assert|check|decode|verify\w*|constructEvent)$/i
const FUNCTIONS = /^((safeP|p)arse(Async)?|validate\w*|verify\w*)$/
const BODY = /^(json|formData|text)$/

export function unvalidatedInputs({ ts, edges, reader }) {
  const { trace } = reader

  /** Whether a function, or one of the app's that it calls, does what `matches` says. */
  const does = (matches, { node, source }, seen = new Set()) => {
    if (seen.has(node)) return false
    seen.add(node)
    const visit = (n) => {
      if (matches(n)) return true
      if (ts.isCallExpression(n)) {
        const target = trace(n.expression, source)
        if (
          target?.declared &&
          ts.isFunctionLike(target.declared) &&
          does(matches, { node: target.declared, source: target.source }, seen)
        )
          return true
      }
      return ts.forEachChild(n, visit) || false
    }
    return ts.forEachChild(node, visit) || false
  }

  /**
   * A schema at work, a signature that is verified, or a check by hand of what a value is.
   * A function of the app that only has such a name is no proof: `assertReachable(order)`
   * can be a rule of the domain. Its own code is read instead.
   */
  const isCheck = (n) => {
    if (ts.isTypeOfExpression(n))
      return !/^(window|document|process)$/.test(n.expression.getText())
    if (!ts.isCallExpression(n)) return false
    const { expression } = n
    const written = expression.getText()
    if (written === 'Array.isArray') return true
    if (/^(JSON|Date|Number|URL|path)\./.test(written)) return false
    return ts.isPropertyAccessExpression(expression)
      ? METHODS.test(expression.name.text)
      : FUNCTIONS.test(written)
  }
  /** A validator that calls nothing and throws nothing cannot refuse anything. */
  const checksNothing = ({ node, source }) => {
    const validator = reader.resolve(node, source)
    if (!ts.isFunctionLike(validator.node)) return false
    const visit = (n) =>
      ts.isCallExpression(n) ||
      ts.isNewExpression(n) ||
      ts.isThrowStatement(n) ||
      ts.forEachChild(n, visit) ||
      false
    return validator.node.body !== undefined && !visit(validator.node.body)
  }
  const usesData = ({ node }) => {
    if (!ts.isFunctionLike(node)) return false
    const [parameter] = node.parameters
    if (!parameter) return false
    if (ts.isObjectBindingPattern(parameter.name))
      return parameter.name.elements.some(
        (el) => (el.propertyName ?? el.name).getText() === 'data',
      )
    const visit = (n) =>
      (ts.isPropertyAccessExpression(n) &&
        n.expression.getText() === parameter.name.getText() &&
        n.name.text === 'data') ||
      ts.forEachChild(n, visit) ||
      false
    return visit(node.body)
  }
  const readsBody = (n) =>
    ts.isCallExpression(n) &&
    ts.isPropertyAccessExpression(n.expression) &&
    BODY.test(n.expression.name.text) &&
    /\b(request|req)$/.test(n.expression.expression.getText())
  const givesInput = (n) =>
    ts.isCallExpression(n) &&
    n.arguments.some(
      (arg) =>
        ts.isObjectLiteralExpression(arg) &&
        arg.properties.some((p) => p.name?.getText() === 'input'),
    )

  const whyOf = ({ serverFn, takes = [], handler }) => {
    if (!handler || does(isCheck, handler)) return
    if (serverFn) {
      if (!usesData(handler)) return
      if (takes.length === 0) return 'it reads `data` and has no validator'
      return takes.every(checksNothing)
        ? 'its validator only gives its argument back, and a type checks nothing when the request arrives'
        : undefined
    }
    return does(readsBody, handler) && does(givesInput, handler)
      ? 'its handler reads the body and hands it on'
      : undefined
  }

  return edges
    .filter(({ forTests }) => !forTests)
    .flatMap((edge) => {
      const why = whyOf(edge)
      const { at, name, path, line } = edge
      return why
        ? [
            {
              rule: 'standards/unvalidated-input',
              at,
              path,
              line,
              problem: `nobody checks what the client sends to ${name}: ${why}`,
              fix: 'Give it the shared schema, as .validator(orderSchema), or parse the input in the service (§8). If any value is safe there',
            },
          ]
        : []
    })
}
