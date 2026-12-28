// Each representative request has a test that counts its statements (§7.5).
//
// .standards.json lists the requests. A listed one needs a test file that calls
// assertStatementCount() from count.mjs with its name. The tests are read as text by the
// app's TypeScript, and never run here: the app's own test run judges the numbers.
//
// What it cannot see:
// - Whether the list is complete. Which requests are representative is the app's choice.
// - Whether the function that the test runs is the request that it names.
// - Whether the test runner reads the file, or a setup file replaces the counter.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { callsInTests } from './test-calls.mjs'

const LIST = 'standards/statement-requests'
const TEST = 'standards/statement-count-test'
const COUNTER = 'assertStatementCount'
const MODULE = /(^|\/)standards\/statement-counts\/count\.mjs$/

export function run({ app, settings }) {
  const requests = readRequests({ app, settings })
  if (requests.length === 0)
    return {
      findings: [{ rule: LIST, at: '.standards.json' }],
      explain: () => [
        `.standards.json lists no representative request (${LIST}, §7.5), so nothing notices when a page starts to send a statement for each row. List the main read and the main write of each feature: "statement-counts": { "requests": ["src/order/order-fns.ts#getOrderFn"] }. Then count each in a test with ${COUNTER}() from standards/statement-counts/count.mjs.`,
      ],
    }
  const { counted, refused } = countedRequests(app)
  return {
    findings: requests
      .filter((at) => !counted.has(at))
      .map((at) => ({ rule: TEST, at })),
    explain: (fresh) =>
      fresh.map(
        ({ at }) =>
          `${at} is a representative request, and no test counts its statements (${TEST}, §7.5). ${refused.has(at) ? `${refused.get(at)}. ` : ''}In an integration test that has more than one row to read, write: await ${COUNTER}({ request: '${at}', statements: 4, run: () => … }), with the number of statements that it should send. The function is in standards/statement-counts/count.mjs. Make the call a line of the test itself, with \`await\`: not in a \`try\`, an \`if\` or after a \`return\`, and with no \`.catch()\`. Otherwise its failure can be lost.`,
      ),
  }
}

function readRequests({ app, settings }) {
  const unknown = Object.keys(settings).find((key) => key !== 'requests')
  if (unknown)
    throw new Error(`it has no setting "${unknown}". Its setting is requests`)
  const { requests = [] } = settings
  if (!Array.isArray(requests))
    throw new Error('its setting "requests" is a list of names')
  requests.forEach((request, i) => {
    const [, file, name] =
      /^([^#]+)#([\w$]+)$/.exec(typeof request === 'string' ? request : '') ??
      []
    if (!file)
      throw new Error(
        `its setting "requests" holds ${JSON.stringify(request)}. Write each request as <file>#<name>`,
      )
    if (requests.indexOf(request) !== i)
      throw new Error(`its setting "requests" names ${request} twice`)
    if (!existsSync(join(app, file)))
      throw new Error(
        `its setting "requests" names ${request}, and there is no such file. Correct the name there and in its test`,
      )
    const words = readFileSync(join(app, file), 'utf8').match(/[\w$]+/g) ?? []
    if (!words.includes(name))
      throw new Error(
        `its setting "requests" names ${request}, and ${file} holds no "${name}". Correct the name there and in its test`,
      )
  })
  return requests
}

/**
 * The names that the app's tests count, and for each call that counts for nothing, its
 * place and the reason.
 */
function countedRequests(app) {
  const counted = new Set()
  const refused = new Map()
  for (const { read, at, why } of callsInTests({
    app,
    helper: COUNTER,
    module: MODULE,
  })) {
    const name = read('request')
    if (!why) counted.add(name)
    else if (!refused.has(name))
      refused.set(name, `${at} counts it, but ${why}`)
  }
  return { counted, refused }
}
