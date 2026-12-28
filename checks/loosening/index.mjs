// Prints what this branch loosens, on a developer's machine and in CI. It fails nothing: a
// change could edit this file as well. The approval job (standards-approval.yml) is what
// asks for the owner's yes.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { APPROVAL_FILE, compare, exceptionsIn } from './compare.mjs'
import {
  changesBetween,
  git,
  treeOf,
  tryGit,
  withWorkingTree,
} from './tree.mjs'

export async function run({ app, parseProfile, print = console.log }) {
  const root = tryGit(app, ['rev-parse', '--show-toplevel'])
  if (root === null)
    throw new Error(
      `git gives no answer in ${app}, so nobody can say what this change loosens`,
    )
  const head = tryGit(root, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  const trunk = head?.replace('refs/remotes/', '') ?? 'origin/main'
  const base = tryGit(root, ['merge-base', trunk, 'HEAD'])
  if (!base) {
    print(
      `loosening: compared nothing, because ${trunk} or its history is not here. Fetch it (in CI: fetch-depth: 0) to see what this change loosens.`,
    )
    return { findings: [] }
  }
  await withWorkingTree(root, async ({ commit, env }) => {
    const after = treeOf({ dir: root, commit, env })
    const { blocked, notes } = await compare({
      before: treeOf({ dir: root, commit: base }),
      after,
      changes: changesBetween({ dir: root, before: base, after: commit, env }),
      parseProfile,
    })
    if (blocked.length > 0) {
      const hasJob = treeOf({
        dir: root,
        commit: git(root, ['rev-parse', trunk]).trim(),
      }).files.some((file) => APPROVAL_FILE.test(file))
      print(
        `loosening: compared with ${trunk}, this change loosens the coding standard's guards. Only the owner approves that.`,
      )
      for (const line of blocked) print(`  - ${line}`)
      print(
        hasJob
          ? 'The approval job says on the pull request how to approve it.'
          : 'No approval job here: ask the owner before you merge.',
      )
    }
    if (notes.length > 0) {
      print('loosening: changed, and it may loosen nothing:')
      for (const line of notes) print(`  - ${line}`)
    }
  })
  return { findings: [] }
}

/**
 * The exceptions in the files of `app`, and how many there are of each rule and kind.
 * `standards-sync.mjs --exceptions` prints it.
 */
export function exceptionsOf({ app }) {
  const isFile = (file) =>
    statSync(join(app, file), { throwIfNoEntry: false })?.isFile() ?? false
  const listed = git(app, ['ls-files', '-zco', '--exclude-standard'])
  const files = listed.split('\0').filter((file) => file && isFile(file))
  const known = new Set(files)
  const read = (file) =>
    known.has(file) ? readFileSync(join(app, file), 'utf8') : null
  const exceptions = exceptionsIn({ files, read })
  const groups = Map.groupBy(exceptions, ({ rule, kind }) => `${rule}\n${kind}`)
  const counts = [...groups.values()].map((all) => ({
    ...{ rule: all[0].rule, kind: all[0].kind, count: all.length },
  }))
  return { counts, exceptions }
}
