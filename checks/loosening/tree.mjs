// Reads a commit as data: its files, and what changed between two of them. Nothing it
// reads is ever run.
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// A git hook sets GIT_DIR and others for its own repository. GIT_CONFIG_* stays: it can
// hold the `safe.directory` that git needs.
const ofHook = (name) => /^GIT_(?!CONFIG|SSH)/.test(name)

export function git(dir, args, env = {}) {
  const own = Object.entries(process.env).filter(([name]) => !ofHook(name))
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...Object.fromEntries(own), ...env },
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** The one line that git answers with. No line is no answer, and that is thrown. */
export function ask(dir, args, env) {
  const line = git(dir, args, env).trim()
  if (line === '') throw new Error(`git ${args.join(' ')} printed nothing`)
  return line
}

/**
 * The line that git answers with, or null when its answer is no, which it gives as exit
 * status 1. A git that fails or is killed has given no answer, and that is thrown.
 */
export const tryGit = (dir, args, env) => orNull(() => ask(dir, args, env))

function orNull(run) {
  try {
    return run()
  } catch (err) {
    if (err.status === 1) return null
    throw err
  }
}

/** The commit that `name` stands for, or null when it is not here. */
export const commitOf = (dir, name) =>
  tryGit(dir, ['rev-parse', '-q', '--verify', `${name}^{commit}`])

/**
 * The last commit of the branch `ref`, a name in full, or null when that branch is not here.
 * `symbolic-ref` fails on a damaged branch, where `rev-parse` says only that it is not here.
 */
export function tipOf(dir, ref) {
  const branch = tryGit(dir, ['symbolic-ref', '-q', ref])
  if (branch !== null) return tipOf(dir, branch)
  // It takes the exact name only. `rev-parse` would go on to look for a tag.
  const isHere = orNull(() => git(dir, ['show-ref', '--verify', '-q', ref]))
  return isHere === null ? null : ask(dir, ['rev-parse', '--verify', ref])
}

/**
 * The commit that is being merged into the one checked out, or null without a merge. Git keeps
 * it in a file of that name in every repository. Before 2.44, `show-ref` does not find it.
 */
export function mergingIn(dir) {
  const file = ask(dir, ['rev-parse', '--git-path', 'MERGE_HEAD'])
  if (!existsSync(resolve(dir, file))) return null
  return ask(dir, ['rev-parse', '--verify', 'MERGE_HEAD^{commit}'])
}

/** The name that people use for a branch of `origin`: `origin/main`. */
export const shortName = (ref) => ref.replace('refs/remotes/', '')

/**
 * What to compare `commit` with: the commit where it last met the branch `ref`. Empty when
 * they never met. They can also have last met in two commits, each with guards of its own.
 * Then it is the two merged, which is what git itself takes as the base of such a merge. When
 * those conflict, or there are more, it is each of them, and what any one shows counts.
 * `merging` is a commit that is being merged into `commit`, and counts as merged. `from`
 * stands in place of the last commit of `ref`.
 */
export function startsOf({ dir, ref, commit, merging, from, env }) {
  const tip = from ?? tipOf(dir, ref)
  const commits = [tip, commit, merging].filter(Boolean)
  const found = tip && tryGit(dir, ['merge-base', '--all', ...commits])
  if (!found) return []
  const met = found.split('\n')
  if (met.length !== 2) return met
  const merged = tryGit(dir, ['merge-tree', '--write-tree', ...met], env)
  return merged === null ? met : [merged]
}

/** The files of `commit` in the repository at `dir`: { files, read }. A submodule is none. */
export function treeOf({ dir, commit, env }) {
  const entries = git(dir, ['ls-tree', '-r', '-z', commit], env).split('\0')
  const files = entries.flatMap((entry) => {
    const [, file] = /^\d+ blob \w+\t([^]+)$/.exec(entry) ?? []
    return file ? [file] : []
  })
  const known = new Set(files)
  const texts = new Map()
  const read = (file) => {
    if (!known.has(file)) return null
    if (!texts.has(file))
      texts.set(file, git(dir, ['cat-file', 'blob', `${commit}:${file}`], env))
    return texts.get(file)
  }
  return { files, read }
}

/** No files: what an app is compared with when it had none. */
export const EMPTY = { files: [], read: () => null }

/**
 * What changed: `renamed` maps a new path to its old one, and `changed` holds each file
 * whose content is new.
 */
export function changesBetween({ dir, before, after, env }) {
  const out = git(
    dir,
    ['diff', '--name-status', '-z', '-M', '-l5000', before, after],
    env,
  )
  const fields = out.split('\0')
  const renamed = new Map()
  const changed = new Set()
  for (let i = 0; fields[i];) {
    const status = fields[i++]
    const path = fields[i++]
    if (/^[RC]/.test(status)) {
      const to = fields[i++]
      if (status[0] === 'R') renamed.set(to, path)
      if (status !== 'R100') changed.add(to)
    } else if (status !== 'D') changed.add(path)
  }
  return { renamed, changed }
}

/**
 * Git takes a file as unchanged when its size and time are those in the index, unless the
 * index is no younger than the file: then it compares the content. A copy with a time of its
 * own would be younger, and hide an edit of the same length made in the same second. So the
 * copy keeps the time, read before the content and without the part of the second.
 */
function copyIndex(from, to) {
  const second = Math.floor(statSync(from).mtimeMs / 1000)
  copyFileSync(from, to)
  utimesSync(to, second, second)
}

/**
 * The files on disk as a tree, those not committed included. Its objects go to a folder of
 * their own, so the repository and its index stay as they were. `use` gets the tree and the
 * environment that git needs to read it.
 */
export async function withWorkingTree(dir, use) {
  const temp = mkdtempSync(join(tmpdir(), 'standards-loosening-'))
  try {
    const path = (name) =>
      resolve(dir, ask(dir, ['rev-parse', '--git-path', name]))
    const index = join(temp, 'index')
    if (existsSync(path('index'))) copyIndex(path('index'), index)
    const env = {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: temp,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path('objects'),
    }
    git(dir, ['add', '-A', ':/'], env)
    return await use({ commit: ask(dir, ['write-tree'], env), env })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
