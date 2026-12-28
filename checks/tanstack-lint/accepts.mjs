// What shows that a match of a pattern is right, for patterns.mjs.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { sourceFiles } from './app-names.mjs'
import { bare, functionsAround, isFunction, variableOf } from './nodes.mjs'

const APP = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** The value of a `const`, or the node itself. */
function valueOf(expression, context) {
  const node = bare(expression)
  if (node?.type !== 'Identifier') return node
  const [definition] = variableOf(node, context)?.defs ?? []
  return definition?.type === 'Variable' && definition.parent.kind === 'const'
    ? bare(definition.node.init)
    : node
}

/** Every node inside `node`, itself included. */
export function* within(node, context) {
  yield node
  for (const key of context.sourceCode.visitorKeys[node.type] ?? [])
    for (const child of [node[key]].flat())
      if (child) yield* within(child, context)
}

const calleeName = ({ callee }) => {
  const called = bare(callee)
  return called.property?.name ?? called.name ?? ''
}

const isTransaction = (node) =>
  node.type === 'CallExpression' &&
  /^(transaction|inTransaction)$/.test(calleeName(node))

const WRITES =
  /^(insert|update|delete|remove|save|write|create|add|set|replace|upsert|record|mark|move|apply|store|execute|put|archive|revoke)/i

/** True when the transaction wrote nothing before this line, so nothing is committed. */
function hasWrittenNothing(node, context) {
  const work = functionsAround(node).find((fn) => isTransaction(fn.parent))
  if (!work) return false
  for (const inner of within(work.body, context))
    if (
      inner.type === 'CallExpression' &&
      inner.range[1] <= node.range[0] &&
      WRITES.test(calleeName(inner))
    )
      return false
  return true
}

/** The calls of a chain, last one first: `db.select().from(a).limit(1)`. */
function* chainOf(call) {
  for (let node = call; node; node = bare(node.callee?.object))
    if (node.type === 'CallExpression') yield node
}

/** True when each join adds one row at most, or the limit counts groups. */
function keepsRows(call, context) {
  const calls = [...chainOf(call)]
  if (calls.some((c) => calleeName(c) === 'groupBy')) return true
  return calls
    .filter((c) => /^(left|right|inner|full)Join$/.test(calleeName(c)))
    .every(
      ({ arguments: [table, on] }) =>
        on &&
        // `eq(line.orderId, order.id)`: the id of the joined table names one row.
        [...within(on, context)].some(
          (n) =>
            n.type === 'MemberExpression' &&
            n.property.name === 'id' &&
            n.object.name === table.name,
        ),
    )
}

/** True when the transaction does more than its one line shows. */
function sendsMore(node, context) {
  const work = node.type === 'BlockStatement' ? node.parent : node
  const [handle] = context.sourceCode.getDeclaredVariables(work)
  const uses = handle?.references ?? []
  return (
    uses.length > 1 ||
    uses.some(({ identifier }) => functionsAround(identifier)[0] !== work)
  )
}

/** True for a function that a package gives, such as `findUp` or `listFiles`. */
function isFromPackage(call, context) {
  const callee = bare(call.callee)
  if (callee.type !== 'Identifier') return false
  const [definition] = variableOf(callee, context)?.defs ?? []
  return (
    definition?.type === 'ImportBinding' &&
    !/^([#@~]|\.{1,2})\//.test(definition.parent.source.value)
  )
}

const QUERY =
  /^(select|selectDistinct|insert|update|delete|execute|findMany|findFirst)$/

/** True when each call that looks like a query is a function of a package. */
function onlyCallsPackages(node, context) {
  const calls = [...within(node.body, context)].filter(
    (inner) =>
      inner.type === 'CallExpression' &&
      (QUERY.test(calleeName(inner)) ||
        (inner.callee.type === 'Identifier' &&
          /^(find|list|insert|update|delete)[A-Z]/.test(inner.callee.name))),
  )
  return calls.every((call) => isFromPackage(call, context))
}

/** True for a function only handed to other calls, or whose last value is an object. */
function hasGivenShape(node, context) {
  const last = node.params.at(-1)?.left ?? node.params.at(-1)
  const named =
    last?.type === 'ObjectPattern' || /^(options|opts)$/.test(last?.name)
  const count = node.params.filter((p) => p.name !== 'this').length
  if (count - (named ? 1 : 0) <= 2) return true
  const owner = node.type === 'FunctionDeclaration' ? node : node.parent
  const uses = context.sourceCode
    .getDeclaredVariables(owner)
    .filter(({ name }) => name === owner.id.name)
    .flatMap(({ references }) => references)
    .filter(({ init }) => !init)
    .map(({ identifier }) => identifier)
  return (
    uses.length > 0 &&
    uses.every(
      (use) =>
        use.parent.type === 'CallExpression' &&
        use.parent.arguments.includes(use),
    )
  )
}

/** True unless a program adds to a version it read: `version: read.version + 1`, also through a `const`. */
function isCountedInSql(node, context) {
  const value = valueOf(node.value, context)
  const isSum = value?.type === 'BinaryExpression' && value.operator === '+'
  // In a repository, `version-increment` reports a sum that stands in place.
  const isReported =
    /-repo\.ts$/.test(context.filename) && value === bare(node.value)
  return !isSum || isReported
}

const MARKED = /^\s*import\s+['"]@tanstack\/react-start\/server-only['"]/m

/** The file of the app that an import names, or undefined. */
function fileOf(from, context) {
  if (!/^([#@~]|\.{1,2})\//.test(from)) return undefined
  const path = from.startsWith('.')
    ? resolve(dirname(context.filename), from)
    : join(APP, from.replace(/^[#@~]\//, 'src/'))
  return ['', '.ts', '.tsx', '/index.ts']
    .map((ending) => path + ending)
    .find((name) => existsSync(name) && statSync(name).isFile())
}

/** True for an import of a module that has the marker, so a build stops at that one. */
function hasMarker(from, context) {
  const file = fileOf(from, context)
  return file !== undefined && MARKED.test(readFileSync(file, 'utf8'))
}

/** True in a module that imports a marked one: no client file can reach it. */
const isMarkedBelow = (_, context) =>
  context.sourceCode.ast.body.some(
    (statement) =>
      statement.type === 'ImportDeclaration' &&
      statement.importKind !== 'type' &&
      hasMarker(statement.source.value, context),
  )

/** True when the `try` only reads a text, which fails in one way: `JSON.parse(text)`. */
function onlyParses(node, context) {
  let clause = node
  while (clause.type !== 'CatchClause') clause = clause.parent
  const calls = [...within(clause.parent.block, context)].filter(({ type }) =>
    /^(Call|New)Expression$/.test(type),
  )
  return (
    calls.length > 0 &&
    calls.every(({ callee }) =>
      /^(JSON\.parse|URL|RegExp|BigInt|atob|decodeURI(Component)?)$/.test(
        context.sourceCode.getText(callee),
      ),
    )
  )
}

// With `not`, these fail when the element is missing. I ran each on an empty page. With a
// list they pass there, as an empty page has none of its texts.
const NEEDS_ELEMENT =
  /^(toHave(Attribute|Text|Class|CSS|Id|Values?|Role|JSProperty|AccessibleName|AccessibleDescription)|toContain(Text|Class)|toBe(Checked|Disabled|Enabled|Editable|Empty|Focused)|toMatchAriaSnapshot)$/
const TAKES_LIST = /^to(Have|Contain)(Text|Class)$/
const PRESENCE =
  /^(toBe(Visible|Hidden|Attached|InViewport)|toHave(Count|URL|Title))$/
// Playwright waits for the element before each of these.
const ACTION =
  /^(click|dblclick|tap|fill|check|uncheck|selectOption|hover|setInputFiles)$/

/** True for a text or a pattern, also through a `const` or a value typed `string`. */
function isOneText(expression, context) {
  const node = expression && valueOf(expression, context)
  if (node?.type !== 'Identifier')
    return /^(Literal|TemplateLiteral)$/.test(node?.type)
  const [definition] = variableOf(node, context)?.defs ?? []
  return (
    definition?.name.typeAnnotation?.typeAnnotation.type === 'TSStringKeyword'
  )
}

/** What `expect(…)` asserts in a call, as { matcher, isNegated, isAbsence }, or null. */
function assertionOf(call, context) {
  if (call.type !== 'CallExpression') return null
  const { property, object } = call.callee
  const isNegated = object?.property?.name === 'not'
  const start = isNegated ? object.object : object
  const isExpect =
    start?.type === 'CallExpression' &&
    (start.callee.name === 'expect' || start.callee.object?.name === 'expect')
  if (!isExpect) return null
  const matcher = property.name
  const [first] = call.arguments
  const isAbsence = isNegated
    ? // `not.toBeHidden()` needs an element that shows.
      !(NEEDS_ELEMENT.test(matcher) || matcher === 'toBeHidden') ||
      (TAKES_LIST.test(matcher) && !isOneText(first, context))
    : matcher === 'toBeHidden' ||
      (matcher === 'toHaveCount' && first?.value === 0)
  return { matcher, isNegated, isAbsence }
}

/** What a name stands for, in this file or in one it imports: a function, or a value. */
function definedAs(name, context) {
  const [definition] = variableOf(name, context)?.defs ?? []
  if (definition?.type === 'FunctionName') return definition.node
  if (definition?.type === 'Variable') return definition.node.init ?? undefined
  const file =
    definition?.type === 'ImportBinding' &&
    fileOf(definition.parent.source.value, context)
  if (!file) return undefined
  const { parser } = context.languageOptions
  const { ast } = parser.parseForESLint(readFileSync(file, 'utf8'), {
    filePath: file,
    sourceType: 'module',
    range: true,
  })
  const wanted = definition.node.imported?.name
  if (!wanted) return undefined
  for (const { declaration } of ast.body) {
    if (declaration?.id?.name === wanted) return declaration
    for (const { id, init } of declaration?.declarations ?? [])
      if (id.name === wanted) return init ?? undefined
  }
  return undefined
}

/** The body of the function that a call names. */
const bodyOfCalled = ({ callee }, context) =>
  callee.type === 'Identifier' ? definedAs(callee, context)?.body : undefined

/** True for the name of a middleware that catches what fails after it. */
export function catchesErrors(name, context) {
  const made = name?.type === 'Identifier' && definedAs(name, context)
  return (
    Boolean(made) &&
    [...within(made, context)].some(
      ({ type, block, handler }) =>
        type === 'TryStatement' &&
        handler &&
        [...within(block, context)].some(
          (n) => n.type === 'CallExpression' && calleeName(n) === 'next',
        ),
    )
  )
}

/** True for `src/start.ts` whose request middleware holds such a one. */
export const hasErrorHandler = (program, context) =>
  [...within(program, context)].some(
    ({ type, key, value }) =>
      type === 'Property' &&
      key.name === 'requestMiddleware' &&
      value.type === 'ArrayExpression' &&
      value.elements.some((element) => catchesErrors(element, context)),
  )

/** True for the app's one function that reads the constraint from the error's `cause`. */
function isOnlyHelper(node, context) {
  const work = functionsAround(node).at(-1)
  if (!work) return false
  const reads = (name) =>
    [...within(work, context)].some(
      ({ type, property, properties }) =>
        (type === 'MemberExpression' && property.name === name) ||
        (type === 'ObjectPattern' &&
          properties.some(({ key }) => key?.name === name)),
    )
  return (
    reads('cause') &&
    reads('constraint') &&
    ![...sourceFiles(APP)].some(
      (file) =>
        join(APP, file) !== context.filename &&
        /['"`]23505['"`]/.test(readFileSync(join(APP, file), 'utf8')),
    )
  )
}

const MAY_NOT_RUN =
  /^(If|Switch|Try|For|ForOf|ForIn|While|DoWhile)Statement$|^(Conditional|Logical)Expression$/

/**
 * True when `node` cannot pass on an empty page: it asserts something about an element that
 * is there, or before `until` it waits for one, itself or in a function that it calls.
 */
function needsPage({ node, context, until, follow, isAwaited = false }) {
  if (MAY_NOT_RUN.test(node.type)) return false
  if (node.type === 'CallExpression') {
    const found = assertionOf(node, context)
    if (
      found &&
      !found.isAbsence &&
      (NEEDS_ELEMENT.test(found.matcher) || PRESENCE.test(found.matcher))
    )
      return true
    if (isAwaited && node.range[1] <= until) {
      const { property, object } = node.callee
      if (
        ACTION.test(property?.name) &&
        !/^(keyboard|mouse|touchscreen)$/.test(object.property?.name)
      )
        return true
      const body = follow && bodyOfCalled(node, context)
      if (
        body &&
        needsPage({ node: body, context, until: Infinity, follow: false })
      )
        return true
    }
  }
  for (const key of context.sourceCode.visitorKeys[node.type] ?? [])
    for (const child of [node[key]].flat()) {
      if (!child) continue
      // A function runs here only when `expect(…).toPass()` or a step gets it.
      if (
        isFunction(child) &&
        !/^(expect|step)$/.test(node.callee && calleeName(node))
      )
        continue
      if (
        needsPage({
          node: child,
          context,
          until,
          follow,
          isAwaited: node.type === 'AwaitExpression',
        })
      )
        return true
    }
  return false
}

/** What a step that asserts an absence says is not there, as [{ matcher, call }]. */
const absencesIn = (step, context) =>
  [...within(step.body, context)]
    .map((call) => ({ ...assertionOf(call, context), call }))
    .filter(({ isAbsence }) => isAbsence)

/** True when a step that asserts an absence cannot pass on an empty page. */
function failsWithoutPage(node, context) {
  const step = node.arguments.find(isFunction)
  if (!step) return false
  const starts = absencesIn(step, context).map(({ call }) => call.range[0])
  return needsPage({
    node: step.body,
    context,
    until: Math.min(...starts),
    follow: true,
  })
}

/** True when a step reads an answer or a file, as far as its own code shows. */
export function readsNoPage(node, context) {
  const step = node.arguments.find(isFunction)
  return (
    step !== undefined &&
    absencesIn(step, context).every(
      ({ matcher }) => !PRESENCE.test(matcher) && !NEEDS_ELEMENT.test(matcher),
    ) &&
    ![...within(step.body, context)].some(
      ({ type, name }) =>
        type === 'Identifier' && /page|locator|^getBy[A-Z]/i.test(name),
    )
  )
}

const isTypeOnly = ({ specifiers }) =>
  specifiers?.length > 0 && specifiers.every((s) => s.exportKind === 'type')

/** Whether `orderBy` stands after the call in the same chain. Its place changes nothing. */
function isOrderedLater(node) {
  for (let at = node; at?.parent?.type === 'MemberExpression';) {
    if (at.parent.object !== at) return false
    if (at.parent.property.name === 'orderBy') return true
    at = at.parent.parent
  }
  return false
}

/** By rule: `(node, context)` is true for a match that is right. */
export const accepts = {
  'duplicate-code': isOnlyHelper,
  'absence-only': failsWithoutPage,
  'limit-without-order': isOrderedLater,
  're-export': isTypeOnly,
  'secret-marker': isMarkedBelow,
  'catch-all-result': onlyParses,
  'transaction-result': hasWrittenNothing,
  'limit-on-join': keepsRows,
  'stylesheet-rerun': () => !existsSync(join(APP, 'src/styles.css')),
  'query-per-item': onlyCallsPackages,
  'one-statement-transaction': sendsMore,
  'positional-parameters-inside': hasGivenShape,
  'version-from-code': isCountedInSql,
}

// ---- query-in-loop ----

const LOOP = /^(ForOf|ForIn|For|While|DoWhile)Statement$/
const HANDLE = /^(db|tx|trx|sp|conn|handle|dbClient)$/

/** True for a query on a connection, as `tx.insert(…)` or `db.query.order.findMany(…)`. */
function isQuery(node) {
  const callee = bare(node.callee)
  if (callee.type !== 'MemberExpression') return false
  const object = bare(callee.object)
  if (/^(findMany|findFirst)$/.test(callee.property.name))
    return bare(object.object)?.property?.name === 'query'
  return (
    /^(insert|update|delete|select|selectDistinct|execute)$/.test(
      callee.property.name,
    ) &&
    (HANDLE.test(object.name) || bare(object.callee)?.name === 'conn')
  )
}

/** The nearest loop whose body holds a node, also through a function in that body. */
function loopAround(node) {
  for (let n = node; n.parent; n = n.parent)
    if (LOOP.test(n.parent.type) && n.parent.body === n) return n.parent
  return undefined
}

/** The end of the chain that a query starts: `tx.select().from(a).for('update')`. */
function wholeOf(query) {
  let node = query
  while (
    (node.parent.type === 'MemberExpression' && node.parent.object === node) ||
    (node.parent.type === 'CallExpression' && node.parent.callee === node)
  )
    node = node.parent
  return node
}

/** True for a list put in order: `ids.sort()`, `[...ids].toSorted()`, also through a `const`. */
function isSorted(expression, context) {
  let node = valueOf(expression, context)
  while (node?.type === 'CallExpression') {
    if (/^(sort|toSorted|sortBy|orderBy)$/.test(calleeName(node))) return true
    // `ids.toSorted().map(keyOf)` keeps the order.
    node = valueOf(node.callee.object, context)
  }
  return false
}

/** True for a statement that only takes a lock. */
function takesLock(query, context) {
  const whole = wholeOf(query)
  if ([...chainOf(whole)].some((call) => calleeName(call) === 'for'))
    return calleeName(query).startsWith('select')
  const text = context.sourceCode.getText(whole)
  return (
    calleeName(query) === 'execute' &&
    (/\bpg_advisory_xact_lock(_shared)?\s*\(/i.test(text) ||
      /\bfor\s+(no\s+key\s+)?(update|share)\b/i.test(text)) &&
    !/\b(insert\s+into|delete\s+from|update\s+\S+\s+set)\b/i.test(text)
  )
}

/** True for a loop over a list: `for (const a of list)`, `for (…; i < list.length; …)`. */
const isOverList = (loop, context) =>
  /^For(Of|In)Statement$/.test(loop.type) ||
  (loop.type === 'ForStatement' &&
    loop.test !== null &&
    /\.(length|size)\b/.test(context.sourceCode.getText(loop.test)))

/** The names that a query's answer gets: `const [found] = await …`, `taken = (await …).length > 0`. */
function answerOf(query, context) {
  let node = wholeOf(query)
  while (
    !isFunction(node.parent) &&
    !/^(VariableDeclarator|AssignmentExpression|\w+Statement)$/.test(
      node.parent.type,
    )
  )
    node = node.parent
  const target = node.parent.id ?? node.parent.left
  return target && !isFunction(node.parent)
    ? [...within(target, context)]
        .filter(({ type }) => type === 'Identifier')
        .map(({ name }) => name)
    : []
}

/** True when what the query found ends the loop, as a search for a free name does. */
function endsLoop({ query, loop, context }) {
  const names = answerOf(query, context)
  const reads = (test) =>
    [...within(test, context)].some(
      (n) => n === query || (n.type === 'Identifier' && names.includes(n.name)),
    )
  if (loop.test && loop.type !== 'ForStatement' && reads(loop.test)) return true
  const leaves = (branch) =>
    branch &&
    [...within(branch, context)].some(
      (n) =>
        /^(ReturnStatement|BreakStatement)$/.test(n.type) &&
        loopAround(n) === loop,
    )
  return [...within(loop.body, context)].some(
    (n) =>
      n.type === 'IfStatement' &&
      reads(n.test) &&
      (leaves(n.consequent) || leaves(n.alternate)),
  )
}

/**
 * True for a loop over a list whose length the code gives: `for (const t of [a, b])`, also
 * through a `const` that nothing adds to.
 */
function isOverFixedList(loop, context) {
  if (loop.type !== 'ForOfStatement') return false
  const list = valueOf(loop.right, context)
  if (
    list?.type !== 'ArrayExpression' ||
    list.elements.some((element) => element?.type === 'SpreadElement')
  )
    return false
  const named = bare(loop.right)
  if (named.type !== 'Identifier') return true
  return variableOf(named, context).references.every(
    ({ identifier, init }) =>
      init ||
      (identifier.parent.type === 'ForOfStatement' &&
        identifier.parent.right === identifier) ||
      /^(length|map|forEach|entries|values)$/.test(
        identifier.parent.type === 'MemberExpression' &&
          !identifier.parent.computed &&
          identifier.parent.property.name,
      ),
  )
}

/** The nearest loop around a node that runs once for each row, or undefined. */
function loopOverRows(node, context) {
  let loop = loopAround(node)
  while (loop && isOverFixedList(loop, context)) loop = loopAround(loop)
  return loop
}

/** A query for each turn of a loop, but not a lock in order and not a search. */
export function queriesInLoops({ context, report }) {
  return {
    CallExpression(node) {
      if (!isQuery(node)) return
      const loop = loopOverRows(node, context)
      if (!loop) return
      if (
        loop.type === 'ForOfStatement' &&
        takesLock(node, context) &&
        isSorted(loop.right, context)
      )
        return
      if (
        !isOverList(loop, context) &&
        /^(select|selectDistinct|execute|findMany|findFirst)$/.test(
          calleeName(node),
        ) &&
        endsLoop({ query: node, loop, context })
      )
        return
      report(node)
    },
  }
}
