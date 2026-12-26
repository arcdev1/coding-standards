// Each representative request has a test that counts its statements (§7.5).
//
// .standards.json lists the requests. A listed one needs a test file that calls
// assertStatementCount() from count.mjs with its name. The tests are read as text by the
// app's TypeScript, and never run here: the app's own test run judges the numbers.
//
// What it cannot see:
// - Whether the list is complete. Which requests are representative is the app's choice.
// - Whether the function that the test runs is the request that it names.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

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
  const counted = countedRequests(app)
  return {
    findings: requests
      .filter((at) => !counted.has(at))
      .map((at) => ({ rule: TEST, at })),
    explain: (fresh) =>
      fresh.map(
        ({ at }) =>
          `${at} is a representative request, and no test counts its statements (${TEST}, §7.5). In an integration test that has more than one row to read, write: await ${COUNTER}({ request: '${at}', statements: 4, run: () => … }), with the number of statements that it should send. The function is in standards/statement-counts/count.mjs. A call that is skipped or not awaited does not count.`,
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

/** The names that the app's tests count. */
function countedRequests(app) {
  const names = new Set()
  for (const file of filesThatCount(app)) {
    const text = readFileSync(join(app, file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const local = importedName(source)
    if (!local) continue
    const visit = (node, skipped) => {
      if (ts.isCallExpression(node)) {
        if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === local
        ) {
          const name = requestOf({ node, source, file })
          if (!skipped && !ts.isExpressionStatement(node.parent))
            names.add(name)
        }
        skipped ||= isSkip(node)
      }
      ts.forEachChild(node, (child) => visit(child, skipped))
    }
    visit(source, false)
  }
  return names
}

/** The test files that name the counter, new ones too, without those git ignores. */
function filesThatCount(app) {
  // A git hook sets variables that name another folder or index.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  )
  const args = ['grep', '--untracked', '-lzIF', COUNTER]
  const tests = ['test', 'spec'].map((kind) => `*.${kind}.*`)
  try {
    return execFileSync('git', [...args, '--', ...tests], {
      cwd: app,
      env,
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

function requestOf({ node, source, file }) {
  const [options] = node.arguments
  const value =
    options &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.find((p) => p.name?.getText(source) === 'request')
      ?.initializer
  if (value && ts.isStringLiteralLike(value)) return value.text
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
  throw new Error(
    `${file}:${line + 1} calls ${COUNTER}() with a "request" that this check cannot read. Write the name there as a plain string`,
  )
}

/** `it.skip(…)`, `describe['skip'](…)`, `it.todo(…)`, `it.skipIf(true)(…)`. */
function isSkip({ expression }) {
  const modifier = (node) =>
    ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isElementAccessExpression(node) &&
          ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined
  for (let node = expression; node; node = node.expression) {
    if (['skip', 'todo'].includes(modifier(node))) return true
    if (!ts.isCallExpression(node)) continue
    const [condition] = node.arguments
    const never = { skipIf: 'TrueKeyword', runIf: 'FalseKeyword' }
    const literal = never[modifier(node.expression)]
    if (literal && condition?.kind === ts.SyntaxKind[literal]) return true
  }
  return false
}
