// Which ids an entry takes from its caller, read from its validator, its address and its
// handler.
//
// An id is told by the name of its key, such as `id`, `orderId` or `order_ids`, by a schema
// such as z.uuid(), or by standing alone, as in .validator(z.string()). A constant, a
// function and a type are followed to where the app declares them. What cannot be followed
// counts as an id, so that it is looked at.

const ID = /^(ids?|IDs?|uuid)$|[a-z0-9](I[dD]s?|Uuid)$|_ids?$/
const ID_SCHEMA = /^(uuid|guid|cuid2?|ulid|nanoid|xid|ksuid)(v\d)?$/
// It is random by its nature, and names no record.
const RANDOM = /(key|token|nonce)$/i
const ACCOUNT =
  /^(account|organi[sz]ation|org|tenant|workspace|user|person|owner)(_ids?|I[dD]s?)$/
/** Schemas of one value, and those that hold another one. */
const VALUE = /^(string|number|bigint|int|int32|int64|email|url)$/
const HOLDER = /^(array|set|optional|nullable|nullish|pipe|union)$/
/** Methods whose arguments say something about a value, and hold no other schema. */
const DETAILS =
  /^(refine|superRefine|transform|overwrite|check|min|max|length|size|regex|includes|startsWith|endsWith|gte?|lte?|multipleOf|default|prefault|catch|describe|meta|brand|register|enum|nativeEnum|literal)$/
/** Methods of a list that hand each part of it to a callback. */
const LIST_METHODS =
  /^(map|flatMap|forEach|filter|find|findLast|findIndex|some|every|sort|toSorted|reduce|reduceRight)$/
/** Methods of a text, a number, a list, a file or a date that lead to no key. */
const PLAIN_METHODS =
  /^(trim|trimStart|trimEnd|to(Lower|Upper)Case|normalize|split|replace|replaceAll|startsWith|endsWith|includes|indexOf|match|test|padStart|padEnd|substring|charAt|join|toString|toFixed|toISOString|getTime|arrayBuffer|bytes|text|stream)$/
/** Methods that make a schema of an object, from its fields or from another one. */
const SHAPES =
  /^(object|strictObject|looseObject|extend|safeExtend|merge|pick|omit)$/
const PARSES = /^(safeParse|parse|assert|check)(Async)?$/

export function inputReader({ ts, parse, fileOf, reader, accounts }) {
  const { resolve, keyOf, returnedBy } = reader
  const unknown = (node) => [{ why: node.getText().slice(0, 60) }]

  /** The methods of `a.b().c()` from the last to the first, with their arguments. */
  const chainOf = (node) => {
    const chain = []
    while (ts.isCallExpression(node)) {
      const { expression, arguments: args } = node
      const isMethod = ts.isPropertyAccessExpression(expression)
      const name = isMethod ? expression.name : expression
      chain.push({ method: name.getText(), args })
      if (!isMethod) break
      node = expression.expression
    }
    return chain
  }
  const isIdSchema = (written, from) => {
    const { node, source } = resolve(written, from)
    return chainOf(node).some(
      ({ method, args }) =>
        ID_SCHEMA.test(method) ||
        (HOLDER.test(method) && args.some((arg) => isIdSchema(arg, source))),
    )
  }
  /** A schema of a value that has no key, as z.string(). */
  const isBare = (written, from) => {
    const { node, source } = resolve(written, from)
    const first = chainOf(node).at(-1)
    if (!first) return false
    return HOLDER.test(first.method)
      ? first.args.some((arg) => isBare(arg, source))
      : VALUE.test(first.method) || ID_SCHEMA.test(first.method)
  }

  /** `z`, and `z.iso` and `z.coerce`. */
  const isOfPackage = (node, source) => {
    while (ts.isPropertyAccessExpression(node)) node = node.expression
    return (
      ts.isIdentifier(node) &&
      source.imports.has(node.text) &&
      resolve(node, source).node === node
    )
  }

  /**
   * Each key of a schema, at any depth: [{ name, isId, top, field }], or { why } for a part
   * unread. `field` is the node that declares the key.
   * `top` is the key of the outermost object that it is in, which `pick` and `omit` name.
   */
  const keysOf = (written, from, seen = []) => {
    const { node, source } = resolve(written, from)
    if (seen.includes(node)) return []
    const inside = (part) => keysOf(part, source, [...seen, node])

    if (ts.isFunctionLike(node)) return keysOfFunction(node, source)
    if (ts.isObjectLiteralExpression(node))
      return node.properties.flatMap((p) => {
        if (ts.isSpreadAssignment(p)) return inside(p.expression)
        const name = p.name && keyOf(p)
        if (name === undefined) return unknown(p)
        const value = p.initializer ?? p.name
        const isId = isIdSchema(value, source) && !RANDOM.test(name)
        return [{ name, isId, field: p }, ...inside(value)].map((key) => ({
          ...key,
          top: name,
        }))
      })
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(inside)
    if (ts.isCallExpression(node))
      return keysOfCall({ node, source, seen: [...seen, node] })
    if (ts.isPropertyAccessExpression(node)) {
      const { expression: owner, name } = node
      // The key that gets `order.shape.note` has its own name.
      if (owner.name?.text === 'shape')
        return onlyFields(inside(owner).filter(({ top }) => top === name.text))
      if (['shape', 'element', 'options'].includes(name.text))
        return inside(owner)
      const held = resolve(owner, source)
      const value =
        ts.isObjectLiteralExpression(held.node) &&
        held.node.properties.find((p) => p.name && keyOf(p) === name.text)
      return value?.initializer
        ? keysOf(value.initializer, held.source, [...seen, node])
        : unknown(node)
    }
    if (ts.isIdentifier(node)) {
      const isGlobal =
        /^([A-Z]|undefined$)/.test(node.text) &&
        node.text !== 'FormData' &&
        !source.imports.has(node.text)
      return isGlobal ? [] : unknown(node)
    }
    return ts.isLiteralExpression(node) || isKeyword(node) ? [] : unknown(node)
  }
  /** Keys that say which field of a schema is taken, and nothing for the other rules. */
  const onlyFields = (keys) =>
    keys.flatMap(({ field, top }) => (field ? [{ field, top }] : []))
  const isSaid = ({ name, why }) => name !== undefined || why !== undefined
  const isKeyword = ({ kind }) =>
    [
      ts.SyntaxKind.TrueKeyword,
      ts.SyntaxKind.FalseKeyword,
      ts.SyntaxKind.NullKeyword,
    ].includes(kind)

  const keysOfCall = ({ node, source, seen }) => {
    const inside = (part) => keysOf(part, source, seen)
    const { expression, arguments: args } = node
    const parts = args.filter((arg) => !ts.isFunctionLike(arg))
    if (!ts.isPropertyAccessExpression(expression)) {
      const made = resolve(expression, source)
      if (!ts.isFunctionLike(made.node))
        return args.length > 0 ? parts.flatMap(inside) : unknown(node)
      const returned = returnedBy(made.node)
      if (seen.includes(CODE) && !isShape(returned, made.source))
        return parts.flatMap(inside)
      return [
        ...(returned ? keysOf(returned, made.source, seen) : unknown(node)),
        ...parts.flatMap(inside),
      ]
    }
    const target = expression.expression
    const method = expression.name.text
    // z.lazy(() => schema)
    if (method === 'lazy' && ts.isFunctionLike(args[0]))
      return returnedBy(args[0]) ? inside(returnedBy(args[0])) : unknown(node)
    const base = isOfPackage(target, source) ? [] : inside(target)
    if ((method === 'pick' || method === 'omit') && args[0]) {
      const mask = inside(args[0])
      const listed = new Set(mask.map(({ name }) => name))
      const isKept = ({ top }) =>
        top === undefined || listed.has(top) === (method === 'pick')
      return [
        ...base.filter(isKept),
        // A mask that cannot be read may name any of the others.
        ...(method === 'pick' && mask.some(({ why }) => why)
          ? onlyFields(base.filter((key) => !isKept(key)))
          : []),
      ]
    }
    const isDetail = [DETAILS, VALUE, ID_SCHEMA].some((names) =>
      names.test(method),
    )
    return isDetail ? base : [...base, ...parts.flatMap(inside)]
  }

  /** What a function takes that checks the input: `(data: { id: string }) => data`. */
  const keysOfFunction = (node, source) => {
    const [parameter] = node.parameters
    if (!parameter) return []
    const { name, type } = parameter
    const typed = type && keysOfType(type, source)
    if (typed?.isBare) return [{ name: name.getText(), isId: true }]
    if (typed?.keys) return typed.keys
    const keys = ts.isObjectBindingPattern(name)
      ? name.elements.map((el) => ({
          name: (el.propertyName ?? el.name).getText(),
        }))
      : keysOfBody({ node, source, data: name.text })
    return keys.some(isSaid) ? keys : [...keys, ...unknown(node)]
  }

  /**
   * Stands in `seen` while schemasIn() reads code. It follows each function by itself, once.
   * From here each call would be followed again, and mappers that call mappers have no end.
   */
  const CODE = {}
  const isShape = (written, from) =>
    written !== undefined &&
    chainOf(resolve(written, from).node).some(
      ({ method }) => SHAPES.test(method) || HOLDER.test(method),
    )
  const read = new Map()
  /**
   * The fields of each schema that a piece of code names, and the functions of the app that
   * it calls. A schema that is made there counts as a whole, so that `omit` holds.
   */
  const schemasIn = ({ node, source }) => {
    if (read.has(node)) return read.get(node)
    const found = { fields: [], calls: [] }
    read.set(node, found)
    const visit = (part) => {
      if (ts.isCallExpression(part)) {
        const { expression, arguments: args } = part
        const [last, ...rest] = chainOf(part)
        found.fields.push(...onlyFields(keysOf(part, source, [CODE])))
        // One without an argument, as getSession(), does not get the input.
        // `withUser(postOrder)` calls what it gets.
        if (args.length > 0)
          found.calls.push(
            ...[expression, ...args]
              .map((one) => resolve(one, source))
              .filter((one) => ts.isFunctionLike(one.node)),
          )
        if (SHAPES.test(last.method)) return
        if (rest.some(({ method }) => SHAPES.test(method)))
          return args.forEach(visit)
      }
      ts.forEachChild(part, visit)
    }
    visit(node)
    return found
  }
  /** Those of the code, and of every function that it leads to. */
  const fieldsFrom = (code) => {
    const seen = new Set()
    const next = [...code]
    const fields = []
    for (const one of next) {
      if (seen.has(one.node)) continue
      seen.add(one.node)
      const { fields: own, calls } = schemasIn(one)
      fields.push(...own)
      next.push(...calls)
    }
    return fields.map(({ field }) => field)
  }

  /** What a body reads: `schema.parse(data)`, `data.get('id')` and `data.id`. */
  const keysOfBody = ({ node, source, data }) => {
    const found = []
    const visit = (part) => {
      if (
        ts.isCallExpression(part) &&
        ts.isPropertyAccessExpression(part.expression)
      ) {
        const { expression, name } = part.expression
        const [first] = part.arguments
        if (PARSES.test(name.text)) found.push(...keysOf(expression, source))
        if (/^(get|getAll)$/.test(name.text) && first)
          found.push(
            ...(ts.isStringLiteralLike(first)
              ? [{ name: first.text }]
              : unknown(part)),
          )
      } else if (
        ts.isPropertyAccessExpression(part) &&
        part.expression.getText() === data &&
        !ts.isCallExpression(part.parent)
      )
        found.push({ name: part.name.text })
      ts.forEachChild(part, visit)
    }
    ts.forEachChild(node, visit)
    return found
  }

  /** { keys }, { isBare } for a string or a number, or {} for a type that says nothing. */
  const keysOfType = (type, source, seen = []) => {
    const { StringKeyword, NumberKeyword } = ts.SyntaxKind
    if ([StringKeyword, NumberKeyword].includes(type.kind))
      return { isBare: true }
    if (seen.includes(type)) return { keys: [] }
    const inside = (part) => keysOfType(part, source, [...seen, type])
    const all = (parts) => {
      const read = parts.map(inside)
      if (read.some(({ isBare }) => isBare)) return { isBare: true }
      const known = read.filter(({ keys }) => keys)
      return known.length > 0 ? { keys: known.flatMap(({ keys }) => keys) } : {}
    }
    const ofMembers = (members) => ({
      keys: members.flatMap((member) =>
        member.name && member.type
          ? [{ name: keyOf(member) }, ...(inside(member.type).keys ?? [])]
          : unknown(member),
      ),
    })
    if (ts.isTypeLiteralNode(type)) return ofMembers(type.members)
    if (ts.isArrayTypeNode(type)) return inside(type.elementType)
    if (ts.isParenthesizedTypeNode(type)) return inside(type.type)
    if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type))
      return all(type.types)
    if (ts.isTypeQueryNode(type) && ts.isIdentifier(type.exprName))
      return { keys: keysOf(type.exprName, source) }
    if (!ts.isTypeReferenceNode(type)) return {}
    const args = [...(type.typeArguments ?? [])]
    if (!ts.isIdentifier(type.typeName) || args.length > 0) return all(args)
    const declared = declaredType(type.typeName.text, source)
    if (!declared) return {}
    const { node, source: home } = declared
    if (ts.isTypeAliasDeclaration(node))
      return keysOfType(node.type, home, [...seen, type])
    const parents = (node.heritageClauses ?? []).flatMap(({ types }) =>
      types.flatMap(({ expression }) => {
        const parent = declaredType(expression.getText(), home)
        return parent && ts.isInterfaceDeclaration(parent.node)
          ? parent.node.members
          : []
      }),
    )
    return ofMembers([...node.members, ...parents])
  }

  /** Where the app declares a type: { node, source }, or undefined. */
  const declaredType = (name, source, seen = []) => {
    const node = source.node.statements.find(
      (statement) =>
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name,
    )
    if (node) return { node, source }
    const listed = source.exports.get(name)
    const from = listed?.from
      ? listed
      : source.imports.get(listed?.name ?? name)
    const paths = (
      from ? [from] : source.stars.map((star) => ({ from: star, name }))
    )
      .map(({ from: module, name: there }) => ({
        path: fileOf(module, source.path),
        there,
      }))
      .filter(({ path }) => path && !seen.includes(path))
    for (const { path, there } of paths) {
      const found = declaredType(there, parse(path), [...seen, path])
      if (found) return found
    }
  }

  // ---- routes ----

  /**
   * What a handler reads of the request beyond its headers, as keys, or { why } where any of
   * it goes on in a way that this check cannot follow.
   */
  const requestKeys = ({ node, source }) => {
    const unread = [{ why: 'what it reads from the request' }]
    if (ts.isCallExpression(node))
      return node.arguments.flatMap((arg) => {
        const inner = resolve(arg, source)
        return ts.isFunctionLike(inner.node) ? requestKeys(inner) : []
      })
    if (!ts.isFunctionLike(node)) return unread
    const [parameter] = node.parameters
    if (!parameter) return []
    /** The keys of each use of a name. `requestOf` gives the request there, if it is one. */
    const usesOf = (name, isHarmless, requestOf) => {
      const found = []
      const visit = (part) => {
        const isIt =
          ts.isIdentifier(part) && part.text === name && isValue(part)
        if (isIt && !isHarmless(part.parent)) {
          const request = requestOf(part)
          found.push(
            ...((request && keysOfRead(request, node.body, source)) ?? unread),
          )
        }
        ts.forEachChild(part, visit)
      }
      visit(node.body)
      return found
    }
    const isPart = (parent, names) =>
      ts.isPropertyAccessExpression(parent) && names.includes(parent.name.text)
    const PLAIN = ['headers', 'method', 'signal']
    if (ts.isIdentifier(parameter.name))
      return usesOf(
        parameter.name.text,
        (parent) =>
          isPart(parent, ['context', 'params', 'pathname']) ||
          (isPart(parent, ['request']) && isPart(parent.parent, PLAIN)),
        ({ parent }) => (isPart(parent, ['request']) ? parent : undefined),
      )
    return parameter.name.elements.flatMap((el) => {
      const key = (el.propertyName ?? el.name).getText()
      if (key !== 'request' && !el.dotDotDotToken) return []
      if (!ts.isIdentifier(el.name)) return unread
      return usesOf(
        el.name.text,
        (parent) => isPart(parent, PLAIN),
        (part) => (el.dotDotDotToken ? undefined : part),
      )
    })
  }
  /** The keys of `request.json()`, `request.url` and so on, or undefined. */
  const keysOfRead = (request, scope, source) => {
    const read = request.parent
    if (!ts.isPropertyAccessExpression(read) || read.expression !== request)
      return undefined
    const found = keysOfValue({ scope, source })
    if (read.name.text === 'url') return found(read)
    return /^(text|json|formData)$/.test(read.name.text) &&
      ts.isCallExpression(read.parent)
      ? found(read.parent)
      : undefined
  }
  /**
   * What the code takes from a value that the caller sent: the keys of the schema or the type
   * that it gets, and each key that it asks for by name. Undefined when the value goes on
   * whole, or a key is not written out.
   */
  const keysOfValue = ({ scope, source }) => {
    const { SyntaxKind } = ts
    const seen = new Set()
    const typedAs = (type) => type && keysOfType(type, source).keys
    const all = (parts) =>
      parts.length > 0 && parts.every(Boolean) ? parts.flat() : undefined
    const literal = (node) =>
      node && ts.isStringLiteralLike(node) ? [{ name: node.text }] : undefined

    /** Every use of a variable that holds the value. */
    const ofVariable = (name, next = from, within = scope, key = name) => {
      if (seen.has(key)) return []
      seen.add(key)
      const uses = []
      let typed
      const visit = (part) => {
        if (ts.isIdentifier(part) && part.text === name && isValue(part)) {
          const { parent } = part
          const isDeclared =
            ts.isVariableDeclaration(parent) && parent.name === part
          const isSet =
            ts.isBinaryExpression(parent) &&
            parent.left === part &&
            parent.operatorToken.kind === SyntaxKind.EqualsToken
          if (isDeclared) typed ??= typedAs(parent.type)
          else if (
            !isSet &&
            !ts.isBindingElement(parent) &&
            !ts.isParameter(parent)
          )
            uses.push(next(part))
        }
        ts.forEachChild(part, visit)
      }
      visit(within)
      // What a type leaves open, the uses can still name.
      if (typed) return [...typed, ...uses.flatMap((use) => use ?? [])]
      return next === follow && uses.length === 0 ? [] : all(uses)
    }

    /** The names that a declaration, a loop or a callback gives to a value taken by name. */
    const bind = (name, within = scope) => {
      if (ts.isIdentifier(name))
        return ofVariable(name.text, follow, within, name)
      if (name.elements.length === 0) return []
      return all(
        name.elements.map((el) => {
          if (ts.isOmittedExpression(el)) return []
          if (el.dotDotDotToken) return undefined
          if (ts.isArrayBindingPattern(name)) return bind(el.name, within)
          const key = el.propertyName ?? el.name
          return ts.isIdentifier(key) || ts.isStringLiteralLike(key)
            ? named(key.text, bind(el.name, within))
            : undefined
        }),
      )
    }
    const named = (name, rest) => rest && [{ name }, ...rest]

    /**
     * What the code takes from a value that it got by its name. Handed on whole, the value
     * says no more than its name does. Undefined where it goes deeper in another way.
     */
    const follow = (node) => {
      const { parent } = node
      if (ts.isAsExpression(parent)) {
        const typed = typedAs(parent.type)
        return typed ? [...typed, ...(follow(parent) ?? [])] : follow(parent)
      }
      if (
        ts.isAwaitExpression(parent) ||
        ts.isParenthesizedExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        ts.isSatisfiesExpression(parent)
      )
        return follow(parent)
      if (ts.isPropertyAccessExpression(parent)) {
        const { parent: call } = parent
        if (ts.isCallExpression(call) && call.expression === parent)
          return ofMethod(parent.name.text, call)
        return named(parent.name.text, follow(parent))
      }
      if (ts.isElementAccessExpression(parent) && parent.expression === node) {
        const at = parent.argumentExpression
        if (ts.isNumericLiteral(at)) return follow(parent)
        return ts.isStringLiteralLike(at)
          ? named(at.text, follow(parent))
          : undefined
      }
      if (ts.isVariableDeclaration(parent)) {
        const typed = typedAs(parent.type)
        const rest = bind(parent.name)
        return typed ? [...typed, ...(rest ?? [])] : rest
      }
      if (ts.isForOfStatement(parent) && parent.expression === node) {
        const { initializer } = parent
        return ts.isVariableDeclarationList(initializer)
          ? bind(initializer.declarations[0].name, parent)
          : undefined
      }
      if (ts.isBinaryExpression(parent)) {
        const { left, right, operatorToken } = parent
        const { kind } = operatorToken
        if (
          [
            SyntaxKind.QuestionQuestionToken,
            SyntaxKind.BarBarToken,
            SyntaxKind.AmpersandAmpersandToken,
          ].includes(kind)
        )
          return follow(parent)
        if (kind !== SyntaxKind.EqualsToken) return []
        if (right !== node) return undefined
        return ts.isIdentifier(left)
          ? ofVariable(left.text, follow, scope, `= ${left.text}`)
          : []
      }
      if (ts.isConditionalExpression(parent))
        return parent.condition === node ? [] : follow(parent)
      if (ts.isCallExpression(parent)) {
        const { expression } = parent
        const made = expression.getText()
        if (made === 'JSON.parse') return follow(parent)
        if (/^Object\./.test(made)) return undefined
        if (
          !ts.isPropertyAccessExpression(expression) ||
          !/^(safeParse|parse)(Async)?$/.test(expression.name.text)
        )
          return []
        const schema = expression.expression
        return isIdSchema(schema, source)
          ? [{ name: schema.getText().slice(0, 60), isId: true }]
          : keysOf(schema, source)
      }
      const isWhole = [
        ts.isNewExpression,
        ts.isReturnStatement,
        ts.isExpressionStatement,
        ts.isArrowFunction,
        ts.isPropertyAssignment,
        ts.isShorthandPropertyAssignment,
        ts.isArrayLiteralExpression,
        ts.isTemplateSpan,
        ts.isTypeOfExpression,
        ts.isPrefixUnaryExpression,
        ts.isIfStatement,
      ].some((is) => is(parent))
      return isWhole ? [] : undefined
    }

    /** A method of a value taken by name: of a list, a text, a file or a date. */
    const ofMethod = (method, call) => {
      if (PLAIN_METHODS.test(method)) return []
      if (/^(at|flat|slice|reverse|toReversed)$/.test(method))
        return follow(call)
      if (!LIST_METHODS.test(method)) return undefined
      const [callback] = call.arguments
      const isPlain =
        !callback || /^(Boolean|String|Number)$/.test(callback.getText())
      if (!isPlain && !ts.isFunctionLike(callback)) return undefined
      const taken = isPlain
        ? []
        : /^reduce/.test(method)
          ? callback.parameters.slice(1, 2)
          : callback.parameters.slice(0, /ort(ed)?$/.test(method) ? 2 : 1)
      const inside = taken.map(({ name, type }) => {
        const rest = bind(name, callback)
        const typed = typedAs(type)
        return typed ? [...typed, ...(rest ?? [])] : rest
      })
      const after = follow(call)
      return after && inside.every(Boolean)
        ? [...inside.flat(), ...after]
        : undefined
    }

    const ofProperty = (node, access, isUrl) => {
      const name = access.name.text
      const called =
        ts.isCallExpression(access.parent) &&
        access.parent.expression === access &&
        access.parent
      if (called) {
        if (name === 'has') return literal(called.arguments[0])
        if (/^(get|getAll)$/.test(name)) {
          const [key] = literal(called.arguments[0]) ?? []
          return key && named(key.name, follow(called))
        }
        // `request.json().catch(() => null)`
        return name === 'catch' ? from(called) : undefined
      }
      if (name === 'searchParams') return from(access)
      if (isUrl)
        return /^(pathname|origin|host|hostname|protocol|port)$/.test(name)
          ? []
          : undefined
      return named(name, follow(access))
    }

    const from = (node, isUrl = false) => {
      const { parent } = node
      if (ts.isAsExpression(parent)) {
        const typed = typedAs(parent.type)
        const rest = from(parent, isUrl)
        return typed ? [...typed, ...(rest ?? [])] : rest
      }
      if (
        ts.isAwaitExpression(parent) ||
        ts.isParenthesizedExpression(parent) ||
        ts.isNonNullExpression(parent)
      )
        return from(parent, isUrl)
      // Whether there is a value, and of what kind, says no id.
      if (
        ts.isTypeOfExpression(parent) ||
        ts.isPrefixUnaryExpression(parent) ||
        ts.isIfStatement(parent)
      )
        return []
      if (ts.isBinaryExpression(parent)) {
        const { left, right, operatorToken } = parent
        if (
          [
            SyntaxKind.EqualsEqualsEqualsToken,
            SyntaxKind.ExclamationEqualsEqualsToken,
            SyntaxKind.EqualsEqualsToken,
            SyntaxKind.ExclamationEqualsToken,
            SyntaxKind.InstanceOfKeyword,
          ].includes(operatorToken.kind)
        )
          return ts.isLiteralExpression(right) ||
            isKeyword(right) ||
            ts.isIdentifier(right)
            ? []
            : undefined
        if (operatorToken.kind === SyntaxKind.EqualsToken && right === node)
          return ts.isIdentifier(left) ? ofVariable(left.text) : undefined
        // `(await request.text()) || '{}'`
        return left === node &&
          (ts.isLiteralExpression(right) ||
            (ts.isObjectLiteralExpression(right) &&
              right.properties.length === 0))
          ? from(parent)
          : undefined
      }
      if (ts.isPropertyAccessExpression(parent))
        return ofProperty(node, parent, isUrl)
      if (ts.isElementAccessExpression(parent) && parent.expression === node) {
        const [key] = literal(parent.argumentExpression) ?? []
        return key && named(key.name, follow(parent))
      }
      if (ts.isNewExpression(parent) && parent.arguments?.[0] === node) {
        const made = parent.expression.getText()
        if (made === 'URL') return urlOf(parent)
        return made === 'URLSearchParams' ? from(parent) : undefined
      }
      if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
        const { expression } = parent
        if (/^(JSON\.parse|Object\.fromEntries)$/.test(expression.getText()))
          return from(parent)
        return ts.isPropertyAccessExpression(expression) &&
          /^(safeParse|parse)(Async)?$/.test(expression.name.text)
          ? keysOrBare(expression.expression, source)
          : undefined
      }
      if (!ts.isVariableDeclaration(parent) || parent.initializer !== node)
        return undefined
      if (ts.isIdentifier(parent.name)) return ofVariable(parent.name.text)
      const typed = typedAs(parent.type)
      if (typed) return [...typed, ...(bind(parent.name) ?? [])]
      // `const { searchParams } = new URL(request.url)`
      const [only, more] = parent.name.elements
      return ts.isNewExpression(node) &&
        !more &&
        only?.name.getText() === 'searchParams'
        ? ofVariable('searchParams')
        : bind(parent.name)
    }
    /** `new URL(request.url)`, used in place or through a variable. */
    const urlOf = (made) => {
      const { parent } = made
      if (!ts.isVariableDeclaration(parent)) return from(made, true)
      if (!ts.isIdentifier(parent.name)) return from(made)
      const uses = []
      const visit = (part) => {
        if (
          ts.isIdentifier(part) &&
          part !== parent.name &&
          part.text === parent.name.text &&
          isValue(part)
        )
          uses.push(from(part, true))
        ts.forEachChild(part, visit)
      }
      visit(scope)
      return all(uses)
    }
    return from
  }
  /** The keys of a schema, and the schema itself where it is one value alone. */
  const keysOrBare = (node, source) => {
    const keys = keysOf(node, source)
    return !keys.some(isSaid) && isBare(node, source)
      ? [...keys, { name: node.getText().slice(0, 60), isId: true }]
      : keys
  }
  /** Not the name of a property: `x.request`, `{ request: 1 }`. */
  const isValue = ({ parent, text }) =>
    !(
      (ts.isPropertyAccessExpression(parent) &&
        parent.name.text === text &&
        parent.expression.getText() !== text) ||
      (ts.isPropertyAssignment(parent) &&
        parent.name.getText() === text &&
        parent.initializer.getText() !== text)
    )

  const takenBy = ({ serverFn, takes, address, handler, why }) => {
    if (serverFn && !takes) return [{ why }]
    if (serverFn)
      return takes.flatMap(({ node, source }) => keysOrBare(node, source))
    const parameters = [...address.matchAll(/\$(\w*)/g)].map(([written]) => ({
      name: written === '$' ? 'the rest of its address' : written.slice(1),
      isId: true,
    }))
    if (!handler) return [...parameters, { why }]
    // `read` marks what 6.6.0 could not follow, and reported as a record.
    return [
      ...parameters,
      ...requestKeys(handler).map((key) => ({ ...key, read: true })),
    ]
  }

  /**
   * What an entry takes: { record, account }, each { name } or { why } for what cannot be
   * followed, or undefined when it takes none.
   *
   * `fields` are the fields of the schemas that it takes: of its validator, and of all that
   * its code names where it cannot be followed to the end. `named` are those that the code
   * of one that is followed names. It may parse a row of the database with them.
   */
  return (edge) => {
    const taken = edge.name === 'OPTIONS' ? [] : takenBy(edge)
    const isAccount = ({ name }) =>
      name !== undefined && (ACCOUNT.test(name) || accounts.includes(name))
    const validators = (edge.serverFn && edge.takes ? edge.takes : [])
      .map(({ node, source }) => resolve(node, source))
      .filter(({ node }) => ts.isFunctionLike(node))
    const named = edge.handler ? fieldsFrom([edge.handler]) : []
    const isOpen = taken.some(({ why }) => why)
    // `withBody({ schema }, handler)`, and `schema.parse({ organizationId })` with a value
    // from the address.
    const isTaken = (field) =>
      isOpen ||
      (!edge.serverFn &&
        (ts.isCallExpression(edge.handler.node) ||
          taken.some(({ name }) => name === keyOf(field))))
    return {
      record:
        taken.find(
          (key) => !isAccount(key) && (key.isId || ID.test(key.name ?? '')),
        ) ?? taken.find(({ why }) => why),
      account: taken.find(isAccount),
      fields: new Set([
        ...taken.flatMap(({ field }) => field ?? []),
        ...fieldsFrom(validators),
        ...named.filter(isTaken),
      ]),
      named: new Set(named),
    }
  }
}
