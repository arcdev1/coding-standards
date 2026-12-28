// What `loosening` says when git is fooled, fails or is killed. An empty list means that
// there is nothing to approve, so every other end has to be an error.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { utimesSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/loosening/index.mjs'
import { readRelease } from '../checks/loosening/release.mjs'
import {
  brokenGit,
  commitAll,
  FAULTS,
  meetTwice,
  mergeIn,
  tempDir,
  write,
} from './support.mjs'

const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const BASELINE = 'standards-baseline.json'
const allowing = (count) => ({
  [BASELINE]: {
    adopted: { 'standards/old': 900 },
    seeded: { 'standards/old': { 'src/a.ts': count } },
    exempt: [],
  },
})

/** An app whose main branch, here and on `origin`, allows 400. */
function appOnMain() {
  const dir = tempDir('loosening-git')
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, {
    '.standards-version': { version: '6.4.0', sha: 'a'.repeat(40), checks: {} },
    ...allowing(400),
  })
  commitAll(dir)
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
  return dir
}

async function printed(app) {
  const lines = []
  await run({ app, print: (line) => lines.push(line) })
  return lines
}
const MORE = '  - standards/old: src/a.ts, 50 more'

async function whileGit(fault, use) {
  const { PATH } = process.env
  process.env.PATH = `${brokenGit(fault)}:${PATH}`
  try {
    return await use()
  } finally {
    process.env.PATH = PATH
  }
}

test('an edit of the same length, in the second of the last commit, is on the list', async () => {
  const app = appOnMain()
  // Everything happened in one second, and a later one has begun.
  const second = Math.floor(Date.now() / 1000) - 10
  const inThatSecond = (file) => utimesSync(join(app, file), second, second)
  git(app, 'config', 'core.trustctime', 'false')
  inThatSecond(BASELINE)
  git(app, 'update-index', '--refresh')
  inThatSecond('.git/index')
  write(app, allowing(450))
  inThatSecond(BASELINE)
  // Without the option, `status` writes the index again and mends it.
  assert.equal(
    git(app, '--no-optional-locks', 'status', '--porcelain'),
    `M ${BASELINE}`,
  )

  assert.ok((await printed(app)).includes(MORE))
})

const LINES = [
  '--show-toplevel',
  'symbolic-ref',
  'rev-parse',
  'merge-base',
  '--git-path',
  'write-tree',
]
// These print nothing when there is nothing to say.
const LISTS = ['add', 'ls-tree', 'cat-file', 'diff']

for (const [how, act] of Object.entries(FAULTS)) {
  const lists = how === 'prints nothing' ? [] : LISTS
  for (const word of [...LINES, ...lists])
    test(`a git ${word} that ${how} stops the check`, async () => {
      const app = appOnMain()
      write(app, allowing(450))
      await whileGit({ word, act }, () => assert.rejects(printed(app), /git/))
    })

  test(`a git that ${how} says nothing about a release`, async () => {
    const dir = appOnMain()
    const sha = git(dir, 'rev-parse', 'HEAD')
    write(dir, { VERSION: '6.4.0\n' })
    commitAll(dir)
    git(dir, 'tag', 'v6.4.0')
    const release = (more) =>
      readRelease({ dir, main: 'main', version: '6.4.0', sha, ...more })
    assert.equal(release().problem, undefined)
    assert.match(
      release({ sha: 'b'.repeat(40) }).problem,
      /that commit is not in the release/,
    )
    assert.match(release({ version: '6.4.1' }).problem, /has no tag v6\.4\.1/)
    for (const word of ['rev-parse', 'merge-base'])
      await whileGit({ word, act }, () => assert.throws(release, /git/))
  })
}

for (const [what, text] of Object.entries({
  'is damaged': 'no commit\n',
  'is empty after a crash': '',
  'names a commit that is gone': `${'1'.repeat(40)}\n`,
}))
  test(`a main branch that ${what} stops the check`, async () => {
    const app = appOnMain()
    write(app, { ...allowing(450), '.git/refs/remotes/origin/main': text })
    await assert.rejects(printed(app), /git/)
  })

test('git before 2.44 stops on MERGE_HEAD when there is no merge', async () => {
  const app = appOnMain()
  write(app, allowing(450))
  const word = 'symbolic-ref -q MERGE_HEAD'
  const act = "echo 'fatal: No such ref: MERGE_HEAD' >&2; exit 128"
  await whileGit({ word, act }, async () =>
    assert.ok((await printed(app)).includes(MORE)),
  )
})

test('a tag with the name of the main branch hides nothing', async () => {
  const app = appOnMain()
  write(app, allowing(450))
  commitAll(app)
  git(app, 'tag', 'origin/main')
  assert.ok((await printed(app)).includes(MORE))
})

test('a tag never stands in for a main branch that is not here', async () => {
  const app = appOnMain()
  write(app, allowing(450))
  commitAll(app)
  git(app, 'update-ref', 'refs/tags/refs/remotes/origin/main', 'HEAD')
  git(app, 'update-ref', '-d', 'refs/remotes/origin/main')
  assert.match((await printed(app)).join(), /compared nothing/)
})

for (const isSideOlder of [true, false])
  test(`a branch that met main in two commits is stopped until it has main, ${isSideOlder ? 'its own' : "main's"} the older`, async () => {
    const app = appOnMain()
    // Main allowed 450, and since the older commit 400. Git names the newer one.
    write(app, allowing(450))
    commitAll(app)
    meetTwice(app, {
      isSideOlder,
      older: allowing(400),
      change: allowing(450),
    })
    git(app, 'update-ref', 'refs/remotes/origin/main', 'main')
    assert.match(git(app, 'show', `main:${BASELINE}`), /400/)
    const named = git(app, 'merge-base', 'main', 'HEAD')
    assert.match(git(app, 'show', `${named}:${BASELINE}`), /450/)
    await assert.rejects(printed(app), /Merge origin\/main into this branch/)

    // A hook asks before the merge is committed.
    mergeIn(app, 'main', '--no-commit')
    assert.ok((await printed(app)).includes(MORE))
    git(app, 'merge', '--abort')

    mergeIn(app, 'main')
    assert.ok((await printed(app)).includes(MORE))
  })

test('a history that shares no commit with main is no fault of git', async () => {
  const app = appOnMain()
  git(app, 'checkout', '-q', '--orphan', 'other')
  // The branch has no commit yet.
  assert.match((await printed(app)).join(), /compared nothing/)
  commitAll(app)
  assert.match((await printed(app)).join(), /compared nothing/)
})
