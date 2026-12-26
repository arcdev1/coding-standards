// Works out what an expression of a config file gives when only the variables in `env`
// are set, or whatever is set when `env` is left out. It never runs the file. What it cannot tell is `unknown`, or a HOLE in a text.

export const HOLE = '\u0000'
const MAX_DEPTH = 80
const MAX_VALUES = 64

export function createEvaluator({ ts, definition, env }) {
  const known = (value) => ({ value })
  const UNKNOWN = { unknown: true }
  // What a key of an object holds when the object itself cannot be told.
  const HIDDEN = { unknown: true, hidden: true }
  const NOTHING = known(undefined)
  const isKnown = (v) => 'value' in v

  /** True, false, or undefined when it cannot be told. */
  function truth(v) {
    if (v.unknown) return undefined
    if (!isKnown(v)) return true
    if (typeof v.value === 'string' && v.value.includes(HOLE))
      return v.value.replaceAll(HOLE, '') ? true : undefined
    return Boolean(v.value)
  }

  const asText = (v) =>
    isKnown(v) && typeof v.value !== 'object' ? String(v.value) : HOLE

  const unique = (values) => {
    const seen = new Set()
    const kept = values.filter((v) => {
      const key = isKnown(v) ? `${typeof v.value} ${v.value}` : v
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return kept.length > MAX_VALUES ? [UNKNOWN] : kept
  }

  /** `join` of each pair of values. */
  const pairs = (lefts, rights, join) =>
    unique(lefts.flatMap((a) => rights.map((b) => join(a, b))))

  function same(a, b) {
    if (!isKnown(a) || !isKnown(b)) return UNKNOWN
    if (
      [a, b].some((v) => typeof v.value === 'string' && v.value.includes(HOLE))
    )
      return UNKNOWN
    return known(a.value === b.value)
  }

  const isFunction = (node) =>
    node &&
    (ts.isFunctionDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node))

  /** What a call of `fn` returns; `args` is a list of values for each argument. */
  function call(fn, args, outer) {
    if (outer.depth > MAX_DEPTH || !fn.body) return [UNKNOWN]
    const frame = { fn, args, outer, depth: outer.depth + 1 }
    if (!ts.isBlock(fn.body)) return evaluate(fn.body, frame)
    const { values, ends } = statements(fn.body.statements, frame)
    return unique(ends ? values : [...values, NOTHING])
  }

  /** What a list of statements returns, and whether each path through it ends there. */
  function statements(list, frame) {
    const values = []
    for (const statement of list) {
      const { values: found, ends } = runStatement(statement, frame)
      values.push(...found)
      if (ends) return { values, ends: true }
    }
    return { values, ends: false }
  }

  function runStatement(node, frame) {
    if (ts.isReturnStatement(node))
      return {
        values: node.expression ? evaluate(node.expression, frame) : [NOTHING],
        ends: true,
      }
    if (ts.isThrowStatement(node)) return { values: [], ends: true }
    if (ts.isBlock(node)) return statements(node.statements, frame)
    if (ts.isIfStatement(node)) {
      const tests = evaluate(node.expression, frame).map(truth)
      const none = { values: [], ends: false }
      const branches = []
      if (tests.some((t) => t !== false))
        branches.push(runStatement(node.thenStatement, frame))
      if (tests.some((t) => t !== true))
        branches.push(
          node.elseStatement ? runStatement(node.elseStatement, frame) : none,
        )
      return {
        values: branches.flatMap((b) => b.values),
        ends: branches.every((b) => b.ends),
      }
    }
    // A loop, a switch or a try: any return inside it may be the one.
    const values = []
    const visit = (inner) => {
      if (isFunction(inner)) return
      if (ts.isReturnStatement(inner))
        values.push(...runStatement(inner, frame).values)
      else ts.forEachChild(inner, visit)
    }
    ts.forEachChild(node, visit)
    return { values, ends: false }
  }

  /** What the parameter `declaration` holds, or the part of it that `name` binds. */
  function parameter(declaration, name, frame) {
    let at = frame
    while (at && at.fn !== declaration.parent) at = at.outer
    if (!at) return [UNKNOWN]
    const given = at.args[declaration.parent.parameters.indexOf(declaration)]
    const orDefault = (values, initializer) =>
      values.flatMap((v) =>
        initializer && isKnown(v) && v.value === undefined
          ? evaluate(initializer, at)
          : [v],
      )
    const whole = orDefault(given ?? [NOTHING], declaration.initializer)
    if (ts.isIdentifier(declaration.name)) return whole
    if (!ts.isObjectBindingPattern(declaration.name)) return [UNKNOWN]
    const part = declaration.name.elements.find(
      (e) => ts.isIdentifier(e.name) && e.name.text === name,
    )
    if (!part || part.dotDotDotToken) return [UNKNOWN]
    return orDefault(
      property(whole, (part.propertyName ?? part.name).text),
      part.initializer,
    )
  }

  /** What each `name = …` in the scope of a `let` gives it. */
  function assigned(declaration, frame) {
    const { text } = declaration.name
    const values = declaration.initializer
      ? evaluate(declaration.initializer, frame)
      : []
    const visit = (node, guards) => {
      if (ts.isIfStatement(node)) {
        visit(node.thenStatement, [...guards, [node.expression, false]])
        if (node.elseStatement)
          visit(node.elseStatement, [...guards, [node.expression, true]])
        return
      }
      if (
        ts.isBinaryExpression(node) &&
        ts.isIdentifier(node.left) &&
        node.left.text === text
      ) {
        const plain = node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        const reached = guards.every(([test, never]) =>
          evaluate(test, frame).some((v) => truth(v) !== never),
        )
        if (reached)
          values.push(...(plain ? evaluate(node.right, frame) : [UNKNOWN]))
      }
      ts.forEachChild(node, (child) => visit(child, guards))
    }
    visit(declaration.parent.parent.parent, [])
    return values.length > 0 ? unique(values) : [NOTHING]
  }

  function identifier(node, frame) {
    if (node.text === 'undefined') return [NOTHING]
    const found = definition(node)
    if (!found) return [UNKNOWN]
    if (ts.isParameter(found)) return parameter(found, node.text, frame)
    if (isFunction(found)) return [{ fn: found, frame }]
    if (!ts.isVariableDeclaration(found)) return [UNKNOWN]
    if (!ts.isIdentifier(found.name)) {
      if (!ts.isObjectBindingPattern(found.name) || !found.initializer)
        return [UNKNOWN]
      const part = found.name.elements.find((e) => e.name.text === node.text)
      if (!part || part.dotDotDotToken || part.initializer) return [UNKNOWN]
      return property(
        evaluate(found.initializer, frame),
        (part.propertyName ?? part.name).text,
      )
    }
    if (!(found.parent.flags & ts.NodeFlags.Const))
      return assigned(found, frame)
    return found.initializer ? evaluate(found.initializer, frame) : [UNKNOWN]
  }

  /** What `key` holds in each of `objects`. */
  function property(objects, key) {
    return unique(
      objects.flatMap((object) => {
        if (object.env && !env) return [UNKNOWN]
        if (object.env)
          return Object.hasOwn(env, key) ? [known(env[key])] : [NOTHING]
        if (object.layers) {
          let found = [NOTHING]
          for (const layer of object.layers)
            found = property([layer], key).flatMap((v) =>
              isKnown(v) && v.value === undefined ? found : [v],
            )
          return found
        }
        if (isKnown(object) && object.value === undefined) return [NOTHING]
        if (!object.literal) return [HIDDEN]
        return literalProperty(object, key)
      }),
    )
  }

  /** The values of a key that is there, so none of them is hidden. */
  const given = (values) => values.map((v) => (v.hidden ? UNKNOWN : v))

  function literalProperty({ literal, frame }, key) {
    const found = []
    for (const entry of [...literal.properties].reverse()) {
      if (ts.isSpreadAssignment(entry)) {
        const spread = evaluate(entry.expression, frame).flatMap((v) =>
          // `...(on && { … })` and `...(on ? { … } : {})` spread nothing when off.
          truth(v) === false ? [NOTHING] : property([v], key),
        )
        const absent = (v) => isKnown(v) && v.value === undefined
        found.push(...spread.filter((v) => !absent(v)))
        if (!spread.some(absent)) return found
        continue
      }
      const { name } = entry
      if (ts.isComputedPropertyName(name)) {
        const names = evaluate(name.expression, frame)
        if (names.some((v) => !isKnown(v) || asText(v).includes(HOLE)))
          found.push(UNKNOWN)
        else if (names.some((v) => String(v.value) === key))
          found.push(...given(evaluate(entry.initializer, frame)))
        continue
      }
      if (name.text !== key) continue
      if (ts.isPropertyAssignment(entry))
        return [...found, ...given(evaluate(entry.initializer, frame))]
      if (ts.isShorthandPropertyAssignment(entry))
        return [...found, ...given(identifier(entry.name, frame))]
      return [...found, UNKNOWN]
    }
    return [...found, NOTHING]
  }

  /** Every element that each of `lists` can hold. */
  function elements(lists) {
    return lists.flatMap((list) => {
      if (isKnown(list) && !list.value) return []
      if (list.each) return list.each
      if (!list.array) return [UNKNOWN]
      return list.array.elements.flatMap((node) =>
        ts.isSpreadElement(node)
          ? elements(evaluate(node.expression, list.frame))
          : evaluate(node, list.frame),
      )
    })
  }

  const TEXT_METHODS = {
    trim: (s) => s.trim(),
    toLowerCase: (s) => s.toLowerCase(),
    toUpperCase: (s) => s.toUpperCase(),
    toString: (s) => s,
  }

  function callExpression(node, frame) {
    const { expression: callee } = node
    const args = node.arguments.map((arg) =>
      ts.isSpreadElement(arg) ? [UNKNOWN] : evaluate(arg, frame),
    )
    const apply = (values, given) =>
      unique(
        values.flatMap((v) => (v.fn ? call(v.fn, given, v.frame) : [UNKNOWN])),
      )
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text
      if (callee.expression.getText() === 'Array' && method === 'from')
        return args[1]
          ? [{ each: apply(args[1], [[NOTHING], [UNKNOWN]]) }]
          : [UNKNOWN]
      const test = /^Number\.(isInteger|isFinite|isNaN)$/.exec(callee.getText())
      if (test && args[0])
        return unique(
          args[0].map((v) =>
            isKnown(v) && typeof v.value !== 'string'
              ? known(Number[test[1]](v.value))
              : UNKNOWN,
          ),
        )
      const objects = evaluate(callee.expression, frame)
      if (['map', 'flatMap'].includes(method) && args[0]) {
        const given = elements(objects)
        const mapped = apply(args[0], [given, [UNKNOWN]])
        return [{ each: method === 'map' ? mapped : elements(mapped) }]
      }
      if (method === 'filter') return [{ each: elements(objects) }]
      if (method === 'concat')
        return [{ each: [...elements(objects), ...elements(args.flat())] }]
      if (method === 'join') {
        const separator = args[0]?.[0] ?? known(',')
        const [only] = objects
        if (objects.length !== 1 || !only.array) return [known(HOLE)]
        return only.array.elements
          .map((e) =>
            ts.isSpreadElement(e) ? [UNKNOWN] : evaluate(e, only.frame),
          )
          .reduce((left, right) =>
            pairs(left, right, (a, b) =>
              known(asText(a) + asText(separator) + asText(b)),
            ),
          )
      }
      return unique(
        objects.flatMap((object) => {
          // `env.NAME?.trim()` of a variable that is not set.
          if (isKnown(object) && object.value === undefined) return [NOTHING]
          if (
            isKnown(object) &&
            typeof object.value === 'string' &&
            Object.hasOwn(TEXT_METHODS, method)
          )
            return [known(TEXT_METHODS[method](object.value))]
          return apply(property([object], method), args)
        }),
      )
    }
    if (!ts.isIdentifier(callee)) return [UNKNOWN]
    if (!definition(callee)) {
      const convert = { Boolean, String, Number }[callee.text]
      if (convert && args[0])
        return unique(
          args[0].map((v) => {
            if (convert === Boolean) {
              const value = truth(v)
              return value === undefined ? UNKNOWN : known(value)
            }
            if (convert === String) return known(asText(v))
            return isKnown(v) && !asText(v).includes(HOLE)
              ? known(Number(v.value))
              : UNKNOWN
          }),
        )
      // Playwright's and Vitest's own helpers lay each argument over the one before.
      if (/^(define(Config|Project)|mergeConfig)$/.test(callee.text))
        return args
          .map((values) =>
            values.flatMap((v) =>
              v.fn ? call(v.fn, [[UNKNOWN]], v.frame) : [v],
            ),
          )
          .reduce((low, high) =>
            pairs(low, high, (a, b) => ({ layers: [a, b] })),
          )
      return [UNKNOWN]
    }
    return apply(identifier(callee, frame), args)
  }

  function binary(node, frame) {
    const kinds = ts.SyntaxKind
    const { kind } = node.operatorToken
    const left = evaluate(node.left, frame)
    const right = () => evaluate(node.right, frame)
    const choose = (keeps) =>
      unique(
        left.flatMap((v) => {
          const kept = keeps(v)
          if (kept === undefined) return [v, ...right()]
          return kept ? [v] : right()
        }),
      )
    const not = (v) => (v.unknown ? v : known(!v.value))
    switch (kind) {
      case kinds.AmpersandAmpersandToken:
        return choose((v) => {
          const value = truth(v)
          return value === undefined ? undefined : !value
        })
      case kinds.BarBarToken:
        return choose(truth)
      case kinds.QuestionQuestionToken:
        return choose((v) => {
          if (v.unknown) return undefined
          return !isKnown(v) || (v.value !== undefined && v.value !== null)
        })
      case kinds.EqualsEqualsToken:
      case kinds.EqualsEqualsEqualsToken:
        return pairs(left, right(), same)
      case kinds.ExclamationEqualsToken:
      case kinds.ExclamationEqualsEqualsToken:
        return pairs(left, right(), (a, b) => not(same(a, b)))
      case kinds.PlusToken:
        return pairs(left, right(), (a, b) => {
          if ([a, b].every((v) => typeof v.value === 'number'))
            return known(a.value + b.value)
          return [a, b].some((v) => typeof v.value === 'string')
            ? known(asText(a) + asText(b))
            : UNKNOWN
        })
      default:
        return [UNKNOWN]
    }
  }

  /** Every value `node` can have: { value }, { literal }, { array }, { fn }, { unknown }. */
  function evaluate(node, frame) {
    if (frame.depth > MAX_DEPTH) return [UNKNOWN]
    const at = { ...frame, depth: frame.depth + 1 }
    const next = (inner) => evaluate(inner, at)
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAwaitExpression(node)
    )
      return next(node.expression)
    if (ts.isStringLiteralLike(node)) return [known(node.text)]
    if (ts.isNumericLiteral(node)) return [known(Number(node.text))]
    if (node.kind === ts.SyntaxKind.TrueKeyword) return [known(true)]
    if (node.kind === ts.SyntaxKind.FalseKeyword) return [known(false)]
    if (node.kind === ts.SyntaxKind.NullKeyword) return [known(null)]
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce(
        (texts, span) =>
          pairs(texts, next(span.expression), (a, b) =>
            known(a.value + asText(b) + span.literal.text),
          ),
        [known(node.head.text)],
      )
    if (ts.isObjectLiteralExpression(node))
      return [{ literal: node, frame: at }]
    if (ts.isArrayLiteralExpression(node)) return [{ array: node, frame: at }]
    if (isFunction(node)) return [{ fn: node, frame: at }]
    if (ts.isConditionalExpression(node))
      return unique(
        next(node.condition).flatMap((test) => {
          const value = truth(test)
          return [
            ...(value === false ? [] : next(node.whenTrue)),
            ...(value === true ? [] : next(node.whenFalse)),
          ]
        }),
      )
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    )
      return unique(
        next(node.operand).map((v) => {
          const value = truth(v)
          return value === undefined ? UNKNOWN : known(!value)
        }),
      )
    if (ts.isBinaryExpression(node)) return binary(node, at)
    if (ts.isIdentifier(node)) return identifier(node, at)
    if (ts.isPropertyAccessExpression(node)) {
      if (node.getText() === 'process.env') return [{ env: true }]
      return property(next(node.expression), node.name.text)
    }
    if (ts.isElementAccessExpression(node)) {
      const keys = next(node.argumentExpression)
      if (keys.some((k) => !isKnown(k) || asText(k).includes(HOLE)))
        return [UNKNOWN]
      const objects = next(node.expression)
      return unique(keys.flatMap((k) => property(objects, String(k.value))))
    }
    if (ts.isCallExpression(node)) return callExpression(node, at)
    return [UNKNOWN]
  }

  return {
    evaluate: (node) => {
      const values = evaluate(node, { depth: 0 })
      return values.flatMap((v) =>
        v.fn ? call(v.fn, [[UNKNOWN]], v.frame) : [v],
      )
    },
    elements: (values) =>
      // A single object stands for a list of one.
      values.flatMap((v) => (v.literal || v.layers ? [v] : elements([v]))),
    property,
    truth,
  }
}
