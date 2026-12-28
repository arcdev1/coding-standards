// The rules on who owns the data, for index.mjs: an owner comes from the session and not
// from the request, no caller can leave out a repository's scope, and a setting of one
// tenant ends with its transaction.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// They know an owner by where its value goes, so an app lists no tables and no fields. Only
// in the `context` of a service, which holds more than an owner, do they look for a general
// word such as `user`. An app without owned data has nothing for them to find.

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

/** The node with the casts around it, which `bare` takes off. */
function outside(node) {
  let outer = node
  while (bare(outer.parent) !== outer.parent) outer = outer.parent
  return outer
}

const nameOfCallee = (call) => {
  const callee = bare(call.callee)
  return callee.name ?? callee.property?.name ?? ''
}

/** The calls that a function is given to, where it is written or by its name. */
function callsThatGet(fn, context) {
  const id = fn.id ?? (fn.parent.init === fn ? fn.parent.id : undefined)
  const uses =
    id?.type === 'Identifier'
      ? (variableOf(id, context)?.references ?? []).map((r) => r.identifier)
      : []
  return [fn, ...uses]
    .filter((node) => node.parent.arguments?.includes(node))
    .map((node) => node.parent)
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

// A function with such a name gives its first argument back in another form.
const CONVERTS =
  /^(clean|coerce|format|normali[sz]e|parse|safeParse|sanitize|String|tidy|trim)(?![a-z])/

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
  // `normalize(input)` is the request still, and `await findAccount(input)` is not.
  if (node?.type === 'CallExpression' && CONVERTS.test(nameOfCallee(node)))
    return originOf(node.arguments[0] ?? bare(node.callee).object, context)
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
    callsThatGet(fn, context).some((call) =>
      /^(handler|server)$/.test(nameOfCallee(call)),
    )
  )
}

/** The values that a name can have: that of a `const`, or each one given to a `let`. */
function valuesOf(name, context) {
  const constant = constantOf(name, context)
  if (constant) return [constant]
  const variable = variableOf(name, context)
  if (variable?.defs[0]?.parent?.kind !== 'let') return []
  return variable.references
    .filter(
      ({ identifier, writeExpr }) =>
        writeExpr &&
        [identifier.parent.id, identifier.parent.left].includes(identifier),
    )
    .map(({ writeExpr }) => writeExpr)
}

/**
 * The parts of a value that are read from the request, on either side of a choice, each
 * with the keys that it is under: `{ user: { id: data.id } }` gives data.id, [user, id].
 */
function requestReads(expression, context, names = [], seen = new Set()) {
  const node = bare(expression)
  if (!node || seen.has(node)) return []
  seen.add(node)
  if (isRequest(node, context)) return [{ read: node, names }]
  const parts = {
    ObjectExpression: () => node.properties.map((p) => p.value ?? p.argument),
    ArrayExpression: () => node.elements.map((e) => e?.argument ?? e),
    LogicalExpression: () => [node.left, node.right],
    ConditionalExpression: () => [node.consequent, node.alternate],
    Identifier: () => valuesOf(node, context),
  }[node.type]
  return (parts?.() ?? []).flatMap((part) => {
    const isValue =
      part?.parent.type === 'Property' && part.parent.value === part
    const under = isValue ? [...names, part.parent.key.name] : names
    return requestReads(part, context, under, seen)
  })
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

// What a function uses, and what says nothing about who is acting.
const RUNTIME =
  /\b(clock|Date|Math|(max|min)([A-Z]\w*)?|now|performance|random|signal|tx|trx)\b/

/**
 * True when a condition or an argument tells who is acting: it reads another parameter
 * than the request, what the function made without the request, or a call without it.
 */
const tellsWhoActs = remembered((node, context) =>
  holds(node, context, (inner) => {
    if (inner.type === 'CallExpression')
      return (
        !holdsRequest(inner, context) &&
        !RUNTIME.test(context.sourceCode.getText(inner.callee))
      )
    if (inner.type !== 'Identifier') return false
    // `context.clock` is the clock, and `context.org` is who is acting.
    const { object, property } = inner.parent
    if (RUNTIME.test(object === inner ? property.name : inner.name))
      return false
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

// `getCurrentUser` and `isSignedIn`, and not `requireAdminUser`, which asks for more.
const SIGN_IN =
  /^(assert|check|ensure|fetch|find|get|has|is|load|need|read|require|verify)?(Current|Valid)?(User|Session|Auth|Authenticated|SignedIn|LoggedIn)$/i

/** True for a value that only says whether somebody signed in. */
function isSignIn(value, context) {
  const node = bare(value)
  if (node.type === 'AwaitExpression') return isSignIn(node.argument, context)
  if (node.type === 'CallExpression')
    return (
      SIGN_IN.test(nameOfCallee(node)) &&
      // `requireUser({ role: 'admin' })` asks for more.
      !node.arguments.some((a) =>
        holds(a, context, (n) => n.type === 'Literal'),
      )
    )
  const made = constantOf(node, context)
  if (made && isSignIn(made, context)) return true
  return (
    /^(Identifier|MemberExpression)$/.test(node.type) &&
    /(^|\.)((user|session|org|organization)(\.\w*[iI]d)?|userId)$/.test(
      context.sourceCode.getText(node).replaceAll('?', ''),
    )
  )
}

/** True for a condition that asks more of who is acting than whether they signed in. */
function asksWhoActs(condition, context) {
  const node = bare(condition)
  if (!node) return false
  const asks = (part) => asksWhoActs(part, context)
  if (node.type === 'LogicalExpression')
    return asks(node.left) || asks(node.right)
  if (/^(Unary|Await)Expression$/.test(node.type)) return asks(node.argument)
  if (
    node.type === 'BinaryExpression' &&
    (node.right.value === null || node.right.name === 'undefined')
  )
    return asks(node.left)
  return !isSignIn(node, context) && tellsWhoActs(node, context)
}

// A function with such a name refuses, or answers whether to.
const ASKS =
  /^(admit|allow|assert|authori[sz]e|can|check|deny|enforce|ensure|forbid|guard|has|is|may|must|only|permit|refuse|require|verify)(?![a-z])/
// One with such a name is about something else than a right.
const NO_RIGHT =
  /^(log|debug|info|warn|error|trace|track|audit|Number)(?![a-z])|(Limit|Quota|Cache|Env)[ds]?(?![a-z])|^Boolean$|^(assert|check|is|validate)(Valid)?(Defined|Empty|Id|String|UUID|Uuid)$/

// `assert(role === 'admin')` and `assert.equal(role, 'admin')`: a condition, as in an `if`.
const ASSERTION = /^(assert|invariant)\b/
// A call to such a function does not come back, as in `if (!isAdmin) forbidden()`.
const REFUSES =
  /^(abort|deny|fail|forbid|forbidden|notFound|panic|raise|redirect|refuse|reject|throw|unauthori[sz]ed)(?![a-z])/

/** The statements that a condition chooses from: of an `if` or a `switch`, or none. */
const chosenBy = ({ type, consequent, alternate, cases }) =>
  ({
    IfStatement: () => [consequent, alternate],
    SwitchStatement: () => cases.flatMap((c) => c.consequent),
  })
    [type]?.()
    .flatMap((s) => (s?.type === 'BlockStatement' ? s.body : s))
    .filter(Boolean) ?? []

/** True for a statement that ends the function of `call`. A callback only does by a throw. */
const leaves = (statement, call) =>
  statement.type === 'ThrowStatement' ||
  (statement.type === 'ReturnStatement' &&
    functionsAround(statement)[0].range[1] > call.range[0]) ||
  (statement.type === 'ExpressionStatement' &&
    bare(statement.expression).type === 'CallExpression' &&
    REFUSES.test(nameOfCallee(bare(statement.expression))))

/**
 * True when the function decided about the id before `call` uses it, so that only a reader
 * can tell whether it decided well. It did when, before the call or around it:
 *   - a condition that tells who is acting leaves the function, or chooses the id, or
 *     gives another value to the `let` that holds it
 *   - another function gets the id, and not only to log, count or convert it
 *   - a function that asks for a right gets who is acting and the whole request, or
 *     nothing of the request
 */
function isDecided({ read, call, context }) {
  const { fn, keys } = originOf(read, context)
  for (const start of [read, call])
    for (let node = start; node !== fn && node; node = node.parent) {
      const { test, discriminant, operator, left } = node.parent ?? {}
      const condition = test ?? discriminant ?? (operator === '&&' && left)
      if (condition && condition !== node && asksWhoActs(condition, context))
        return true
    }
  const isSameId = (node) =>
    /^(Identifier|MemberExpression)$/.test(node.type) &&
    (originOf(node, context)?.keys.join() === keys.join() ||
      requestReads(node, context).some((r) => r.read === read)) &&
    // The whole request is an id only where it has the name of one.
    (keys.length > 1 ||
      [node.name, outside(node).parent.key?.name].some((n) => IS_ID.test(n)))
  const getsId = (argument) => {
    let found = false
    walk(argument, context, (node) => {
      if (node.range[0] >= call.range[0]) return false
      // The calls inside this function are asked one by one.
      if (isFunction(node) && node.range[1] > call.range[0]) return false
      // The same fault in a call before this one is no check.
      if (node.type === 'Property' && node.key.name === 'context') return false
      found ||= isSameId(node)
      return !found
    })
    return found
  }
  // `input` itself, and not the draft that the function made of it.
  const getsRequest = (argument) =>
    holds(
      argument,
      context,
      (node) =>
        node.type === 'Identifier' &&
        variableOf(node, context)?.defs[0]?.type === 'Parameter' &&
        isRequest(node, context) &&
        originOf(node, context).keys.length === 1 &&
        node.parent.type !== 'MemberExpression',
    )
  // `if (role !== 'admin') ownerId = context.user.id`, for a `let` that holds the id.
  const replacesId = (statement) =>
    holds(
      statement,
      context,
      ({ type, left }) =>
        type === 'AssignmentExpression' &&
        requestReads(left, context).some((r) => r.read === read),
    )
  return holds(fn.body, context, (node) => {
    if (node.range[0] >= call.range[0]) return false
    const chosen = chosenBy(node)
    if (chosen.length > 0)
      return (
        chosen.some((s) => leaves(s, call) || replacesId(s)) &&
        asksWhoActs(node.test ?? node.discriminant, context)
      )
    if (node.type !== 'CallExpression') return false
    const name = nameOfCallee(node)
    if (NO_RIGHT.test(name) || CONVERTS.test(name)) return false
    if (node.arguments.some(getsId)) return true
    if (node.range[1] > call.range[0]) return false
    if (ASSERTION.test(context.sourceCode.getText(node.callee)))
      return asksWhoActs(node.arguments[0], context)
    if (!ASKS.test(name) || isSignIn(node, context)) return false
    // `authorize({ context, input })`, and not `assertNoDuplicate(context, draft)`.
    return (
      !holdsRequest(node, context) ||
      (node.arguments.some((a) => tellsWhoActs(a, context)) &&
        node.arguments.some(getsRequest))
    )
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
    /-repo(\.[jt]s)?$/.test(definition.parent.source?.value)
  )
}

const IS_ID = /(^id|_id|Id|ID)$/
// Who is acting, in the `context` of a service, which also has a locale or a page.
const ACTOR =
  /(user|owner|account|member|org|organi[sz]ation|tenant|customer|actor|team|workspace|role|permissions?|scope)(_?id)?$/i

/** What a request may not decide: the owner in the `context` of a call. */
export const requestOwners = ({ context, report }) => ({
  CallExpression(call) {
    const argument = call.arguments
      .map((a) => bare(constantOf(bare(a), context) ?? a))
      .find((a) => a.type === 'ObjectExpression' && propertyOf(a, 'context'))
    if (!argument) return
    // A log and an error take a `context` too, and it may hold what the client sent.
    const isRepo = isRepoFunction(call.callee, context)
    const isService =
      propertyOf(argument, 'input') || nameOfCallee(call) === 'next'
    if (!isRepo && !isService) return
    const { value } = propertyOf(argument, 'context')
    const found = requestReads(value, context).find(({ read, names }) => {
      if (isRepo) return !isDecided({ read, call, context })
      // `{ ...context, ...data }` lets the request replace who is acting.
      if (names.length === 0)
        return originOf(read, context).keys.at(-1) !== 'context'
      return (
        names.some((name) => ACTOR.test(name)) &&
        !isDecided({ read, call, context })
      )
    })
    if (found) report(found.read)
  },
})

// ---- optional-scope ----

const isAbsent = (type) => /^TS(Undefined|Never)Keyword$/.test(type?.type ?? '')

/** What a `type` of this file with this name stands for, or undefined. */
function aliased(typeName, context) {
  if (typeName?.type !== 'Identifier') return undefined
  const [definition] = variableOf(typeName, context)?.defs ?? []
  return definition?.type === 'Type'
    ? definition.node.typeAnnotation
    : undefined
}

/** True for `a?: T` and `a: T | undefined`. `a?: never` says that this case has none. */
function mayBeLeftOut(member, type, context) {
  if (isAbsent(type)) return false
  const own = aliased(type?.typeName, context) ?? type
  return (
    member.optional || (own?.type === 'TSUnionType' && own.types.some(isAbsent))
  )
}

/** The members of a type that have a name, as { node, type, isOptional }, in this file. */
function membersOf(type, name, context) {
  const from = (types) => types.flatMap((t) => membersOf(t, name, context))
  const among = (members) =>
    members
      .filter((m) => m.type === 'TSPropertySignature' && m.key.name === name)
      .map((node) => {
        const own = node.typeAnnotation?.typeAnnotation
        return { node, type: own, isOptional: mayBeLeftOut(node, own, context) }
      })
  if (type?.type === 'TSTypeLiteral') return among(type.members)
  if (type?.type === 'TSUnionType') return from(type.types)
  if (type?.type === 'TSIntersectionType') {
    const parts = type.types.map((part) => from([part]))
    // `Loose & { scope: Scope }` requires the scope.
    const strict = parts.find(
      (part) => part.length > 0 && part.every((m) => !m.isOptional),
    )
    return strict ?? parts.flat()
  }
  if (type?.type !== 'TSTypeReference') return []
  const [inner] = type.typeArguments?.params ?? []
  const wrapper = type.typeName.name
  if (/^(Readonly|Pick|Omit)$/.test(wrapper)) return from([inner])
  if (wrapper === 'Partial')
    return from([inner]).map((m) => ({ ...m, node: type, isOptional: true }))
  return membersOfDeclared(type.typeName, name, context)

  function membersOfDeclared(typeName, key) {
    const alias = aliased(typeName, context)
    if (alias) return membersOf(alias, key, context)
    if (typeName.type !== 'Identifier') return []
    const declared = variableOf(typeName, context)?.defs[0]?.node
    if (declared?.type !== 'TSInterfaceDeclaration') return []
    const own = among(declared.body.body)
    return own.length > 0
      ? own
      : declared.extends.flatMap((base) =>
          membersOfDeclared(base.expression, key),
        )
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

/**
 * The calls and keys that a node is given to, from the inside out: and, `where:`. A clause
 * in a `const`, or pushed to a list, goes on to where that name is used.
 */
function placesOf(node, context, seen = new Set()) {
  const places = []
  const follow = (name) => {
    const variable = variableOf(name, context)
    if (!variable || seen.has(variable)) return
    seen.add(variable)
    for (const { identifier } of variable.references)
      places.push(...placesOf(identifier, context, seen))
  }
  for (let inner = node; inner.parent; inner = inner.parent) {
    const { parent } = inner
    // What is awaited is rows, and no part of the query any more.
    if (parent.type === 'AwaitExpression') break
    if (parent.type === 'CallExpression' && parent.arguments.includes(inner)) {
      places.push(nameOfCallee(parent))
      const { object } = parent.callee
      if (nameOfCallee(parent) === 'push' && object?.type === 'Identifier')
        follow(object)
    }
    if (parent.type === 'Property' && parent.value === inner)
      places.push(`${parent.key.name}:`)
    if (parent.id?.type === 'Identifier' && parent.init === inner)
      if (!isFunction(inner)) follow(parent.id)
  }
  return places
}

const isInFilter = (node, context) =>
  placesOf(node, context).some((place) =>
    /^(where:?|and|or|having|innerJoin|rightJoin)$/.test(place),
  )

/** True in an outer join or a selected column, which leaves no rows out. */
const addsToRows = (node, context) =>
  placesOf(node, context).some((place) =>
    /^(select|selectDistinct|leftJoin|fullJoin|with:|extras:)$/.test(place),
  )

/** A value from `context` that limits rows by equality, or through a function of the app. */
export function optionalScopes({ context, report }) {
  const reported = new Set()
  const check = (expression) => {
    const node = bare(expression)
    if (!node || addsToRows(node, context)) return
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
      if (node.callee.type !== 'Identifier' || !isInFilter(node, context))
        return
      const [definition] = variableOf(node.callee, context)?.defs ?? []
      // `lt(page.expiresAt, context.now)` limits rows by time.
      if (/^drizzle-orm/.test(definition?.parent?.source?.value ?? '')) return
      node.arguments.forEach(check)
    },
    // Drizzle's `findMany({ where: { ownerId: … } })`, and what is deeper in it.
    "Property[key.name='where'] Property"(node) {
      check(node.value)
    },
  }
}

// ---- session-setting ----

/** The strings and the values that a text is put together from, in their order. */
function piecesOf(expression, context) {
  const node = bare(expression)
  const template = node?.quasi ?? node
  if (template?.type === 'TemplateLiteral')
    return template.quasis.flatMap((part, i) => [
      ...(i > 0 ? [template.expressions[i - 1]] : []),
      part.value.cooked,
    ])
  if (node?.type === 'BinaryExpression')
    return [node.left, node.right].flatMap((side) => piecesOf(side, context))
  const constant = constantOf(node, context)
  return constant ? piecesOf(constant, context) : [textOf(node) ?? node]
}

/** The text of a statement, with `«n»` for the value at place n, and those values. */
function sqlOf(expression, context) {
  const values = []
  const text = piecesOf(expression, context)
    .map((piece) =>
      typeof piece === 'string' ? piece : `«${values.push(piece) - 1}»`,
    )
    .join('')
  return { text, values }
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

/** The code of a text, without its comments and with every string empty. */
const codeOf = (text) =>
  text.replace(/--.*$|\/\*[^]*?\*\//gm, ' ').replace(/'(?:[^']|'')*'/g, "''")

// `SET a TO DEFAULT` and `SET ROLE NONE` do what a `RESET` does.
const SET_BACK =
  /^\s*set\s+(?:session\s+)?(?:(role)\s+none|([\w."]+)\b.*\bdefault)\s*$/is

/** What the statements of a text name after `keyword`: `SET ROLE a` gives role. */
const namesAfter = (keyword, text) =>
  codeOf(text)
    .split(';')
    .map((statement) => statement.replace(SET_BACK, 'reset $1$2'))
    .map((statement) => statement.match(keyword)?.[1].toLowerCase())
    .filter(Boolean)
const SET =
  /^\s*set\s+(?:session\s+)?(?!(?:local|transaction|constraints)\b)([\w."«»]+)/i
const RESET = /^\s*(?:reset|discard)\s+(?:session\s+)?([\w."]+)/i

/**
 * The settings that a text gives to `set_config` with `false`, there or as a parameter.
 * One whose name is not in the text counts as `all`, for only `RESET ALL` surely ends it.
 */
function sessionConfigs({ text, values, parameters }) {
  const isFalse = (argument = '') => {
    const [, value, parameter] = argument.match(/^(?:«(\d+)»|\$(\d+))$/) ?? []
    return (
      /^false$/i.test(argument) ||
      bare(value ? values[value] : parameters[parameter - 1])?.value === false
    )
  }
  const calls = setConfigCalls(codeOf(text))
  if (!calls.some((found) => isFalse(found[2]))) return []
  const names = [...text.matchAll(/\bset_config\s*\(\s*'([\w.]+)'/gi)]
  return names.length === calls.length
    ? names.map(([, name]) => name.toLowerCase())
    : ['all']
}

/** True for a connection that no other request gets: `new Client(…)`. */
function isOwnConnection(node, context) {
  const made = constantOf(bare(node), context)
  return (
    made?.type === 'NewExpression' &&
    (made.callee.property?.name ?? made.callee.name) === 'Client'
  )
}

/** True in a listener for `connect`, which runs once for each connection. */
const isOnConnect = (node, context) =>
  functionsAround(node)
    .flatMap((fn) => callsThatGet(fn, context))
    .some(
      (call) =>
        nameOfCallee(call) === 'on' && textOf(call.arguments[0]) === 'connect',
    )

/** A setting that stays on a pooled connection after the transaction. */
export function sessionSettings({ context, report }) {
  const found = []
  const resets = []
  const isSender = (node) =>
    node?.type === 'CallExpression' &&
    /^(execute|query)$/.test(node.callee.property?.name)
  /** The call that sends a text. One in another text, or in the query builder, has none. */
  const senderOf = (node) => {
    const { parent } = isSqlRaw(node.parent) ? node.parent : node
    if (parent.type !== 'VariableDeclarator')
      return isSender(parent) ? parent : undefined
    return variableOf(parent.id, context)
      ?.references.map(({ identifier }) => identifier.parent)
      .find(isSender)
  }
  const madeOf = (node) => bare(constantOf(bare(node), context) ?? node)
  const check = (node, sender) => {
    const made = madeOf(node)
    const config = made.type === 'ObjectExpression' ? made : undefined
    const list = madeOf(
      config ? propertyOf(config, 'values')?.value : sender?.arguments[1],
    )
    const { text, values } = sqlOf(
      config ? propertyOf(config, 'text')?.value : node,
      context,
    )
    const parameters = list?.elements ?? []
    const names = sessionConfigs({ text, values, parameters })
    // Where and when a statement is sent, to find the `RESET` that ends a `SET`.
    const sent = {
      at: node.range[0],
      scope: functionsAround(node).at(-1),
      by: sender && context.sourceCode.getText(sender.callee.object),
    }
    if (sender) {
      names.push(...namesAfter(SET, text))
      // Each call to a pool can take another connection.
      if (!/(db|pool)$/i.test(sent.by))
        for (const name of namesAfter(RESET, text))
          resets.push({ ...sent, name })
    }
    if (names.length === 0) return
    if (sender && isOwnConnection(sender.callee.object, context)) return
    const isFixed =
      values.length === 0 &&
      (!list || list.type === 'ArrayExpression') &&
      parameters.every((p) => p?.type === 'Literal')
    if (!isFixed || !isOnConnect(node, context))
      found.push({ ...sent, node, isFixed, names })
  }
  return {
    TaggedTemplateExpression(node) {
      if (isSqlTag(node)) check(node, senderOf(node))
    },
    CallExpression(node) {
      const [first] = node.arguments
      if (!first) return
      const text = constantOf(first, context) ?? first
      if (isSqlTag(text) || isSqlRaw(text)) return
      if (isSqlRaw(node)) check(first, senderOf(first))
      else if (isSender(node)) check(first, node)
    },
    'Program:exit'() {
      // A migration lifts a limit for itself, and resets it on the same connection.
      for (const { node, at, scope, by, isFixed, names } of found) {
        const isReset = names.every((name) =>
          resets.some(
            (r) =>
              r.scope === scope &&
              r.by === by &&
              r.at >= at &&
              (r.name === name || r.name === 'all'),
          ),
        )
        if (!isFixed || !isReset) report(node)
      }
    },
  }
}
