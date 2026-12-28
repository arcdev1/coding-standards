// The CI workflow check: for each rule, workflows it must refuse and near misses it must
// accept, then the ways it refuses to judge.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/ci-workflows/index.mjs'
import { readWorkflow } from '../checks/ci-workflows/read.mjs'
import { judge } from '../checks/ci-workflows/zizmor.mjs'
import {
  leftovers,
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  tempDir,
  write,
} from './support.mjs'

const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1'
const CI = '.github/workflows/ci.yml'

/** A repository that holds `files`. */
function repo(files) {
  const dir = tempDir('ci')
  mkdirSync(join(dir, '.git'))
  write(dir, files)
  return dir
}

/**
 * The findings of exactly these files, as "rule thing" with the file left out. One about a
 * schedule has its own test, because hardly any example here has one.
 */
const foundIn = (files, owner) =>
  run({ app: repo(files), owner })
    .findings.map(
      ({ rule, at }) =>
        `${rule.replace('standards/', '')} ${at.slice(at.indexOf('#') + 1)}`,
    )
    .filter((name) => name !== 'ci-schedule schedule')

/** The same, beside a workflow that gives each pull request its gate. */
const found = (files, owner) =>
  foundIn({ '.github/workflows/gate.yml': workflow(), ...files }, owner)

const GOOD = {
  on: 'pull_request:',
  top: `permissions:
  contents: read
concurrency:
  group: ci-\${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true`,
  job: 'runs-on: ubuntu-24.04',
  limit: 'timeout-minutes: 5',
  steps: `- uses: actions/checkout@${SHA} # v7.0.1
- run: gitleaks git --redact
- run: node standards/ci-workflows/zizmor.mjs`,
  jobs: '',
}

const indent = (text, by) => text.replace(/^(?=.)/gm, ' '.repeat(by))

/** A workflow that keeps every rule, with the parts given replaced. */
function workflow(parts = {}) {
  const { on, top, job, limit, steps, jobs } = { ...GOOD, ...parts }
  return `on:
${indent(on, 2)}
${top}
jobs:
  build:
${indent(job, 4)}
${indent(limit, 4)}
    steps:
${indent(steps, 6)}
${indent(jobs, 2)}
`
}

const ON_NIGHTLY = "pull_request:\nschedule: [{ cron: '0 3 * * 1' }]"
const NIGHTLY = workflow({ on: ON_NIGHTLY })

const inCi = ({ files, owner, ...parts }) =>
  found({ [CI]: workflow(parts), ...files }, owner)

const accepts = (name, cases) =>
  test(`accepts ${name}`, () => {
    for (const parts of cases)
      assert.deepEqual(inCi(parts), [], JSON.stringify(parts))
  })

const refuses = (name, cases) =>
  test(`refuses ${name}`, () => {
    for (const [parts, ...expected] of cases)
      assert.deepEqual(inCi(parts), expected, JSON.stringify(parts))
  })

accepts('a workflow that keeps every rule', [{}])

// ---- ci-action-pin ----

refuses('an action that is not pinned to a full commit SHA', [
  [
    { steps: '- uses: actions/checkout@v4' },
    'ci-action-pin actions/checkout@v4',
  ],
  [{ steps: '- uses: a/b@main' }, 'ci-action-pin a/b@main'],
  [{ steps: '- uses: a/b' }, 'ci-action-pin a/b'],
  [{ steps: '- uses: a/b@3d3c42e' }, 'ci-action-pin a/b@3d3c42e'],
  [
    { steps: '- uses: docker://alpine:3.22' },
    'ci-action-pin docker://alpine:3.22',
  ],
  [{ steps: '- uses: ./gone' }, 'ci-action-pin ./gone'],
  [
    { steps: '- uses: https://me:hunter2@git.example.com/a/b@v1' },
    'ci-action-pin https://git.example.com/a/b@v1',
  ],
])

accepts('a pinned action', [
  { steps: `- uses: a/b/sub/folder@${SHA}` },
  { steps: `- uses: https://gitea.com/a/b@${SHA}` },
  { steps: `- uses: docker://alpine@sha256:${'a'.repeat(64)}` },
  { steps: `- run: 'echo "uses: a/b@v1"'\n# - uses: a/b@v1` },
])

test('a reusable workflow is pinned as an action is', () => {
  const calling = (uses) =>
    found({
      [CI]: workflow().replace(/ {4}runs-on[^]*/, `    uses: ${uses}\n`),
    })
  assert.deepEqual(calling('a/b/.github/workflows/x.yml@v1'), [
    'ci-action-pin a/b/.github/workflows/x.yml@v1',
  ])
  assert.deepEqual(calling(`a/b/.github/workflows/x.yml@${SHA}`), [])
  assert.deepEqual(calling('./.github/workflows/x.yml'), [])
})

test('a local action is read too, and one it runs', () => {
  const action = (step) =>
    `inputs:\n  node:\n    default: '22'\nruns:\n  using: composite\n  steps:\n    ${step}\n`
  for (const root of ['./', '$/'])
    assert.deepEqual(
      found({
        [CI]: workflow({ steps: `- uses: ${root}.github/actions/setup/` }),
        '.github/actions/setup/action.yml': action('- uses: ./tools/node'),
        'tools/node/action.yaml': action(
          "- uses: actions/setup-node@v7\n      with: { node-version: '${{ inputs.node }}' }",
        ),
        // Nothing runs this one.
        '.github/actions/old/action.yml': action('- uses: a/b@v1'),
      }),
      ['ci-action-pin actions/setup-node@v7', 'ci-tool-version Node 22'],
    )
})

// ---- ci-runner-version ----

const matrix = (values, runsOn) =>
  `strategy:\n  matrix:\n${indent(values, 4)}\nruns-on: ${runsOn}`

refuses('a runner that moves', [
  [{ job: 'runs-on: ubuntu-latest' }, 'ci-runner-version ubuntu-latest'],
  [
    { job: 'runs-on: [self-hosted, macos-latest-xlarge]' },
    'ci-runner-version macos-latest-xlarge',
  ],
  [
    { job: 'runs-on: { group: big, labels: ubuntu-latest }' },
    'ci-runner-version ubuntu-latest',
  ],
  [
    { job: "runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}" },
    'ci-runner-version ubuntu-latest',
  ],
  [
    { job: matrix('os: [ubuntu-24.04, windows-latest]', '${{ matrix.os }}') },
    'ci-runner-version windows-latest',
  ],
  [
    { job: matrix('v: [latest]', 'ubuntu-${{ matrix.v }}') },
    'ci-runner-version ubuntu-latest',
  ],
  [
    {
      job: matrix(
        'include:\n  - on: { image: macos-latest }',
        '${{ matrix.on.image }}',
      ),
    },
    'ci-runner-version macos-latest',
  ],
  [
    {
      job: matrix('on: [[self-hosted, ubuntu-latest]]', '${{ matrix.on }}'),
    },
    'ci-runner-version ubuntu-latest',
  ],
  [
    { job: 'runs-on: ${{ vars.CI_RUNNER }}' },
    'ci-runner-version runs-on ${{ vars.CI_RUNNER }}',
  ],
])

accepts('a runner with a version, or with a name of its own', [
  {
    job: "runs-on: ${{ vars.CI_RUNNER || (github.event_name == 'schedule' && 'ubuntu-24.04' || 'ubuntu-24.04-arm') }}",
  },
  { job: 'runs-on: [self-hosted, linux]' },
  { job: 'runs-on: { group: big }' },
  { job: matrix('os: [ubuntu-24.04, macos-15]', '${{ matrix.os }}') },
  { job: 'name: not ubuntu-latest\nruns-on: ubuntu-24.04' },
])

// ---- ci-tool-version ----

const node = (version) =>
  `- uses: actions/setup-node@${SHA}\n  with:\n    node-version: ${version}`
const pnpm = (version) =>
  `- uses: pnpm/action-setup@${SHA}\n  with:\n    version: ${version}`

refuses('a Node or pnpm version written in the workflow', [
  [{ steps: node('22') }, 'ci-tool-version Node 22'],
  [{ steps: node("'22.x'") }, 'ci-tool-version Node 22.x'],
  [{ steps: node('lts/*') }, 'ci-tool-version Node lts/*'],
  [
    {
      top: `${GOOD.top}\nenv:\n  NODE: 24`,
      steps: node('${{ env.NODE }}'),
    },
    'ci-tool-version Node 24',
  ],
  [
    {
      job: matrix('node: [22, 24]', 'ubuntu-24.04'),
      steps: node('${{ matrix.node }}'),
    },
    'ci-tool-version Node 22',
    'ci-tool-version Node 24',
  ],
  [
    { steps: node('${{ vars.NODE_VERSION }}') },
    'ci-tool-version Node vars.NODE_VERSION',
  ],
  [{ steps: pnpm('12') }, 'ci-tool-version pnpm 12'],
  [
    { steps: '- run: corepack prepare pnpm@12.29.0 --activate' },
    'ci-tool-version pnpm 12.29.0',
  ],
  [
    { steps: '- env: { PNPM: 12.1.0 }\n  run: npm i -g pnpm@$PNPM' },
    'ci-tool-version pnpm 12.1.0',
  ],
])

accepts('a Node or pnpm version read from the repository', [
  {
    steps: `- uses: actions/setup-node@${SHA}\n  with: { node-version-file: .nvmrc, cache: pnpm }`,
  },
  { steps: `- uses: pnpm/action-setup@${SHA}` },
  { steps: node('${{ steps.versions.outputs.node }}') },
  {
    steps: node("${{ steps.v.outputs.node || steps['v'].outputs['old'] }}"),
  },
  {
    steps:
      '- run: |\n    # corepack prepare pnpm@12.29.0\n    corepack enable\n    pnpm add @pnpm/logger@5 https://x.example/pnpm@9.tgz',
  },
  { steps: '- run: npm i -g "pnpm@$(node -p version)"' },
  // Another tool's version is outside this rule.
  { steps: `- uses: actions/setup-java@${SHA}\n  with: { java-version: 21 }` },
])

// ---- ci-permissions ----

const top = (permissions) =>
  GOOD.top.replace('permissions:\n  contents: read', permissions)

refuses('a token that is not read-only', [
  [{ top: top('') }, 'ci-permissions permissions'],
  [{ top: top('permissions:') }, 'ci-permissions permissions'],
  [
    { top: top('permissions: write-all') },
    'ci-permissions permissions write-all',
  ],
  [
    { top: top('permissions: { contents: read, packages: write }') },
    'ci-permissions permissions packages',
  ],
])

accepts('a read-only token, and a job that asks for more', [
  { top: top('permissions: {}') },
  { top: top('permissions: read-all') },
  { job: `permissions: { contents: write }\n${GOOD.job}` },
  { top: top(''), job: `permissions: { contents: read }\n${GOOD.job}` },
  // Its caller's token is its limit.
  { on: 'workflow_call:', top: '' },
])

test('every workflow limits its token, a deploy included', () => {
  assert.deepEqual(inCi({ on: 'push:', top: '' }), [
    'ci-permissions permissions',
  ])
})

// ---- ci-pull-request-target ----

refuses('pull_request_target', [
  [
    { on: 'pull_request_target:' },
    'ci-pull-request-target pull_request_target',
  ],
])

test('a trigger is found in each way to write it', () => {
  for (const on of ['pull_request_target', '[push, pull_request_target]'])
    assert.deepEqual(
      found({ [CI]: workflow().replace(/on:\n.*\n/, `on: ${on}\n`) }),
      ['ci-pull-request-target pull_request_target'],
    )
})

// ---- ci-secret ----

const reads = (expression) => `- run: x\n  env:\n    KEY: ${expression}`

refuses('a secret in a pull request’s workflow', [
  [{ steps: reads('${{ secrets.API_KEY }}') }, 'ci-secret secrets.API_KEY'],
  [{ steps: reads("${{ secrets['Api_Key'] }}") }, 'ci-secret secrets.API_KEY'],
  [{ steps: reads('${{ toJSON(secrets) }}') }, 'ci-secret secrets.*'],
  [
    { steps: `- run: 'curl -H "\${{ secrets.A }}" \${{ secrets.B }}'` },
    'ci-secret secrets.A',
    'ci-secret secrets.B',
  ],
  // A condition does not protect it: a branch can edit the condition.
  [
    {
      steps: `- if: github.event_name != 'pull_request'\n  run: x \${{ secrets.A }}`,
    },
    'ci-secret secrets.A',
  ],
  [{ steps: "- if: secrets.A != ''\n  run: x" }, 'ci-secret secrets.A'],
  [
    { on: 'merge_group:', steps: reads('${{ secrets.A }}') },
    'ci-secret secrets.A',
  ],
])

accepts('the built-in token, and a secret no pull request can reach', [
  { steps: reads('${{ secrets.GITHUB_TOKEN }}') },
  { steps: reads('${{ secrets.GITEA_TOKEN || github.token }}') },
  { steps: reads("${{ 'secrets.A' }}") },
  { steps: reads('${{ steps.secrets.outputs.found }}') },
  { steps: '- run: echo secrets.A # ${{ vars.A }}' },
  {
    on: 'push:\n  branches: [prod]',
    steps: reads('${{ secrets.API_KEY }}'),
  },
])

test('a called workflow that inherits the secrets is refused', () => {
  const text = workflow().replace(
    / {4}runs-on[^]*/,
    `    uses: a/b/.github/workflows/x.yml@${SHA}\n    secrets: inherit\n`,
  )
  assert.deepEqual(found({ [CI]: text }), [
    'ci-secret secrets.*',
    'ci-secret-outside-step build.secrets',
  ])
})

// ---- ci-path-filter ----

refuses('a path filter on a pull request', [
  [
    { on: 'pull_request:\n  paths: [infra/**]' },
    'ci-path-filter pull_request.paths',
  ],
  [
    { on: "pull_request:\n  paths-ignore: ['**.md']" },
    'ci-path-filter pull_request.paths-ignore',
  ],
])

accepts('a path filter on a push, and a branch filter', [
  { on: "push:\n  branches: [prod]\n  paths-ignore: ['**.md']" },
  {
    on: 'pull_request:\n  branches: [main]\npush:\n  branches: [main]\n  paths: [pnpm-lock.yaml]',
  },
])

// ---- ci-concurrency ----

const cancel = (text) =>
  GOOD.top.replace(/concurrency:[^]*/, text ? `concurrency:${text}` : '')
const REFUSED = 'ci-concurrency concurrency'

refuses('a pull request whose old run goes on', [
  [{ top: cancel('') }, REFUSED],
  [{ top: cancel(' ci-${{ github.ref }}') }, REFUSED],
  [
    {
      top: cancel(' { group: "${{ github.ref }}", cancel-in-progress: false }'),
    },
    REFUSED,
  ],
  [{ top: cancel(' { group: ci, cancel-in-progress: true }') }, REFUSED],
  [
    {
      top: cancel(' { group: "${{ github.sha }}", cancel-in-progress: true }'),
    },
    REFUSED,
  ],
])

accepts('a pull request whose old run is cancelled', [
  {
    top: cancel(
      "\n  group: ci-${{ github.ref }}\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    ),
  },
  {
    top: cancel(
      '\n  group: "${{ github[\'head_ref\'] }}"\n  cancel-in-progress: true',
    ),
  },
  {
    top: cancel(''),
    job: `concurrency:\n  group: \${{ gitea.ref }}\n  cancel-in-progress: true\n${GOOD.job}`,
  },
  // No commit starts these.
  { on: 'push:', top: cancel('') },
  { on: 'pull_request:\n  types: [closed]', top: cancel('') },
])

// ---- ci-tool-range ----

refuses('a Node or pnpm version that can change by itself', [
  [{ steps: node("'>=20'") }, 'ci-tool-range Node >=20'],
  [{ steps: node("'*'") }, 'ci-tool-range Node *'],
  [
    {
      job: matrix("node: ['^22']", 'ubuntu-24.04'),
      steps: node('${{ matrix.node }}'),
    },
    'ci-tool-range Node ^22',
  ],
  [{ steps: pnpm("'>=10'") }, 'ci-tool-range pnpm >=10'],
  [{ steps: '- run: npm install -g pnpm' }, 'ci-tool-range pnpm latest'],
  [{ steps: "- run: npm i -g 'pnpm@>=10'" }, 'ci-tool-range pnpm >=10'],
  [
    { steps: '- run: curl -fsSL https://get.pnpm.io/install.sh | sh -' },
    'ci-tool-range pnpm latest',
  ],
])

accepts('an install that names pnpm for another reason', [
  { steps: '- run: npm i -g "pnpm@$(node -p version)"' },
  { steps: '- run: pnpm install --frozen-lockfile' },
  { steps: '- run: |\n    # npm i -g pnpm\n    corepack enable pnpm' },
])

// ---- ci-image-version ----

const service = (image) => `${GOOD.job}\nservices:\n  db:\n    image: ${image}`

refuses('an image that can change by itself', [
  [{ job: service('postgres:latest') }, 'ci-image-version postgres:latest'],
  [{ job: service('postgres') }, 'ci-image-version postgres'],
  [
    { job: service('localhost:5000/postgres') },
    'ci-image-version localhost:5000/postgres',
  ],
  [{ job: `${GOOD.job}\ncontainer: node` }, 'ci-image-version node'],
  [
    { job: `${GOOD.job}\ncontainer: { image: "node:latest" }` },
    'ci-image-version node:latest',
  ],
  [
    { steps: '- run: docker run --rm alpine:latest true' },
    'ci-image-version alpine:latest',
  ],
])

accepts('an image with a version', [
  { job: service('postgres:18') },
  { job: service(`postgres@sha256:${'a'.repeat(64)}`) },
  { job: service('${{ vars.IMAGE }}') },
  { job: `${GOOD.job}\ncontainer: node:22-slim` },
  // The workflow builds this one itself.
  { steps: '- run: docker build -t app:latest .' },
  { steps: '- run: docker run -p 5432:5432 -v a:/b postgres:18' },
])

// ---- ci-job-permissions ----

refuses('a job that asks for every permission', [
  [{ job: `permissions: write-all\n${GOOD.job}` }, 'ci-job-permissions build'],
  [
    { top: top(''), job: `permissions: write-all\n${GOOD.job}` },
    'ci-job-permissions build',
  ],
])

// ---- ci-secret-detour ----

const after = (names) =>
  `workflow_run:\n  workflows: [${names}]\n  types: [completed]`
const named = (name, on) => ({
  '.github/workflows/first.yml': `name: ${name}\n${workflow({ on })}`,
})

refuses('a secret that a pull request reaches by a detour', [
  [
    {
      on: after('CI'),
      steps: reads('${{ secrets.A }}'),
      files: named('CI', 'pull_request:'),
    },
    'ci-secret-detour secrets.A',
  ],
  // Nothing here has that name.
  [
    { on: after('Elsewhere'), steps: reads('${{ secrets.A }}') },
    'ci-secret-detour secrets.A',
  ],
  [
    { on: 'pull_request_review:', steps: reads('${{ secrets.A }}') },
    'ci-secret-detour secrets.A',
  ],
])

accepts('a secret after a workflow that no pull request starts', [
  {
    on: after('Release'),
    steps: reads('${{ secrets.A }}'),
    files: named('Release', 'push:'),
  },
  { on: after('Elsewhere') },
])

// ---- ci-timeout ----

refuses('a job with no time limit', [
  [{ limit: '' }, 'ci-timeout build'],
  [{ limit: 'timeout-minutes: 360' }, 'ci-timeout build'],
  [{ on: 'push:', limit: '' }, 'ci-timeout build'],
])

accepts('a time limit', [
  { limit: 'timeout-minutes: 180' },
  { limit: 'timeout-minutes: ${{ matrix.minutes }}' },
])

// ---- ci-gate-step and ci-secret-scan ----

const SCRIPTS = {
  check: 'prettier --check .',
  lint: 'eslint',
  typecheck: 'tsc --noEmit',
  test: 'vitest run',
  'test:coverage': 'vitest run --coverage',
  'test:e2e': 'playwright test',
  'standards:check': 'node scripts/standards-sync.mjs --check',
  verify:
    'pnpm check && pnpm lint && pnpm typecheck && pnpm test && pnpm standards:check',
}
const AUDIT = '- run: node standards/ci-workflows/zizmor.mjs'
const SCAN = `${'- run: gitleaks git --redact'}\n${AUDIT}`
const steps = (...lines) => [SCAN, ...lines].join('\n')
const GATE = Object.fromEntries(
  ['check', 'lint', 'typecheck', 'test', 'standards:check'].map((name) => [
    name,
    `- run: pnpm ${name}`,
  ]),
)
/** The gate's steps, with those given in place of their own. */
const gateSteps = (parts = {}) =>
  steps(...Object.values({ ...GATE, ...parts }).filter(Boolean))

/** The findings of an app whose only workflow is this one. Stopped checks have their own test. */
const gated = ({ files, scripts = SCRIPTS, ...parts }) =>
  foundIn({
    [CI]: workflow({ steps: gateSteps(), ...parts }),
    'package.json': { scripts },
    ...files,
  }).filter((name) => !name.startsWith('ci-stopped-check '))

test('a gate that runs passes, in each way to write it', () => {
  for (const parts of [
    {},
    { steps: steps('- run: pnpm verify') },
    { steps: gateSteps({ test: '- run: pnpm test:coverage' }) },
    { steps: gateSteps({ lint: '- run: pnpm exec eslint .' }) },
    { steps: gateSteps({ lint: '- run: pnpm -C app --silent run lint' }) },
    { steps: gateSteps({ lint: '- run: node --run lint' }) },
    {
      steps: gateSteps({
        lint: '- run: |\n    set -o pipefail\n    pnpm lint | tee log',
      }),
    },
    { steps: gateSteps({ lint: '- shell: bash\n  run: pnpm lint | tee log' }) },
    // Runs after a failure too, which is how the push lane shows every failure at once.
    {
      steps: gateSteps({
        lint: "- if: ${{ !cancelled() && steps.a.outcome == 'success' }}\n  run: pnpm lint",
      }),
    },
    {
      steps: gateSteps({
        lint: '- run: bash -c "pnpm lint > log 2>&1; echo \\$? > status" &',
      }),
    },
    // One good run is enough.
    {
      steps: `${gateSteps()}\n- run: pnpm lint\n  continue-on-error: true`,
    },
    { scripts: {}, steps: SCAN },
    { files: { 'package.json': {} }, steps: SCAN },
    {
      steps: steps('- run: ci/gate.sh'),
      files: { 'ci/gate.sh': '#!/bin/sh\npnpm verify\n' },
    },
    {
      steps: steps('- uses: ./.github/actions/gate'),
      files: {
        '.github/actions/gate/action.yml': `runs:\n  using: composite\n  steps:\n    - run: pnpm verify\n      shell: bash\n`,
      },
    },
  ])
    assert.deepEqual(gated(parts), [], JSON.stringify(parts))
})

test('a workflow that the pull request’s own calls holds the gate', () => {
  assert.deepEqual(
    foundIn({
      [CI]: workflow().replace(
        / {4}runs-on[^]*/,
        '    uses: ./.github/workflows/gate.yml\n',
      ),
      '.github/workflows/gate.yml': workflow({
        on: 'workflow_call:',
        steps: gateSteps(),
      }),
      'package.json': { scripts: SCRIPTS },
    }),
    [],
  )
})

test('a gate step that is gone, or cannot fail the run, is refused', () => {
  const missing = 'ci-gate-step lint'
  const idle = 'ci-gate-step lint cannot fail'
  for (const [lint, expected] of [
    ['', missing],
    ['- run: echo "pnpm lint"', missing],
    ['- run: |\n    # pnpm lint\n    true', missing],
    ['- run: pnpm test:e2e', missing],
    ['- run: pnpm lint\n  continue-on-error: true', idle],
    ['- run: pnpm lint\n  continue-on-error: ${{ matrix.free }}', idle],
    ['- run: pnpm lint\n  if: false', idle],
    ['- run: pnpm lint\n  if: ${{ false }}', idle],
    ['- run: pnpm lint\n  if: success() && false', idle],
    ["- run: pnpm lint\n  if: github.event_name == 'push'", idle],
    ["- run: pnpm lint\n  if: github.event_name != 'pull_request'", idle],
    ['- run: pnpm lint || true', idle],
    ['- run: pnpm lint || echo failed', idle],
    ['- run: pnpm lint; true', idle],
    ['- run: pnpm lint | tee log', idle],
    ['- run: bash ci/lint.sh || exit 0', idle],
  ])
    assert.deepEqual(
      gated({
        steps: gateSteps({ lint }),
        files: { 'ci/lint.sh': 'pnpm lint\n' },
      }),
      [expected],
      lint,
    )
  const whole = (name) => [
    ...Object.keys(GATE).map((gate) => `ci-gate-step ${gate} ${name}`),
    `ci-secret-scan secret scan ${name}`,
    `ci-workflow-audit workflow audit ${name}`,
  ]
  for (const job of ['if: false', 'continue-on-error: true'])
    assert.deepEqual(
      gated({ job: `${job}\n${GOOD.job}` }),
      whole('cannot fail'),
      job,
    )
})

test('a gate that no commit of a pull request starts is refused', () => {
  const NONE = 'ci-gate-step pull_request'
  assert.deepEqual(gated({ on: 'push:' }), [NONE])
  assert.deepEqual(gated({ on: 'pull_request:\n  types: [closed]' }), [NONE])
  assert.deepEqual(gated({ on: 'pull_request:\n  paths: [src/**]' }), [
    'ci-path-filter pull_request.paths',
    NONE,
  ])
})

test('a pull request with no secret scan is refused', () => {
  const scan = (step) =>
    foundIn({
      [CI]: workflow({ steps: `${step}\n${AUDIT}` }),
      'ci/scan.sh': 'gitleaks dir .',
    })
  const NONE = 'ci-secret-scan secret scan'
  for (const [step, ...expected] of [
    ['- run: \'"$RUNNER_TEMP/gitleaks" git --no-banner --redact\''],
    ['- run: |\n    gitleaks \\\n      --redact git'],
    ["- run: ./ci/scan.sh\n  if: github.event_name == 'pull_request'"],
    [`- uses: gitleaks/gitleaks-action@${SHA}`],
    ['- run: trufflehog git file://. --fail'],
    ['- run: echo ok', NONE],
    ['- run: gitleaks version', NONE],
    ['- run: gitleaks git --exit-code 0', `${NONE} cannot fail`],
    ['- run: gitleaks git || true', `${NONE} cannot fail`],
    [
      "- run: ci/scan.sh\n  if: github.event_name == 'push'",
      `${NONE} cannot fail`,
    ],
  ])
    assert.deepEqual(scan(step), expected, step)
})

test('a pull request with no audit of the workflows is refused', () => {
  const audit = (step) =>
    foundIn({ [CI]: workflow({ steps: `- run: gitleaks git\n${step}` }) })
  const NONE = 'ci-workflow-audit workflow audit'
  assert.deepEqual(audit(AUDIT), [])
  assert.deepEqual(audit('- run: zizmor .github'), [NONE])
  assert.deepEqual(audit(`${AUDIT} || true`), [`${NONE} cannot fail`])
  assert.deepEqual(audit(`${AUDIT}\n  continue-on-error: true`), [
    `${NONE} cannot fail`,
  ])
})

/** What stays of one finding of zizmor in the job `a`, in its form of 1.33.1. */
function audited({ text, ident, expression, index = 0, ...rest }) {
  const root = repo({ [CI]: text, ...rest.files })
  const route = [{ Key: 'jobs' }, { Key: 'a' }, { Key: 'steps' }]
  return judge({
    report: [
      {
        ident,
        desc: 'a fault',
        locations: [
          { symbolic: { kind: 'Hidden' } },
          {
            symbolic: {
              kind: 'Primary',
              key: { Local: { verbatim_path: join(root, CI) } },
              annotation: 'here',
              route: { route: [...route, { Index: index }] },
              feature_kind: expression
                ? { Subfeature: { after: 0, fragment: { Raw: expression } } }
                : 'Normal',
            },
            concrete: { location: { start_point: { row: 7, column: 0 } } },
          },
        ],
      },
    ],
    workflows: [readWorkflow({ root, file: CI })],
    root,
    app: root,
    isGitea: rest.isGitea ?? false,
    accepted: [],
  }).found.map(({ file, line, audit }) => `${file}:${line} ${audit}`)
}

const jobA = (steps, more = '') =>
  `on: push\njobs:\n  a:\n${indent(more, 4)}\n    steps:\n${indent(steps, 6)}\n`

test('zizmor’s findings stay, but for those that the workflow shows to be right', () => {
  const injection = (expression, matrix) =>
    audited({
      ident: 'template-injection',
      expression,
      text: jobA('- run: x', `strategy: { matrix: ${matrix} }`),
    })
  const FOUND = [`${CI}:8 template-injection`]
  assert.deepEqual(injection('github.head_ref', '{ shard: [1] }'), FOUND)
  assert.deepEqual(
    injection(
      'matrix.shard',
      '{ shard: "${{ fromJSON(needs.b.outputs.x) }}" }',
    ),
    FOUND,
  )
  assert.deepEqual(injection('matrix.other', '{ shard: [1, 2] }'), FOUND)
  assert.deepEqual(injection('matrix.shard', '{ shard: [1, 2] }'), [])
  assert.deepEqual(
    injection('matrix.on.image', '{ include: [{ on: { image: a } }] }'),
    [],
  )
  assert.deepEqual(injection('strategy.job-total', '{ shard: [1, 2] }'), [])

  // The checkout may leave its login only for a job that uses it.
  const login = (step, files) =>
    audited({
      ident: 'artipacked',
      text: jobA(`- uses: actions/checkout@${SHA}\n${step}`),
      files,
    })
  assert.deepEqual(login('- run: pnpm test'), [`${CI}:8 artipacked`])
  assert.deepEqual(login('- run: git log'), [`${CI}:8 artipacked`])
  assert.deepEqual(login('- run: git push origin "$tag"'), [])
  assert.deepEqual(
    login('- run: ci/tag.sh', { 'ci/tag.sh': 'git -C . fetch origin\n' }),
    [],
  )

  // Gitea has no environments that could hold a secret.
  const secret = { ident: 'secrets-outside-env', text: jobA('- run: x') }
  assert.deepEqual(audited(secret), [`${CI}:8 secrets-outside-env`])
  assert.deepEqual(audited({ ...secret, isGitea: true }), [])
})

test('an accepted finding of zizmor covers one place, and names why', () => {
  const root = repo({
    [CI]: jobA(
      '- name: Build\n  run: echo ${{ github.head_ref }}\n- run: echo ${{ github.head_ref }}',
    ),
  })
  const found = (index, expression) => ({
    ident: 'template-injection',
    desc: 'a fault',
    locations: [
      {
        symbolic: {
          kind: 'Primary',
          key: { Local: { verbatim_path: join(root, CI) } },
          annotation: 'here',
          route: {
            route: [
              { Key: 'jobs' },
              { Key: 'a' },
              { Key: 'steps' },
              { Index: index },
              { Key: 'run' },
            ],
          },
          feature_kind: {
            Subfeature: { after: 0, fragment: { Raw: expression } },
          },
        },
        concrete: { location: { start_point: { row: 7, column: 0 } } },
      },
    ],
  })
  const audit = (report, ...places) =>
    judge({
      report,
      workflows: [readWorkflow({ root, file: CI })],
      root,
      app: root,
      isGitea: false,
      accepted: places.map((at) => ({ at, reason: 'x' })),
    })
  const [one, other] = [found(0, 'github.head_ref'), found(0, 'github.actor')]
  const AT = `${CI}#template-injection a Build github.head_ref`
  const left = ({ found: rest, stale }) => [
    rest.map(({ at }) => at),
    stale.map(({ at }) => at),
  ]
  assert.deepEqual(left(audit([one])), [[AT], []])
  assert.deepEqual(left(audit([one], AT)), [[], []])
  // Another expression, another step, and the same one a second time.
  assert.deepEqual(left(audit([one, other], AT)), [
    [AT.replace('head_ref', 'actor')],
    [],
  ])
  assert.deepEqual(left(audit([found(1, 'github.head_ref')], AT)), [
    [`${CI}#template-injection a echo \${{ github.head_ref }} github.head_ref`],
    [AT],
  ])
  // `loosening` does not see an entry that is there twice, so the second place has a number.
  assert.deepEqual(left(audit([one, one], AT)), [[`${AT} (2)`], []])
  assert.deepEqual(left(audit([one, one], AT, `${AT} (2)`)), [[], []])
  assert.deepEqual(left(audit([one, one], AT, AT)), [[`${AT} (2)`], [AT]])
  // One left in the list would hide the next of its name.
  assert.deepEqual(left(audit([], AT)), [[], [AT]])
})

test('a stored key is a finding on GitHub, and a note on Gitea', (t) => {
  const deploy = workflow({
    on: 'push:\n  branches: [main]',
    steps: `- run: scripts/deploy.sh\n  env:\n    AWS_SECRET_ACCESS_KEY: "\${{ secrets.AWS_KEY }}"`,
  })
  const log = t.mock.method(console, 'log', () => {})
  const stored = (files) =>
    run({ app: repo(files) })
      .findings.filter(({ rule }) => rule.endsWith('ci-long-lived-credential'))
      .map(({ file }) => file)
  assert.deepEqual(stored({ [CI]: deploy }), [CI])
  assert.equal(log.mock.callCount(), 0)
  const both = { [CI]: deploy, '.gitea/workflows/deploy.yml': deploy }
  assert.deepEqual(stored(both), [CI])
  assert.equal(log.mock.callCount(), 1)
  const [note] = log.mock.calls[0].arguments
  assert.match(
    note,
    /\.gitea\/workflows\/deploy\.yml#build AWS_SECRET_ACCESS_KEY/,
  )
  assert.doesNotMatch(note, /\.github/)
})

test('an accepted finding has a place and a reason, and the owner sees it', () => {
  const app = repo({ [CI]: NIGHTLY })
  const judged = (settings) => () => run({ app, settings }).findings
  const entry = { at: `${CI}#artipacked build`, reason: 'why' }
  assert.deepEqual(judged({ accepted: [entry] })(), [])
  for (const accepted of [
    {},
    [{ at: entry.at }],
    [{ reason: 'why' }],
    [{ ...entry, reason: ' ' }],
    [{ ...entry, at: 'ci.yml' }],
    [{ ...entry, audit: 'artipacked' }],
  ])
    assert.throws(
      judged({ accepted }),
      /each entry of "accepted" has/,
      JSON.stringify(accepted),
    )
  assert.throws(judged({ acepted: [] }), /"acepted" is not a setting/)
  // `loosening` shows the owner a setting that check.json names here, also a new one.
  const manifest = readJson(ROOT, 'checks/ci-workflows/check.json')
  assert.deepEqual(manifest.exceptions, ['accepted'])
  assert.match(manifest.settings[0], /^accepted: /)
})

// ---- ci-smoke-check ----

const deploy = (...last) => ({
  on: "push:\n  branches: [prod]\n  paths-ignore: ['**.md']",
  steps: ['- run: ci/deploy.sh', ...last].join('\n'),
  files: { 'ci/deploy.sh': 'set -eu\naws s3 sync dist "s3://$BUCKET"\n' },
})

refuses('a deploy that no smoke check ends', [
  [deploy(), 'ci-smoke-check build'],
  [deploy('- run: curl -f https://x.example'), 'ci-smoke-check build'],
  [
    deploy('- name: Smoke check\n  run: ci/smoke.sh', '- run: echo done'),
    'ci-smoke-check build',
  ],
  [
    deploy(
      '- name: Smoke check\n  run: ci/smoke.sh\n  continue-on-error: true',
    ),
    'ci-smoke-check build',
  ],
  [
    deploy('- name: Smoke check\n  run: ci/smoke.sh || true'),
    'ci-smoke-check build',
  ],
  [
    deploy('- name: Smoke check\n  if: false\n  run: ci/smoke.sh'),
    'ci-smoke-check build',
  ],
  [
    {
      on: "push: { paths-ignore: ['**.md'] }",
      job: `environment: prod\n${GOOD.job}`,
    },
    'ci-smoke-check build',
  ],
  [
    {
      on: "push: { paths-ignore: ['**.md'] }",
      steps: `- uses: azure/webapps-deploy@${SHA}`,
    },
    'ci-smoke-check build',
  ],
])

accepts('a deploy that a smoke check ends, and a job that deploys nothing', [
  deploy('- name: Smoke check\n  run: ci/smoke.sh'),
  deploy(
    '- name: Smoke check\n  run: |\n    for i in 1 2 3; do\n      code=$(curl -s https://x.example || true)\n    done\n    test "$code" = 200',
  ),
  { on: 'push:', steps: '- run: wrangler deploy --dry-run' },
  { on: 'push:', steps: '- name: Deploy build (dry run)\n  run: pnpm build' },
])

test('a deploy job of an Azure pipeline ends in a smoke check too', () => {
  const pipeline = (last, job = 'deployment') => `pr: none
jobs:
  - \${{ if eq(variables['Build.SourceBranch'], 'refs/heads/prod') }}:
      - ${job}: ship
        environment: prod
        strategy:
          runOnce:
            deploy:
              steps:
                - checkout: self
${indent(last, 16)}
  - \${{ if ne(variables['Build.SourceBranch'], 'refs/heads/prod') }}:
      - job: dry_run
        steps:
          - bash: echo
`
  const inPipeline = (text, file = 'infra/azure-pipelines.yml') =>
    found({ [file]: text })
  const REFUSED_SHIP = ['ci-smoke-check ship']
  const smoke = '- bash: ci/smoke.sh\n  displayName: Smoke check'
  assert.deepEqual(inPipeline(pipeline(smoke)), [])
  assert.deepEqual(
    inPipeline(pipeline(`- \${{ if true }}:\n${indent(smoke, 4)}`)),
    [],
  )
  for (const last of [
    '- bash: echo',
    '- bash: ci/smoke.sh\n  displayName: Test the page',
    `${smoke}\n  continueOnError: true`,
    '- template: steps.yml',
  ])
    assert.deepEqual(inPipeline(pipeline(last)), REFUSED_SHIP, last)
  // An ordinary job does not say whether it deploys.
  assert.deepEqual(inPipeline(pipeline('- bash: echo', 'job')), [])
  // Not a pipeline, and not a file of the app.
  for (const file of ['infra/other.yml', 'node_modules/a/azure-pipelines.yml'])
    assert.deepEqual(inPipeline(pipeline('- bash: echo'), file), [])
  assert.throws(() => inPipeline('jobs: ['), /azure-pipelines\.yml:\d+ is not/)
})

test('a pipeline that git ignores is not read', () => {
  const app = repo({
    [CI]: workflow(),
    '.gitignore': 'out/\n',
    'out/azure-pipelines.yml': 'jobs:\n  - deployment: ship\n',
  })
  rmSync(join(app, '.git'), { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: app })
  assert.ok(
    run({ app }).findings.every(
      ({ rule }) => rule !== 'standards/ci-smoke-check',
    ),
  )
})

// ---- ci-ready-mark, the check ----

const MARK = `- id: mark
  run: node standards/ci-workflows/ready-mark.mjs
  env: { GITHUB_TOKEN: "\${{ github.token }}" }`
const PICK = `- id: pick
  run: scripts/pick.sh
  env: { READY: "\${{ steps.mark.outputs.ready }}" }`
const PAYLOAD =
  "contains(github.event.pull_request.labels.*.name, 'ready-to-merge')"
const BY_FULL =
  "\${{ needs.build.outputs.full == 'true' && 'ci-ok' || 'push-ok' }}"
const RESULT = 'env: { BUILD: "\${{ needs.build.result }}" }'

/** A workflow whose first job reads the mark and whose last job is named by it. */
const marked = ({
  name = BY_FULL,
  last = 'if: always()',
  result = RESULT,
  ...parts
} = {}) => ({
  on: 'pull_request:\n  types: [opened, synchronize, labeled]',
  // Another label gets a group of its own, so it cancels nothing.
  top: GOOD.top.replace(
    'github.ref }}',
    "github.ref }}\${{ github.event.label.name != 'ready-to-merge' && github.run_id || '' }}",
  ),
  job: `permissions: { contents: read, pull-requests: write }
outputs: { full: "\${{ steps.pick.outputs.full }}" }
${GOOD.job}`,
  steps: `${MARK}\n${PICK}`,
  jobs: `ci-ok:
  name: ${JSON.stringify(name)}
  needs: build
  ${last}
  runs-on: ubuntu-24.04
  timeout-minutes: 5
  steps:
    - run: x
      ${result}`,
  owner: 7,
  ...parts,
})

accepts('a ready mark that its step guards', [
  marked(),
  marked({ steps: `${MARK.replace('standards/', 'app/standards/')}\n${PICK}` }),
  // Named by an output alone. With none, no job can be called ci-ok.
  marked({
    name: "\${{ needs.build.outputs.full || 'no-lane' }}",
    last: "if: needs.build.outputs.full != ''",
    result: '',
  }),
  marked({ result: 'env: { ALL: "\${{ toJSON(needs) }}" }' }),
  // The group only decides which run is cancelled.
  marked({
    top: cancel(
      `\n  group: "ci-\${{ github.ref }}-\${{ github.event.label.name }}-\${{ ${PAYLOAD} }}"\n  cancel-in-progress: true`,
    ),
  }),
  // No label starts this one.
  { on: 'pull_request:' },
])

const UNMARKED = 'ci-ready-mark ready mark name'
refuses('a ready mark that nothing guards, or not all the way', [
  [marked({ steps: '- run: x' }), 'ci-ready-mark ready mark'],
  [
    marked({ steps: `${MARK}\n  continue-on-error: true\n${PICK}` }),
    'ci-ready-mark ready mark',
  ],
  [
    marked({ steps: `${MARK}\n  if: false\n${PICK}` }),
    'ci-ready-mark ready mark',
  ],
  [
    marked({ steps: `${MARK.replace('.mjs', '.mjs || true')}\n${PICK}` }),
    'ci-ready-mark ready mark',
  ],
  [
    marked({ job: marked().job.replace(/^permissions.*\n/, '') }),
    'ci-ready-mark ready mark permission',
  ],
  [
    marked({ on: 'pull_request:\n  types: [labeled]' }),
    'ci-ready-mark ready mark synchronize',
  ],
  [marked({ owner: undefined }), 'ci-ready-mark ready mark owner'],
  // The label can be on without a mark for this run, whatever the event.
  ...[PAYLOAD, `github.event.action != 'synchronize' && ${PAYLOAD}`].map(
    (code) => [
      marked({
        steps: `${MARK}\n${PICK}\n- run: x\n  env: { ON: "\${{ ${code} }}" }`,
      }),
      'ci-ready-mark ready mark labels',
    ],
  ),
  [
    marked({ steps: `${MARK}\n${PICK}\n- run: x\n  if: ${PAYLOAD}` }),
    'ci-ready-mark ready mark labels',
  ],
])

refuses('a run that is not ready and can still pass as ci-ok', [
  // The same name for every run, whether the job runs or is skipped.
  [marked({ name: 'ci-ok' }), UNMARKED],
  [
    marked({ name: 'ci-ok', last: "if: needs.build.outputs.full == 'true'" }),
    UNMARKED,
  ],
  // A name that does not follow from the mark, and no such name at all.
  [marked({ name: "\${{ github.actor && 'ci-ok' || 'push-ok' }}" }), UNMARKED],
  [
    marked({
      steps: `${MARK}\n${PICK.replace('steps.mark.outputs.ready', 'github.actor')}`,
    }),
    UNMARKED,
  ],
  [marked({ name: 'Gate' }), UNMARKED],
  // The first job refused the mark, its outputs are empty, and the name reads ci-ok.
  [marked({ result: '' }), UNMARKED],
  [marked({ last: '' }), UNMARKED],
  // It reads how another job ended, and that one is skipped.
  [marked({ result: 'env: { E2E: "\${{ needs.e2e.result }}" }' }), UNMARKED],
])

// ---- ci-ready-mark, the step ----

/** Runs the step against a host of its own, as a workflow would. */
async function mark({ event, status = 200, api = '', owner, token = 't0ken' }) {
  const calls = []
  const server = createServer((request, response) => {
    calls.push(
      `${request.method} ${request.url} ${request.headers.authorization}`,
    )
    response.writeHead(status).end('{}')
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const app = tempDir('mark')
  const step = 'standards/ci-workflows/ready-mark.mjs'
  write(app, {
    [step]: readFileSync(
      join(ROOT, 'checks/ci-workflows/ready-mark.mjs'),
      'utf8',
    ),
    '.standards.json': { owner, checks: {} },
    'event.json': event,
    output: '',
  })
  const child = spawn(process.execPath, [join(app, step)], {
    env: {
      PATH: process.env.PATH,
      GITHUB_EVENT_PATH: join(app, 'event.json'),
      GITHUB_OUTPUT: join(app, 'output'),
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
    calls,
    ready: readFileSync(join(app, 'output'), 'utf8').trim(),
  }
}

const READY = { id: 31, name: 'ready-to-merge' }
const BUG = { id: 32, name: 'bug' }
const AUTHOR = { id: 1 }
const REVIEWER = { id: 2 }
const pull = (event, { labels = [READY, BUG] } = {}) => ({
  sender: REVIEWER,
  pull_request: { number: 5, user: AUTHOR, labels },
  ...event,
})
const REMOVED = 'DELETE /repos/o/r/issues/5/labels/ready-to-merge token t0ken'

const GIVES = [
  { action: 'labeled', label: READY },
  { action: 'label_updated', changes: { added_labels: [READY] } },
  // Gitea tells of two labels set at once in one event.
  { action: 'label_updated', changes: { added_labels: [BUG, READY] } },
]
const COMMITS = ['synchronize', 'synchronized', 'reopened']
const OTHERS = [
  // The author sets two labels at once: this is the run of the second.
  { action: 'labeled', label: BUG },
  { action: 'label_updated', changes: { added_labels: [BUG] } },
  { action: 'label_updated', changes: { removed_labels: [BUG] } },
  { action: 'label_updated' },
  { action: 'unlabeled', label: BUG },
  { action: 'label_cleared' },
  { action: 'opened' },
  { action: 'ready_for_review' },
  { action: 'converted_to_draft' },
  { action: 'edited' },
  { action: 'assigned' },
  { action: 'review_requested' },
  { action: 'auto_merge_enabled' },
  { action: 'something_new' },
  {},
]

for (const event of GIVES)
  test(`the mark counts from a reviewer and not from the author: ${JSON.stringify(event)}`, async () => {
    const good = await mark({ event: pull(event) })
    assert.deepEqual([good.code, good.calls, good.ready], [0, [], 'ready=true'])
    const bad = await mark({ event: pull({ ...event, sender: AUTHOR }) })
    assert.deepEqual(
      [bad.code, bad.calls, bad.ready],
      [1, [REMOVED], 'ready=false'],
    )
    assert.match(bad.out, /::error::The author .* Whoever reviews it marks it/)
  })

for (const event of OTHERS)
  test(`a run that the mark did not start is not ready: ${JSON.stringify(event)}`, async () => {
    // The owner too: trust does not make another event a mark.
    for (const [sender, owner] of [
      [AUTHOR, undefined],
      [REVIEWER, undefined],
      [AUTHOR, 1],
    ]) {
      const { code, out, calls, ready } = await mark({
        event: pull({ ...event, sender }),
        owner,
      })
      assert.deepEqual([code, calls, ready], [0, [], 'ready=false'])
      assert.match(out, /started by something else.*off and sets it again/)
    }
  })

for (const action of COMMITS)
  test(`a new commit takes the mark off, whoever sends it: ${action}`, async () => {
    for (const sender of [AUTHOR, REVIEWER]) {
      const { code, calls, ready } = await mark({
        event: pull({ action, sender }),
        owner: 1,
      })
      assert.deepEqual([code, calls, ready], [0, [REMOVED], 'ready=false'])
    }
  })

test('the owner’s own pull request rests on trust, and says so', async () => {
  const event = pull({ action: 'labeled', label: READY, sender: AUTHOR })
  const { code, out, calls, ready } = await mark({ event, owner: 1 })
  assert.deepEqual([code, calls, ready], [0, [], 'ready=true'])
  assert.match(out, /rests on trust/)
  // Another account that marks its own is refused all the same.
  assert.equal((await mark({ event, owner: 9 })).code, 1)
})

test('Gitea is asked by the number of the label, and a label that is gone is fine', async () => {
  const event = pull({ action: 'synchronized' })
  const { calls } = await mark({ event, api: '/api/v1' })
  assert.deepEqual(calls, [
    'DELETE /api/v1/repos/o/r/issues/5/labels/31 token t0ken',
  ])
  const gone = await mark({ event, status: 404 })
  assert.deepEqual([gone.code, gone.ready], [0, 'ready=false'])
})

test('with no mark, or no pull request, nothing is ready', async () => {
  for (const event of [
    pull({ action: 'synchronize' }, { labels: [] }),
    pull({ action: 'label_cleared' }, { labels: [BUG] }),
    { schedule: '0 7 * * *' },
  ]) {
    const { code, calls, ready } = await mark({ event })
    assert.deepEqual([code, calls, ready], [0, [], 'ready=false'])
  }
})

test('a step that cannot do its work fails', async () => {
  const event = pull({ action: 'synchronize' })
  for (const [parts, expected] of [
    [
      { event, status: 403 },
      /refused to take .* \(403\).*pull-requests: write/,
    ],
    [{ event, token: '' }, /has no token/],
    [{ event: pull({ ...GIVES[0], sender: null }) }, /does not say who/],
  ]) {
    const { code, out, ready } = await mark(parts)
    assert.deepEqual([code, ready], [1, 'ready=false'])
    assert.match(out, expected)
  }
})

// ---- the approval job ----

test('the approval job is left out only while it equals the shipped file', () => {
  const file = '.github/workflows/standards-approval.yml'
  const shipped = 'app/standards/loosening/standards-approval.yml'
  const text = workflow({ on: 'pull_request_target:' })
  const judge = (files) =>
    run({
      app: join(repo({ [CI]: NIGHTLY, 'app/x': '', ...files }), 'app'),
    }).findings.map(({ rule }) => rule)
  assert.deepEqual(judge({ [file]: text, [shipped]: text }), [])
  const TARGET = ['standards/ci-pull-request-target']
  assert.deepEqual(judge({ [file]: `${text}\n`, [shipped]: text }), TARGET)
  assert.deepEqual(judge({ [file]: text }), TARGET)
  // Its contents under another name are any other workflow.
  assert.deepEqual(
    judge({ '.github/workflows/other.yml': text, [shipped]: text }),
    TARGET,
  )
})

// ---- where it looks, and when it refuses to judge ----

test('what a test run or a build leaves behind is not read', () => {
  const bad = 'on: push\njobs: {}\n'
  assert.deepEqual(
    found({
      [CI]: workflow(),
      ...leftovers({ 'a.yml': bad, '.github/workflows/a.yml': bad }),
    }),
    [],
  )
})

test('both folders are read, from an app in a subfolder', () => {
  const root = repo({
    '.github/workflows/a.yml': workflow({
      on: ON_NIGHTLY,
      job: 'runs-on: ubuntu-latest',
    }),
    '.gitea/workflows/b.yaml': workflow({ job: 'runs-on: ubuntu-latest' }),
    // Neither service reads these.
    '.github/workflows/old/c.yml': 'nonsense',
    '.github/workflows/notes.txt': 'nonsense',
    'app/package.json': {},
  })
  assert.deepEqual(
    run({ app: join(root, 'app') }).findings.map(({ at }) => at),
    [
      '.github/workflows/a.yml#ubuntu-latest',
      '.gitea/workflows/b.yaml#ubuntu-latest',
    ],
  )
})

test('a message names the file, the line, the rule and the fix', () => {
  const app = repo({ [CI]: workflow({ steps: '- uses: a/b@v1' }) })
  const { findings, explain } = run({ app })
  const [message] = explain(findings)
  assert.match(
    message,
    /^\.github\/workflows\/ci\.yml:13 standards\/ci-action-/,
  )
  assert.match(message, /Use the full commit SHA/)
})

test('an app it cannot judge makes it throw', () => {
  const throws = (files, expected) =>
    assert.throws(() => run({ app: repo(files) }), expected)
  throws({}, /no workflow file .* switch this check off/)
  throws({ '.github/workflows/readme.txt': '' }, /no workflow file/)
  throws({ [CI]: '' }, /ci\.yml is empty/)
  throws({ [CI]: 'on: push\n' }, /ci\.yml is not a workflow/)
  throws({ [CI]: 'jobs: {}\n' }, /ci\.yml is not a workflow/)
  throws({ [CI]: 'on: push\njobs:\n  a: b\n' }, /job a is not a mapping/)
  const app = tempDir('no-git')
  assert.throws(() => run({ app }), /not in a git repository/)
})

test('a file that is not YAML throws without a word of its text', () => {
  const app = repo({ [CI]: 'on: push\nenv: { KEY: "hunter2\njobs: [\n' })
  assert.throws(
    () => run({ app }),
    ({ message }) =>
      /ci\.yml:\d+ is not valid/.test(message) && !/hunter2/.test(message),
  )
})

test('a file it cannot read throws', () => {
  // A link to nothing fails for root too, whom a file mode does not stop.
  const app = repo({ [CI]: workflow() })
  symlinkSync('/nonexistent', join(app, '.github/workflows/gone.yml'))
  assert.throws(() => run({ app }), /gone\.yml cannot be read \(ENOENT\)/)
  if (process.getuid?.() === 0) return
  rmSync(join(app, '.github/workflows/gone.yml'))
  chmodSync(join(app, CI), 0)
  assert.throws(() => run({ app }), /ci\.yml cannot be read \(EACCES\)/)
})

test('the runner holds it to a baseline that unrelated edits leave valid', () => {
  const source = makeSource()
  const app = makeApp({
    files: {
      '.standards.json': {
        checks: only({ 'tanstack-lint': {}, 'ci-workflows': {} }),
      },
      [CI]: workflow({ job: 'runs-on: ubuntu-latest' }),
    },
  })
  mkdirSync(join(app, '.git'), { recursive: true })
  const yaml = join(app, 'node_modules/yaml')
  rmSync(yaml, { force: true })
  symlinkSync(join(ROOT, 'node_modules/yaml'), yaml)
  const passes = (args) => {
    const { code, out } = runner(app, args)
    assert.equal(code, 0, out)
  }
  passes(['--source', source])
  passes(['--baseline'])
  assert.deepEqual(
    readJson(app, 'standards-baseline.json').seeded[
      'standards/ci-runner-version'
    ],
    { [`${CI}#ubuntu-latest`]: 1 },
  )
  write(app, {
    [CI]: `# A new comment\nname: CI\n${workflow({
      job: 'name: Build\nruns-on: ubuntu-latest',
    })}`,
  })
  passes(['--check'])
  write(app, {
    [CI]: workflow({
      job: 'runs-on: ubuntu-latest',
      steps: `- uses: a/b@v1\n${GOOD.steps}`,
    }),
  })
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1)
  assert.match(out, /ci\.yml:13 standards\/ci-action-pin: a\/b@v1/)
})

// ---- the patterns ----

const PUSH = "push: { branches: [main], paths-ignore: ['**.md'] }"
const DEPLOY = '- name: Smoke check\n  run: pnpm exec wrangler deploy'

refuses('a deploy that a pull request starts', [
  [
    { steps: `${GOOD.steps}\n${DEPLOY}` },
    'ci-deploy-on-pull-request build Smoke check',
  ],
])

const BOTH = `pull_request:\n${PUSH}`

refuses('a deploy that a pull request starts beside a push', [
  ...[
    '',
    "\n  if: github.event_name != 'schedule'",
    "\n  if: ${{ !cancelled() && vars.DEPLOY == 'on' }}",
    "\n  if: github.ref == 'refs/heads/main' || github.actor == 'boss'",
    "\n  if: startsWith(github.ref, 'refs/')",
    // Whether it runs is worked out, and nothing there asks what started the run.
    '\n  if: steps.pick.outputs.app',
  ].map((condition) => [
    {
      on: BOTH,
      steps: `- id: pick\n  run: ./pick\n${DEPLOY}${condition}`,
    },
    'ci-deploy-on-pull-request build Smoke check',
  ]),
])

accepts('a deploy that no pull request starts, and one that ships nothing', [
  { on: PUSH, steps: DEPLOY },
  { steps: '- run: pnpm exec wrangler deploy --dry-run' },
  { steps: '- run: aws s3 cp playwright-report s3://reports --recursive' },
  {
    on: 'pull_request:\nworkflow_dispatch:',
    steps: `${DEPLOY}\n  if: github.event_name == 'workflow_dispatch'`,
  },
  // Each of these is false in a run of a pull request.
  ...[
    "github.event_name == 'push'",
    "github.event_name != 'pull_request'",
    "github.ref == 'refs/heads/main'",
    "github['ref_name'] == 'main'",
    "startsWith(github.ref, 'refs/tags/')",
    'contains(fromJSON(\'["push", "schedule"]\'), github.event_name)',
    "success() && (github.event_name == 'push' || github.event_name == 'schedule')",
    "${{ always() && !(github.event_name == 'pull_request') }}",
    '!github.event.pull_request',
    'github.event.pull_request == null',
    'inputs.deploy',
    // What it ships is merged.
    'github.event.pull_request.merged == true',
  ].map((condition) => ({
    on: BOTH,
    steps: `${DEPLOY}\n  if: ${JSON.stringify(condition)}`,
  })),
  {
    on: BOTH,
    job: `if: github.ref == 'refs/heads/main'\n${GOOD.job}`,
    steps: DEPLOY,
  },
  // A step or a job before it asks what started the run.
  {
    on: BOTH,
    steps: `- id: pick\n  run: 'echo "go=$([ "$GITHUB_REF" = refs/heads/main ] && echo 1)" >> "$GITHUB_OUTPUT"'\n${DEPLOY}\n  if: steps.pick.outputs.go`,
  },
  {
    on: BOTH,
    job: `if: github.event_name == 'push'\n${GOOD.job}`,
    jobs: `ship:\n  needs: build\n  ${GOOD.job}\n  timeout-minutes: 5\n  steps:\n${indent(DEPLOY, 4)}`,
  },
])

/** A deploy in the job `ship`, which needs `build`. */
const afterBuild = ({ build = '', ship }) => ({
  on: BOTH,
  job: `${build && `if: ${build}\n`}${GOOD.job}`,
  jobs: `ship:\n  needs: build\n  if: ${JSON.stringify(ship)}\n  ${GOOD.job}\n  timeout-minutes: 5\n  steps:\n${indent(DEPLOY, 4)}`,
})
const onlyIf = (condition, before = '') => ({
  on: BOTH,
  steps: `${before}${DEPLOY}\n  if: ${JSON.stringify(condition)}`,
})
/** A deploy in a job with `env`, whose step has the condition. */
const withEnv = (env, condition, more = '') => ({
  ...onlyIf(condition),
  job: `env: ${JSON.stringify(env)}\n${GOOD.job}`,
  steps: `${DEPLOY}\n  if: ${JSON.stringify(condition)}${more}`,
})
const running = (...lines) => ({
  on: BOTH,
  steps: `- name: Smoke check\n  run: |\n${indent(lines.join('\n'), 4)}`,
})
const SHIPS = 'pnpm exec wrangler deploy'
const ON_PUSH = "github.event_name == 'push'"
const IS_MAIN = "${{ github.ref == 'refs/heads/main' }}"
const setsEnv = (line) => `- run: '${line} >> "$GITHUB_ENV"'\n`

// Each deploy that no pull request reaches, beside one that it does reach.
for (const [name, pairs] of Object.entries({
  'the result of a job that it needs': [
    [
      afterBuild({
        build: ON_PUSH,
        ship: "always() && needs.build.result == 'success'",
      }),
      afterBuild({ ship: "always() && needs.build.result == 'success'" }),
    ],
    [
      afterBuild({
        build: ON_PUSH,
        ship: "!cancelled() && needs['build'].result == 'success'",
      }),
      afterBuild({
        build: ON_PUSH,
        ship: "!cancelled() && needs.build.result != 'failure'",
      }),
    ],
    [
      afterBuild({
        build: ON_PUSH,
        ship: "always() && !contains(needs.*.result, 'skipped')",
      }),
      afterBuild({
        build: ON_PUSH,
        ship: "always() && !contains(needs.*.result, 'failure')",
      }),
    ],
    [
      afterBuild({
        build: ON_PUSH,
        ship: 'always() && needs.build.outputs.tag',
      }),
      afterBuild({ ship: 'always() && needs.build.outputs.tag' }),
    ],
    [
      onlyIf(
        "steps.made.outcome == 'success'",
        `- id: made\n  if: ${ON_PUSH}\n  run: ./make\n`,
      ),
      onlyIf("steps.made.outcome == 'success'", '- id: made\n  run: ./make\n'),
    ],
  ],
  'a branch that only the host knows': [
    [
      onlyIf('github.ref_name == github.event.repository.default_branch'),
      onlyIf('github.base_ref == github.event.repository.default_branch'),
    ],
    [
      onlyIf('github.ref_name == vars.TRUNK'),
      onlyIf('github.ref_name != vars.TRUNK'),
    ],
    [
      onlyIf("github.head_ref == '' && vars.ON"),
      onlyIf("github.head_ref != '' && vars.ON"),
    ],
    [
      onlyIf("github.event_name == 'push' && (vars.EVENT || 'push')"),
      onlyIf("github.event_name == (vars.EVENT || 'push')"),
    ],
  ],
  'format()': [
    [
      onlyIf("github.ref == format('refs/heads/{0}', 'main')"),
      onlyIf("github.ref != format('refs/heads/{0}', 'main')"),
    ],
    [
      onlyIf(
        "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
      ),
      onlyIf("startsWith(github.ref, format('{0}/{1}', 'refs', 'pull'))"),
    ],
  ],
  'a variable of the workflow': [
    [
      withEnv({ IS_MAIN }, "env.IS_MAIN == 'true'"),
      withEnv({ IS_MAIN }, "env.IS_MAIN == 'false'"),
    ],
    // The text 'false' is true.
    [
      withEnv({ IS_MAIN }, 'env.IS_MAIN == true'),
      withEnv({ IS_MAIN }, 'env.IS_MAIN'),
    ],
    [
      withEnv(
        { IS_MAIN },
        "env.GO == 'yes-true'",
        '\n  env: { GO: "yes-${{ env.IS_MAIN }}" }',
      ),
      withEnv(
        { IS_MAIN },
        "env.IS_MAIN == 'true'",
        "\n  env: { IS_MAIN: 'true' }",
      ),
    ],
    [
      {
        ...onlyIf("env.IS_MAIN == 'true'"),
        top: `${GOOD.top}\nenv: { IS_MAIN: "${IS_MAIN}" }`,
      },
      {
        ...onlyIf("env.ON == 'true'"),
        top: `${GOOD.top}\nenv: { ON: "\${{ vars.ON }}" }`,
      },
    ],
    [
      onlyIf(
        "env.GO == '1'",
        setsEnv('[ "$GITHUB_REF" = refs/heads/main ] && echo GO=1'),
      ),
      onlyIf("env.GO == '1'", setsEnv('[ -f ship.txt ] && echo GO=1')),
    ],
  ],
  'a test in the lines of the step': [
    [
      running(
        'if [ "$GITHUB_REF" = refs/heads/main ]; then',
        `  ${SHIPS}`,
        'fi',
      ),
      running(
        'if [ "$GITHUB_REF" = refs/heads/main ]; then',
        '  ./more',
        'fi',
        SHIPS,
      ),
    ],
    [
      running('[[ "$GITHUB_EVENT_NAME" == push ]] || exit 0', SHIPS),
      running(SHIPS, '[[ "$GITHUB_EVENT_NAME" == push ]] || exit 0'),
    ],
    [
      running(`[ "\${{ github.ref_name }}" = main ] && ${SHIPS}`),
      running(`[ -d dist ] && ${SHIPS} --branch "$GITHUB_REF_NAME"`),
    ],
    [
      running(
        'case "$GITHUB_REF" in',
        `  refs/heads/main) ${SHIPS} ;;`,
        'esac',
      ),
      running(`${SHIPS} --branch "$GITHUB_REF_NAME"`),
    ],
    [
      running(
        'BRANCH="${GITHUB_REF#refs/heads/}"',
        'if [ "$BRANCH" != main ]; then',
        '  exit 0',
        'fi',
        SHIPS,
      ),
      running(
        'BRANCH="${GITHUB_REF#refs/heads/}"',
        `${SHIPS} --branch "$BRANCH"`,
      ),
    ],
    [
      {
        ...running('[ "$REF" = refs/heads/main ] && ./ship.sh'),
        job: `env: { REF: "\${{ github.ref }}" }\n${GOOD.job}`,
        files: { 'ship.sh': `${SHIPS}\n` },
      },
      {
        ...running(
          './ship.sh',
          '[ "$GITHUB_REF" = refs/heads/main ] && ./more',
        ),
        files: { 'ship.sh': `${SHIPS}\n` },
      },
    ],
    [
      {
        ...running('./ship.sh'),
        files: {
          'ship.sh': `[ "$GITHUB_REF" = refs/heads/main ] || exit 0\n${SHIPS}\n`,
        },
      },
      {
        ...running('./more.sh', SHIPS),
        files: {
          'more.sh': '[ "$GITHUB_REF" = refs/heads/main ] || exit 0\n./more\n',
        },
      },
    ],
  ],
}))
  test(`a deploy that ${name} keeps from a pull request, and one that it does not`, () => {
    const told = pairs.map((pair) => pair.map(inCi))
    // The step has its name in one job or the other.
    const isTold = told.map((pair) =>
      pair.map((all) => all.join().replace(/ (build|ship) /, ' ')),
    )
    assert.deepEqual(
      isTold,
      pairs.map(() => ['', 'ci-deploy-on-pull-request Smoke check']),
    )
  })

refuses('a setup action without a version', [
  [{ steps: `- uses: actions/setup-go@${SHA}` }, 'ci-setup-version build go'],
  [
    { steps: `- uses: actions/setup-python@${SHA}\n  with: { cache: pip }` },
    'ci-setup-version build python',
  ],
])

accepts('a setup action that gets or finds its version', [
  {
    steps: `- uses: actions/setup-go@${SHA}\n  with: { go-version-file: go.mod }`,
  },
  {
    steps: `- uses: actions/setup-python@${SHA}`,
    files: { '.python-version': '3.14\n' },
  },
  {
    steps: `- uses: astral-sh/setup-uv@${SHA}`,
    files: { 'pyproject.toml': '[tool.uv]\nrequired-version = "==0.14.0"\n' },
  },
])

const stepEnv = (env) => `- run: ./ship\n  env: { ${env} }`

refuses('a stored key that stays valid', [
  [
    {
      on: PUSH,
      steps: stepEnv('AWS_SECRET_ACCESS_KEY: "${{ secrets.AWS_KEY }}"'),
    },
    'ci-long-lived-credential build AWS_SECRET_ACCESS_KEY',
  ],
  [
    {
      on: PUSH,
      steps: `- uses: azure/login@${SHA}\n  with: { creds: "\${{ secrets.AZURE }}" }`,
    },
    'ci-long-lived-credential build creds',
  ],
])

accepts('a short-lived key, and one that is made up', [
  { on: PUSH, steps: stepEnv('AWS_SECRET_ACCESS_KEY: local') },
  {
    on: PUSH,
    steps: stepEnv(
      'AWS_SECRET_ACCESS_KEY: "${{ steps.login.outputs.secret-key }}"',
    ),
  },
])

refuses('a secret that more than one step can read', [
  [
    { on: PUSH, job: `env: { TOKEN: "\${{ secrets.TOKEN }}" }\n${GOOD.job}` },
    'ci-secret-outside-step build.env.TOKEN',
  ],
  [
    { on: PUSH, top: `${GOOD.top}\nenv: { T: "\${{ secrets['T'] }}" }` },
    'ci-secret-outside-step env.T',
  ],
])

accepts('a secret in its one step, and the token of the run', [
  { on: PUSH, steps: stepEnv('TOKEN: "${{ secrets.TOKEN }}"') },
  {
    on: PUSH,
    job: `env: { GH_TOKEN: "\${{ secrets.GITHUB_TOKEN }}" }\n${GOOD.job}`,
  },
  // Only under `secrets` does this word hand on every secret.
  { on: PUSH, top: `${GOOD.top}\nenv: { STDIO: inherit }` },
])

const last = (more) =>
  `ci-ok:\n  needs: [build]\n${more}  runs-on: ubuntu-24.04\n  timeout-minutes: 5\n  steps: [{ run: 'true' }]`

refuses('a required check that is skipped with the job before it', [
  [{ jobs: last('') }, 'ci-last-job ci-ok'],
  [{ jobs: last('  if: success()\n') }, 'ci-last-job ci-ok'],
])

accepts('a required check that always runs', [
  { jobs: last('  if: always()\n') },
  { jobs: last('  if: ${{ !cancelled() }}\n') },
  { jobs: last('').replace('  needs: [build]\n', '') },
  // The host sees another name.
  { jobs: last('  name: last\n') },
])

refuses('a step that only reports', [
  [
    { steps: '- run: pnpm audit\n  continue-on-error: true' },
    'ci-report-only build pnpm audit',
  ],
])

test('a step of a local action whose outcome the same action reads', () =>
  assert.deepEqual(
    found({
      [CI]: workflow({ steps: '- uses: ./.github/actions/probe' }),
      '.github/actions/probe/action.yml': `name: probe
runs:
  using: composite
  steps:
    - { id: probe, run: ./probe, shell: bash, continue-on-error: true }
    - { run: ./again, shell: bash, if: "steps.probe.outcome == 'failure'" }
`,
    }),
    [],
  ))

accepts('a step whose outcome is read, and one of the schedule', [
  {
    steps:
      "- id: try\n  run: ./try\n  continue-on-error: true\n- run: ./again\n  if: steps.try.outcome == 'failure'",
  },
  {
    steps:
      "- run: pnpm audit\n  continue-on-error: true\n  if: github.event_name == 'schedule'",
  },
])

refuses('a deploy that every push starts', [
  [{ on: 'push: { branches: [prod] }', steps: DEPLOY }, 'ci-deploy-paths push'],
])

accepts('a deploy that compares the change, and one of a tag', [
  { on: PUSH, steps: DEPLOY },
  { on: "push: { tags: ['v*'] }", steps: DEPLOY },
  {
    on: 'push: { branches: [prod] }',
    steps: `- id: changes\n  run: ./changes\n${DEPLOY}\n  if: steps.changes.outputs.app == 'true'`,
  },
])

test('the repository runs something on a schedule', () => {
  const isFound = (files) =>
    run({ app: repo(files) }).findings.some(
      ({ rule }) => rule === 'standards/ci-schedule',
    )
  assert.equal(isFound({ [CI]: workflow() }), true)
  assert.equal(isFound({ [CI]: NIGHTLY }), false)
  // Another service runs it.
  assert.equal(
    isFound({
      [CI]: workflow(),
      'azure-pipelines.yml': "schedules: [{ cron: '0 3 * * 1' }]\nsteps: []\n",
    }),
    false,
  )
})

refuses('a run that any label starts', [
  [marked({ top: GOOD.top }), 'ci-other-label labeled'],
])

accepts('a label of an issue', [
  { on: 'pull_request:\nissues: { types: [labeled] }' },
])

const CHECKS = '- run: pnpm check\n- run: pnpm lint'

refuses('a check that an earlier one stops', [
  [{ steps: CHECKS }, 'ci-stopped-check build pnpm lint'],
])

accepts('a check that runs in any case, and one alone in its job', [
  { steps: `${CHECKS}\n  if: \${{ !cancelled() }}` },
  { steps: '- run: pnpm lint' },
  { on: PUSH, steps: CHECKS },
])

refuses('coverage on every push to a pull request', [
  [
    { steps: '- run: pnpm vitest run --coverage' },
    'ci-coverage build pnpm vitest run --coverage',
  ],
])

accepts('coverage of the full run', [
  {
    steps:
      "- run: pnpm vitest run --coverage\n  if: needs.first.outputs.full == 'true'",
  },
  {
    on: 'pull_request: { branches: [prod] }',
    steps: '- run: vitest --coverage',
  },
  { on: PUSH, steps: '- run: vitest --coverage' },
  { steps: '- run: |\n    # vitest --coverage\n    vitest' },
])

refuses('drizzle-kit without its package script', [
  [
    { steps: '- run: pnpm exec drizzle-kit migrate' },
    'ci-drizzle-kit build pnpm exec drizzle-kit migrate',
  ],
])

accepts('the package script, and a line that only names drizzle-kit', [
  { steps: '- run: pnpm db:migrate' },
  { steps: '- run: |\n    # drizzle-kit migrate\n    pnpm why drizzle-kit' },
])
