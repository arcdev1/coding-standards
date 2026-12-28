// Each guard has a test that expects its refusal (§8.1). The census proves that an edge
// names a guard. Only a test proves that the guard lets nobody through.
//
// A test counts when its code names the guard, or an edge that has this very guard, itself
// or inside another guard, and also the refusal: FORBIDDEN or 403 for a permission,
// NOT_AUTHENTICATED or 401 for a sign-in or a shared token. A route is named by its address. It is read as text and never run, so the reviewer
// looks whether the two belong together. A guard that a package declares has its tests there.

import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

import { read } from './files.mjs'
import { gitIgnored } from './git-ignored.mjs'

const TEST =
  /\.(test|spec|steps)\.[cm]?[jt]sx?$|(^|\/)steps\/[^/]+\.[cm]?[jt]sx?$/
const BUILT =
  /^(node_modules|dist|dist-.*|coverage|playwright-report|test-results|\..*)$/
// In place of what a template fills in.
const FILLED = '0'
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
  return Object.keys(REFUSALS).flatMap((kind) =>
    names[kind]
      .filter(({ name }) => homes.get(name))
      .map(({ name }) => ({
        name,
        ...refusalOf({ ts, kind, name, homes, parse }),
      }))
      .filter(({ name, said }) => {
        const users = edges.filter(({ guards = [] }) =>
          guards.some((guard) => holds({ guard, name, homes, parse })),
        )
        const isNamed = (word) =>
          word.split(/\W+/).includes(name) ||
          (kind === 'testGuards' && word.includes('/api/test'))
        return !tests.some(
          (test) =>
            test.words.some((word) => said.test(word)) &&
            (test.words.some(isNamed) ||
              users.some((edge) => isCalledIn({ edge, test }))),
        )
      })
      .map(({ name, wanted }) => {
        const path = homes.get(name)
        const { node, own } = parse(path)
        const at = own.get(name)?.getStart(node) ?? 0
        const { line } = node.getLineAndCharacterOfPosition(at)
        return { at: `${path}#${name}`, path, line: line + 1, name, wanted }
      }),
  )
}

/** Whether a test names a server function, or asks for a route or imports its file. */
function isCalledIn({ edge: { serverFn, name, address, path }, test }) {
  if (serverFn) return test.words.includes(name)
  const file = path.replace(/\.[cm]?[jt]sx?$/, '')
  if (test.imports.some((from) => `/${file}`.endsWith(`/${from}`))) return true
  if (!address || address === '/') return false
  const parts = address
    .replace(/\/$/, '')
    .split('/')
    .map((part) =>
      part === '$'
        ? '.*'
        : part.startsWith('$')
          ? '[^/?#]*'
          : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
  // Behind an origin, or a value such as `${base}`.
  const asked = new RegExp(
    `^(\\w+://[^/]+|${FILLED})?${parts.join('/')}/?([?#]|$)`,
  )
  return test.words.some((word) => asked.test(word))
}

/**
 * The refusal that a test of the guard expects. A guard of a shared token knows no person
 * and throws NOT_AUTHENTICATED alone. One that takes a permission has to say FORBIDDEN.
 */
function refusalOf({ ts, kind, name, homes, parse }) {
  if (kind !== 'guards') return REFUSALS[kind]
  const { own } = parse(homes.get(name))
  const declared = own.get(name)
  if (!declared || (ts.isFunctionLike(declared) && declared.parameters.length))
    return REFUSALS.guards
  // The code of the guard, with the functions of its own file that it calls.
  const texts = new Map()
  const add = (called) => {
    const text = own.get(called)?.getText()
    if (!text || texts.has(called)) return
    texts.set(called, text)
    for (const word of text.split(/[^\w$]+/)) add(word)
  }
  add(name)
  const text = [...texts.values()].join('\n')
  return REFUSALS.signedIn.said.test(text) && !REFUSALS.guards.said.test(text)
    ? REFUSALS.signedIn
    : REFUSALS.guards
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

/**
 * { words, imports }: each name, string and number in the code of a test, without the
 * tests it skips, and the modules it imports, without the start and the end of their paths.
 */
function wordsOf({ ts, path, text }) {
  const words = []
  const imports = []
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const from = node.moduleSpecifier.text
      if (/^([.~]|#|@\/)/.test(from))
        imports.push(
          from.replace(/^[.~#@/]+/, '').replace(/\.[cm]?[jt]sx?$/, ''),
        )
      return
    }
    if (ts.isTemplateExpression(node))
      words.push(
        node.head.text +
          node.templateSpans.map((s) => FILLED + s.literal.text).join(''),
      )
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
  return { words, imports }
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
