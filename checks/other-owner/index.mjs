// Each entry that takes the id of a record, an account or a person has a test with someone
// else's (§11).
//
// A test proves it with assertOthersRefused() from refusal.mjs, under the entry's name. The
// entries are the server functions and route handlers that the permission census reads too.
// The tests are read as text, and never run here: the app's own test run judges the answers.
//
// What it cannot see:
// - Whether the call in the test is the entry that it names, or the service that the entry
//   only passes the input to.
// - Whether the other person is refused for the record, and not for a role that they lack.
// - An id under a name that does not say so, such as a slug, and one that a handler of a
//   server function reads from the request itself.

import { findEdges, readApp } from './edges.mjs'
import { inputReader } from './input.mjs'
import { callsInTests } from './test-calls.mjs'

const RULES = {
  record: 'standards/other-record',
  account: 'standards/other-account',
}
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
  const takenBy = inputReader({ ts, parse, fileOf, reader, accounts })
  const findings = edges
    // The census checks that a test endpoint is closed outside tests.
    .filter(({ forTests }) => !forTests)
    .filter((edge) => !isAuthLibrary({ ts, reader, edge }))
    .flatMap((edge) => {
      const taken = takenBy(edge)
      return Object.entries(RULES)
        .filter(([sends]) => taken[sends])
        .filter(([sends]) => !proven.has(`${sends} ${edge.at}`))
        .map(([sends, rule]) => ({
          rule,
          at: edge.at,
          path: edge.path,
          line: edge.line,
          sends,
          taken: taken[sends],
          lost: refused.get(`${sends} ${edge.at}`),
        }))
    })
  return { findings, explain: (fresh) => fresh.map(explain) }
}

/**
 * Whether all that a handler does is to hand the request to the auth library, as
 * `({ request }) => auth.handler(request)`. No code of the app takes an id there.
 */
function isAuthLibrary({ ts, reader, edge: { serverFn, handler } }) {
  if (serverFn || !handler || !ts.isFunctionLike(handler.node)) return false
  const call = reader.returnedBy(handler.node)
  if (!call || !ts.isCallExpression(call)) return false
  const { expression } = call
  if (
    !ts.isPropertyAccessExpression(expression) ||
    expression.name.text !== 'handler'
  )
    return false
  const auth = reader.trace(expression.expression, handler.source)
  if (!auth?.declared || !ts.isCallExpression(auth.declared)) return false
  const made = auth.declared.expression
  return (
    ts.isIdentifier(made) &&
    /^better-auth(\/|$)/.test(auth.source.imports.get(made.text)?.from ?? '')
  )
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
