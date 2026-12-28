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
   * Each key of a schema, at any depth: [{ name, isId, top }], or { why } for a part unread.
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
        return [{ name, isId }, ...inside(value)].map((key) => ({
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
      if (owner.name?.text === 'shape') return []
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
      const listed = new Set(inside(args[0]).map(({ name }) => name))
      return base.filter(
        ({ top }) =>
          top === undefined || listed.has(top) === (method === 'pick'),
      )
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
    return keys.length > 0 ? keys : unknown(node)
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
   * What a handler reads of the request beyond its headers, as keys: those of the schemas
   * that the body goes into, or { why } where any of it goes elsewhere.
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
          const schemas = schemasOfBody(requestOf(part), node.body)
          found.push(
            ...(schemas?.flatMap((schema) => keysOrBare(schema, source)) ??
              unread),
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
  /** The schemas that parse the body of a request, or undefined when it goes elsewhere. */
  const schemasOfBody = (request, scope) => {
    const read = request?.parent
    return read &&
      ts.isPropertyAccessExpression(read) &&
      /^(text|json|formData)$/.test(read.name.text) &&
      ts.isCallExpression(read.parent)
      ? schemasOf(read.parent, scope)
      : undefined
  }
  const schemasOf = (node, scope) => {
    const { parent } = node
    if (
      ts.isAwaitExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent)
    )
      return schemasOf(parent, scope)
    // `(await request.text()) || '{}'`
    if (
      ts.isBinaryExpression(parent) &&
      parent.left === node &&
      ts.isStringLiteralLike(parent.right)
    )
      return schemasOf(parent, scope)
    if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
      const { expression } = parent
      if (/^(JSON\.parse|Object\.fromEntries)$/.test(expression.getText()))
        return schemasOf(parent, scope)
      return ts.isPropertyAccessExpression(expression) &&
        /^(safeParse|parse)(Async)?$/.test(expression.name.text)
        ? [expression.expression]
        : undefined
    }
    if (
      !ts.isVariableDeclaration(parent) ||
      !ts.isIdentifier(parent.name) ||
      !(parent.parent.flags & ts.NodeFlags.Const)
    )
      return undefined
    const uses = []
    const visit = (part) => {
      if (
        ts.isIdentifier(part) &&
        part !== parent.name &&
        part.text === parent.name.text &&
        isValue(part)
      )
        uses.push(schemasOf(part, scope))
      ts.forEachChild(part, visit)
    }
    visit(scope)
    return uses.length > 0 && uses.every(Boolean) ? uses.flat() : undefined
  }
  /** The keys of a schema, and the schema itself where it is one value alone. */
  const keysOrBare = (node, source) => {
    const keys = keysOf(node, source)
    return keys.length === 0 && isBare(node, source)
      ? [{ name: node.getText().slice(0, 60), isId: true }]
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
    return [...parameters, ...requestKeys(handler)]
  }

  /**
   * What an entry takes: { record, account }, each { name } or { why } for what cannot be
   * followed, or undefined when it takes none.
   */
  return (edge) => {
    const taken = edge.name === 'OPTIONS' ? [] : takenBy(edge)
    const isAccount = ({ name }) =>
      name !== undefined && (ACCOUNT.test(name) || accounts.includes(name))
    return {
      record:
        taken.find(
          (key) => !isAccount(key) && (key.isId || ID.test(key.name ?? '')),
        ) ?? taken.find(({ why }) => why),
      account: taken.find(isAccount),
    }
  }
}
