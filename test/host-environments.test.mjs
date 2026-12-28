// Each environment that a deploy signs in with opens for one branch: host.mjs asks GitHub.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askEnvironments } from '../checks/host-rules/environments.mjs'
import { asMap } from '../checks/host-rules/workflows.mjs'

const LIST = '/repos/o/r/environments'
const PROTECTED = { protected_branches: true, custom_branch_policies: false }
const CUSTOM = { protected_branches: false, custom_branch_policies: true }
const branch = (name) => ({ name, type: 'branch' })

const SHIP = {
  environment: 'production',
  steps: [{ run: './ship', env: { KEY: '${{ secrets.KEY }}' } }],
}

/** What is said of one environment, with the parts given replaced. */
async function ask({
  name = 'production',
  policy = null,
  policies = [],
  stored = 403,
  branches = [],
  job = SHIP,
  content = {},
  accepted = [],
  ...answers
} = {}) {
  const served = {
    [LIST]: {
      total_count: 1,
      environments: [{ name, deployment_branch_policy: policy }],
    },
    [`${LIST}/${name}/deployment-branch-policies`]: {
      branch_policies: policies,
    },
    [`${LIST}/${name}/secrets`]:
      stored === 403 ? 403 : { secrets: stored.map((n) => ({ name: n })) },
    '/repos/o/r/branches': branches.map(branch),
    ...answers,
  }
  const { gaps, notes, unseen } = await askEnvironments({
    get: async (path, { without }) => {
      const found = served[path.replace(/\?.*/, '')]
      if (typeof found !== 'number') return found
      assert.ok(without.includes(found))
      return null
    },
    repo: 'o/r',
    workflows: [
      {
        file: 'deploy.yml',
        content: { ...content, jobs: { ship: job } },
        jobs: [{ id: 'ship', job: asMap(job) }],
      },
    ],
    accepted,
  })
  return {
    gaps: gaps.map(({ rule }) => rule),
    says: gaps.map(({ say }) => `Any branch ${say}`).join('\n'),
    notes: notes.map(({ say }) => say).join('\n'),
    unseen: unseen.map(({ rule }) => rule),
  }
}

const GAP = ['environment production']

test('an environment that more than one branch opens is a gap', async () => {
  for (const [parts, words] of [
    [{}, /^Any branch can open the environment production, which job ship of/],
    [
      { policy: PROTECTED, branches: ['main', 'prod'] },
      /^Any branch with a protection can open/,
    ],
    [
      { policy: CUSTOM, policies: [branch('main'), branch('prod')] },
      /^Any branch or tag named like main or prod can open/,
    ],
    [{ policy: CUSTOM, policies: [branch('release/*')] }, /named like release/],
    // Whoever may push can put a tag on any commit.
    [
      { policy: CUSTOM, policies: [{ name: 'v1', type: 'tag' }] },
      /named like v1/,
    ],
    // No workflow here names it, and it holds a secret.
    [{ job: {}, stored: ['KEY'] }, /which holds secrets/],
  ]) {
    const { gaps, says } = await ask(parts)
    assert.deepEqual(gaps, GAP, JSON.stringify(parts))
    assert.match(says, words)
  }
})

test('each way in which a job signs in with an environment counts', async () => {
  const oidc = { environment: 'production', steps: [{ run: './ship' }] }
  for (const parts of [
    { job: { ...SHIP, environment: { name: 'Production', url: 'x' } } },
    { job: { ...oidc, permissions: { 'id-token': 'write' } } },
    { job: oidc, content: { permissions: { 'id-token': 'write' } } },
    {
      job: {
        ...SHIP,
        environment: "${{ github.ref_name == 'prod' && 'production' || 'x' }}",
      },
    },
    {
      job: { ...SHIP, environment: '${{ matrix.to }}' },
      content: { matrix: { to: ['staging', 'production'] } },
    },
  ])
    assert.deepEqual((await ask(parts)).gaps, GAP, JSON.stringify(parts))
})

test('an environment that one branch opens, or that holds nothing, is none', async () => {
  const open = { environment: 'production', steps: [{ run: './preview' }] }
  for (const parts of [
    { policy: CUSTOM, policies: [branch('prod')] },
    // Nothing can open it.
    { policy: CUSTOM },
    { policy: PROTECTED, branches: ['main'] },
    // The preview of a pull request.
    { job: open, stored: [] },
    {
      job: { ...open, env: { T: '${{ secrets.GITHUB_TOKEN }}' } },
      stored: [],
    },
    { job: { ...SHIP, environment: 'other' }, stored: [] },
  ])
    assert.deepEqual(
      await ask(parts),
      { gaps: [], says: '', notes: '', unseen: [] },
      JSON.stringify(parts),
    )
})

test('what the token cannot see is a note, and keeps an accepted entry', async () => {
  const accepted = [
    { branch: '*', rule: 'environment production', reason: 'x' },
    { branch: '*', rule: 'secret KEY', reason: 'x' },
  ]
  for (const [parts, words] of [
    [{ [LIST]: 403 }, /cannot see the environments/],
    [
      {
        policy: CUSTOM,
        [`${LIST}/production/deployment-branch-policies`]: 404,
      },
      /cannot see which branches can open production/,
    ],
    [{ job: {} }, /No workflow here reads a secret from there/],
  ]) {
    const { gaps, notes, unseen } = await ask({ ...parts, accepted })
    assert.deepEqual(gaps, [])
    assert.match(notes, words)
    assert.deepEqual(unseen, GAP)
  }
})
