// Each guard has a test that expects its refusal (§8.1). The census proves that an edge
// names a guard. Only a test proves that the guard lets nobody through.
//
// A test counts when its code names the guard, or an edge that has one of its kind, and also
// the refusal: FORBIDDEN or 403 for a permission, NOT_AUTHENTICATED or 401 for a sign-in or
// a shared token. A route is named by its address too. It is read as text and never run, so
// the reviewer looks whether the two belong together. A guard that a package declares has
// its tests there.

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
    levels: ['guard'],
  },
  signedIn: {
    said: /\b(NOT_AUTHENTICATED|UNAUTHENTICATED|UNAUTHORIZED|401)\b/i,
    wanted: 'NOT_AUTHENTICATED or 401',
    levels: ['guard', 'signedIn'],
  },
  testGuards: {
    said: /\b(FORBIDDEN|NOT_FOUND|403|404)\b/,
    wanted: '404 outside tests',
    levels: ['testGuards'],
  },
}
const { guards: PERMISSION, signedIn: SIGN_IN } = REFUSALS
/** A guard of a shared token knows no person. */
const TOKEN = {
  said: new RegExp(`${PERMISSION.said.source}|${SIGN_IN.said.source}`, 'i'),
  wanted: SIGN_IN.wanted,
  levels: PERMISSION.levels,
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
        ...refusalOf({ ts, kind, name, names, homes, parse }),
      }))
      .filter(({ name, said, levels }) => {
        const users = edges.filter(({ level }) => levels.includes(level))
        const named = new Set([name, ...users.map((edge) => edge.name)])
        const isNamed = (word) =>
          named.has(word) ||
          word.split(/\W+/).includes(name) ||
          (kind === 'testGuards' && word.includes('/api/test'))
        return !tests.some(
          (test) =>
            test.words.some((word) => said.test(word)) &&
            (test.words.some(isNamed) ||
              users.some((edge) => isAskedIn({ edge, test }))),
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

/** Whether a test asks for a route by its address, or imports its file. */
function isAskedIn({ edge: { serverFn, address, path }, test }) {
  if (serverFn) return false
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
 * The refusal that a test of the guard expects. A guard that throws NOT_AUTHENTICATED alone,
 * takes no permission and has no sign-in before it, is one of a shared token.
 */
function refusalOf({ ts, kind, name, names, homes, parse }) {
  if (kind !== 'guards') return REFUSALS[kind]
  const { own } = parse(homes.get(name))
  const declared = own.get(name)
  if (!declared || (ts.isFunctionLike(declared) && declared.parameters.length))
    return PERMISSION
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
  // One that has a sign-in before it knows the person, and may refuse in another file.
  const used = new Set(text.split(/[^\w$]+/))
  if (names.signedIn.some((signIn) => used.has(signIn.name))) return PERMISSION
  return SIGN_IN.said.test(text) && !PERMISSION.said.test(text)
    ? TOKEN
    : PERMISSION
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
