// What scripts/build.mjs refuses in the folder of a check. An app gets that folder alone, so
// what a check needs is in it, or in the packages that its check.json lists.
import assert from 'node:assert/strict'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { importProblems } from '../scripts/check-imports.mjs'
import { makeBuild } from './support.mjs'

const CHECK = {
  name: 'loops',
  files: ['index.mjs', 'read.mjs', 'types.d.mts'],
  packages: ['yaml@2.9.1', 'typescript', '@scope/kit@1.0.0'],
}
const problemsOf = (text) =>
  importProblems({ check: CHECK, file: 'index.mjs', text })

for (const [name, text] of Object.entries({
  'a file of another check': "import { a } from '../other/index.mjs'",
  'a file of the canonical repository':
    "export * from '../../scripts/labels.mjs'",
  'a file that the check does not list': "import './late.mjs'",
  'a file by its place on the disk': "import { a } from '/tmp/a.mjs'",
  'an alias of an app': "import { db } from '#/db'",
}))
  test(`an import of ${name} is refused`, () => {
    const [problem, ...more] = problemsOf(`const x = 1\n${text}\n`)
    assert.deepEqual(more, [])
    assert.match(
      problem,
      /^checks\/loops\/index\.mjs imports \S+, which is no /,
    )
  })

for (const [name, text] of Object.entries({
  'an import': "import pad from 'left-pad'",
  'an import over more lines':
    "import {\n  pad,\n  // from 'yaml'\n} from 'left-pad'",
  'an import for its effect': "import 'left-pad/register'",
  'a re-export': 'export { pad } from "left-pad"',
  'a late import': "const pad = await import('left-pad')",
  "a package that the app's own folder leads to":
    "const pad = createRequire(join(app, 'package.json'))('left-pad/pad')",
  'the place of such a package':
    "const at = createRequire(join(cwd, 'package.json')).resolve('left-pad')",
}))
  test(`a package that check.json does not list is refused: ${name}`, () => {
    const [problem, ...more] = problemsOf(`const x = 1\n${text}\n`)
    assert.deepEqual(more, [])
    assert.match(
      problem,
      /^checks\/loops\/index\.mjs imports 'left-pad.*check\.json does not list left-pad/,
    )
  })

test('what an app has beside the check may be imported', () => {
  assert.deepEqual(
    problemsOf(`import fs from 'fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import kit from '@scope/kit/deep/file.js'
import { read } from './read.mjs'
// The runner, which every app has at this place.
import { parseProfile } from '../../scripts/standards-sync.mjs'
const ts = createRequire(join(app, 'package.json'))('typescript')
// A package that a tool of the app brings, found from the tool's own file.
const parser = createRequire(realpathSync(process.argv[1]))('oxc-parser')
const named = await import(name)
`),
    [],
  )
})

test('an import in a comment, a text or a message is none', () => {
  assert.deepEqual(
    problemsOf(`// import a from 'left-pad'
/* import('left-pad') */
const how = "Write import { cn } from 'cn'"
const code = \`import { db } from '../../db'\`
const query = { from: 'left-pad', import: 'default' }
const IMPORT = /import 'left-pad'/
`),
    [],
  )
})

test('the build refuses an import that an app cannot follow', () => {
  const { dir, build } = makeBuild()
  const file = join(dir, 'checks/copied-code/index.mjs')
  const text = readFileSync(file, 'utf8')
  assert.equal(build().code, 0)
  writeFileSync(file, `import 'left-pad'\n${text}`)
  for (const args of [[], ['--check']]) {
    const { code, out } = build(args)
    assert.equal(code, 1)
    assert.match(out, /checks\/copied-code\/index\.mjs imports 'left-pad'/)
  }
})

test('the build refuses a file of a check with the name of a shared one, and keeps it', () => {
  const { dir, build } = makeBuild()
  const manifest = join(dir, 'checks/copied-code/check.json')
  const check = JSON.parse(readFileSync(manifest, 'utf8'))
  check.files.push('hooks.mjs')
  writeFileSync(manifest, JSON.stringify(check))
  const file = join(dir, 'checks/copied-code/hooks.mjs')
  const own = 'export const mine = 1\n'
  writeFileSync(file, own)
  for (const args of [['--check'], []]) {
    const { code, out } = build(args)
    assert.equal(code, 1)
    assert.match(
      out,
      /checks\/copied-code\/hooks\.mjs has the name of scripts\/shared\/hooks\.mjs/,
    )
    assert.equal(readFileSync(file, 'utf8'), own)
  }
  // Without it, the build puts the shared one there.
  rmSync(file)
  assert.equal(build().code, 0)
  assert.equal(
    readFileSync(file, 'utf8'),
    readFileSync(join(dir, 'scripts/shared/hooks.mjs'), 'utf8'),
  )
})

test('the build refuses a shared file that does not say so', () => {
  const { dir, build } = makeBuild()
  const file = join(dir, 'scripts/shared/hooks.mjs')
  const text = readFileSync(file, 'utf8')
  writeFileSync(file, text.replace('scripts/shared/hooks.mjs', 'elsewhere'))
  const { code, out } = build()
  assert.equal(code, 1)
  assert.match(out, /scripts\/shared\/hooks\.mjs does not say where it is/)
})
