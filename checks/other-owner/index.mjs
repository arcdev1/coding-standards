// Each entry that takes the id of a record, an account or a person has a test with someone
// else's (§11). A schema names an owner only where every entry that takes it has that test (§8).
//
// A test proves it with assertOthersRefused() from refusal.mjs, under the entry's name. The
// entries are the server functions and route handlers that the permission census reads too.
// The tests are read as text, and never run here: the app's own test run judges the answers.
//
// What it cannot see:
// - Whether the call in the test is the entry that it names, or the service that the entry
//   only passes the input to.
// - Whether the other person is refused for the record, and not for a role that they lack.
// - What an entry does with a schema that its code names, where the entry cannot be followed.
//   It counts as one that takes each owner in that schema, also where it only reads a row of
//   the database with it.
// - That the handler of a server function parses what it reads by itself with a schema, when
//   another entry takes that schema and has the test.
// - An id under a name that does not say so, such as a slug, and one that a handler of a
//   server function reads from the request itself.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { findEdges, readApp } from './edges.mjs'
import { gitIgnored } from './git-ignored.mjs'
import { inputReader } from './input.mjs'
import { callsInTests } from './test-calls.mjs'

const RULES = {
  record: 'standards/other-record',
  account: 'standards/other-account',
}
const IN_INPUT = 'standards/owner-in-input'
const SCHEMA = /^(object|strictObject|looseObject|extend|safeExtend)$/
// The code that tanstack-lint reads, where this rule was until 6.9.0.
const APP_CODE =
  /^src\/(?!components\/ui\/).*(?<!\.(test|spec|test-d|gen))\.tsx?$/
const TEST_CODE = /\/(__tests__|test|test-support|testsupport|devsupport)\//
const HELPER = 'assertOthersRefused'
const MODULE = /(^|\/)standards\/other-owner\/refusal\.mjs$/

export function run({ app, settings }) {
  const { accounts, dirs } = readSettings(settings)
  const { ts, files, fileOf, parse } = readApp({ app, dirs })
  const { edges, reader } = findEdges({
    ts,
    files,
    names: { guards: [], signedIn: [], testGuards: [] },
    parse,
    fileOf,
  })
  if (edges.length === 0)
    throw new Error(
      `there is no server function and no route handler in ${dirs.join(', ')}. Name the app's source folders in "dirs", or switch the check off with the reason`,
    )
  const { proven, refused } = provenEntries(app)
  const isHeld = baselineOf(app)
  const takenBy = inputReader({ ts, parse, fileOf, reader, accounts })
  // Each field of a schema → the entries that take it without a test. `named` is for one
  // that no entry takes, as far as this check can tell.
  const untested = new Map()
  const named = new Map()
  // The census checks that a test endpoint is closed outside tests. So a field that only
  // such an endpoint takes needs no test.
  const inTests = new Set(
    edges
      .filter(({ forTests }) => forTests)
      .map(takenBy)
      .flatMap((taken) => [...taken.fields, ...taken.named]),
  )
  const findings = edges
    .filter(({ forTests }) => !forTests)
    .filter((edge) => !isAuthLibrary({ ts, reader, edge }))
    .flatMap((edge) => {
      const taken = takenBy(edge)
      const open = proven.has(`account ${edge.at}`) ? [] : [edge.at]
      for (const [map, fields] of [
        [untested, taken.fields],
        [named, taken.named],
      ])
        for (const field of fields)
          map.set(field, [...(map.get(field) ?? []), ...open])
      // Before 6.7.0, an account in the body of a route was reported as a record, and the
      // message asked for a test without `sends`.
      const wasRecord = taken.account?.read === true
      const isProven = (sends) =>
        proven.has(`${sends} ${edge.at}`) ||
        (sends === 'account' &&
          wasRecord &&
          !taken.record &&
          proven.has(`record ${edge.at}`))
      const found = Object.entries(RULES)
        .filter(([sends]) => taken[sends])
        .filter(([sends]) => !isProven(sends))
        .map(([sends, rule]) => ({
          rule,
          at: edge.at,
          path: edge.path,
          line: edge.line,
          sends,
          taken: taken[sends],
          lost: refused.get(`${sends} ${edge.at}`),
        }))
      const keepsRule =
        wasRecord &&
        isHeld(RULES.record, edge.at) &&
        !isHeld(RULES.account, edge.at)
      // One entry of the baseline allows one finding.
      return keepsRule
        ? found.slice(0, 1).map((one) => ({ ...one, rule: RULES.record }))
        : found
    })
  const inInput = ownerFields({ ts, app, files, parse, reader })
    .map((one) => ({
      ...one,
      untested:
        untested.get(one.field) ??
        named.get(one.field) ??
        (inTests.has(one.field) ? [] : undefined),
    }))
    // No entry takes it, or one that no test proves.
    .filter((one) => one.untested?.length !== 0)
  return {
    findings: [...findings, ...inInput],
    explain: (fresh) =>
      fresh.map((one) =>
        one.rule === IN_INPUT ? explainInput(one) : explain(one),
      ),
  }
}

/** Each field of a schema that names an owner, by the names that tanstack-lint has for one. */
function ownerFields({ ts, app, files, parse, reader }) {
  const file = join(app, '.standards.json')
  const { checks } = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : {}
  const names = checks?.['tanstack-lint']?.ownerFields ?? [
    'ownerId',
    'organizationId',
    'tenantId',
  ]
  const { ignores } = gitIgnored(app)
  return files
    .filter(({ path }) => APP_CODE.test(path) && !TEST_CODE.test(path))
    .filter(({ text }) => names.some((name) => text.includes(name)))
    .filter(({ path }) => !ignores(path))
    .flatMap(({ path }) => {
      const source = parse(path)
      const found = []
      const visit = (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          SCHEMA.test(node.expression.name.text)
        )
          for (const field of node.arguments
            .filter((arg) => ts.isObjectLiteralExpression(arg))
            .flatMap((arg) => [...arg.properties]))
            if (field.name && names.includes(reader.keyOf(field)))
              found.push({
                rule: IN_INPUT,
                at: path,
                ...reader.place(field, source),
                name: reader.keyOf(field),
                field,
              })
        ts.forEachChild(node, visit)
      }
      visit(source.node)
      return found
    })
}

/**
 * Whether all that a handler does with the request is to hand it to the auth library, as
 * `({ request }) => auth.handler(request)`. It may read the headers first. No code of the app takes an id there.
 */
function isAuthLibrary({ ts, reader, edge }) {
  const { serverFn, handler } = edge
  if (serverFn || !handler || !ts.isFunctionLike(handler.node)) return false
  const call = handedOn({ ts, reader, fn: handler.node })
  if (!call || !ts.isCallExpression(call)) return false
  const { expression } = call
  if (
    !ts.isPropertyAccessExpression(expression) ||
    expression.name.text !== 'handler'
  )
    return false
  const { source } = handler
  return isAuthInstance({ ts, reader, node: expression.expression, source })
}

/**
 * What a handler returns in the end, when the lines before it read no more of the request
 * than its headers. Undefined for any other.
 */
function handedOn({ ts, reader, fn }) {
  const only = reader.returnedBy(fn)
  if (only || !fn.body || !ts.isBlock(fn.body)) return only
  const before = [...fn.body.statements]
  const last = before.pop()
  const [parameter] = fn.parameters
  if (!last || !ts.isReturnStatement(last) || !parameter) return undefined
  const isPart = (node, names) =>
    ts.isPropertyAccessExpression(node) && names.includes(node.name.text)
  const isPlain = (node) => isPart(node, ['headers', 'method', 'signal'])
  // Each name that the handler has for its input, and what may be done with it.
  const names = new Map()
  if (ts.isIdentifier(parameter.name))
    names.set(
      parameter.name.text,
      ({ parent }) =>
        isPart(parent, ['context']) ||
        (isPart(parent, ['request']) && isPlain(parent.parent)),
    )
  else
    for (const { propertyName, name, dotDotDotToken } of parameter.name
      .elements) {
      if (!ts.isIdentifier(name) || dotDotDotToken) return undefined
      const key = (propertyName ?? name).getText()
      names.set(name.text, ({ parent }) =>
        key === 'request' ? isPlain(parent) : key === 'context',
      )
    }
  const isUsed = (node) =>
    (ts.isIdentifier(node) &&
      names.has(node.text) &&
      !(isPart(node.parent, [node.text]) && node.parent.name === node) &&
      !names.get(node.text)(node)) ||
    ts.forEachChild(node, isUsed) ||
    false
  return before.some(isUsed) ? undefined : last.expression
}

/**
 * Whether `node` is what betterAuth() makes: written there, behind a name, or returned by a
 * function, as `(await getAuth())` where getAuth() makes it once and keeps it.
 */
function isAuthInstance({ ts, reader, node, source, seen = [] }) {
  if (!node || seen.includes(node)) return false
  const leads = (next, from = source) =>
    isAuthInstance({
      ts,
      reader,
      node: next,
      source: from,
      seen: [...seen, node],
    })
  if (
    ts.isAwaitExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return leads(node.expression)
  // `made ??= make()` and `made ?? make()`
  if (ts.isBinaryExpression(node)) {
    const isKept =
      node.operatorToken.kind !== ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    return leads(node.right) && (!isKept || leads(node.left))
  }
  if (ts.isCallExpression(node)) {
    const made = node.expression
    if (!ts.isIdentifier(made)) return false
    if (/^better-auth(\/|$)/.test(source.imports.get(made.text)?.from ?? ''))
      return true
    const called = reader.trace(made, source)
    if (!called?.declared || !ts.isFunctionLike(called.declared)) return false
    const returned = returnsOf({ ts, fn: called.declared })
    return returned.length > 0 && returned.every((r) => leads(r, called.source))
  }
  if (!ts.isIdentifier(node)) return false
  const { text } = node
  const auth = source.imports.has(text) && reader.trace(node, source)
  if (auth) return leads(auth.declared, auth.source)
  // Every value that the file gives the name, in a declaration or later.
  const values = []
  const visit = (part) => {
    if (
      ts.isVariableDeclaration(part) &&
      part.name.getText() === text &&
      part.initializer
    )
      values.push(part.initializer)
    if (
      ts.isBinaryExpression(part) &&
      part.left.getText() === text &&
      [
        ts.SyntaxKind.EqualsToken,
        ts.SyntaxKind.QuestionQuestionEqualsToken,
        ts.SyntaxKind.BarBarEqualsToken,
      ].includes(part.operatorToken.kind)
    )
      values.push(part.right)
    ts.forEachChild(part, visit)
  }
  visit(source.node)
  return values.length > 0 && values.every((value) => leads(value))
}

/** What a function returns, without the functions inside it. */
function returnsOf({ ts, fn }) {
  if (!ts.isBlock(fn.body)) return [fn.body]
  const found = []
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression)
      found.push(node.expression)
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit)
  }
  visit(fn.body)
  return found
}

function explain({ rule, at, path, line, sends, taken, lost }) {
  const [, name] = at.split('#')
  const takes = taken.name
    ? `takes \`${taken.name}\``
    : `takes input that this check cannot follow (${taken.why})`
  const whose = sends === 'record' ? 'a record' : 'the id'
  const more = sends === 'record' ? '' : " sends: 'account',"
  return `${path}:${line} ${name} ${takes}, and no test shows that it refuses ${whose} of somebody else (${rule}, §11). ${lost ? `${lost}. ` : ''}In a test on the test database, make a record as one person and ask for it as another, with ${HELPER}() from standards/other-owner/refusal.mjs: \`await ${HELPER}({ entry: '${at}',${more} owner, other, run: (person) => … })\`. If everyone may have the answer, add { "rule": "${rule}", "at": "${at}", "reason": "accepted: …" } to "exempt" in standards-baseline.json, which the owner approves.`
}

function explainInput({ path, line, name, untested }) {
  const why = untested
    ? `${untested.join(' and ')} ${untested.length > 1 ? 'take' : 'takes'} it with no test that somebody else's is refused`
    : 'no server function and no route that this check can follow takes it'
  return `${path}:${line} \`${name}\` names an owner in an input, and ${why} (${IN_INPUT}, §8). Take the owner from \`context\`: a client that sends it can write to another owner. Where the caller may pick an account, prove it for every function that takes the field, with ${HELPER}({ …, sends: 'account' }) from standards/other-owner/refusal.mjs.`
}

/** Whether the app's baseline holds a rule at a place, as an old gap or as an exception. */
function baselineOf(app) {
  const file = join(app, 'standards-baseline.json')
  const { seeded = {}, exempt = [] } = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : {}
  return (rule, at) =>
    Object.hasOwn(seeded[rule] ?? {}, at) ||
    exempt.some((entry) => entry.rule === rule && entry.at === at)
}

/** What the tests prove, as `record <entry>`, and why a call that names one does not. */
function provenEntries(app) {
  const proven = new Set()
  const refused = new Map()
  for (const { read, at, why } of callsInTests({
    app,
    helper: HELPER,
    module: MODULE,
  })) {
    const key = `${read('sends', 'record')} ${read('entry')}`
    if (!why) proven.add(key)
    else if (!refused.has(key)) refused.set(key, `${at} names it, but ${why}`)
  }
  return { proven, refused }
}

function readSettings(settings) {
  const known = ['accounts', 'dirs']
  const unknown = Object.keys(settings).find((key) => !known.includes(key))
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". Its settings are ${known.join(' and ')}`,
    )
  const { accounts = [], dirs = ['src'] } = settings
  for (const [key, list] of Object.entries({ accounts, dirs }))
    if (!Array.isArray(list) || !list.every((n) => n && typeof n === 'string'))
      throw new Error(`its setting "${key}" is a list of names`)
  if (dirs.length === 0) throw new Error('its setting "dirs" is empty')
  return { accounts, dirs }
}
