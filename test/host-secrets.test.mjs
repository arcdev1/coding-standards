// CI holds no secret that any branch can read: host.mjs asks the host for their names.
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
const STORED = `${REPO}/actions/secrets`
const SHARED = `${REPO}/actions/organization-secrets`
const names = (...list) => list.map((name) => ({ name }))
const wrapped = (...list) => ({
  total_count: list.length,
  secrets: names(...list),
})

/** What host.mjs says of the secrets, against a host that serves `answers`. */
async function ask({ answers, accepted = [], api = 'https://host.test' }) {
  globalThis.fetch = async (url) => {
    const path = url.slice(api.length).replace(/\?.*/, '')
    const found = {
      [REPO]: { default_branch: 'main' },
      [`${REPO}/environments`]: { total_count: 0, environments: [] },
      ...answers,
    }[path]
    const status = typeof found === 'number' ? found : 200
    if (path === `${REPO}/branches/main`)
      return Response.json({ name: 'main', protected: true })
    if (path === `${REPO}/rules/branches/main`) return Response.json([])
    return found === undefined
      ? Response.json({}, { status: 404 })
      : Response.json(status === 200 ? found : {}, { status })
  }
  const app = tempDir('host-secrets')
  mkdirSync(join(app, '.git'))
  write(app, { '.github/workflows/ci.yml': 'on: push\njobs: {}\n' })
  const { gaps, notes, stale } = await judge({
    app,
    api,
    repo: 'o/r',
    token: 't0ken',
    settings: { production: { none: 'a library' }, accepted },
  })
  const every = ({ branch }) => branch === '*'
  return {
    gaps: gaps.filter(every).map(({ rule }) => rule),
    says: gaps.filter(every).map(({ say }) => say),
    notes: notes.filter(every).map(({ say }) => say),
    stale: stale.map(({ rule }) => rule),
  }
}

test('a stored secret is a gap with its name, and none is none', async () => {
  const none = { [STORED]: wrapped(), [SHARED]: wrapped() }
  assert.deepEqual(await ask({ answers: none }), {
    gaps: [],
    says: [],
    notes: [],
    stale: [],
  })
  const { gaps, says } = await ask({
    answers: { [STORED]: wrapped('DEPLOY_KEY'), [SHARED]: wrapped('NPM') },
  })
  assert.deepEqual(gaps, ['secret DEPLOY_KEY', 'secret NPM'])
  assert.match(says[0], /DEPLOY_KEY, which the repository stores/)
  assert.match(says[1], /NPM, which the organization stores/)
})

test('Gitea gives the list itself', async () => {
  const { gaps, says } = await ask({
    answers: { [STORED]: names('DEPLOY_KEY') },
    api: 'https://host.test/api/v1',
  })
  assert.deepEqual(gaps, ['secret DEPLOY_KEY'])
  assert.match(says[0], /Gitea has no store/)
})

const accept = (name) => ({
  branch: '*',
  rule: `secret ${name}`,
  reason: 'the host has no other store',
})

test('one secret is accepted by its name, and the next is not', async () => {
  const answers = { [STORED]: wrapped('OLD', 'NEW'), [SHARED]: wrapped() }
  const { gaps, stale } = await ask({
    answers,
    accepted: [accept('OLD'), accept('GONE')],
  })
  assert.deepEqual(gaps, ['secret NEW'])
  assert.deepEqual(stale, ['secret GONE'])
})

test('what the token cannot see is a note, and no accepted entry is stale', async () => {
  const { gaps, notes, stale } = await ask({
    answers: { [STORED]: 403, [SHARED]: 403 },
    accepted: [accept('OLD')],
  })
  assert.deepEqual([gaps, stale], [[], []])
  assert.match(notes.join('\n'), /cannot see which secrets the repository/)
  assert.match(notes.join('\n'), /accepts secret OLD/)
})
