// Which files of an app git ignores, for a check of the Arcnovus coding standard that
// reads the app's folders and must leave out what a build wrote there.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/git-ignored.mjs there, and `pnpm build`
// copies it into the folder of each check that lists it in its check.json.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Set by a git hook for its own repository. GIT_CONFIG_* stays: it can hold the
// `safe.directory` that git needs.
const OTHER_REPOSITORY = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
]

/** The environment for a git command about the folder it runs in. */
export const gitEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !OTHER_REPOSITORY.includes(name),
    ),
  )

/**
 * What git ignores: `ignores(path)` for a path from `app` with forward slashes, and
 * `silence`, why git gave no answer. A tracked file is never ignored, whatever
 * .gitignore says. No path is where git gives no answer, or where git ignores the app's
 * own folder.
 */
export function gitIgnored(app) {
  let listed
  try {
    listed = execFileSync(
      'git',
      [
        ...['ls-files', '--others', '--ignored', '--exclude-standard'],
        ...['--directory', '-z'],
      ],
      {
        cwd: app,
        encoding: 'utf8',
        env: gitEnv(),
        maxBuffer: 1024 ** 3,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
  } catch (err) {
    const [reason] = (err.stderr || err.message).trim().split('\n')
    return { ignores: () => false, silence: reason }
  }
  const paths = new Set(listed.split('\0').filter(Boolean))
  if (paths.has('./')) return { ignores: () => false }
  // A repository of its own inside the app tracks files that this one ignores.
  const isNested = (folder) => existsSync(join(app, folder, '.git'))
  return {
    ignores(path) {
      const parts = path.split('/')
      const above = parts
        .slice(1)
        .map((_, i) => parts.slice(0, i + 1).join('/'))
      // Git names a folder it ignores as a whole once, with a slash at the end.
      return (
        (paths.has(path) || above.some((folder) => paths.has(`${folder}/`))) &&
        !above.some(isNested)
      )
    },
  }
}
