// Reads one release of the coding standard as data, to compare an app's copy with it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  assemble,
  parseProfile,
  parseReference,
  referenceNames,
} from '../../scripts/standards-sync.mjs'
import { git, treeOf, tryGit } from './tree.mjs'

const STANDARD = 'https://github.com/arcdev1/coding-standards.git'
const DEFAULT_PROFILES = ['tanstack-start']

const list = (value) => [].concat(value ?? [])
const named = (entry, key) =>
  typeof entry === 'string' ? { [key]: entry } : entry

/**
 * A release, from a clone of the standard at `dir`: { read, assemble, reference }, or
 * { problem } when what the app names is no release. Everything on the standard's main
 * was merged by its owner, so a tag that somebody moved elsewhere is refused.
 */
export function readRelease({ dir, main, version, sha }) {
  const problem = (why) => ({
    problem: `.standards-version names release ${version} at ${String(sha).slice(0, 7)}, and ${why}`,
  })
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{40}$/.test(sha))
    return problem('that is no version and commit')
  const tag = tryGit(dir, [
    'rev-parse',
    '-q',
    '--verify',
    `v${version}^{commit}`,
  ])
  if (!tag) return problem(`the standard has no tag v${version}`)
  const holds = (older, newer) =>
    tryGit(dir, ['merge-base', '--is-ancestor', older, newer]) !== null
  if (!holds(tag, main))
    return problem(`the tag v${version} is not on the standard's main`)
  if (!holds(sha, tag)) return problem('that commit is not in the release')
  const { read } = treeOf({ dir, commit: tag })
  if (read('VERSION')?.trim() !== version)
    return problem(
      `the tag v${version} holds release ${read('VERSION')?.trim()}`,
    )

  const reference = (name) => {
    const text = read(`standard/references/${name}.md`)
    return text === null ? null : parseReference({ text })
  }
  return {
    read,
    reference: (name) => reference(name)?.body ?? null,
    /** CODING_STANDARDS.md as the sync writes it for this app, without its header. */
    assemble({ config, readApp }) {
      const profiles = list(config.profiles ?? DEFAULT_PROFILES).map(
        (entry) => {
          const { name, scope } = named(entry, 'name')
          const text = read(`standard/profiles/${name}.md`)
          return text === null ? null : parseProfile({ text, scope })
        },
      )
      const locals = list(config.local).map((entry) => {
        const { path, scope } = named(entry, 'path')
        const text = readApp(path)
        return text === null ? null : parseProfile({ text, scope })
      })
      const names = [...profiles, ...locals].includes(null)
        ? null
        : referenceNames({
            profiles,
            extra: [
              ...list(config.references),
              ...locals.flatMap((profile) => profile.references),
            ],
          })
      const references = names?.map(reference)
      if (!references || references.includes(null)) return null
      return assemble({
        core: read('standard/core.md'),
        profiles: [...profiles, ...locals],
        references,
      })
    },
  }
}

/** Gives `use` a reader of releases that clones the standard when it is first asked. */
export async function withStandard(use, url = STANDARD) {
  const temp = mkdtempSync(join(tmpdir(), 'standards-release-'))
  const dir = join(temp, 'standard')
  let cloned = false
  try {
    return await use(({ version, sha }) => {
      if (!cloned) git(temp, ['clone', '-q', '--bare', url, dir])
      cloned = true
      return readRelease({ dir, main: 'main', version, sha })
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
