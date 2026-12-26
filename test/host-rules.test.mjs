import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/host-rules/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

const CI = '.github/workflows/ci.yml'
const CI_YML = `name: CI
on:
  pull_request:
    branches: [main, prod]
jobs:
  changes: { runs-on: ubuntu-24.04 }
  last:
    name: "\${{ needs.changes.outputs.full == 'true' && 'ci-ok' || 'push-ok' }}"
`
const NIGHTLY = `on:
  schedule: [{ cron: '0 7 * * *' }]
jobs:
  host:
    steps:
      - run: node standards/host-rules/host.mjs
`

function repo(files) {
  const dir = tempDir('host')
  mkdirSync(join(dir, '.git'))
  write(dir, files)
  return dir
}

// ---- the half without a network ----

const things = ({ files, settings = { production: ['prod'] } }) =>
  run({ app: repo(files), settings }).findings.map(({ at }) => at)

test('a scheduled step and the production branches are asked for', () => {
  const good = { [CI]: CI_YML, '.github/workflows/nightly.yml': NIGHTLY }
  assert.deepEqual(things({ files: good }), [])
  assert.deepEqual(
    things({ files: good, settings: { production: { none: 'a library' } } }),
    [],
  )
  assert.deepEqual(things({ files: good, settings: {} }), [
    '.standards.json#production',
  ])
  assert.deepEqual(things({ files: { [CI]: CI_YML } }), [
    '.github#scheduled step',
  ])
})

test('a package script may start the step', () => {
  const nightly = NIGHTLY.replace(
    'node standards/host-rules/host.mjs',
    'pnpm host',
  )
  const script = (command) => ({
    [CI]: nightly,
    'package.json': { scripts: { host: command } },
  })
  assert.deepEqual(
    things({ files: script('node standards/host-rules/host.mjs') }),
    [],
  )
  assert.deepEqual(things({ files: script('true') }), [
    '.github#scheduled step',
  ])
})

test('a scheduled step that never runs or cannot fail is no step', () => {
  for (const [from, to] of [
    ["schedule: [{ cron: '0 7 * * *' }]", 'push:'],
    ['host.mjs', 'host.mjs || true'],
    ['host.mjs', 'host.mjs\n        if: false'],
    ['host.mjs', 'host.mjs\n        continue-on-error: true'],
    ['    steps:', '    if: ${{ false }}\n    steps:'],
    ['    steps:', '    continue-on-error: true\n    steps:'],
  ])
    assert.deepEqual(
      things({ files: { [CI]: NIGHTLY.replace(from, to) } }),
      ['.github#scheduled step'],
      to,
    )
})

test('it refuses to judge what it cannot read', () => {
  const app = repo({ [CI]: NIGHTLY })
  for (const [settings, expected] of [
    [{ prod: ['prod'] }, /"prod" is not a setting/],
    [{ production: 'prod' }, /list of branches/],
    [{ production: [] }, /list of branches/],
    [{ production: { none: ' ' } }, /list of branches/],
    [{ accepted: [{ branch: 'main', rule: 'delete' }] }, /and a reason/],
  ])
    assert.throws(() => run({ app, settings }), expected)
  assert.throws(() => run({ app: repo({ x: '' }) }), /no workflow file/)
  assert.throws(
    () => run({ app: repo({ [CI]: 'on: {a\njobs: secret-value' }) }),
    (err) => /not valid YAML/.test(err.message) && !/secret/.test(err.message),
  )
})

// ---- the half that asks the host ----

// One copy for all, so nothing in a throwaway app leads back to this checkout.
const PACKAGES = tempDir('host-packages')
cpSync(join(ROOT, 'node_modules/yaml'), join(PACKAGES, 'yaml'), {
  recursive: true,
  dereference: true,
})

/** Runs host.mjs as a workflow would, against a host that serves `answers`. */
async function ask({ answers, files, config, api = '', token = 't0ken' }) {
  const server = createServer((request, response) => {
    const path = request.url.replace(/\?.*/, '').replace(api, '')
    const found =
      request.method === 'GET' &&
      request.headers.authorization === 'token t0ken'
        ? answers[path]
        : undefined
    const [status, body] =
      typeof found === 'number'
        ? [found, { message: 'no' }]
        : found === undefined
          ? [404, { message: 'Not Found' }]
          : [200, found]
    response.writeHead(status).end(JSON.stringify(body))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const app = repo({ [CI]: CI_YML, '.standards.json': config, ...files })
  const own = join(app, 'standards/host-rules')
  cpSync(join(ROOT, 'checks/host-rules'), own, { recursive: true })
  symlinkSync(PACKAGES, join(app, 'node_modules'))
  const child = spawn(process.execPath, [join(own, 'host.mjs')], {
    env: {
      PATH: process.env.PATH,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}${api}`,
      GITHUB_TOKEN: token,
    },
  })
  let out = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (text) => (out += text))
  const code = await new Promise((done) => child.on('close', done))
  server.close()
  return {
    code,
    out,
    errors: [...out.matchAll(/^::error::(\S+: [\w-]+)/gm)].map(([, e]) => e),
    notes: out.match(/^Note, .*$/gm) ?? [],
  }
}

const OWNER = 7
const config = (hostRules = { production: ['prod'] }, owner = OWNER) => ({
  owner,
  checks: { 'host-rules': hostRules },
})

const required = (context = 'ci-ok', app = 15368) => ({
  type: 'required_status_checks',
  ruleset_id: 1,
  parameters: {
    required_status_checks: [{ context, integration_id: app }],
  },
})
const rules = (...types) =>
  types.map((type) =>
    typeof type === 'string' ? { type, ruleset_id: 1 } : type,
  )
const KEPT = rules('deletion', 'non_fast_forward', 'pull_request', required())
const RESERVED = [...KEPT, { type: 'update', ruleset_id: 2 }]
const bypass = (id, mode = 'pull_request', type = 'User') => ({
  actor_id: id,
  actor_type: type,
  bypass_mode: mode,
})

/** A GitHub repository that keeps every rule, with the parts given replaced. */
const github = ({
  main = KEPT,
  prod = RESERVED,
  all = [],
  reserve = [bypass(OWNER)],
} = {}) => ({
  '/repos/o/r': { default_branch: 'main' },
  '/repos/o/r/branches/main': { name: 'main' },
  '/repos/o/r/branches/prod': { name: 'prod' },
  '/repos/o/r/rules/branches/main': main,
  '/repos/o/r/rules/branches/prod': prod,
  '/repos/o/r/rulesets/1':
    typeof all === 'number'
      ? all
      : { name: 'all', rules: KEPT, bypass_actors: all },
  '/repos/o/r/rulesets/2': {
    name: 'reserved',
    rules: rules('update'),
    ...(reserve && { bypass_actors: reserve }),
  },
})

test('a GitHub repository that keeps every rule passes', async () => {
  const { code, out, notes } = await ask({
    answers: github(),
    config: config(),
  })
  assert.deepEqual([code, notes], [0, []], out)
  assert.match(out, /holds the rules of main, prod/)
})

const without = (list, type) => list.filter((rule) => rule.type !== type)

test('each rule that GitHub lacks is a gap of its own', async () => {
  for (const [parts, ...expected] of [
    [{ main: without(KEPT, 'pull_request') }, 'main: pull-request'],
    [{ main: without(KEPT, 'required_status_checks') }, 'main: required-check'],
    [{ main: without(KEPT, 'non_fast_forward') }, 'main: force-push'],
    [{ main: without(KEPT, 'deletion') }, 'main: delete'],
    [{ prod: KEPT }, 'prod: reserved'],
    [
      { all: [bypass(5, 'always', 'RepositoryRole')] },
      'main: bypass',
      'prod: bypass',
    ],
    [{ reserve: [] }, 'prod: bypass'],
    [{ reserve: [bypass(8)] }, 'prod: bypass'],
    [{ reserve: [bypass(OWNER, 'always')] }, 'prod: bypass'],
    [{ reserve: [bypass(OWNER), bypass(8)] }, 'prod: bypass'],
    [{ reserve: [bypass(OWNER, 'pull_request', 'Team')] }, 'prod: bypass'],
    [
      { main: [] },
      'main: pull-request',
      'main: required-check',
      'main: force-push',
      'main: delete',
    ],
  ]) {
    const { code, errors } = await ask({
      answers: github(parts),
      config: config(),
    })
    assert.deepEqual([code, errors], [1, expected], JSON.stringify(parts))
  }
})

test('what the token cannot see is a note, never a pass in silence', async () => {
  for (const [parts, own, expected] of [
    [{ all: 403 }, config(), /ruleset 1: this token cannot see who/],
    [{ all: 404 }, config(), /ruleset 1: this token cannot see who/],
    [{ reserve: null }, config(), /ruleset 2: this token cannot see who/],
    [
      {},
      { ...config(), owner: undefined },
      /another account by than the owner/,
    ],
    [
      {
        main: [
          ...without(KEPT, 'required_status_checks'),
          required('ci-ok', 99),
        ],
      },
      config(),
      /comes from another service/,
    ],
  ]) {
    const { code, notes } = await ask({ answers: github(parts), config: own })
    assert.equal(code, 0)
    assert.match(notes.join('\n'), expected)
  }
})

test('a required check that no workflow reports for the branch is a gap', async () => {
  const NEVER = 'prod: check-never-runs'
  const only = (from, to) => ({ [CI]: CI_YML.replace(from, to) })
  for (const [files, ...expected] of [
    [only('[main, prod]', '[main]'), NEVER],
    [only('branches: [main, prod]', 'branches-ignore: [prod]'), NEVER],
    [only('[main, prod]', "['**', '!prod']"), NEVER],
    [only("'ci-ok'", "'gate-ok'"), 'main: check-never-runs', NEVER],
    [only('[main, prod]', "[main, 'pr*']")],
    [
      only(
        /name: "\$.*/,
        `name: "\${{ github.actor && 'other' || ((a || b) && 'ci-ok' || 'push-ok') }}"`,
      ),
    ],
    [only('\n    branches: [main, prod]', '')],
    [only(/name: "\$.*/, 'name: ci-ok')],
    // A push reports on the same commit.
    [only('[main, prod]', '[main]\n  push:')],
    [only('[main, prod]', '[main]\n  push: { branches: [main] }'), NEVER],
  ]) {
    const { errors } = await ask({ answers: github(), config: config(), files })
    assert.deepEqual(errors, expected, files[CI])
  }
  // The name comes from a run, so nobody can tell.
  const { code, notes } = await ask({
    answers: github(),
    config: config(),
    files: only(
      /name: "\$.*/,
      'name: "${{ needs.changes.outputs.report || \'x\' }}"',
    ),
  })
  assert.equal(code, 0)
  assert.match(notes.join('\n'), /worked out in a run/)
})

test('a status that a job posts itself counts as reported', async () => {
  const files = {
    [CI]: CI_YML.replace("'ci-ok'", "'other'"),
    '.github/workflows/post.yml': `on: pull_request_target
permissions: { statuses: write }
jobs:
  post: { steps: [{ run: "node post.mjs ci-ok" }] }
`,
  }
  const { code, out } = await ask({
    answers: github(),
    config: config(),
    files,
  })
  assert.equal(code, 0, out)
})

test('an accepted gap passes, and an entry for no gap does not', async () => {
  const accepted = [{ branch: 'prod', rule: 'reserved', reason: 'one person' }]
  const own = config({ production: ['prod'], accepted })
  const kept = await ask({ answers: github({ prod: KEPT }), config: own })
  assert.equal(kept.code, 0, kept.out)
  const stale = await ask({ answers: github(), config: own })
  assert.equal(stale.code, 1)
  assert.match(stale.out, /has no such gap. Delete the entry/)
})

test('an accepted gap that this token cannot see is a note, not stale', async () => {
  const accepting = (rule, branch = 'prod') =>
    config({
      production: ['prod'],
      accepted: [{ branch, rule, reason: 'agreed' }],
    })
  const unnamed = {
    [CI]: CI_YML.replace(/name: "\$.*/, 'name: "${{ needs.x.outputs.y }}"'),
  }
  const hidden = { rule: 403 }
  for (const [rule, unseen, seen] of [
    ['bypass', { answers: github({ all: 403 }) }, { answers: github() }],
    ['bypass', { answers: github({ reserve: null }) }, { answers: github() }],
    [
      'check-never-runs',
      { answers: github(), files: unnamed },
      { answers: github() },
    ],
    ...['pull-request', 'force-push', 'reserved'].map((name) => [
      name,
      { answers: gitea(hidden), api: '/api/v1' },
      { answers: gitea(), api: '/api/v1' },
    ]),
  ]) {
    const kept = await ask({ ...unseen, config: accepting(rule) })
    assert.equal(kept.code, 0, `${rule}\n${kept.out}`)
    assert.match(
      kept.notes.join('\n'),
      new RegExp(`prod: .*accepts ${rule}, and this token cannot see`),
    )
    const stale = await ask({ ...seen, config: accepting(rule) })
    assert.equal(stale.code, 1, `${rule}\n${stale.out}`)
    assert.match(stale.out, /has no such gap. Delete the entry/)
  }
  // It could judge these with the same token, so the entry is stale all the same.
  for (const [rule, branch, parts] of [
    ['delete', 'prod', { answers: github({ all: 403 }) }],
    ['reserved', 'main', { answers: gitea(hidden), api: '/api/v1' }],
    ['required-check', 'prod', { answers: gitea(hidden), api: '/api/v1' }],
  ]) {
    const { code, out } = await ask({
      ...parts,
      config: accepting(rule, branch),
    })
    assert.equal(code, 1, `${rule}\n${out}`)
  }
})

test('it fails when it cannot judge', async () => {
  const answers = github()
  for (const [parts, expected] of [
    [{ token: '' }, /GITHUB_TOKEN is not set/],
    [{ token: 'other' }, /answered 404/],
    [{ config: config(undefined, '7') }, /"owner" .* is the number/],
    [{ config: config({}) }, /does not name the production branches/],
    [{ config: config({ production: ['live'] }) }, /has no branch live/],
    [
      { answers: { ...answers, '/repos/o/r/rules/branches/main': 403 } },
      /answered 403/,
    ],
  ]) {
    const { code, out } = await ask({ answers, config: config(), ...parts })
    assert.equal(code, 1)
    assert.match(out, expected)
    assert.match(out, /^::error::Cannot judge/)
  }
})

// ---- Gitea ----

const PROTECTED = {
  protected: true,
  enable_status_check: true,
  status_check_contexts: ['CI / ci-ok (pull_request)'],
  user_can_push: false,
  user_can_merge: false,
}
const RULE = {
  enable_push: false,
  enable_force_push: false,
  enable_merge_whitelist: true,
  merge_whitelist_usernames: ['boss'],
  merge_whitelist_teams: [],
}

const gitea = ({ about = {}, rule = {} } = {}) => ({
  '/repos/o/r': { default_branch: 'main' },
  '/users/boss': { id: OWNER },
  '/users/other': { id: 8 },
  ...Object.fromEntries(
    ['main', 'prod'].flatMap((branch) => [
      [
        `/repos/o/r/branches/${branch}`,
        { ...PROTECTED, effective_branch_protection_name: branch, ...about },
      ],
      [
        `/repos/o/r/branch_protections/${branch}`,
        typeof rule === 'number' ? rule : { ...RULE, ...rule },
      ],
    ]),
  ),
})

const both = (rule) => [`main: ${rule}`, `prod: ${rule}`]

test('Gitea’s branch protection is read in the same way', async () => {
  for (const [parts, ...expected] of [
    [{}],
    [{ rule: { enable_push: true } }, ...both('pull-request')],
    [{ rule: { enable_force_push: true } }, ...both('force-push')],
    [{ about: { enable_status_check: false } }, ...both('required-check')],
    [{ rule: { enable_merge_whitelist: false } }, 'prod: reserved'],
    [{ rule: { merge_whitelist_usernames: ['other'] } }, 'prod: reserved'],
    [
      { rule: { merge_whitelist_usernames: ['boss', 'other'] } },
      'prod: reserved',
    ],
    [{ rule: { merge_whitelist_teams: ['all'] } }, 'prod: reserved'],
    [
      { about: { status_check_contexts: ['CI / gone (pull_request)'] } },
      ...both('check-never-runs'),
    ],
    [
      { about: { status_check_contexts: ['ci-ok'] } },
      ...both('check-never-runs'),
    ],
    // The token of a workflow cannot read the rule itself.
    [{ rule: 403, about: { user_can_push: true } }, ...both('pull-request')],
  ]) {
    const { errors, out } = await ask({
      answers: gitea(parts),
      config: config(),
      api: '/api/v1',
    })
    assert.deepEqual(errors, expected, `${JSON.stringify(parts)}\n${out}`)
  }
  const { code, notes } = await ask({
    answers: gitea({ rule: 403 }),
    config: config(),
    api: '/api/v1',
  })
  assert.equal(code, 0)
  assert.match(notes.join('\n'), /sees no force-push setting/)
})

test('a Gitea branch with no protection has every gap', async () => {
  const { errors } = await ask({
    answers: gitea({ about: { protected: false } }),
    config: config(),
    api: '/api/v1',
  })
  assert.deepEqual(
    errors.filter((e) => e.startsWith('prod')),
    ['pull-request', 'required-check', 'force-push', 'delete', 'reserved'].map(
      (rule) => `prod: ${rule}`,
    ),
  )
})
