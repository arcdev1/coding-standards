// The calls of a shipped helper in the app's tests, read as text by the app's TypeScript and
// never run. A call counts only when its failure fails a test that runs.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/test-calls.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { gitEnv } from './git-ignored.mjs'

// What a test run or a build leaves outside src/, where no test of the app is.
const LEFTOVER =
  /^(?!(?:.*\/)?src\/)(?:.*\/)?(?:playwright-report|test-results|blob-report|storybook-static|dist|dist-[^/]*|coverage|coverage-[^/]*)\//

/**
 * Each call of `helper`, imported from a path that `module` matches, in a test file of the
 * app: { read, at, why }. `at` is its place. `why` says why it proves nothing, if so.
 * `read(key, missing)` is the text of that option, or `missing` when the call has none. It
 * throws when the option is not a plain string.
 */
export function callsInTests({ app, helper, module }) {
  return filesThatName({ app, helper }).flatMap((file) => {
    const text = readFileSync(join(app, file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const local = importedName({ source, helper, module })
    if (!local) return []
    const calls = callsIn(source)
    const isReplaced = calls.some((call) => isMockOf(module, call))
    return calls
      .filter(
        ({ expression }) =>
          ts.isIdentifier(expression) && expression.text === local,
      )
      .map((node) => {
        const at = placeOf({ node, source, file })
        return {
          at,
          read: (key, missing) =>
            optionOf({ node, source, at, helper, key, missing }),
          why: isReplaced
            ? `the file replaces ${helper} with a mock`
            : whyLost({ node, calls }),
        }
      })
  })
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
function isMockOf(module, { expression, arguments: [mocked] }) {
  if (!['mock', 'doMock'].includes(expression.name?.text)) return false
  const path =
    mocked && ts.isCallExpression(mocked) ? mocked.arguments[0] : mocked
  return Boolean(path && ts.isStringLiteralLike(path) && module.test(path.text))
}

const isFunction = (node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node)
const NOT_A_LINE =
  'it is no line of the test itself, so the test can pass without it'

/** Why a call that throws would not fail the app's tests, or undefined when it would. */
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
    if (hasOption(node, 'fails')) return 'the test passes when it throws'
  }
}

/** The test files that name the helper, new ones too, without those git ignores. */
function filesThatName({ app, helper }) {
  const args = ['grep', '--untracked', '-lzIF', helper]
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

/** The name under which a file imports the helper, or undefined. */
function importedName({ source, helper, module }) {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!module.test(statement.moduleSpecifier.text)) continue
    const named = statement.importClause?.namedBindings
    if (!named || !ts.isNamedImports(named)) continue
    for (const { name, propertyName } of named.elements)
      if ((propertyName ?? name).text === helper) return name.text
  }
}

function placeOf({ node, source, file }) {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
  return `${file}:${line + 1}`
}

function optionOf({ node, source, at, helper, key, missing }) {
  const [options] = node.arguments
  const written =
    options && ts.isObjectLiteralExpression(options) ? options.properties : []
  const value = written.find((p) => p.name?.getText(source) === key)
  if (value?.initializer && ts.isStringLiteralLike(value.initializer))
    return value.initializer.text
  if (missing && !value && !written.some(ts.isSpreadAssignment)) return missing
  throw new Error(
    `${at} calls ${helper}() with a "${key}" that this check cannot read. Write it there as a plain string`,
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
