// Each example is an app of a few pages and feature files.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/bdd-coverage/index.mjs'
import {
  ROOT,
  makeApp as makeSyncedApp,
  makeSource,
  only,
  runner,
  tempDir,
  write,
} from './support.mjs'

const PAGE = 'standards/page-scenario'
const SURFACE = 'standards/surface-scenario'
const TAG = 'standards/scenario-tag'

const page = (path, options = 'component: () => null') =>
  `import { createFileRoute } from '@tanstack/react-router'
export const Route = createFileRoute('${path}')({ ${options} })
`
/** The route tree as the router writes it, for { address: file under routes/ }. */
function treeOf(routes) {
  const entries = Object.entries(routes).map(([address, file], i) => ({
    address,
    file,
    name: `R${i}Route`,
  }))
  return [
    `import { Route as rootRouteImport } from './routes/__root'`,
    ...entries.map(
      ({ file, name }) =>
        `import { Route as ${name}Import } from './routes/${file}'`,
    ),
    ...entries.map(
      ({ address, name }) =>
        `const ${name} = ${name}Import.update({ id: '${address}', path: '${address}', getParentRoute: () => rootRouteImport } as any)
const ${name}WithChildren = ${name}._addFileChildren({})`,
    ),
    'export interface FileRoutesByTo {',
    ...entries.map(
      ({ address, name }, i) =>
        `  '${address}': typeof ${name}${i % 2 ? 'WithChildren' : ''}`,
    ),
    '}',
    '',
  ].join('\n')
}

const ROUTES = {
  '/': 'index',
  '/clips/new': 'clips.new',
  '/clips/$id': 'clips.$id',
  '/docs/$': 'docs.$',
  '/api/health': 'api.health',
}
const SCENARIO = `    When I look
    Then I see it
`
/** A feature whose scenarios cover every page but /clips/new and /clips/$id. */
const BASE = `Feature: Pages
  @route:/ @route:/docs/*
  Scenario: The others
${SCENARIO}`

const APP_FILES = {
  'src/routeTree.gen.ts': treeOf(ROUTES),
  'src/routes/index.tsx': page('/'),
  'src/routes/clips.new.tsx': page('/clips/new'),
  'src/routes/clips.$id.tsx': page('/clips/$id'),
  'src/routes/docs.$.tsx': page('/docs/$'),
  'src/routes/api.health.ts': page(
    '/api/health',
    'server: { handlers: { GET: () => new Response() } }',
  ),
  'features/base.feature': BASE,
}
function makeApp(files) {
  const app = tempDir('bdd')
  write(app, { 'package.json': {}, ...APP_FILES, ...files })
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  return app
}
const judge = (files = {}, settings = {}) =>
  run({ app: makeApp(files), settings })
const listed = ({ findings }) => findings.map(({ rule, at }) => [rule, at])
const missing = (...addresses) => addresses.map((a) => [PAGE, `@route:${a}`])
const BOTH = missing('/clips/new', '/clips/$id')
const feature = (text) => ({ 'features/more.feature': text })
const steps = (body) => ({ 'features/steps/more.steps.ts': body })
const RULES = (...ids) => ({
  'rules.mjs': `console.log(${JSON.stringify(ids.join('\n'))})`,
})

test('a page that nothing names is found, and an endpoint is no page', () => {
  const found = judge()
  assert.deepEqual(listed(found), BOTH)
  assert.match(
    found.explain(found.findings)[0],
    /no step, names the page \/clips\/new .*§11\.1.*give that one the tag @route:\/clips\/new/,
  )
})

test('a tag covers its page, on the scenario, its feature, rule or Examples', () => {
  const tag = '@route:/clips/new @route:/clips/$id'
  for (const text of [
    `Feature: F\n  ${tag}\n  Scenario: S\n${SCENARIO}`,
    `Feature: F\n  @smoke\n  # why\n  @route:/clips/new\n  @route:/clips/$id/ # both\n  Example: S\n${SCENARIO}`,
    `${tag}\nFeature: F\n  Scenario: S\n${SCENARIO}`,
    `Feature: F\n  ${tag}\n  Rule: R\n    Background:\n      Given it\n    Scenario: S\n${SCENARIO}`,
    `Feature: F\n  Scenario Outline: S\n    When I see <a>\n    ${tag}\n    Examples:\n      | a |\n      | 1 |\n`,
  ])
    assert.deepEqual(listed(judge(feature(text), { tagged: true })), [], text)
})

test('a scenario that does not run, or cannot fail, covers nothing', () => {
  const tag = '@route:/clips/new @route:/clips/$id'
  const outline = (rest) =>
    `Feature: F\n  ${tag}\n  Scenario Outline: S\n    When I see <a>\n${rest}`
  for (const text of [
    ...['@skip', '@fixme', '@pending', '@fail'].map(
      (left) => `Feature: F\n  ${left} ${tag}\n  Scenario: S\n${SCENARIO}`,
    ),
    `@pending\nFeature: F\n  ${tag}\n  Scenario: S\n${SCENARIO}`,
    `Feature: F\n  @skip\n  Rule: R\n    ${tag}\n    Scenario: S\n${SCENARIO}`,
    `Feature: F\n  ${tag}\n  Scenario: S\n`,
    outline(''),
    outline('    Examples:\n      | a |\n'),
    outline('    @skip\n    Examples:\n      | a |\n      | 1 |\n'),
    // Neither line is a tag.
    `Feature: F\n  # ${tag}\n  Scenario: S\n    When I send\n      """\n      ${tag}\n      """\n`,
  ])
    for (const tagged of [true, false])
      assert.deepEqual(listed(judge(feature(text), { tagged })), BOTH, text)
})

test('the message names the scenario that has the tag and does not run', () => {
  const found = judge(
    feature(
      `Feature: F\n  @pending @route:/clips/new\n  Scenario: S\n${SCENARIO}`,
    ),
  )
  assert.match(
    found.explain(found.findings)[0],
    /features\/more\.feature:3 has the tag and is @pending, so it shows nothing/,
  )
})

test('the tags of one rule or feature do not reach the next', () => {
  const text = `Feature: F
  @skip
  Rule: Off
    Scenario: S
${SCENARIO}
  Rule: On
    @route:/clips/new @route:/clips/$id
    Scenario: S
${SCENARIO}`
  assert.deepEqual(listed(judge(feature(text))), [])
})

test('an address that a step names covers the page', () => {
  for (const body of [
    "page.goto('/clips/new'); page.goto('/clips/7?tab=a#top')",
    'page.goto(`${base}/clips/new`); page.goto(`/clips/${id}`)',
    'expect(page).toHaveURL(/\\/clips\\/new$/); expect(page).toHaveURL(/\\/clips\\/[^/]+$/)',
    "page.goto('http://localhost/clips/new'); page.goto('/clips/a-b.c/')",
    'page.goto(`/clips/new${query}`); expect(page).toHaveURL(new RegExp(`/clips/a${end}$`))',
  ])
    assert.deepEqual(listed(judge(steps(body))), [], body)
})

test('an address in a scenario that runs covers the page', () => {
  const at = (left, lines) =>
    feature(`Feature: F\n  ${left}\n  Scenario Outline: S\n${lines}`)
  const table = `    When I open "<a>"
    Examples:
      | a          |
      | /clips/new |
      | /clips/7   |
`
  assert.deepEqual(listed(judge(at('@smoke', table))), [])
  assert.deepEqual(listed(judge(at('@skip', table))), BOTH)
})

test('an address with a fixed name is that page and no other', () => {
  assert.deepEqual(
    listed(judge(steps("page.goto('/clips/new')"))),
    missing('/clips/$id'),
  )
  // The value could be anything, so it is only the page that takes any.
  assert.deepEqual(
    listed(judge(steps('page.goto(`/clips/${name}`)'))),
    missing('/clips/new'),
  )
})

test('an address after an unknown start covers the one page that ends so', () => {
  const routes = { ...ROUTES, '/clips/$id/print': 'clips.$id.print' }
  const files = {
    'src/routeTree.gen.ts': treeOf(routes),
    'src/routes/clips.$id.print.tsx': page('/clips/$id/print'),
  }
  assert.deepEqual(listed(judge(files)), [
    ...BOTH,
    ...missing('/clips/$id/print'),
  ])
  assert.deepEqual(
    listed(judge({ ...files, ...steps('page.goto(`${clip(id)}/print`)') })),
    BOTH,
  )
})

test('an import, a file path, a date and a comment name no page', () => {
  for (const body of [
    "import { a } from '../clips/new'\nimport b from '#/clips/new'",
    "read('./clips/new'); read('src/clips/new'); fill('12/clips/new')",
    '// page.goto("/clips/new")',
  ])
    assert.deepEqual(listed(judge(steps(body))), BOTH, body)
})

test('with "tagged", an address is not enough', () => {
  const body = steps("page.goto('/clips/new'); page.goto('/clips/7')")
  assert.deepEqual(listed(judge(body, { tagged: true })), BOTH)
})

test('a tag that names nothing is found', () => {
  const text = `Feature: F
  @route:/clips/new @route:/clips/$id @route:/clips/old @route:/api/health
  @mode:serial @retries:2 @timeout:5_000 @smoke
  Scenario: S
    When I write "@route:/nowhere" to "me@shop.test"
`
  const found = judge(feature(text))
  assert.deepEqual(listed(found), [
    [TAG, 'features/more.feature#@route:/clips/old'],
  ])
  assert.match(
    found.explain(found.findings)[0],
    /more\.feature:2 has the tag .*the app has no such route/,
  )
})

// The tags may be right, so it asks for the setting and records none of them.
test('tags of a kind that "surfaces" does not name stop it, with the line to add', () => {
  const text = `Feature: F
  @fn:saveClip @fn:readClip
  Scenario: S
${SCENARIO}
  @rule:clip.read @api:/clips @route:/clips/old
  Scenario: T
${SCENARIO}`
  const files = { ...feature(text), ...RULES('clip.read') }
  assert.throws(
    () => judge(files, { surfaces: { rule: 'node rules.mjs' } }),
    ({ message }) => {
      assert.match(message, /@fn: \(features\/more\.feature:2\)/)
      assert.match(message, /@api: \(features\/more\.feature:7\)/)
      assert.match(message, /name the command that lists them under "surfaces"/)
      assert.ok(
        message.includes(
          `"bdd-coverage": { "surfaces": { "rule": "node rules.mjs", "fn": "<command>", "api": "<command>" } }`,
        ),
        message,
      )
      assert.doesNotMatch(message, /take it out/)
      return true
    },
  )
})

test('--init prints that line, and --baseline records no tag as wrong', () => {
  const app = makeSyncedApp({
    files: {
      '.standards.json': { checks: only({ 'bdd-coverage': {} }) },
      ...APP_FILES,
      ...feature(`Feature: F\n  @rule:clip.read\n  Scenario: S\n${SCENARIO}`),
    },
  })
  const line = /"bdd-coverage": \{ "surfaces": \{ "rule": "<command>" \} \}/
  runner(app, ['--source', makeSource()])
  assert.match(runner(app, ['--init']).out, line)
  assert.match(runner(app, ['--baseline']).out, line)
  assert.doesNotMatch(
    readFileSync(join(app, 'standards-baseline.json'), 'utf8'),
    /clip\.read/,
  )
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1)
  assert.match(out, line)
})

test('"surfaces" asks a scenario of each ID that a command prints', () => {
  const surfaces = { rule: 'node rules.mjs' }
  const text = `Feature: F
  @rule:clip.read @route:/clips/new @route:/clips/$id
  Scenario: S
${SCENARIO}`
  const files = { ...feature(text), ...RULES('clip.read', 'clip.delete') }
  assert.deepEqual(listed(judge(files, { surfaces })), [
    [SURFACE, '@rule:clip.delete'],
  ])
  assert.deepEqual(
    listed(judge({ ...files, ...RULES('clip.read') }, { surfaces })),
    [],
  )
})

test('a route with only a lazy part, or only a redirect, is a page', () => {
  const files = {
    'src/routeTree.gen.ts': `${treeOf(ROUTES).replace(/}\n$/, "  '/lazy': typeof LazyRoute\n}\n")}
const LazyRoute = createFileRoute('/lazy')().lazy(() => import('./routes/lazy.lazy').then((d) => d.Route))
`,
    'src/routes/clips.new.tsx': page('/clips/new', 'beforeLoad: go'),
    'src/routes/clips.$id.tsx': page('/clips/$id', '...shared, server: {}'),
  }
  assert.deepEqual(listed(judge(files)), [...BOTH, ...missing('/lazy')])
})

test('what it cannot read stops it', () => {
  const fails = (files, settings, message) =>
    assert.throws(() => judge(files, settings), message)
  fails({ 'src/routeTree.gen.ts': '' }, {}, /lists no route in FileRoutesByTo/)
  fails(
    { 'src/routeTree.gen.ts': treeOf({ '/gone': 'gone' }) },
    {},
    /names src\/routes\/gone, and there is no such file/,
  )
  fails({ 'features/base.feature': 'Feature: F\n' }, {}, /there is no scenario/)
  fails({}, { features: 'e2e' }, /the folder e2e cannot be read/)
  fails(
    feature('# why\n# language: fr\nFonctionnalité: F\n'),
    {},
    /more\.feature is written with the keywords of "fr"/,
  )
  fails(feature('Funktion: F\n'), {}, /has no line "Feature:"/)
  assert.deepEqual(listed(judge(feature('\n# Nothing yet.\n'))), BOTH)
  fails(
    feature('Feature: F\n  Scenario: S\n    When I send\n      """\n'),
    {},
    /nothing closes/,
  )
  const surfaces = { rule: 'node rules.mjs' }
  fails(RULES(), { surfaces }, /printed no ID/)
  fails(
    { 'rules.mjs': "throw new Error('no permissions')" },
    { surfaces },
    /the command of "rule" failed .*no permissions/s,
  )
})

test('a setting that says nothing useful is refused', () => {
  for (const [settings, message] of [
    [{ tags: true }, /no setting "tags"/],
    [{ tagged: 'yes' }, /"tagged" is true or false/],
    [{ features: 1 }, /"features" is the name of a folder/],
    [{ surfaces: ['rule'] }, /"surfaces" gives a command/],
    [{ surfaces: { rule: '' } }, /"surfaces" gives a command/],
    [{ surfaces: { route: 'ls' } }, /cannot have the kind "route"/],
    [{ surfaces: { mode: 'ls' } }, /cannot have the kind "mode"/],
  ])
    assert.throws(() => judge({}, settings), message)
})
