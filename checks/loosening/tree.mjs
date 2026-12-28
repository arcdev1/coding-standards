// Reads a commit as data: its files, and what changed between two of them. Nothing it
// reads is ever run.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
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

/** What git prints, or null when it refuses. */
export function tryGit(dir, args) {
  try {
    return git(dir, args).trim()
  } catch {
    return null
  }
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
 * The files on disk as a tree, those not committed included. Its objects go to a folder of
 * their own, so the repository and its index stay as they were. `use` gets the tree and the
 * environment that git needs to read it.
 */
export async function withWorkingTree(dir, use) {
  const temp = mkdtempSync(join(tmpdir(), 'standards-loosening-'))
  try {
    const path = (name) =>
      resolve(dir, git(dir, ['rev-parse', '--git-path', name]).trim())
    const index = join(temp, 'index')
    if (existsSync(path('index'))) copyFileSync(path('index'), index)
    const env = {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: temp,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path('objects'),
    }
    git(dir, ['add', '-A', ':/'], env)
    return await use({ commit: git(dir, ['write-tree'], env).trim(), env })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
