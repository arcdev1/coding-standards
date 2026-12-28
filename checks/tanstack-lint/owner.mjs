// The rules on who owns the data, for index.mjs: an owner comes from the session and not
// from the request, no caller can leave out a repository's scope, and a setting of one
// tenant ends with its transaction.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// They know an owner by where its value goes, never by its name, so an app lists no
// tables and no fields. An app without owned data has nothing for them to find.

import {
  bare,
  functionsAround,
  isFunction,
  textOf,
  variableOf,
} from './nodes.mjs'

/** The first node around `node`, itself included, that `matches`. */
function around(node, matches) {
  let found = node
  while (found && !matches(found)) found = found.parent
  return found
}

/**
 * Every node inside `node`, itself first. `visit` returns false to skip what is in it.
 * The name of a key is no variable, so `{ input: 1 }` and `a.input` do not visit `input`.
 */
function walk(node, context, visit) {
  if (visit(node) === false) return
  for (const key of context.sourceCode.visitorKeys[node.type] ?? [])
    if (!/^(key|property)$/.test(key) || node.computed)
      for (const child of [node[key]].flat())
        if (child) walk(child, context, visit)
}

/** True when `matches` one of the nodes inside `node`. */
function holds(node, context, matches) {
  let found = false
  walk(node, context, (inner) => {
    found ||= matches(inner)
    return !found
  })
  return found
}

const nameOfCallee = (call) => {
  const callee = bare(call.callee)
  return callee.name ?? callee.property?.name ?? ''
}

const propertyOf = (object, name) =>
  object.properties.find((p) => p.key?.name === name)

/** The variable of a name, when a `const` or `let` above the name gives its value. */
function declarationOf(name, context) {
  const [definition] = variableOf(name, context)?.defs ?? []
  const init = definition?.type === 'Variable' && definition.node.init
  return init && init.range[1] <= name.range[0] ? definition : undefined
}

/** The value of a `const` that is no pattern, or undefined. */
function constantOf(node, context) {
  if (node?.type !== 'Identifier') return undefined
  const definition = declarationOf(node, context)
  return definition?.parent.kind === 'const' &&
    definition.node.id.type === 'Identifier'
    ? definition.node.init
    : undefined
}

/** The keys that lead to a name in a pattern: `{ query: { id } }` gives query, id. */
function keysTo(name, pattern) {
  const keys = []
  for (let node = name; node !== pattern; node = node.parent)
    if (node.type === 'Property') keys.unshift(node.key.name)
  return keys
}

/**
 * The parameter that a value is read from, through `const` and destructuring, and the
 * keys that lead to it: { fn, param, isNamed, keys }. `opts.context.scope` and
 * `({ context: { scope } })` both give context, scope. A parameter that is itself named
 * `context`, `input` or `data` gives its name as the first key, and `isNamed` says so.
 */
function originOf(expression, context) {
  const node = bare(expression)
  if (node?.type === 'MemberExpression') {
    const origin = !node.computed && originOf(node.object, context)
    return origin
      ? { ...origin, keys: [...origin.keys, node.property.name] }
      : undefined
  }
  if (node?.type !== 'Identifier') return undefined
  const [definition] = variableOf(node, context)?.defs ?? []
  if (definition?.type === 'Parameter') {
    const fn = definition.node
    const param = fn.params.find((p) => around(definition.name, (n) => n === p))
    const pattern = param.left ?? param
    const isNamed = /^(context|input|data)$/.test(pattern.name)
    return {
      fn,
      param,
      isNamed,
      keys: [
        ...(isNamed ? [pattern.name] : []),
        ...keysTo(definition.name, pattern),
      ],
    }
  }
  const declaration = declarationOf(node, context)
  if (declaration?.parent.kind !== 'const') return undefined
  const origin = originOf(declaration.node.init, context)
  return (
    origin && {
      ...origin,
      keys: [...origin.keys, ...keysTo(declaration.name, declaration.node.id)],
    }
  )
}

// ---- owner-from-request ----

/** True for what the client sent: `input`, and `data` in a server function or middleware. */
function isRequest(node, context) {
  const { fn, keys } = originOf(node, context) ?? {}
  if (keys?.[0] === 'input') return true
  return (
    keys?.[0] === 'data' &&
    fn.parent.type === 'CallExpression' &&
    /^(handler|server)$/.test(nameOfCallee(fn.parent))
  )
}

/** The parts of a value that are read from the request, on either side of a choice. */
function requestReads(expression, context) {
  const node = bare(expression)
  if (isRequest(node, context)) return [node]
  const parts = {
    ObjectExpression: () => node.properties.map((p) => p.value ?? p.argument),
    LogicalExpression: () => [node.left, node.right],
    ConditionalExpression: () => [node.consequent, node.alternate],
    Identifier: () => [constantOf(node, context)],
  }[node?.type]
  return (parts?.() ?? [])
    .filter(Boolean)
    .flatMap((part) => requestReads(part, context))
}

/** A question about a node, asked once: a `const` that is read twice is not read again. */
function remembered(ask) {
  const answers = new WeakMap()
  return (node, context) => {
    if (!answers.has(node)) answers.set(node, ask(node, context))
    return answers.get(node)
  }
}

/** True for a value that anything from the request went into, such as `normalize(input)`. */
const holdsRequest = remembered((node, context) =>
  holds(node, context, (inner) => {
    if (inner.type !== 'Identifier') return false
    const init = declarationOf(inner, context)?.node.init
    return (
      isRequest(inner, context) ||
      (init !== undefined && holdsRequest(init, context))
    )
  }),
)

/**
 * True when a condition or an argument tells who is acting: it reads another parameter
 * than the request, what the function made without the request, or a call without it.
 */
const tellsWhoActs = remembered((node, context) =>
  holds(node, context, (inner) => {
    if (inner.type === 'CallExpression') return !holdsRequest(inner, context)
    if (inner.type !== 'Identifier') return false
    const [definition] = variableOf(inner, context)?.defs ?? []
    if (definition?.type === 'Parameter')
      return (
        Boolean(around(node, (n) => n === definition.node)) &&
        !isRequest(inner, context)
      )
    const init = declarationOf(inner, context)?.node.init
    return (
      init !== undefined &&
      !holdsRequest(init, context) &&
      tellsWhoActs(init, context)
    )
  }),
)

/** True for a condition that asks more of who is acting than whether they signed in. */
function asksWhoActs(condition, context) {
  const node = bare(condition)
  if (node.type === 'LogicalExpression')
    return asksWhoActs(node.left, context) || asksWhoActs(node.right, context)
  const value = bare(node.argument ?? node.left ?? node)
  const isSignIn =
    /^(user|session)$/.test(value.property?.name ?? value.name) &&
    (node.type !== 'BinaryExpression' ||
      node.right.value === null ||
      node.right.name === 'undefined')
  return !isSignIn && tellsWhoActs(node, context)
}

// A function with such a name refuses, or answers whether to.
const ASKS =
  /^(assert|authorize|can|check|enforce|ensure|guard|is|may|must|require|verify)(?![a-z])/

const leaves = (branch) =>
  [branch.type === 'BlockStatement' ? branch.body : branch]
    .flat()
    .some((statement) => /^(Throw|Return)Statement$/.test(statement.type))

/**
 * True when the function decided about the id before `call` uses it, so that only a reader
 * can tell whether it decided well. It did when, before the call or around it:
 *   - a condition that tells who is acting leaves the function, or chooses the id
 *   - another function gets the id
 *   - a function that asks for a right gets who is acting and the whole request, or
 *     nothing of the request
 */
function isDecided({ read, call, context }) {
  const { fn, keys } = originOf(read, context)
  for (let node = read; node !== fn && node; node = node.parent) {
    const { test, discriminant, operator, left } = node.parent ?? {}
    const condition = test ?? discriminant ?? (operator === '&&' && left)
    if (condition && condition !== node && asksWhoActs(condition, context))
      return true
  }
  const isSameId = (node) =>
    /^(Identifier|MemberExpression)$/.test(node.type) &&
    originOf(node, context)?.keys.join() === keys.join()
  const getsId = (argument) => {
    let found = false
    walk(argument, context, (node) => {
      if (node === call || node.range[0] >= call.range[0]) return false
      // The same fault in a call before this one is no check.
      if (node.type === 'Property' && node.key.name === 'context') return false
      found ||= isSameId(node)
      return !found
    })
    return found
  }
  const getsRequest = (argument) =>
    holds(
      argument,
      context,
      (node) =>
        node.type === 'Identifier' &&
        isRequest(node, context) &&
        originOf(node, context).keys.length === 1 &&
        node.parent.type !== 'MemberExpression',
    )
  return holds(fn.body, context, (node) => {
    if (node.range[0] >= call.range[0]) return false
    if (node.type === 'IfStatement')
      return leaves(node.consequent) && asksWhoActs(node.test, context)
    if (node.type !== 'CallExpression') return false
    if (node.arguments.some(getsId)) return true
    if (node.range[1] > call.range[0]) return false
    const isAlone = !holdsRequest(node, context)
    const getsWhoActs = node.arguments.some((a) => tellsWhoActs(a, context))
    // `authorize({ context, input })`, and not `assertNoDuplicate(context, draft)`.
    if (ASKS.test(nameOfCallee(node)))
      return isAlone || (getsWhoActs && node.arguments.some(getsRequest))
    // `await admit(context)`, whose result nobody keeps, is there to refuse.
    const { parent } =
      node.parent.type === 'AwaitExpression' ? node.parent : node
    return isAlone && getsWhoActs && parent.type === 'ExpressionStatement'
  })
}

/** True for a function that the file imports from a data-access module. */
function isRepoFunction(callee, context) {
  const node = bare(callee)
  const name = node.type === 'MemberExpression' ? bare(node.object) : node
  if (name.type !== 'Identifier') return false
  const [definition] = variableOf(name, context)?.defs ?? []
  return (
    definition?.type === 'ImportBinding' &&
    /-repo(\.[jt]s)?$/.test(definition.parent.source.value)
  )
}

/** What a request may not decide: the owner in the `context` of a call. */
export const requestOwners = ({ context, report }) => ({
  CallExpression(call) {
    const argument = call.arguments.find(
      (a) => a.type === 'ObjectExpression' && propertyOf(a, 'context'),
    )
    if (!argument) return
    // A log and an error take a `context` too, and it may hold what the client sent.
    const isRepo = isRepoFunction(call.callee, context)
    const isService =
      propertyOf(argument, 'input') || nameOfCallee(call) === 'next'
    if (!isRepo && !isService) return
    const given = bare(propertyOf(argument, 'context').value)
    const found = requestReads(given, context).find((read) => {
      // `{ ...context, ...data }` lets the request replace who is acting.
      if (read.parent.type === 'SpreadElement')
        return isRepo || read.parent.parent === given
      const { keys } = originOf(read, context)
      if (keys.length < 2) return false
      // A service's context has more in it than who is acting, such as a locale.
      const isId = /(^id|_id|Id|ID)$/.test(keys.at(-1))
      return (isRepo || isId) && !isDecided({ read, call, context })
    })
    if (found) report(found)
  },
})

// ---- optional-scope ----

const isAbsent = (type) => /^TS(Undefined|Never)Keyword$/.test(type?.type ?? '')

/** True for `a?: T` and `a: T | undefined`. `a?: never` says that this case has none. */
const mayBeLeftOut = (member, type) =>
  !isAbsent(type) &&
  (member.optional ||
    (type?.type === 'TSUnionType' && type.types.some(isAbsent)))

/** The members of a type that have a name, as { node, type, isOptional }, in this file. */
function membersOf(type, name, context) {
  const from = (types) => types.flatMap((t) => membersOf(t, name, context))
  const among = (members) =>
    members
      .filter((m) => m.type === 'TSPropertySignature' && m.key.name === name)
      .map((node) => {
        const own = node.typeAnnotation?.typeAnnotation
        return {
          node,
          type: own,
          isOptional: mayBeLeftOut(node, own),
        }
      })
  if (type?.type === 'TSTypeLiteral') return among(type.members)
  if (/^TS(Union|Intersection)Type$/.test(type?.type)) return from(type.types)
  if (type?.type !== 'TSTypeReference') return []
  if (type.typeName.name === 'Partial')
    return from(type.typeArguments.params).map((member) => ({
      ...member,
      node: type,
      isOptional: true,
    }))
  return membersOfDeclared(type.typeName, name, context)

  function membersOfDeclared(typeName, key) {
    if (typeName.type !== 'Identifier') return []
    const [definition] = variableOf(typeName, context)?.defs ?? []
    const declared = definition?.type === 'Type' ? definition.node : undefined
    if (declared?.type === 'TSTypeAliasDeclaration')
      return membersOf(declared.typeAnnotation, key, context)
    if (declared?.type !== 'TSInterfaceDeclaration') return []
    return [
      ...among(declared.body.body),
      ...declared.extends.flatMap((base) =>
        membersOfDeclared(base.expression, key),
      ),
    ]
  }
}

/** Where the declared type of `context` lets a caller leave out the value of an origin. */
function openings({ param, isNamed, keys }, context) {
  const pattern = param.left ?? param
  const found = isNamed && pattern.optional ? [pattern] : []
  let types = [pattern.typeAnnotation?.typeAnnotation]
  for (const key of isNamed ? keys.slice(1) : keys) {
    const members = types.flatMap((type) => membersOf(type, key, context))
    found.push(...members.filter((m) => m.isOptional).map((m) => m.node))
    types = members.map((member) => member.type)
  }
  return found
}

/** The calls and keys that a node is given to, from the inside out: and, where. */
function placesOf(node) {
  const places = []
  for (let inner = node; inner.parent; inner = inner.parent) {
    const { parent } = inner
    if (parent.type === 'CallExpression' && parent.arguments.includes(inner))
      places.push(nameOfCallee(parent))
    if (parent.type === 'Property' && parent.value === inner)
      places.push(parent.key.name)
  }
  return places
}

const isInFilter = (node) =>
  placesOf(node).some((place) => /^(where|and|or)$/.test(place))

/** True in a join or a selected column, which adds to the rows and leaves none out. */
const addsToRows = (node) =>
  placesOf(node).some((place) =>
    /^(select|selectDistinct|\w*Join|with|extras)$/.test(place),
  )

/** A value from `context` that limits rows by equality, or through a function of the app. */
export function optionalScopes({ context, report }) {
  const reported = new Set()
  const check = (expression) => {
    const node = bare(expression)
    if (!node || addsToRows(node)) return
    if (node.type === 'LogicalExpression') return check(node.left)
    const origin = originOf(node, context)
    const [first, field] = origin?.keys ?? []
    if (first !== 'context' || !field || /^(db|tx|trx)$/.test(field)) return
    for (const place of openings(origin, context))
      if (!reported.has(place)) {
        reported.add(place)
        report(place)
      }
  }
  return {
    CallExpression(node) {
      if (/^(eq|inArray)$/.test(nameOfCallee(node)))
        return check(node.arguments[1])
      if (node.callee.type !== 'Identifier' || !isInFilter(node)) return
      const [definition] = variableOf(node.callee, context)?.defs ?? []
      // `lt(page.expiresAt, context.now)` limits rows by time.
      if (/^drizzle-orm/.test(definition?.parent?.source?.value ?? '')) return
      node.arguments.forEach(check)
    },
    // Drizzle's `findMany({ where: { ownerId: … } })`
    "Property[key.name='where'] > ObjectExpression > Property"(node) {
      check(node.value)
    },
  }
}

// ---- session-setting ----

/** The text of a statement, with `«n»` for the value at place n, and those values. */
function sqlOf(expression) {
  const node = bare(expression)
  if (node?.type === 'ObjectExpression')
    return sqlOf(propertyOf(node, 'text')?.value)
  if (node?.type === 'CallExpression') return sqlOf(node.arguments[0])
  const template = node?.quasi ?? node
  if (template?.type !== 'TemplateLiteral')
    return { text: textOf(node) ?? '', values: [] }
  return {
    text: template.quasis
      .map((part, i) => (i > 0 ? `«${i - 1}»` : '') + part.value.cooked)
      .join(''),
    values: template.expressions,
  }
}

const isSqlTag = (node) =>
  node.type === 'TaggedTemplateExpression' && node.tag.name === 'sql'
const isSqlRaw = (node) =>
  node.type === 'CallExpression' &&
  node.callee.object?.name === 'sql' &&
  node.callee.property.name === 'raw'

/** The arguments of each `set_config(…)` in a text without comments and strings. */
function setConfigCalls(text) {
  return [...text.matchAll(/\bset_config\s*\(/gi)].map(
    ({ 0: start, index }) => {
      const found = ['']
      let depth = 1
      for (const c of text.slice(index + start.length)) {
        if (c === '(') depth += 1
        if (c === ')') depth -= 1
        if (depth === 0) break
        if (c === ',' && depth === 1) found.push('')
        else found[found.length - 1] += c
      }
      return found.map((argument) => argument.trim())
    },
  )
}

/** True when a text sets something for the session: SET without LOCAL, or `false` in set_config. */
function outlivesTransaction({ text, values, isStatement }) {
  const code = text
    .replace(/--.*$|\/\*[^]*?\*\//gm, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
  const isFalse = (argument = '') =>
    /^false$/i.test(argument) ||
    bare(values[argument.match(/^«(\d+)»$/)?.[1]])?.value === false
  return (
    setConfigCalls(code).some((found) => isFalse(found[2])) ||
    (isStatement &&
      code
        .split(';')
        .some((statement) =>
          /^\s*set\s+(?!(local|transaction|constraints)\b)[a-z_"]/i.test(
            statement,
          ),
        ))
  )
}

/** True for a connection that no other request gets: `new Client(…)`. */
function isOwnConnection(node, context) {
  const made = constantOf(bare(node), context)
  return (
    made?.type === 'NewExpression' &&
    (made.callee.property?.name ?? made.callee.name) === 'Client'
  )
}

/** True inside `pool.on('connect', …)`, which runs once for each connection. */
const isOnConnect = (node) =>
  functionsAround(node).some(
    ({ parent }) =>
      parent.type === 'CallExpression' &&
      nameOfCallee(parent) === 'on' &&
      textOf(parent.arguments[0]) === 'connect',
  )

/** A setting that stays on a pooled connection after the transaction. */
export function sessionSettings({ context, report }) {
  const check = (node, sender) => {
    const { text, values } = sqlOf(node)
    if (!outlivesTransaction({ text, values, isStatement: Boolean(sender) }))
      return
    if (sender && isOwnConnection(sender.callee.object, context)) return
    if (values.length === 0 && isOnConnect(node)) return
    report(node)
  }
  const isSender = (node) =>
    node?.type === 'CallExpression' &&
    /^(execute|query)$/.test(node.callee.property?.name)
  // A text in another text, or in the query builder, is a part of a statement.
  const senderOf = (node) => {
    const { parent } = isSqlRaw(node.parent) ? node.parent : node
    return isSender(parent) ? parent : undefined
  }
  return {
    TaggedTemplateExpression(node) {
      if (isSqlTag(node)) check(node, senderOf(node))
    },
    CallExpression(node) {
      const [first] = node.arguments
      if (!first || isSqlTag(first) || isSqlRaw(first)) return
      if (isSqlRaw(node)) check(first, senderOf(first))
      else if (isSender(node)) check(first, node)
    },
  }
}
