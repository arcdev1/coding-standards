import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { ROOT, tempDir, write } from './support.mjs'

/** Runs one test file as `pnpm test` does: { code, out }. */
function runFile(text) {
  const dir = tempDir('suite')
  write(dir, {
    'one.test.mjs': `import { describe } from ${JSON.stringify(join(ROOT, 'test/support.mjs'))}\nimport { test } from 'node:test'\n${text}\n`,
  })
  // Without it, Node takes the run for a part of this one.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--test', join(dir, 'one.test.mjs')],
    { encoding: 'utf8', env },
  )
  return { code: status, out: stdout + stderr }
}

test('a suite whose set-up throws fails the run', () => {
  const broken = "throw new Error('the set-up broke')"
  for (const text of [
    `describe('all', () => { ${broken} })`,
    `describe('all', async () => { ${broken} })`,
    `test('fine', () => {})\ndescribe('all', () => { ${broken} })`,
    `describe('all', () => { test('fine', () => {}); ${broken} })`,
    `describe('all', () => { test('fine', () => {}); describe('part', () => { ${broken} }) })`,
  ]) {
    const { code, out } = runFile(text)
    assert.equal(code, 1, `${text}\n${out}`)
    assert.match(out, /the set-up broke/)
  }
  const { code, out } = runFile(
    "describe('all', () => { test('fine', () => {}); describe('part', () => { test('too', () => {}) }) })",
  )
  assert.equal(code, 0, out)
  assert.match(out, /pass 2/)
})

test('each test file takes `describe` from support.mjs', () => {
  const dir = join(ROOT, 'test')
  const own = readdirSync(dir)
    .filter((file) => file.endsWith('.test.mjs'))
    .filter((file) =>
      /^import \{[^}]*\b(describe|suite)\b[^}]*\} from 'node:test'/m.test(
        readFileSync(join(dir, file), 'utf8'),
      ),
    )
  assert.deepEqual(own, [])
})
