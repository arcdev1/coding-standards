// Every server function and route handler names the permission it needs (§8.1).
//
// The app's own TypeScript parses the source, so a guard in a comment or a string does
// not count. It follows a constant or a function to where the app declares it, and
// resolves no type: what it cannot follow is reported, never passed.
// A finding's `at` is `<file>#<server function or method>`, which no other line moves.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { browserGuards } from './browser-guard.mjs'
import { findEdges, guardHomes, readApp } from './edges.mjs'
import { unprovedEndpoints } from './endpoint-proof.mjs'
import { uncheckedSignIns } from './endpoint-sign-in.mjs'
import { read } from './files.mjs'
import { untestedGuards } from './guard-test.mjs'
import { pageReader } from './pages.mjs'

const OPEN = 'standards/edge-guard'
const SIGNED_IN = 'standards/edge-permission'
const GUARD_SOURCE = 'standards/guard-source'
const HIDDEN = 'standards/hidden-edge'
const TEST_ENDPOINT = 'standards/test-endpoint'
const PAGE = 'standards/page-guard'
const BROWSER = 'standards/browser-guard'
const GUARD_TEST = 'standards/guard-test'
const BASELINE = 'standards-baseline.json'
/** What makes a request handler in Nitro and in h3, on which Nitro is built. */
const NITRO_HANDLER =
  /\b(define(Lazy|Cached|Route|WebSocket)?(Event)?Handler|(lazy|cached)?[eE]ventHandler|fromNodeMiddleware|fromWebHandler|toEventHandler)\b/
const SETTINGS = ['guards', 'signedIn', 'testGuards', 'dirs']
export function run({ app, settings }) {
  const names = readSettings(settings)
  refuseEmptyReasons(app)
  const { ts, files, fileOf, entries, silence, parse } = readApp({
    app,
    dirs: names.dirs,
  })
  const texts = new Map(files.map((file) => [file.path, file]))
  const survey = (only, homes) => {
    const known = new Set(only.map(({ path }) => path))
    return findEdges({
      ts,
      files: only,
      names,
      parse,
      homes,
      fileOf: (from, importer) => {
        const path = fileOf(from, importer)
        return known.has(path) ? path : undefined
      },
    })
  }

  // The first two rules read the plain files and know a guard by its name. An app has
  // recorded what they find, so what a closer look adds has rules of its own.
  const first = survey(files.filter(({ plain }) => plain))
  const homes = guardHomes({ files, names, parse })
  const closer = survey(files, homes)
  if (closer.edges.length === 0)
    throw new Error(
      `there is no server function and no route handler in ${names.dirs.join(', ')}. Name the app's source folders in "dirs", or switch the check off with the reason`,
    )
  const { tree, reader } = closer
  const pages = pageReader({ ts, files, parse, tree, reader })
  const findings = [
    ...first.edges
      .filter(({ level }) => !level)
      .map((edge) => ({ ...edge, rule: OPEN })),
    ...first.edges
      .filter(({ level }) => level === 'signedIn')
      .map((edge) => ({ ...edge, rule: SIGNED_IN })),
    ...addedBy({ first: first.edges, closer: closer.edges, texts }),
    ...unreadEntries({ ts, files, entries, parse }),
    ...pages.unguarded().map((page) => ({ ...page, rule: PAGE })),
    ...browserGuards({ ts, files, parse, tree, reader, pages }).map(
      (guard) => ({ ...guard, rule: BROWSER }),
    ),
    ...untestedGuards({
      ts,
      app,
      names,
      homes,
      edges: closer.edges,
      parse,
    }).map((guard) => ({ ...guard, rule: GUARD_TEST })),
  ]
  findings.push(
    ...unprovedEndpoints({ ts, app, edges: closer.edges, texts, fileOf }),
    ...uncheckedSignIns({ ts, edges: closer.edges, files, parse, fileOf }),
  )
  const note = silence
    ? ` Git did not say which files it ignores, so a build counts as source here: ${silence}`
    : ''
  return {
    findings,
    explain: (fresh) => fresh.map((one) => explain(names)(one) + note),
  }
}

const STRENGTH = { signedIn: 1, guard: 2, testGuards: 2 }
const strength = ({ level }) => STRENGTH[level] ?? 0

/** What the closer look finds at an edge where the first look found less wrong. */
function addedBy({ first, closer, texts }) {
  const seen = new Map(first.map((edge) => [edge.key, edge]))
  return closer.flatMap((edge) => {
    const before = seen.get(edge.key)
    if (before && strength(edge) < strength(before))
      return [{ ...edge, rule: GUARD_SOURCE }]
    if (!before && strength(edge) < STRENGTH.guard)
      return [
        { ...edge, rule: texts.get(edge.path).plain ? GUARD_SOURCE : HIDDEN },
      ]
    return edge.forTests && edge.level === 'guard'
      ? [{ ...edge, rule: TEST_ENDPOINT }]
      : []
  })
}

/**
 * Files that answer requests in a way the census does not read. Each is a finding, so
 * that a new way into the server cannot appear in silence.
 */
function unreadEntries({ ts, files, entries, parse }) {
  const handlers = files
    .filter(({ text }) => NITRO_HANDLER.test(text))
    .map(({ path }) => path)
    .filter((path) => !entries.includes(path))
    .filter((path) => definesNitroHandler({ ts, source: parse(path) }))
  return [...entries, ...handlers].sort().map((path) => ({
    rule: HIDDEN,
    at: `${path}#entry`,
    path,
    line: 1,
    isEntry: true,
  }))
}

/** Whether a file calls a function of Nitro or h3 that makes a request handler. */
function definesNitroHandler({ ts, source: { node: file, imports, own } }) {
  const isNitro = (name) =>
    /^(nitro|nitropack|h3)(\/|$)/.test(imports.get(name)?.from ?? '')
  const makesHandler = (called) => {
    if (ts.isPropertyAccessExpression(called))
      return (
        ts.isIdentifier(called.expression) &&
        isNitro(called.expression.text) &&
        NITRO_HANDLER.test(called.name.text)
      )
    if (!ts.isIdentifier(called)) return false
    const { text } = called
    const imported = imports.get(text)
    if (imported) return isNitro(text) && NITRO_HANDLER.test(imported.name)
    // Nitro can supply the name where the file neither imports nor declares it.
    return /^define/.test(text) && NITRO_HANDLER.test(text) && !own.has(text)
  }
  const visit = (node) =>
    (ts.isCallExpression(node) && makesHandler(node.expression)) ||
    ts.forEachChild(node, visit) ||
    false
  return visit(file)
}

const explain = (names) => (finding) => {
  const { rule, at, path, line, say } = finding
  if (say) return `${path}:${line} ${say}.`
  const { problem, fix } =
    rule === PAGE
      ? aboutPage(finding)
      : rule === BROWSER
        ? aboutBrowser(finding)
        : rule === GUARD_TEST
          ? aboutGuardTest(finding)
          : finding.isEntry
            ? ABOUT_ENTRY
            : aboutEdge(finding, names)
  const section = rule === TEST_ENDPOINT ? '11.1' : '8.1'
  return `${path}:${line} ${problem.replace('RULE', `(${rule}, §${section})`)}. ${fix}, add { "rule": "${rule}", "at": "${at}", "reason": "accepted: …" } to "exempt" in ${BASELINE}.`
}

const because = (why) => (why ? `: ${why}` : '')

const ABOUT_ENTRY = {
  problem:
    'can answer requests by itself, and the census does not read this file RULE',
  fix: 'Move what it answers to a route with a server block, which the census reads. If it has to stay, read it, and once every request it answers is safe without a guard here',
}

function aboutPage({ why }) {
  return {
    problem: `this page has no guard, on itself or on a parent route RULE${because(why)}`,
    fix: 'Give it or a parent route a beforeLoad that throws a redirect or notFound(). If everyone may open it',
  }
}

function aboutGuardTest({ name, wanted }) {
  return {
    problem: `no test shows that ${name} refuses anybody RULE`,
    fix: `Write a test that calls ${name}, or an edge that has it, as somebody who may not pass, and expect ${wanted}. If it needs none`,
  }
}

function aboutBrowser({ why }) {
  return {
    problem: `this guard runs only in the browser, so the server sends the page to anyone RULE${because(why)}`,
    fix: 'Ask a server function in the beforeLoad, and let the route run on the server. If the page holds nothing to protect',
  }
}

function aboutEdge(
  { rule, name, level, serverFn, forTests, why },
  { guards, signedIn, testGuards },
) {
  if (forTests)
    return {
      problem: `${name} is a test endpoint, and no guard for tests closes it RULE${because(why)}`,
      fix: `${
        testGuards.length > 0
          ? `Put ${testGuards[0].name} in the route's server.middleware, or refuse by it in the first statement of the handler`
          : `Name in "testGuards" in .standards.json what keeps it closed outside tests`
      }. If it has to stay open`,
    }
  const problem =
    level === 'signedIn'
      ? 'names a sign-in guard and no permission'
      : 'names no guard in its middleware'
  const list = serverFn ? '.middleware([…])' : "the route's server.middleware"
  const guard = (guards[0] ?? signedIn[0]).name
  return {
    problem: `${name} ${rule === GUARD_SOURCE ? 'has a guard that is not in force' : problem} RULE${because(why)}`,
    fix: `${rule === HIDDEN ? 'Move it to a file of its own slice in src/, not named as a test. ' : ''}Add ${guard} to ${list}. If it needs none`,
  }
}

// ---- settings, files ----

function readSettings(settings) {
  const unknown = Object.keys(settings).filter((k) => !SETTINGS.includes(k))
  if (unknown.length > 0)
    throw new Error(
      `it has no setting "${unknown[0]}". Its settings are ${SETTINGS.join(', ')}`,
    )
  const {
    guards = [],
    signedIn = [],
    testGuards = [],
    dirs = ['src'],
  } = settings
  for (const [key, list] of Object.entries({
    guards,
    signedIn,
    testGuards,
    dirs,
  }))
    if (
      !Array.isArray(list) ||
      !list.every((n) => typeof n === 'string' && /[^#]$/.test(n))
    )
      throw new Error(`its setting "${key}" is a list of names`)
  if (guards.length + signedIn.length === 0)
    throw new Error(
      'name the middleware that asks for a permission in .standards.json, as "permission-census": { "guards": ["requirePermission"] }. If the app has no sign-in, switch the check off with the reason',
    )
  if (dirs.length === 0) throw new Error('its setting "dirs" is empty')
  // "src/auth/middleware.ts#requirePermission" also says which file declares it.
  const guard = (written) => {
    const [name, file] = written.split('#').reverse()
    return { name, file }
  }
  const named = {
    guards: guards.map(guard),
    signedIn: signedIn.map(guard),
    testGuards: testGuards.map(guard),
  }
  const all = Object.values(named).flatMap((list) => list.map((g) => g.name))
  const twice = all.find((name, i) => all.indexOf(name) !== i)
  if (twice) throw new Error(`its settings name ${twice} twice`)
  return { ...named, dirs }
}

/** --check refuses a blank reason. This refuses one that says nothing. */
function refuseEmptyReasons(app) {
  if (!existsSync(join(app, BASELINE))) return
  const { exempt = [] } = JSON.parse(read(app, BASELINE))
  // The kind that a reason starts with (§5.3) says nothing of the edge.
  const wordsOf = (reason) =>
    String(reason ?? '').replace(/^(false alarm|accepted):/i, '')
  const vague = exempt.filter(
    ({ rule, reason }) =>
      [
        OPEN,
        SIGNED_IN,
        GUARD_SOURCE,
        HIDDEN,
        TEST_ENDPOINT,
        PAGE,
        BROWSER,
        GUARD_TEST,
      ].includes(rule) &&
      (/^\W*(todo|tbd|fixme)\b/i.test(wordsOf(reason)) ||
        (wordsOf(reason).match(/[\p{L}\p{N}]+/gu) ?? []).length < 3),
  )
  if (vague.length > 0)
    throw new Error(
      `${BASELINE} exempts ${vague.map(({ at }) => at).join(', ')} without a real reason. Say in three words or more who may call it and why that is safe`,
    )
}
