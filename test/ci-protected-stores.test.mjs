// A store with a branch check is referred to only in the runs of its branch.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { protectedStores } from '../checks/ci-workflows/protected-stores.mjs'
import { tempDir, write } from './support.mjs'

const MAIN = "eq(variables['Build.SourceBranch'], 'refs/heads/main')"
const FILE = 'azure-pipelines.yml'

function found(text, more = {}) {
  const root = tempDir('stores')
  mkdirSync(join(root, '.git'))
  write(root, { [FILE]: text, ...more })
  return protectedStores({ root }).map(({ at }) => at)
}

const task = (condition = '') => `steps:
  - script: pnpm test
  - task: AzureCLI@2
${condition && `    condition: ${condition}\n`}    inputs:
      azureSubscription: live
`

test('a runtime condition on a store is found', () => {
  const live = [`${FILE}#service connection live`]
  assert.deepEqual(found(task(`and(succeeded(), ${MAIN})`)), live)
  // Through a variable.
  assert.deepEqual(
    found(
      `variables:\n  isMain: $[${MAIN}]\n${task('eq(variables.isMain, true)')}`,
    ),
    live,
  )
  // On the job, for each kind of store.
  assert.deepEqual(
    found(`jobs:
  - deployment: ship
    condition: ${MAIN}
    environment: live
    variables:
      - group: live-values
    strategy:
      runOnce:
        deploy:
          steps:
            - task: DownloadSecureFile@1
              inputs:
                secureFile: live.pem
`),
    [
      `${FILE}#environment live`,
      `${FILE}#variable group live-values`,
      `${FILE}#secure file live.pem`,
    ],
  )
})

test('a store that the compiler keeps to the branch is fine', () => {
  assert.deepEqual(
    found(`steps:
  - script: pnpm test
  - \${{ if ${MAIN} }}:
      - task: AzureCLI@2
        condition: ${MAIN}
        inputs:
          azureSubscription: live
`),
    [],
  )
})

test('what needs no compile-time condition is fine', () => {
  // Azure reads a stage's condition before it asks the checks.
  assert.deepEqual(
    found(`stages:
  - stage: ship
    condition: ${MAIN}
    jobs:
      - deployment: ship
        environment: live
`),
    [],
  )
  assert.deepEqual(found(task()), [])
  assert.deepEqual(found(task('succeeded()')), [])
  assert.deepEqual(found(task(MAIN.replace('eq', 'ne'))), [])
  // A run of any branch reads it too, so it has no branch check.
  assert.deepEqual(
    found(`${task(MAIN)}  - task: AzureCLI@2
    inputs:
      azureSubscription: live
`),
    [],
  )
  // A condition on a step that reads no store.
  assert.deepEqual(
    found(`steps:\n  - script: pnpm x\n    condition: ${MAIN}\n`),
    [],
  )
  // The caller of a template can hold the compile-time condition.
  assert.deepEqual(
    found(
      `steps:\n  - \${{ if ${MAIN} }}:\n      - template: ci/azure-pipelines-ship.yml\n`,
      { 'ci/azure-pipelines-ship.yml': task(MAIN) },
    ),
    [],
  )
})
