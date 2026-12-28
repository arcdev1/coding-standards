// Each guard has a test that expects its refusal (§8.1). The census proves that an edge
// names a guard. Only a test proves that the guard lets nobody through.
//
// A test counts when its code names the guard, or an edge that has this very guard, itself
// or inside another guard, and also the refusal: FORBIDDEN or 403 for a permission,
// NOT_AUTHENTICATED or 401 for a sign-in. It is read as text and never run, so the reviewer
// looks whether the two belong together. A guard that a package declares has its tests there.

import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

import { read } from './files.mjs'
import { gitIgnored } from './git-ignored.mjs'

const TEST =
  /\.(test|spec|steps)\.[cm]?[jt]sx?$|(^|\/)steps\/[^/]+\.[cm]?[jt]sx?$/
const BUILT =
  /^(node_modules|dist|dist-.*|coverage|playwright-report|test-results|\..*)$/
const REFUSALS = {
  guards: {
    said: /\b(FORBIDDEN|403)\b/,
    wanted: 'FORBIDDEN',
  },
  signedIn: {
    said: /\b(NOT_AUTHENTICATED|UNAUTHENTICATED|UNAUTHORIZED|401)\b/i,
    wanted: 'NOT_AUTHENTICATED or 401',
  },
  testGuards: {
    said: /\b(FORBIDDEN|NOT_FOUND|403|404)\b/,
    wanted: '404 outside tests',
  },
}

export function untestedGuards({ ts, app, names, homes, edges, parse }) {
  const tests = testFiles(app).map((path) =>
    wordsOf({ ts, path, text: read(app, path) }),
  )
  return Object.entries(REFUSALS).flatMap(([kind, { said, wanted }]) =>
    names[kind]
      .filter(({ name }) => homes.get(name))
      .filter(({ name }) => {
        const users = edges
          .filter(({ guards = [] }) =>
            guards.some((guard) => holds({ guard, name, homes, parse })),
          )
          .map((edge) => edge.name)
        const named = new Set([name, ...users])
        return !tests.some(
          (words) =>
            words.some((word) => said.test(word)) &&
            words.some(
              (word) =>
                named.has(word) ||
                word.split(/\W+/).includes(name) ||
                (kind === 'testGuards' && word.includes('/api/test')),
            ),
        )
      })
      .map(({ name }) => {
        const path = homes.get(name)
        const { node, own } = parse(path)
        const at = own.get(name)?.getStart(node) ?? 0
        const { line } = node.getLineAndCharacterOfPosition(at)
        return { at: `${path}#${name}`, path, line: line + 1, name, wanted }
      }),
  )
}

/** Whether a guard is `name`, or its declaration uses it, as a permission uses the sign-in. */
function holds({ guard, name, homes, parse, seen = [] }) {
  if (guard === name) return true
  const path = homes.get(guard)
  if (!path || seen.includes(guard)) return false
  const { own, imports } = parse(path)
  const text = own.get(guard)?.getText() ?? ''
  const uses = (other) =>
    // The name that this file has for it, which an import can change.
    [
      other,
      ...[...imports].filter(([, i]) => i.name === other).map(([n]) => n),
    ].some((n) => text.split(/[^\w$]+/).includes(n))
  return [...homes.keys()].some(
    (other) =>
      other !== guard &&
      uses(other) &&
      holds({ guard: other, name, homes, parse, seen: [...seen, guard] }),
  )
}

/** Each name, string and number in the code of a test, without the tests it skips. */
function wordsOf({ ts, path, text }) {
  const words = []
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) return
    if (
      ts.isCallExpression(node) &&
      /^(it|test|describe)\b.*\.(skip|todo)$/.test(node.expression.getText())
    )
      return
    if (
      ts.isIdentifier(node) ||
      ts.isLiteralExpression(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
    )
      words.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true))
  return words
}

/** Every test and step file of the app, without what git ignores. */
function testFiles(app) {
  const { ignores } = gitIgnored(app)
  const inFolder = (dir) =>
    readdirSync(join(app, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = posix.join(dir, entry.name)
      if (ignores(path)) return []
      if (entry.isDirectory())
        return BUILT.test(entry.name) ? [] : inFolder(path)
      return entry.isFile() && TEST.test(path) ? [path] : []
    })
  return inFolder('.')
}
