// No deploy can take a build that holds code for the tests.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/client-canary/index.mjs'
import { tempDir, write } from './support.mjs'

const CI = '.github/workflows/ci.yml'
const SCRIPTS = {
  build: 'vite build',
  'build:e2e': 'DEMO=1 vite build --outDir e2e-app',
}

/** The findings of this rule, for jobs given as { id: [steps] }. */
function found(jobs, extra = {}, scripts = SCRIPTS) {
  const root = tempDir('test-build')
  mkdirSync(join(root, '.git'))
  write(root, {
    'package.json': { scripts },
    [CI]: JSON.stringify({
      on: 'pull_request',
      jobs: Object.fromEntries(
        Object.entries(jobs).map(([id, steps]) => [
          id,
          { steps, ...extra[id] },
        ]),
      ),
    }),
  })
  const { log } = console
  console.log = () => {}
  try {
    return run({ app: root, settings: { deploy: [] } })
      .findings.filter(({ rule }) => rule.endsWith('client-canary-test-build'))
      .map(({ at }) => at)
  } finally {
    console.log = log
  }
}

const sh = (command) => ({ run: command })
const upload = (name, path) => ({
  uses: 'actions/upload-artifact@v7',
  with: { name, path },
})
const download = (name) => ({
  uses: 'actions/download-artifact@v7',
  with: { name },
})
const cache = (path) => ({
  uses: 'actions/cache@v5',
  with: { key: 'x-${{ github.sha }}', path },
})
const DEPLOY = sh('az webapp deploy --src-path .output')

test('a deploy that can take a test build is found', () => {
  const at = [`${CI}#ship`]
  assert.deepEqual(found({ ship: [sh('pnpm build:e2e'), DEPLOY] }), at)
  assert.deepEqual(found({ ship: [sh('vite build --mode e2e'), DEPLOY] }), at)
  assert.deepEqual(found({ ship: [sh('pnpm build --mode test'), DEPLOY] }), at)
  assert.deepEqual(
    found({
      e2e: [sh('pnpm build:e2e'), upload('site', 'e2e-app')],
      ship: [download('site'), DEPLOY],
    }),
    at,
  )
  assert.deepEqual(
    found({
      e2e: [sh('vite build --mode test'), cache('.output')],
      ship: [cache('.output'), DEPLOY],
    }),
    at,
  )
})

test('a script for the tests may call the build script', () => {
  const scripts = {
    build: 'vite build',
    'build:e2e': 'DEMO=1 pnpm build',
    release: 'pnpm build',
  }
  const at = [`${CI}#ship`]
  const ships = (...commands) =>
    found({ ship: [...commands.map(sh), DEPLOY] }, {}, scripts)
  assert.deepEqual(ships('pnpm build:e2e'), at)
  // It makes the production build as well, in either order.
  assert.deepEqual(ships('pnpm build:e2e', 'pnpm build'), [])
  assert.deepEqual(ships('pnpm build && pnpm build:e2e'), [])
  assert.deepEqual(ships('pnpm build:e2e && pnpm release'), [])
  assert.deepEqual(ships('pnpm release'), [])
})

test('a deploy of the production build is fine', () => {
  assert.deepEqual(
    found({
      e2e: [sh('pnpm build:e2e'), upload('e2e', 'e2e-app'), cache('~/.pnpm')],
      build: [sh('pnpm build'), upload('site', '.output')],
      ship: [cache('~/.pnpm'), download('site'), DEPLOY],
    }),
    [],
  )
  // Each build has a folder of its own.
  assert.deepEqual(
    found({ ship: [sh('pnpm build:e2e'), sh('pnpm build'), DEPLOY] }),
    [],
  )
  // Every artifact is taken, and the test job gives only its report.
  assert.deepEqual(
    found({
      e2e: [sh('pnpm build:e2e'), upload('report', 'playwright-report')],
      ship: [download(undefined), DEPLOY],
    }),
    [],
  )
})

test('what ships no test build is fine', () => {
  // The image is built from the sources, without what .dockerignore names.
  assert.deepEqual(
    found({ ship: [sh('pnpm build:e2e'), sh('docker push registry/app')] }),
    [],
  )
  // The job uses an environment for its secrets, or sends its report away.
  assert.deepEqual(
    found({ e2e: [sh('pnpm build:e2e')] }, { e2e: { environment: 'live' } }),
    [],
  )
  assert.deepEqual(
    found({
      e2e: [
        sh('pnpm build:e2e'),
        sh('aws s3 cp playwright-report s3://x --recursive'),
      ],
    }),
    [],
  )
  // A server for the tests gets the test build.
  assert.deepEqual(
    found(
      { ship: [sh('pnpm build:e2e'), DEPLOY] },
      { ship: { environment: 'e2e' } },
    ),
    [],
  )
})
