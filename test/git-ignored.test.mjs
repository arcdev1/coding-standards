// The shared file that tells a check which paths git ignores.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { gitIgnored } from '../scripts/shared/git-ignored.mjs'
import { ROOT, commitAll, tempDir, write } from './support.mjs'

const init = (dir) => execFileSync('git', ['init', '-q', dir])

/** A repository with `files`, of which `tracked` are committed. */
function repository({ files, tracked = {} }) {
  const dir = tempDir('git-ignored')
  init(dir)
  write(dir, tracked)
  commitAll(dir)
  write(dir, files)
  return dir
}

test('a file and a folder that .gitignore names are ignored, and others are not', () => {
  const app = repository({
    tracked: { 'src/a.ts': '', '.gitignore': 'out/\n*.log\n' },
    files: { 'out/deep/b.js': '', 'src/run.log': '', 'src/new.ts': '' },
  })
  const { ignores, silence } = gitIgnored(app)
  assert.equal(silence, undefined)
  for (const path of ['out/deep/b.js', 'src/run.log'])
    assert.equal(ignores(path), true, path)
  // A new file counts from the moment it is written, before `git add`.
  for (const path of ['src/a.ts', 'src/new.ts', 'output/b.js'])
    assert.equal(ignores(path), false, path)
})

test('a tracked file is not ignored, whatever .gitignore says', () => {
  const app = repository({
    tracked: { 'out/kept.js': '' },
    files: { '.gitignore': 'out/\n', 'out/made.js': '' },
  })
  const { ignores } = gitIgnored(app)
  assert.equal(ignores('out/kept.js'), false)
  assert.equal(ignores('out/made.js'), true)
})

test('an app in a folder of the repository gets paths from its own folder', () => {
  const root = repository({
    tracked: { '.gitignore': 'app/out/\n', 'app/src/a.ts': '' },
    files: { 'app/out/b.js': '' },
  })
  const { ignores } = gitIgnored(join(root, 'app'))
  assert.equal(ignores('out/b.js'), true)
  assert.equal(ignores('src/a.ts'), false)
})

test('a name with a space or an accent is matched as it is', () => {
  const app = repository({
    tracked: { '.gitignore': 'out/*.js\n', 'out/keep.txt': '' },
    files: { 'out/é b.js': '' },
  })
  assert.equal(gitIgnored(app).ignores('out/é b.js'), true)
})

test('a repository inside the app answers for its own files', () => {
  const app = repository({
    tracked: { '.gitignore': 'vendor/\n' },
    files: { 'vendor/lib/a.ts': '', 'vendor/b.ts': '' },
  })
  init(join(app, 'vendor/lib'))
  const { ignores } = gitIgnored(app)
  assert.equal(ignores('vendor/lib/a.ts'), false)
  assert.equal(ignores('vendor/b.ts'), true)
})

test('an app that git ignores as a whole has no ignored file', () => {
  const root = repository({
    tracked: { '.gitignore': 'copy/\n' },
    files: { 'copy/src/a.ts': '' },
  })
  assert.equal(gitIgnored(join(root, 'copy')).ignores('src/a.ts'), false)
})

test('where git gives no answer, nothing is ignored and `silence` says why', () => {
  const app = tempDir('no-repository')
  write(app, { '.gitignore': 'out/\n', 'out/b.js': '' })
  const { ignores, silence } = gitIgnored(app)
  assert.equal(ignores('out/b.js'), false)
  assert.match(silence, /not a git repository/)
})

test('the variables a git hook sets do not lead to another repository', () => {
  const app = repository({
    tracked: { '.gitignore': 'out/\n' },
    files: { 'out/b.js': '' },
  })
  const other = repository({ tracked: { 'a.ts': '' }, files: {} })
  process.env.GIT_DIR = join(other, '.git')
  try {
    assert.equal(gitIgnored(app).ignores('out/b.js'), true)
  } finally {
    delete process.env.GIT_DIR
  }
})

test('the build copies the shared file into a check that lists it, and refuses an edited copy', () => {
  const dir = tempDir('build')
  for (const path of ['standard', 'checks', 'scripts'])
    cpSync(join(ROOT, path), join(dir, path), { recursive: true })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'))
  const build = (...args) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(dir, 'scripts/build.mjs'), ...args],
      { encoding: 'utf8' },
    )
    return { code: status, out: stdout + stderr }
  }
  const shared = readFileSync(
    join(dir, 'scripts/shared/git-ignored.mjs'),
    'utf8',
  )
  const manifest = join(dir, 'checks/postgres-schema/check.json')
  const check = JSON.parse(readFileSync(manifest, 'utf8'))
  check.files.push('git-ignored.mjs')
  writeFileSync(manifest, JSON.stringify(check))

  const before = build('--check')
  assert.equal(before.code, 1)
  assert.match(
    before.out,
    /checks\/postgres-schema\/check\.json lists .*git-ignored/,
  )
  assert.equal(build().code, 0)
  const copy = join(dir, 'checks/postgres-schema/git-ignored.mjs')
  assert.equal(readFileSync(copy, 'utf8'), shared)
  assert.equal(build('--check').code, 0)

  writeFileSync(copy, `${shared}// mine\n`)
  const { code, out } = build('--check')
  assert.equal(code, 1)
  assert.match(out, /checks\/postgres-schema\/git-ignored\.mjs.*stale/)
})
