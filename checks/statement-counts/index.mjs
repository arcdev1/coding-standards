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

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { gitEnv } from './git-ignored.mjs'

const LIST = 'standards/statement-requests'
const TEST = 'standards/statement-count-test'
const COUNTER = 'assertStatementCount'
const MODULE = /(^|\/)standards\/statement-counts\/count\.mjs$/
// What a test run or a build leaves outside src/, where no test of the app is.
const LEFTOVER =
  /^(?!(?:.*\/)?src\/)(?:.*\/)?(?:playwright-report|test-results|blob-report|storybook-static|dist|dist-[^/]*|coverage|coverage-[^/]*)\//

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
  for (const file of filesThatCount(app)) {
    const text = readFileSync(join(app, file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const local = importedName(source)
    if (!local) continue
    const calls = callsIn(source)
    const replaced = calls.some(isMockOfCounter)
    for (const node of calls) {
      if (!ts.isIdentifier(node.expression) || node.expression.text !== local)
        continue
      const name = requestOf({ node, source, file })
      const why = replaced
        ? 'the file replaces the counter with a mock'
        : whyLost({ node, calls })
      if (!why) counted.add(name)
      else if (!refused.has(name))
        refused.set(
          name,
          `${placeOf({ node, source, file })} counts it, but ${why}`,
        )
    }
  }
  return { counted, refused }
}

function callsIn(source) {
  const calls = []
  const visit = (node) => {
    if (ts.isCallExpression(node)) calls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return calls
}

/** `vi.mock('…/count.mjs', …)`, also with `import('…/count.mjs')`. */
function isMockOfCounter({ expression, arguments: [module] }) {
  if (!['mock', 'doMock'].includes(expression.name?.text)) return false
  const path =
    module && ts.isCallExpression(module) ? module.arguments[0] : module
  return Boolean(path && ts.isStringLiteralLike(path) && MODULE.test(path.text))
}

const isFunction = (node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node)
const NOT_A_LINE =
  'it is no line of the test itself, so the test can pass without it'

/** Why a wrong count would not fail the app's tests, or undefined when it would. */
function whyLost({ node, calls }) {
  const { parent } = outOfParentheses(node)
  const returned =
    ts.isReturnStatement(parent) ||
    (ts.isArrowFunction(parent) && !ts.isBlock(parent.body))
  if (!returned && !ts.isAwaitExpression(parent))
    return 'nothing awaits it directly'

  // Up to the line of the function that holds the call.
  let line = parent
  const mayNotRun = (part) =>
    isChoice(part) || ts.isIterationStatement(part, false)
  while (!isFunction(line) && !isBody(line.parent) && !mayNotRun(line))
    line = line.parent
  if (mayNotRun(line)) return NOT_A_LINE
  if (ts.isSourceFile(line.parent)) return undefined
  const holder = isFunction(line) ? line : line.parent.parent
  if (!isFunction(holder)) return NOT_A_LINE
  if (!isFunction(line)) {
    const { statements } = line.parent
    if (statements.slice(0, statements.indexOf(line)).some(canReturn))
      return 'a return before it can end the test'
  }

  const tests = testsWith({ holder, calls })
  if (tests.length === 0) return 'it is in a function that is not the test'
  const reasons = tests.map(whyTestIsLost)
  return reasons.includes(undefined) ? undefined : reasons[0]
}

const isBody = (node) => ts.isBlock(node) || ts.isSourceFile(node)

function outOfParentheses(node) {
  return ts.isParenthesizedExpression(node.parent)
    ? outOfParentheses(node.parent)
    : node
}

/** A node that runs one of its parts and not another. */
const isChoice = (node) =>
  ts.isIfStatement(node) ||
  ts.isConditionalExpression(node) ||
  ts.isCaseOrDefaultClause(node) ||
  (ts.isBinaryExpression(node) &&
    ['&&', '||', '??'].includes(node.operatorToken.getText()))

/** True when the node holds a return of its own function. */
function canReturn(node) {
  if (ts.isReturnStatement(node)) return true
  return !ts.isFunctionLike(node) && Boolean(ts.forEachChild(node, canReturn))
}

/** The calls of `it` or `test` that get the function, in place or by its name. */
function testsWith({ holder, calls }) {
  const name = (holder.name ?? outOfParentheses(holder).parent.name)?.text
  return calls.filter(
    (call) =>
      isTest(call) &&
      call.arguments.some(
        (argument) =>
          argument === holder ||
          (name && ts.isIdentifier(argument) && argument.text === name),
      ),
  )
}

function isTest({ expression }) {
  const names = [...namesOf(expression)]
  return (
    ['it', 'test'].includes(names.at(-1)) &&
    !names.some((name) => /^(describe|before|after)/.test(name))
  )
}

/** Why a test cannot fail, from its own call and each one around it. */
function whyTestIsLost(test) {
  for (let node = test; node; node = node.parent) {
    if (isChoice(node)) return 'its test is inside an `if`'
    if (!ts.isCallExpression(node)) continue
    if (isSkip(node)) return 'the test is skipped'
    if (hasOption(node, 'fails'))
      return 'the test passes when the count is wrong'
  }
}

/** The test files that name the counter, new ones too, without those git ignores. */
function filesThatCount(app) {
  const args = ['grep', '--untracked', '-lzIF', COUNTER]
  const tests = ['test', 'spec'].map((kind) => `*.${kind}.*`)
  try {
    return execFileSync('git', [...args, '--', ...tests], {
      cwd: app,
      env: gitEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .split('\0')
      .filter((file) => file && !LEFTOVER.test(file))
  } catch (err) {
    // It is how `git grep` says that it found nothing.
    if (err.status === 1 && !err.stderr) return []
    throw new Error(
      `git cannot list the app's tests: ${(err.stderr || err.message).trim()}`,
    )
  }
}

/** The name under which a file imports the counter, or undefined. */
function importedName(source) {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!MODULE.test(statement.moduleSpecifier.text)) continue
    const named = statement.importClause?.namedBindings
    if (!named || !ts.isNamedImports(named)) continue
    for (const { name, propertyName } of named.elements)
      if ((propertyName ?? name).text === COUNTER) return name.text
  }
}

function placeOf({ node, source, file }) {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
  return `${file}:${line + 1}`
}

function requestOf({ node, source, file }) {
  const [options] = node.arguments
  const value =
    options &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.find((p) => p.name?.getText(source) === 'request')
      ?.initializer
  if (value && ts.isStringLiteralLike(value)) return value.text
  throw new Error(
    `${placeOf({ node, source, file })} calls ${COUNTER}() with a "request" that this check cannot read. Write the name there as a plain string`,
  )
}

/** `it.skip(…)`, `describe['skip'](…)`, `it('…', { skip: true }, …)`, `it.skipIf(true)(…)`. */
function isSkip(call) {
  if (hasOption(call, 'skip') || hasOption(call, 'todo')) return true
  for (let node = call.expression; node; node = node.expression) {
    if (!ts.isCallExpression(node)) continue
    const [condition] = node.arguments
    const never = { skipIf: 'TrueKeyword', runIf: 'FalseKeyword' }
    const literal = never[nameOf(node.expression)]
    if (literal && condition?.kind === ts.SyntaxKind[literal]) return true
  }
  return false
}

/** `it.fails(…)` or `it('…', { fails: true }, …)`. */
function hasOption(call, option) {
  if ([...namesOf(call.expression)].includes(option)) return true
  return call.arguments.some(
    (argument) =>
      ts.isObjectLiteralExpression(argument) &&
      argument.properties.some(
        (p) =>
          p.name?.text === option &&
          p.initializer?.kind === ts.SyntaxKind.TrueKeyword,
      ),
  )
}

/** The names of `it.concurrent.fails`, from the last to the first. */
function* namesOf(expression) {
  for (let node = expression; node; node = node.expression) {
    const name = nameOf(node)
    if (name) yield name
  }
}

function nameOf(node) {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  )
    return node.argumentExpression.text
}
