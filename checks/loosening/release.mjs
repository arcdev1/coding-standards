// Reads one release of the coding standard as data, to compare an app's copy with it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as runner from '../../scripts/standards-sync.mjs'
import { git, treeOf, tryGit } from './tree.mjs'

const STANDARD = 'https://github.com/arcdev1/coding-standards.git'
const DEFAULT_PROFILES = ['tanstack-start']

// The labels that the sync can write in another way for an app.
const LABEL = /\[(?:check: |waiting)[^\]\n]*\]/g

const list = (value) => [].concat(value ?? [])
const named = (entry, key) =>
  typeof entry === 'string' ? { [key]: entry } : entry

/**
 * A release, from a clone of the standard at `dir`: { read, filesOf, labelsWith }, or
 * { problem } when what the app names is no release. Everything on the standard's main was
 * merged by its owner, so a tag that somebody moved elsewhere is refused. `textsProblem`
 * stands in place of `filesOf` and `labelsWith` when this app's runner cannot give the texts.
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

  // An app copies the runner by hand, so it can be older than this check. That is a line on
  // the list, which can be approved: an import that fails would stop each pull request.
  if (!runner.filesFor)
    return {
      read,
      textsProblem:
        'scripts/standards-sync.mjs on the default branch is older than standards/loosening, and cannot say which text a sync writes. Copy the current one from the standard',
    }

  /**
   * What the sync makes the texts of one app from, as textsFor() takes it. Null when the app
   * names a profile or a reference that is not there. It throws, as the sync does, for a
   * check that is switched off wrongly.
   */
  function sourcesOf({ config, readApp }) {
    const profiles = list(config.profiles ?? DEFAULT_PROFILES).map((entry) => {
      const { name, scope } = named(entry, 'name')
      return { name, text: read(`standard/profiles/${name}.md`), scope }
    })
    const locals = list(config.local).map((entry) => {
      const { path, scope } = named(entry, 'path')
      return { text: readApp(path), scope }
    })
    if ([...profiles, ...locals].some(({ text }) => text === null)) return null
    const stacks = profiles.map(runner.parseProfile)
    const own = locals.map(runner.parseProfile)
    const references = runner
      .referenceNames({
        profiles: stacks,
        extra: [
          ...list(config.references),
          ...own.flatMap((profile) => profile.references),
        ],
      })
      .map((name) => read(`standard/references/${name}.md`))
    if (references.includes(null)) return null
    const checks = runner
      .checkNames({
        profiles: [...stacks, ...own],
        config: config.checks ?? {},
      })
      .map((name) => read(`checks/${name}/check.json`))
      // No label of this release names a check that the release does not have.
      .filter((manifest) => manifest !== null)
      .map((manifest) => JSON.parse(manifest))
    const core = read('standard/core.md')
    return { core, profiles, locals, references, checks }
  }

  return {
    read,
    /** The standard and its references as the sync writes them for this app: { file: text }. */
    filesOf(app) {
      const sources = sourcesOf(app)
      if (sources === null) return null
      return runner.filesFor({ texts: runner.textsFor(sources), version, sha })
    },
    /**
     * What the profile `name` changes in the labels that the app has without the profiles of
     * `added`: { checks, labels: [[from, to], …] }, where `checks` are those of the profile
     * that the app has. Null when that cannot be said.
     */
    labelsWith({ config, readApp, name, added }) {
      const sources = sourcesOf({ config, readApp })
      if (sources === null) return null
      const { profiles, locals, checks } = sources
      const bringsOf = (texts) =>
        texts.flatMap((text) => runner.parseProfile(text).checks)
      const old = profiles.filter((profile) => !added.includes(profile.name))
      const one = profiles.filter((profile) => profile.name === name)
      // A text that only a new profile names has no label that changes.
      const { references } = sourcesOf({
        config: { ...config, profiles: old, checks: {} },
        readApp,
      })
      const labelsOf = (here) => {
        const brought = new Set([
          ...bringsOf([...here, ...locals]),
          ...Object.keys(config.checks ?? {}),
        ])
        const texts = runner.textsFor({
          ...sources,
          profiles: here,
          references,
          checks: checks.filter((check) => brought.has(check.name)),
        })
        const all = [texts.core, ...texts.references.map(({ body }) => body)]
        return all.join('\n').match(LABEL) ?? []
      }
      const [before, after] = [old, [...old, ...one]].map(labelsOf)
      const brings = bringsOf(one)
      return {
        checks: checks
          .map((check) => check.name)
          .filter((check) => brings.includes(check)),
        labels: before
          .map((label, i) => [label, after[i]])
          .filter(([from, to]) => from !== to),
      }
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
