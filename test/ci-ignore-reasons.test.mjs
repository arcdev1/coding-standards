// A finding that the secret scan ignores has its reason above it.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ignoreReasons } from '../checks/ci-workflows/ignore-reasons.mjs'
import { tempDir, write } from './support.mjs'

const ENTRY = 'src/keys.test.ts:generic-api-key:12'
const OTHER = '1f2e3d4c:docs/setup.md:jwt:3'

function found(text, folder = '.') {
  const root = tempDir('ignore')
  write(root, { [`${folder}/.gitleaksignore`]: text })
  return ignoreReasons({ root, appFolder: folder }).map(
    ({ at, line }) => `${at} ${line}`,
  )
}

test('an ignored finding without a reason is found', () => {
  assert.deepEqual(found(`${ENTRY}\n`), [`.gitleaksignore#${ENTRY} 1`])
  // The reason of the block above is not its reason.
  assert.deepEqual(found(`# A made-up key.\n${ENTRY}\n\n${OTHER}\n`), [
    `.gitleaksignore#${OTHER} 4`,
  ])
  // An entry that is commented out, and a line of signs, say nothing.
  assert.equal(found(`# ${OTHER}\n# ----\n${ENTRY}\n`).length, 1)
  assert.deepEqual(found(ENTRY, 'web'), [`web/.gitleaksignore#${ENTRY} 1`])
})

test('a comment above gives the reason', () => {
  assert.deepEqual(found(`# A made-up key.\n${ENTRY}\n${OTHER}\n`), [])
  assert.deepEqual(found(`# A made-up key.\r\n\r\n${ENTRY}\r\n`), [])
  assert.deepEqual(found('# Nothing is ignored.\n'), [])
  assert.deepEqual(ignoreReasons({ root: tempDir('none') }), [])
})
