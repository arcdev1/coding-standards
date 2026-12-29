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
const NIGHTLY_YML = '.github/workflows/nightly.yml'
const NIGHTLY = `on:
  schedule: [{ cron: '0 7 * * *' }]
permissions: { contents: read }
jobs:
  host:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v7
      - run: pnpm install --frozen-lockfile
      - run: node standards/host-rules/host.mjs
        env: { GITHUB_TOKEN: "\${{ github.token }}" }
`

const AGENT = '.claude/settings.json'
const DENY = [
  'Bash(gh pr review *)',
  'Bash(gh api *APPROVE*)',
  'Bash(git push *--force*)',
  'Bash(git push -f *)',
  'Bash(git push * -f)',
  'Bash(git push * -f *)',
  'Bash(git commit *--no-verify*)',
  'Bash(git commit -n *)',
  'Bash(git push *--no-verify*)',
]

function repo(files) {
  const dir = tempDir('host')
  mkdirSync(join(dir, '.git'))
  write(dir, { [AGENT]: { permissions: { deny: DENY } }, ...files })
  return dir
}

// ---- what Claude Code refuses ----

test('Claude Code refuses what only the owner may do', () => {
  const good = { [CI]: CI_YML, [NIGHTLY_YML]: NIGHTLY }
  const missing = (deny, files) =>
    things({
      files: { ...good, [AGENT]: { permissions: { deny } }, ...files },
    }).map((at) => at.replace(`${AGENT}#`, ''))
  assert.deepEqual(missing(DENY), [])
  assert.deepEqual(missing([]), ['approve', 'force-push', 'no-verify'])
  // A broader rule, and the older form of one that ends in anything.
  assert.deepEqual(missing(['Bash(git *)', 'Bash(gh:*)']), [])
  assert.deepEqual(missing(['Bash']), [])
  // One spelling of a command is not enough, and another tool's rule stops nothing.
  assert.deepEqual(
    missing(DENY.map((rule) => rule.replace('git push * -f', 'git x'))),
    ['force-push'],
  )
  assert.deepEqual(missing(['Read(git *)', 'Bash(gh *)']), [
    'force-push',
    'no-verify',
  ])
  // Only an app that has shadcn's primitives can lose them.
  const app = { 'components.json': {} }
  assert.deepEqual(missing(DENY, app), ['shadcn init'])
  assert.deepEqual(missing([...DENY, 'Bash(*shadcn* init*)'], app), [])
  assert.throws(() => missing(DENY, { [AGENT]: '{' }), /is not valid JSON/)
})

// ---- the half without a network ----

const things = ({ files, settings = { production: ['prod'] } }) =>
  run({ app: repo(files), settings }).findings.map(({ at }) => at)

test('a scheduled step and the production branches are asked for', () => {
  const good = { [CI]: CI_YML, [NIGHTLY_YML]: NIGHTLY }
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

const RUN = 'run: node standards/host-rules/host.mjs'
const STEP = (command) => [RUN, `run: ${JSON.stringify(command)}`]
const JOB = (line) => ['    runs-on:', `    ${line}\n    runs-on:`]
const ON_STEP = (line) => [RUN, `${RUN}\n        ${line}`]
const BEFORE = (step) => [`      - ${RUN}`, `      - ${step}\n      - ${RUN}`]
const CRON = (cron) => ["'0 7 * * *'", `'${cron}'`]

/** What the check says of the scheduled step, with one part of a good workflow replaced. */
function said([from, to]) {
  const changed = NIGHTLY.replace(from, () => to)
  assert.notEqual(changed, NIGHTLY, `${from} is not in the workflow`)
  const { findings } = run({
    app: repo({ [CI]: CI_YML, [NIGHTLY_YML]: changed }),
    settings: { production: ['prod'] },
  })
  return findings.map(({ at, message }) => `${at} ${message}`).join('\n')
}

test('a scheduled step may differ in what does not matter', () => {
  for (const change of [
    [RUN, 'run: |\n          node standards/host-rules/host.mjs'],
    ON_STEP('name: Branch rules'),
    ON_STEP('timeout-minutes: 2'),
    JOB('name: Host'),
    JOB('env: { NODE_ENV: test }'),
    JOB('needs: other'),
    BEFORE('run: node standards/other/x.mjs'),
    BEFORE('run: node scripts/standards-sync.mjs --check'),
    CRON('30 6 * * 1'),
    CRON('30 6 * * MON-FRI'),
    CRON('*/15 0-6/2,8 * * 0,3'),
    ['[{ cron', "[{ cron: '0 0 1 * *' }, { cron"],
  ])
    assert.equal(
      said(
        // `needs` has to name a job that is there.
        change[1].includes('needs: other')
          ? [
              '  host:\n    runs-on:',
              '  other: { runs-on: x }\n  host:\n    needs: other\n    runs-on:',
            ]
          : change,
      ),
      '',
      change[1],
    )
})

test('a scheduled step of any other shape is a finding that says why', () => {
  const exact = /runs? exactly `node standards\/host-rules\/host\.mjs`/
  for (const [expected, ...changes] of [
    [
      exact,
      ...[
        'echo node standards/host-rules/host.mjs',
        'node -e "0" standards/host-rules/host.mjs',
        'node --check standards/host-rules/host.mjs',
        'node standards/host-rules/host.mjs || true',
        'node standards/host-rules/host.mjs; exit 0',
        'node standards/host-rules/host.mjs | tee out.txt',
        'node standards/host-rules/host.mjs &',
        'set +e\nnode standards/host-rules/host.mjs',
        'if ! node standards/host-rules/host.mjs; then echo bad; fi',
        'cd x && node standards/host-rules/host.mjs',
        '# node standards/host-rules/host.mjs',
        'GITHUB_REPOSITORY=a/b node standards/host-rules/host.mjs',
      ].map(STEP),
    ],
    [
      /the step sets if/,
      ON_STEP('if: false'),
      ON_STEP("if: github.event_name == 'workflow_dispatch'"),
      ON_STEP('if: always()'),
    ],
    [/the step sets continue-on-error/, ON_STEP('continue-on-error: true')],
    [
      /the step sets shell/,
      ON_STEP('shell: "bash {0}"'),
      ON_STEP('shell: bash'),
    ],
    [
      /job host sets if/,
      JOB('if: false'),
      JOB("if: github.event_name == 'workflow_dispatch'"),
      JOB("if: github.event_name != 'schedule'"),
    ],
    [/job host sets continue-on-error/, JOB('continue-on-error: true')],
    [/job host sets strategy/, JOB('strategy: { matrix: { a: [1] } }')],
    [/job host sets environment/, JOB('environment: production')],
    [
      /job host needs job off, which has an if/,
      [
        '  host:\n',
        '  off: { if: false, runs-on: x }\n  host:\n    needs: off\n',
      ],
      [
        '  host:\n',
        '  off: { if: false, runs-on: x }\n  mid: { needs: [off], runs-on: x }\n  host:\n    needs: [mid]\n',
      ],
    ],
    [
      /another shell/,
      JOB('defaults: { run: { shell: "bash {0}" } }'),
      ['jobs:', 'defaults: { run: { shell: sh } }\njobs:'],
    ],
    [
      /sets GITHUB_REPOSITORY/,
      ['env: { GITHUB_TOKEN', 'env: { GITHUB_REPOSITORY: a/b, GITHUB_TOKEN'],
      JOB('env: { GITHUB_REPOSITORY: a/b }'),
      ['jobs:', 'env: { GITHUB_REPOSITORY: a/b }\njobs:'],
    ],
    [/sets GITHUB_API_URL/, JOB('env: { GITHUB_API_URL: "https://x.test" }')],
    [/sets NODE_OPTIONS/, JOB('env: { NODE_OPTIONS: --check }')],
    [/sets PATH/, JOB('env: { PATH: /x }')],
    [/no GITHUB_TOKEN/, [/\n +env: .*/, '']],
    [/runs in the folder x/, ON_STEP('working-directory: x')],
    [
      /a step before it writes to/,
      BEFORE('run: echo > standards/host-rules/host.mjs'),
      BEFORE('run: rm -r ./standards/host-rules'),
      BEFORE('run: echo GITHUB_API_URL=https://x.test >> "$GITHUB_ENV"'),
      BEFORE('run: echo /x >> $GITHUB_PATH'),
      BEFORE(
        '{ run: "echo > host-rules/host.mjs", working-directory: standards }',
      ),
    ],
    [
      /a step before it checks out/,
      ['checkout@v7', 'checkout@v7\n        with: { repository: a/b }'],
      ['checkout@v7', 'checkout@v7\n        with: { ref: old }'],
    ],
    [
      /no schedule that runs at least weekly/,
      ...[
        '0 0 31 2 *',
        '0 0 1 * *',
        '0 0 * 1 *',
        '61 0 * * *',
        '0 24 * * *',
        '0 0 * * 8',
        '0 0 * * FRI-MON',
        '*/0 0 * * *',
        '0 0 * *',
        '@daily',
      ].map(CRON),
      ["[{ cron: '0 7 * * *' }]", '[]'],
    ],
    [
      /no scheduled workflow/,
      ["schedule: [{ cron: '0 7 * * *' }]", 'workflow_dispatch:'],
      [RUN, 'run: pnpm host\n        name: node standards/host-rules/host.mjs'],
    ],
  ])
    for (const change of changes) {
      const text = said(change)
      assert.match(text, /^\.github#scheduled step /, change[1])
      assert.match(text, expected, change[1])
    }
})

test('one good step is enough, and the app may be in a subfolder', () => {
  const bad = NIGHTLY.replace(
    RUN,
    'run: echo node standards/host-rules/host.mjs',
  )
  assert.deepEqual(
    things({
      files: { [NIGHTLY_YML]: bad, '.github/workflows/z.yml': NIGHTLY },
    }),
    [],
  )
  const inFolder = (change) =>
    run({
      app: join(
        repo({ 'web/x': '', [NIGHTLY_YML]: NIGHTLY.replace(...change) }),
        'web',
      ),
      settings: { production: ['prod'] },
    }).findings.map(({ message }) => message)
  for (const change of [
    ON_STEP('working-directory: web'),
    ON_STEP('working-directory: ./web/'),
    JOB('defaults: { run: { working-directory: web } }'),
    ['jobs:', 'defaults: { run: { working-directory: web } }\njobs:'],
  ])
    assert.deepEqual(inFolder(change), [], change[1])
  assert.match(inFolder(['x', 'x'])[0], /working-directory: web/)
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

/** The flag that starts a program with its clock at `day`. */
const clockAt = (day) =>
  `--import=data:text/javascript,${encodeURIComponent(
    `globalThis.Date = class extends Date {
      constructor(...of) { super(...(of.length ? of : ['${day}'])) }
    }`,
  )}`

/** Runs host.mjs as a workflow would, against a host that serves `answers`. */
async function ask({ answers, files, config, api = '', ...more }) {
  const { token = 't0ken', day } = more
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
  const flags = day ? [clockAt(day)] : []
  const child = spawn(process.execPath, [...flags, join(own, 'host.mjs')], {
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
    strict_required_status_checks_policy: true,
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
  '/repos/o/r/actions/secrets': { total_count: 0, secrets: [] },
  '/repos/o/r/actions/organization-secrets': { total_count: 0, secrets: [] },
  '/repos/o/r/environments': { total_count: 0, environments: [] },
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
  block_on_outdated_branch: true,
  enable_merge_whitelist: true,
  merge_whitelist_usernames: ['boss'],
  merge_whitelist_teams: [],
}

const gitea = ({ about = {}, rule = {}, version = '29.0.0' } = {}) => ({
  '/version': typeof version === 'number' ? version : { version },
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

test('a host that shows no version is a note', async () => {
  // Another program that answers for Gitea, and one that does not answer.
  for (const version of ['13.0.2+gitea-1.22.0', 403]) {
    const { code, notes } = await ask({
      answers: gitea({ version }),
      config: config(),
      api: '/api/v1',
    })
    assert.equal(code, 0)
    assert.match(notes.join('\n'), /cannot tell whether a pull request can/)
  }
})

test('a host that is too old fails the step from its day on, and not before', async () => {
  const old = {
    answers: gitea({ version: '28.4.0' }),
    config: config(),
    api: '/api/v1',
  }
  const before = await ask({ ...old, day: '2027-01-31T23:59:59Z' })
  assert.equal(before.code, 0, before.out)
  assert.deepEqual(before.errors, [])
  assert.match(before.notes.join('\n'), /^Note, main: is on a Gitea older/)
  const after = await ask({ ...old, day: '2027-02-01T00:00:00Z' })
  assert.equal(after.code, 1, after.out)
  assert.deepEqual(after.errors, ['main: host-version'])
})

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
