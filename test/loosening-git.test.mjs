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

/** Git before 2.44 knows MERGE_HEAD in `rev-parse` only, also in the middle of a merge. */
const OLD_GIT = {
  word: 'MERGE_HEAD',
  act: `case "$*" in
    *symbolic-ref*) echo 'fatal: No such ref: MERGE_HEAD' >&2; exit 128;;
    *show-ref*) exit 1;;
  esac`,
}

test('git before 2.44 stops on MERGE_HEAD when there is no merge', async () => {
  const app = appOnMain()
  write(app, allowing(450))
  await whileGit(OLD_GIT, async () =>
    assert.ok((await printed(app)).includes(MORE)),
  )
})

/** A branch that is merging main, which allows 300 since the two parted. */
function whileMerging() {
  const app = appOnMain()
  git(app, 'checkout', '-q', '-b', 'change')
  write(app, { 'change.md': 'new\n' })
  commitAll(app)
  git(app, 'checkout', '-q', 'main')
  write(app, allowing(300))
  commitAll(app)
  git(app, 'update-ref', 'refs/remotes/origin/main', 'main')
  git(app, 'checkout', '-q', 'change')
  mergeIn(app, 'main', '--no-commit')
  // What main tightened goes back to what it was, and only main's last commit shows that.
  write(app, allowing(350))
  return app
}

test('a merge that is not committed yet counts, also with git before 2.44', async () => {
  const app = whileMerging()
  assert.ok((await printed(app)).includes(MORE))
  await whileGit(OLD_GIT, async () =>
    assert.ok((await printed(app)).includes(MORE)),
  )
})

test('a tag with the name MERGE_HEAD is no merge', async () => {
  const app = whileMerging()
  git(app, 'reset', '-q', '--hard')
  write(app, allowing(350))
  git(app, 'tag', 'MERGE_HEAD', 'main')
  assert.deepEqual(await printed(app), [])
})

for (const [what, text] of Object.entries({
  'is damaged': 'no commit\n',
  'is empty after a crash': '',
  'names a commit that is gone': `${'1'.repeat(40)}\n`,
}))
  test(`a merge that ${what} stops the check`, async () => {
    const app = whileMerging()
    write(app, { '.git/MERGE_HEAD': text })
    await assert.rejects(printed(app), /git/)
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

/** `change` met main in two commits, and `main` on the origin has both. */
function metTwice({ isSideOlder = true, ...files }) {
  const app = appOnMain()
  meetTwice(app, { isSideOlder, ...files })
  git(app, 'update-ref', 'refs/remotes/origin/main', 'main')
  const bases = git(app, 'merge-base', '--all', 'main', 'change').split('\n')
  assert.equal(bases.length, 2)
  return app
}

for (const isSideOlder of [true, false]) {
  const which = isSideOlder ? 'its own' : "main's"
  test(`a branch that met main in two commits is compared with both, ${which} the older`, async () => {
    // Main allowed 400, and since the older commit 350. Git names the newer one.
    const app = metTwice({
      isSideOlder,
      older: allowing(350),
      change: allowing(400),
    })
    const named = git(app, 'merge-base', 'main', 'HEAD')
    assert.match(git(app, 'show', `${named}:${BASELINE}`), /400/)
    const before = git(app, 'count-objects')
    assert.ok((await printed(app)).includes(MORE))
    assert.equal(git(app, 'count-objects'), before)

    // A hook asks before the merge is committed.
    mergeIn(app, 'main', '--no-commit')
    assert.ok((await printed(app)).includes(MORE))
    git(app, 'merge', '--abort')

    mergeIn(app, 'main')
    assert.ok((await printed(app)).includes(MORE))
  })

  test(`what came to main by either of the two commits is not on the list, ${which} the older`, async () => {
    // The older commit allowed 50 more, with a yes of its own.
    const app = metTwice({
      isSideOlder,
      older: allowing(450),
      change: { 'change.md': 'new\n' },
    })
    assert.deepEqual(await printed(app), [])
  })
}

test('when the two commits conflict, the list holds what either of them shows', async () => {
  const app = appOnMain()
  git(app, 'checkout', '-q', '-b', 'side')
  write(app, allowing(350))
  commitAll(app)
  git(app, 'checkout', '-q', 'main')
  write(app, allowing(300))
  commitAll(app)
  const settle = (name, count) => {
    const [own, other] = name === 'main' ? ['main', 'side'] : ['side', 'main~0']
    git(app, 'checkout', '-q', '-B', name, own)
    assert.throws(() => mergeIn(app, other))
    write(app, allowing(count))
    commitAll(app)
  }
  settle('change', 400)
  settle('main', 300)
  git(app, 'update-ref', 'refs/remotes/origin/main', 'main')
  git(app, 'checkout', '-q', 'change')
  const lines = await printed(app)
  assert.ok(lines.includes(MORE), lines.join('\n'))
  assert.ok(lines.includes('  - standards/old: src/a.ts, 100 more'))
})

for (const [how, act] of Object.entries(FAULTS))
  test(`a git merge-tree that ${how} stops the check`, async () => {
    const app = metTwice({ older: allowing(350), change: allowing(400) })
    await whileGit({ word: 'merge-tree', act }, () =>
      assert.rejects(printed(app), /git/),
    )
  })

test('a history that shares no commit with main is no fault of git', async () => {
  const app = appOnMain()
  git(app, 'checkout', '-q', '--orphan', 'other')
  // The branch has no commit yet.
  assert.match((await printed(app)).join(), /compared nothing/)
  commitAll(app)
  assert.match((await printed(app)).join(), /compared nothing/)
})
