// What only the owner can set right on the host: its version, and that a pull request is up to
// date. Each is a note until a day, and a gap from then on.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { judge } from '../checks/host-rules/host.mjs'
import { tempDir, write } from './support.mjs'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const REPO = '/repos/o/r'
const LAST_DAY = new Date('2027-01-31T23:59:59Z')
const DUE = new Date('2027-02-01T00:00:00Z')

/** The gaps and notes about main, of a host that serves `answers`. */
async function ask({ answers, now, gitea = false, accepted = [] }) {
  const api = `https://host.test${gitea ? '/api/v1' : ''}`
  globalThis.fetch = async (url) => {
    const found = { [REPO]: { default_branch: 'main' }, ...answers }[
      url.slice(api.length).replace(/\?.*/, '')
    ]
    return found
      ? Response.json(found)
      : Response.json({}, { status: found === null ? 403 : 404 })
  }
  const app = tempDir('host-owner')
  mkdirSync(join(app, '.git'))
  write(app, {
    '.github/workflows/ci.yml':
      'name: CI\non: pull_request\njobs: { ci-ok: { runs-on: x } }\n',
  })
  const { gaps, notes, stale } = await judge({
    app,
    api,
    repo: 'o/r',
    token: 't0ken',
    settings: { production: { none: 'a library' }, accepted },
    now,
  })
  const ofMain = ({ branch }) => branch === 'main'
  return {
    gaps: gaps.filter(ofMain).map(({ rule }) => rule),
    notes: notes.filter(ofMain).map(({ say }) => say),
    stale: stale.map(({ rule }) => rule),
  }
}

const onGitea = ({ version = '29.0.0', outdated = true } = {}) => ({
  '/version': { version },
  [`${REPO}/branches/main`]: {
    protected: true,
    enable_status_check: true,
    status_check_contexts: ['CI / ci-ok (pull_request)'],
    effective_branch_protection_name: 'main',
  },
  [`${REPO}/branch_protections/main`]:
    outdated === null ? null : { block_on_outdated_branch: outdated },
})

const onGitHub = (strict, ...more) => ({
  [`${REPO}/branches/main`]: { name: 'main' },
  [`${REPO}/rulesets/1`]: { name: 'all', rules: [], bypass_actors: [] },
  [`${REPO}/rules/branches/main`]: [
    ...['pull_request', 'non_fast_forward', 'deletion', ...more].map(
      (type) => ({ type, ruleset_id: 1 }),
    ),
    {
      type: 'required_status_checks',
      ruleset_id: 1,
      parameters: {
        strict_required_status_checks_policy: strict,
        required_status_checks: [{ context: 'ci-ok' }],
      },
    },
  ],
})

const TOO_OLD = ['1.26.1', '28.4.0+dev'].map((version) => ({
  gitea: true,
  answers: onGitea({ version }),
}))
const TAKES_OUTDATED = [
  { gitea: true, answers: onGitea({ outdated: false }) },
  { answers: onGitHub(false) },
  // A merge queue starts no run of the approval job.
  { answers: onGitHub(false, 'merge_queue') },
]

for (const [what, rule, hosts, says] of [
  [
    'a host that is too old',
    'host-version',
    TOO_OLD,
    /older than 29\.0\.0, .* Update the host\. Only the owner can, /,
  ],
  [
    'an outdated pull request',
    'outdated',
    TAKES_OUTDATED,
    /Require branches to be up to date\. Only the owner can, /,
  ],
]) {
  test(`${what} is a note until its day, and then a gap`, async () => {
    for (const host of hosts) {
      const before = await ask({ ...host, now: LAST_DAY })
      assert.deepEqual(before.gaps, [])
      assert.equal(before.notes.length, 1)
      assert.match(before.notes[0], says)
      assert.match(before.notes[0], /from 2027-02-01 on this fails the check/)
      const after = await ask({ ...host, now: DUE })
      assert.deepEqual(after, { gaps: [rule], notes: [], stale: [] })
    }
  })

  test(`an entry that accepts ${what} holds before and after its day`, async () => {
    const accepted = [{ branch: 'main', rule, reason: 'x' }]
    for (const now of [LAST_DAY, DUE]) {
      const { gaps, stale } = await ask({ ...hosts[0], now, accepted })
      assert.deepEqual([gaps, stale], [[], []])
    }
  })
}

test('a host that is right has no gap and no note', async () => {
  for (const host of [
    { gitea: true, answers: onGitea() },
    { gitea: true, answers: onGitea({ version: 'v30.1.2' }) },
    { answers: onGitHub(true) },
  ])
    assert.deepEqual(await ask({ ...host, now: DUE }), {
      gaps: [],
      notes: [],
      stale: [],
    })
})

test('a token that cannot see the setting makes no gap of it', async () => {
  const { gaps, notes } = await ask({
    gitea: true,
    answers: onGitea({ outdated: null }),
    now: DUE,
  })
  assert.deepEqual(gaps, [])
  assert.match(
    notes.join('\n'),
    /not whether a pull request must be up to date/,
  )
})
