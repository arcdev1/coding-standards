// The CI workflow check: for each rule, workflows it must refuse and near misses it must
// accept, then the ways it refuses to judge.
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/ci-workflows/index.mjs'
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

/** The findings of these files, as "rule thing" with the file left out. */
const found = (files) =>
  run({ app: repo(files) }).findings.map(
    ({ rule, at }) =>
      `${rule.replace('standards/', '')} ${at.slice(at.indexOf('#') + 1)}`,
  )

const GOOD = {
  on: 'pull_request:',
  top: `permissions:
  contents: read
concurrency:
  group: ci-\${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true`,
  job: 'runs-on: ubuntu-24.04',
  steps: `- uses: actions/checkout@${SHA} # v7.0.1`,
}

const indent = (text, by) => text.replace(/^(?=.)/gm, ' '.repeat(by))

/** A workflow that keeps every rule, with the parts given replaced. */
function workflow(parts = {}) {
  const { on, top, job, steps } = { ...GOOD, ...parts }
  return `on:
${indent(on, 2)}
${top}
jobs:
  build:
${indent(job, 4)}
    steps:
${indent(steps, 6)}
`
}

const inCi = (parts) => found({ [CI]: workflow(parts) })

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
  assert.deepEqual(found({ [CI]: text }), ['ci-secret secrets.*'])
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
    '.github/workflows/a.yml': workflow({ job: 'runs-on: ubuntu-latest' }),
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
    /^\.github\/workflows\/ci\.yml:12 standards\/ci-action-/,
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
      job: 'timeout-minutes: 5\nruns-on: ubuntu-latest',
    })}`,
  })
  passes(['--check'])
  write(app, {
    [CI]: workflow({ job: 'runs-on: ubuntu-latest', steps: '- uses: a/b@v1' }),
  })
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1)
  assert.match(out, /ci\.yml:12 standards\/ci-action-pin: a\/b@v1/)
})
