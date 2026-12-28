// Each test endpoint has a test that asks for it over HTTP and expects 404 (§11.1), so the
// guard that keeps it closed outside tests is proved and not only written down.
//
// A test proves an endpoint when it, or a file of the app that it imports, holds the
// number 404 and the endpoint's address. A test that reads the generated route tree names
// every address there is, those of a later day too.
import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

import { read } from './files.mjs'
import { gitIgnored } from './git-ignored.mjs'

const RULE = 'standards/test-endpoint-proof'
const SCRIPT = /\.[cm]?[jt]sx?$/
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
const TEST_FOLDER = /(^|\/)(features|e2e|tests?|__tests__|playwright|cypress)\//
const ROUTE_TREE = /routeTree(\.gen)?\b|\broutes\/api\/test\b/

/** Every test of the app, and every file of a folder of tests. */
function testFiles(app) {
  const { ignores } = gitIgnored(app)
  const walk = (folder) =>
    readdirSync(join(app, folder), { withFileTypes: true }).flatMap((entry) => {
      const path = posix.join(folder, entry.name)
      if (entry.name.startsWith('.') || entry.name === 'node_modules') return []
      if (entry.isDirectory()) return ignores(`${path}/`) ? [] : walk(path)
      const isTest =
        TEST.test(path) ||
        (TEST_FOLDER.test(path) &&
          !/(^|\/)routes\//.test(path) &&
          (SCRIPT.test(path) || path.endsWith('.feature')))
      return isTest && !ignores(path) ? [path] : []
    })
  return walk('')
}

/** What a file says in code: its texts, with `x` for each value in one, and whether 404 is there. */
function saidIn({ ts, path, text }) {
  if (path.endsWith('.feature'))
    return { texts: text.split('\n'), has404: /\b404\b|not.found/i.test(text) }
  const texts = []
  let has404 = false
  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) texts.push(node.text)
    if (ts.isTemplateExpression(node))
      texts.push(
        node.head.text +
          node.templateSpans.map(({ literal }) => `x${literal.text}`).join(''),
      )
    if (ts.isNumericLiteral(node) && node.text === '404') has404 = true
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true))
  return { texts, has404 }
}

/** The address of a route file: what it says itself, or else its place. */
function addressOf({ path, text }) {
  const [, written] =
    text.match(/\bcreateFileRoute\(\s*['"`]([^'"`]+)['"`]/) ?? []
  const place = path
    .replace(/^.*\broutes\//, '')
    .replace(SCRIPT, '')
    .replaceAll('.', '/')
  // `_layout`, `(group)` and `index` are no part of the address.
  const parts = (written ?? place)
    .split('/')
    .filter((part) => part && !/^(_|\(.*\)$|(index|route)$)/.test(part))
    .map((part) => part.replace(/_$/, ''))
  return `/${parts.join('/')}`
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether these texts name the address, whole or as `/api/test/` and the rest. */
function names({ texts, address }) {
  const pattern = (part) =>
    part
      .split('/')
      .map((one) => (one.startsWith('$') ? '[^/]+' : escaped(one)))
      .join('/')
  const whole = new RegExp(`${pattern(address)}/?(?![\\w/-])`)
  if (texts.some((text) => whole.test(text))) return true
  const rest = address.replace(/^\/api\/test\/?/, '')
  const last = new RegExp(`^/?${pattern(rest)}$`)
  return (
    texts.some((text) => /\/api\/test\/?x?$/.test(text)) &&
    rest !== '' &&
    texts.some((text) => last.test(text))
  )
}

/**
 * The test endpoints that no test proves closed. `edges` are those of the census; an
 * endpoint without a guard for tests is reported there already.
 */
export function unprovedEndpoints({ ts, app, edges, texts, fileOf }) {
  const endpoints = new Map(
    edges
      .filter(({ forTests, level }) => forTests && level === 'testGuards')
      .map((edge) => [edge.path, edge]),
  )
  if (endpoints.size === 0) return []
  const cache = new Map()
  const said = (path) => {
    if (!cache.has(path))
      cache.set(path, saidIn({ ts, path, text: read(app, path) }))
    return cache.get(path)
  }
  const proofs = testFiles(app).flatMap((path) => {
    const imported = path.endsWith('.feature')
      ? []
      : ts
          .preProcessFile(read(app, path), true, true)
          .importedFiles.map(({ fileName }) => fileOf(fileName, path))
          .filter((target) => target && !ROUTE_TREE.test(target))
    const all = [path, ...imported].map(said)
    return all.some(({ has404 }) => has404)
      ? [all.flatMap((one) => one.texts)]
      : []
  })
  return [...endpoints.values()].flatMap(({ path, line }) => {
    const address = addressOf({ path, text: texts.get(path).text })
    const isProved = proofs.some(
      (list) =>
        list.some((text) => ROUTE_TREE.test(text)) ||
        names({ texts: list, address }),
    )
    return isProved
      ? []
      : [
          {
            rule: RULE,
            at: `${path}#proof`,
            path,
            line,
            say: `no test asks for ${address} over HTTP and expects 404, so nothing proves that this test endpoint is closed outside tests (${RULE}, §11.1). Start the app without the flag in one test, request every address under /api/test, and expect 404 from each`,
          },
        ]
  })
}
