// What an expression can be, as far as the code says: its fixed words, and the app's own
// constants and functions that it comes from. Nothing is run and no type is resolved.
//
// A value is a list of alternatives, one for each branch:
//   text    the fixed words; what is filled in at run time is left out
//   hole    something is filled in at run time
//   nothing a value that is no text, such as null, true or a comparison
//   built   it is written as fixed words with values between them, or values alone
//   why     what the check could not read
//   via     the constants and functions of the app it passed through, outermost first,
//           each with the words it gives and, as `seen`, the outermost name
//   params  the parameters it is made from, for a caller to fill in

const SAME = new Set(
  'trim trimStart trimEnd toUpperCase toLowerCase toLocaleUpperCase toLocaleLowerCase normalize toString replace replaceAll slice substring filter sort toSorted reverse toReversed'.split(
    ' ',
  ),
)
const ONE_OF = new Set(['find', 'findLast', 'at', 'pop', 'shift'])
/** What finds something on a page by its words. */
const LOCATORS = /^(getBy(Text|Role|Label|Placeholder|Title|AltText)|locator)$/

/** Whether a call finds something on a page by its words. */
export function isLocator({ ts, node }) {
  if (!ts.isPropertyAccessExpression(node.expression)) return false
  const name = node.expression.name.text
  const [options] = node.arguments
  // A list has a filter() too, and gives it a function.
  if (name === 'filter')
    return Boolean(options && ts.isObjectLiteralExpression(options))
  return LOCATORS.test(name)
}

export const hasWord = (text) => /[\p{L}\p{N}#]/u.test(text)

const hole = (more = {}) => ({
  text: '',
  hole: true,
  via: [],
  params: [],
  ...more,
})
const fixed = (text) => ({ text, hole: false, via: [], params: [] })
const nothing = () => ({ ...fixed(''), nothing: true })
const union = (lists) => [...new Set(lists.flat())]

export function makeReader({ source, isStep }) {
  const { ts, parse, fileOf, declarationsOf, exported } = source
  const memo = new Map()
  const pathOf = (node) => node.getSourceFile().fileName
  const isCall = (node, name) =>
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === name

  /** What `node` can be, or its part at `path`, where "*" is any item. */
  function valueOf(node, path = []) {
    const key = path.join('\0')
    if (!memo.has(node)) memo.set(node, new Map())
    const known = memo.get(node)
    if (known.has(key)) return known.get(key)
    // A value made from itself adds nothing new.
    known.set(key, [])
    const value = read(node, path)
    known.set(key, value)
    return value
  }

  /** One value that holds something of each of `nodes`, in a way not read here. */
  function madeOf(nodes, why) {
    const parts = nodes.flatMap((node) => valueOf(node))
    return hole({
      why,
      via: union(parts.map((part) => part.via)),
      params: union(parts.map((part) => part.params)),
    })
  }

  /** The words of several parts, one after the other. */
  function joined(parts) {
    const all = parts.map((part) =>
      typeof part === 'string' ? [fixed(part)] : part,
    )
    const whole = { ...fixed(''), built: true }
    for (const part of all) {
      if (part.length > 0 && part.every(({ text }) => hasWord(text)))
        whole.text += part[0].text
      else if (part.length === 1 && !part[0].hole) whole.text += part[0].text
      else whole.hole = true
      whole.hole ||= part.some((alternative) => alternative.hole)
    }
    whole.via = union(all.flat().map((part) => part.via))
    whole.params = union(all.flat().map((part) => part.params))
    whole.why = all.flat().find((part) => part.why)?.why
    return whole
  }

  function read(node, path) {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isAwaitExpression(node)
    )
      return valueOf(node.expression, path)
    if (ts.isStringLiteralLike(node))
      return path.length > 0 ? [] : [fixed(node.text)]
    if (ts.isNumericLiteral(node)) return [fixed(node.text)]
    if (ts.isTemplateExpression(node))
      return [
        joined([
          node.head.text,
          ...node.templateSpans.flatMap(({ expression, literal }) => [
            valueOf(expression),
            literal.text,
          ]),
        ]),
      ]
    if (ts.isConditionalExpression(node))
      return [...valueOf(node.whenTrue, path), ...valueOf(node.whenFalse, path)]
    if (ts.isBinaryExpression(node)) return readBinary(node, path)
    if (ts.isObjectLiteralExpression(node)) return readObject(node, path)
    if (ts.isArrayLiteralExpression(node)) return readArray(node, path)
    if (ts.isIdentifier(node)) return readName(node, path)
    if (ts.isPropertyAccessExpression(node))
      return readPart(node, [node.name.text, ...path])
    if (ts.isElementAccessExpression(node)) {
      const index = node.argumentExpression
      const isKnown =
        ts.isStringLiteralLike(index) || ts.isNumericLiteral(index)
      return readPart(node, [isKnown ? index.text : '*', ...path])
    }
    if (ts.isCallExpression(node)) return readCall(node, path)
    if (ts.isNewExpression(node))
      return [madeOf(node.arguments ?? [], node.expression.getText())]
    if (ts.isFunctionLike(node)) return returnsOf(node, path)
    if (
      [
        ts.SyntaxKind.NullKeyword,
        ts.SyntaxKind.TrueKeyword,
        ts.SyntaxKind.FalseKeyword,
        ts.SyntaxKind.PrefixUnaryExpression,
        ts.SyntaxKind.TypeOfExpression,
        ts.SyntaxKind.RegularExpressionLiteral,
      ].includes(node.kind)
    )
      return [nothing()]
    return [hole({ why: node.getText().split('\n')[0].slice(0, 60) })]
  }

  function readBinary({ left, operatorToken, right }, path) {
    const {
      PlusToken,
      BarBarToken,
      QuestionQuestionToken,
      AmpersandAmpersandToken,
      EqualsToken,
    } = ts.SyntaxKind
    if (operatorToken.kind === PlusToken)
      return [joined([valueOf(left), valueOf(right)])]
    if (operatorToken.kind === QuestionQuestionToken)
      return [...valueOf(left, path), ...valueOf(right, path)]
    if (operatorToken.kind === BarBarToken)
      return [
        // An empty left side gives way to the right one.
        ...valueOf(left, path)
          .filter(({ text, hole }) => hole || text)
          .map((part) => ({ ...part, neverEmpty: true })),
        ...valueOf(right, path),
      ]
    if (operatorToken.kind === AmpersandAmpersandToken)
      return [nothing(), ...valueOf(right, path)]
    if (operatorToken.kind === EqualsToken) return valueOf(right, path)
    return [nothing()]
  }

  function readObject(node, path) {
    const [first, ...rest] = path
    const every = first === undefined || first === '*'
    return node.properties.flatMap((property) => {
      if (ts.isSpreadAssignment(property))
        return valueOf(property.expression, path)
      if (!every && nameOf(property) !== first) return []
      if (ts.isPropertyAssignment(property))
        return valueOf(property.initializer, rest)
      if (ts.isShorthandPropertyAssignment(property))
        return valueOf(property.name, rest)
      return valueOf(property, rest)
    })
  }

  const nameOf = ({ name }) =>
    name && (ts.isComputedPropertyName(name) ? undefined : name.text)

  function readArray(node, path) {
    const [first, ...rest] = path
    const at = Number(first)
    const hasSpread = node.elements.some(ts.isSpreadElement)
    return node.elements.flatMap((element, i) => {
      if (Number.isInteger(at) && !hasSpread && at !== i) return []
      return ts.isSpreadElement(element)
        ? valueOf(element.expression, ['*', ...rest])
        : valueOf(element, rest)
    })
  }

  function readPart(node, path) {
    if (path.at(-1) === 'length') return [nothing()]
    const found = valueOf(node.expression, path)
    return found.length > 0 ? found : [hole({ why: node.getText() })]
  }

  // ---- names ----

  function readName(id, path) {
    if (id.text === 'undefined') return [nothing()]
    const declarations = declarationsOf(id)
    if (declarations.length === 0) return [hole({ why: id.text })]
    return declarations.flatMap((declaration) =>
      declared({ declaration, path, id }),
    )
  }

  function declared({ declaration, path, id }) {
    if (
      ts.isImportClause(declaration) ||
      ts.isImportSpecifier(declaration) ||
      ts.isNamespaceImport(declaration)
    )
      return imported({ declaration, path, id })
    const value = boundTo(declaration, path)
    return atTop(declaration) ? passing({ value, declaration, path }) : value
  }

  function imported({ declaration, path, id }) {
    const statement = ts.findAncestor(declaration, ts.isImportDeclaration)
    const from = statement.moduleSpecifier.text
    if (ts.isNamespaceImport(declaration))
      return fromModule({ from, node: id, name: path[0], path: path.slice(1) })
    const name = ts.isImportClause(declaration)
      ? 'default'
      : (declaration.propertyName ?? declaration.name).text
    return fromModule({ from, node: id, name, path })
  }

  function fromModule({ from, node, name, path }) {
    const file = fileOf(from, pathOf(node))
    const found = file && name && exported(file, name)
    if (!found) return [hole({ why: `${name ?? 'a name'} from ${from}` })]
    return passing({
      value: boundTo(found.node, path),
      declaration: found.node,
      name: found.name,
      path,
    })
  }

  /** Notes on `value` that it passed through a constant or function of the app. */
  function passing({ value, declaration, name, path }) {
    const file = pathOf(declaration)
    if (isStep(file)) return value
    const own = [name ?? declaration.name?.text, ...path]
      .filter((step) => step !== '*')
      .join('.')
    return (value.length > 0 ? value : [hole()]).map((alternative) => ({
      ...alternative,
      via: [
        {
          file,
          name: own,
          seen: own,
          node: declaration,
          text: alternative.text,
          hole: alternative.hole,
        },
        ...alternative.via.map((entry) => ({ ...entry, seen: own })),
      ],
    }))
  }

  const atTop = (declaration) =>
    declaration.name?.text !== undefined &&
    parse(pathOf(declaration)).own.get(declaration.name.text) === declaration

  /** What a declaration gives its name. */
  function boundTo(declaration, path) {
    if (ts.isBindingElement(declaration)) {
      const pattern = declaration.parent
      const key = ts.isArrayBindingPattern(pattern)
        ? String(pattern.elements.indexOf(declaration))
        : (declaration.propertyName ?? declaration.name).text
      return [
        ...boundTo(
          pattern.parent,
          declaration.dotDotDotToken ? path : [key, ...path],
        ),
        ...(declaration.initializer
          ? valueOf(declaration.initializer, path)
          : []),
      ]
    }
    if (ts.isParameter(declaration)) return readParameter(declaration, path)
    if (ts.isVariableDeclaration(declaration)) {
      const loop = declaration.parent.parent
      if (loop && ts.isForOfStatement(loop))
        return valueOf(loop.expression, ['*', ...path])
      const later = assignmentsTo(declaration)
      const first = declaration.initializer
        ? valueOf(declaration.initializer, path)
        : []
      return [
        // `let out = ''` is where a text starts, and not what it is.
        ...first.filter(({ text, hole }) => hole || text || later.length === 0),
        ...later.flatMap((node) => valueOf(node, path)),
      ]
    }
    if (ts.isEnumDeclaration(declaration))
      return declaration.members
        .filter((member) => !path[0] || nameOf(member) === path[0])
        .flatMap(({ initializer }) =>
          initializer ? valueOf(initializer) : [nothing()],
        )
    if (ts.isClassDeclaration(declaration)) return []
    return valueOf(declaration, path)
  }

  const assigned = new Map()
  /** What a `let` is given after its declaration. */
  function assignmentsTo(declaration) {
    if (!ts.isIdentifier(declaration.name)) return []
    const file = declaration.getSourceFile()
    if (!assigned.has(file)) {
      const found = []
      const visit = (node) => {
        if (
          ts.isBinaryExpression(node) &&
          [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken].includes(
            node.operatorToken.kind,
          ) &&
          ts.isIdentifier(node.left)
        )
          found.push(node)
        ts.forEachChild(node, visit)
      }
      visit(file)
      assigned.set(file, found)
    }
    return assigned
      .get(file)
      .filter(
        ({ left }) =>
          left.text === declaration.name.text &&
          declarationsOf(left).includes(declaration),
      )
      .map(({ right }) => right)
  }

  function readParameter(declaration, path) {
    const fn = declaration.parent
    const call = fn.parent
    // An item of the list that a callback walks over.
    if (
      ts.isCallExpression(call) &&
      call.arguments[0] === fn &&
      ts.isPropertyAccessExpression(call.expression) &&
      fn.parameters[0] === declaration &&
      /^(map|flatMap|forEach|filter|find|some|every)$/.test(
        call.expression.name.text,
      )
    )
      return valueOf(call.expression.expression, ['*', ...path])
    return [
      hole({
        why: declaration.name.getText(),
        params: [{ declaration, path }],
        isParam: true,
      }),
    ]
  }

  // ---- functions ----

  function returnsOf(fn, path) {
    // What the app loads or saves is data, and no text of the source.
    const isAsync = fn.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
    )
    if (!fn.body || (isAsync && !isStep(pathOf(fn)))) return []
    if (!ts.isBlock(fn.body)) return valueOf(fn.body, path)
    const found = []
    const visit = (node) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return
      if (ts.isReturnStatement(node))
        found.push(
          ...(node.expression ? valueOf(node.expression, path) : [nothing()]),
        )
      ts.forEachChild(node, visit)
    }
    visit(fn.body)
    return found
  }

  function readCall(node, path) {
    const { expression: callee, arguments: args } = node
    if (callee.kind === ts.SyntaxKind.ImportKeyword)
      return args[0] && ts.isStringLiteralLike(args[0])
        ? fromModule({
            from: args[0].text,
            node,
            name: path[0],
            path: path.slice(1),
          })
        : [hole({ why: node.getText() })]
    if (ts.isPropertyAccessExpression(callee)) {
      const known = readMethod({ node, callee, args, path })
      if (known) return known
    }
    if (ts.isIdentifier(callee) && callee.text === 'String' && args[0])
      return valueOf(args[0])
    const why = `what ${callee.getText().split('\n')[0]}() gives`
    const isNamed =
      ts.isIdentifier(callee) ||
      ts.isPropertyAccessExpression(callee) ||
      ts.isElementAccessExpression(callee)
    const results = isNamed
      ? filledIn({ node, value: valueOf(callee, path) })
      : []
    if (results.some(({ hole, text }) => !hole || text)) return results
    // A function that shapes an object it is given: defineCopy({ … }).
    if (path.length > 0) {
      const part = args
        .filter(ts.isObjectLiteralExpression)
        .flatMap((arg) => valueOf(arg, path))
      if (part.length > 0) return part
    }
    if (results.length === 0) {
      const receiver = ts.isPropertyAccessExpression(callee)
        ? [callee.expression]
        : []
      return [madeOf([...receiver, ...args], why)]
    }
    const given = madeOf(args)
    return results.map((result) => ({
      ...result,
      why: result.why ?? why,
      via: union([result.via, given.via]),
      params: union([result.params, given.params]),
    }))
  }

  /** `value`, what the called function returns, with the arguments in its parameters. */
  function filledIn({ node, value }) {
    const argumentFor = ({ declaration, path }) => {
      const fn = declaration.parent
      // The parameter of a function around this call is for that function's caller.
      if (ts.findAncestor(node, (at) => at === fn)) return
      const arg = node.arguments[fn.parameters.indexOf(declaration)]
      return arg ? valueOf(arg, path) : []
    }
    return value.flatMap((alternative) => {
      if (alternative.params.length === 0) return [alternative]
      const given = alternative.params.map((param) => ({
        param,
        value: argumentFor(param),
      }))
      const [only] = given
      if (alternative.isParam && only.value)
        return only.value.map((part) => ({
          ...part,
          via: union([alternative.via, part.via]),
        }))
      // Words put into a text with values make it one that has words.
      const words = given
        .filter(({ value }) => value?.length > 0)
        .find(({ value }) => value.every(({ text }) => hasWord(text)))
      return [
        {
          ...alternative,
          text:
            alternative.text +
            (alternative.built && words ? words.value[0].text : ''),
          via: union([
            alternative.via,
            ...given.flatMap(({ value }) => (value ?? []).map((v) => v.via)),
          ]),
          params: union(
            given.map(({ param, value }) =>
              value ? value.flatMap((v) => v.params) : [param],
            ),
          ),
        },
      ]
    })
  }

  /** The methods of strings, lists and Object that keep the words. */
  function readMethod({ node, callee, args, path }) {
    const { name, expression: receiver } = callee
    // The one place that names these words is the locator, which is judged by itself.
    if (isLocator({ ts, node }))
      return [hole({ why: node.getText().split('\n')[0] })]
    if (ts.isIdentifier(receiver) && receiver.text === 'Object' && args[0]) {
      if (name.text === 'values' || name.text === 'freeze')
        return valueOf(args[0], path)
      if (name.text === 'entries' && path[1] === '1')
        return valueOf(args[0], ['*', ...path.slice(2)])
      return [hole({ why: node.getText() })]
    }
    const usual = () => valueOf(receiver, path)
    if (SAME.has(name.text)) {
      const value = usual()
      return value.length > 0 ? value : undefined
    }
    if (/^(startsWith|endsWith|includes|some|every|test)$/.test(name.text))
      return [nothing()]
    if (ONE_OF.has(name.text)) return valueOf(receiver, ['*', ...path])
    if (/^(map|flatMap)$/.test(name.text) && args[0])
      return valueOf(args[0], path[0] === '*' ? path.slice(1) : path)
    if (name.text === 'join') {
      const list = listOf(receiver)
      if (!list) return [madeOf([receiver], node.getText().split('\n')[0])]
      const between = args[0] ? valueOf(args[0]) : ','
      return [
        joined(
          list.elements.flatMap((element, i) => [
            ...(i > 0 ? [between] : []),
            valueOf(ts.isSpreadElement(element) ? element.expression : element),
          ]),
        ),
      ]
    }
  }

  /** The list that `node` is written as, through a filter and a name. */
  function listOf(node) {
    if (ts.isArrayLiteralExpression(node)) return node
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      return listOf(node.expression)
    if (isCall(node, 'filter')) return listOf(node.expression.expression)
    if (ts.isIdentifier(node)) {
      const [declaration] = declarationsOf(node)
      return declaration &&
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer
        ? listOf(declaration.initializer)
        : undefined
    }
  }

  return { valueOf, returnsOf }
}
