#!/usr/bin/env node
// build.mjs — builds the canonical repo's root CODING_STANDARDS.md (the core plus
// the tanstack-start profile) and the reference files that profile names
// (CODING_STANDARDS.<name>.md) from standard/, and checks every profile assembles.
//
// The root files are what consumers on the pre-profile runner fetch, and what a
// reader browsing this repo sees. They are build output: edit standard/, then run
// this.
//
//   node scripts/build.mjs           rebuild the root files, and the copy of each file
//                                    of scripts/shared/ in the checks that list it
//   node scripts/build.mjs --check   fail if a built file is stale, a profile fails to
//                                    assemble against the core, a profile names a
//                                    reference or a check that does not exist, or a
//                                    check's manifest does not match its folder
//
// Both fail when a check has a file of its own with the name of one in scripts/shared/, and
// when a file of a check imports what an app does not have (scripts/check-imports.mjs).
//
// Both fail when a rule has no label (scripts/labels.mjs), and when more rules wait for a
// check than in the last commit or, on a pull request, than on the base branch. A label
// that only gained `waiting` may raise the number, because it corrects a wrong label.

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { importProblems } from './check-imports.mjs'
import { judgeLabels, readLabels, relabelled } from './labels.mjs'
import {
  assemble,
  parseCheck,
  parseProfile,
  parseReference,
  PROFILE_CHECKS,
  referenceFile,
  referenceNames,
  REQUIRED_CHECKS,
} from './standards-sync.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const note = (from) =>
  `<!-- Built from ${from} by\n` +
  '     scripts/build.mjs. Edit those files, not this one. -->\n\n'

const core = readFileSync(join(ROOT, 'standard/core.md'), 'utf8')
const profileDir = join(ROOT, 'standard/profiles')
const referenceDir = join(ROOT, 'standard/references')
const loadProfile = (name) =>
  parseProfile({ text: readFileSync(join(profileDir, `${name}.md`), 'utf8') })
const loadReference = (name) => {
  const path = join(referenceDir, `${name}.md`)
  if (!existsSync(path))
    throw new Error(
      `a profile names reference "${name}", but ${path} is missing`,
    )
  const ref = parseReference({ text: readFileSync(path, 'utf8') })
  if (ref.name !== name)
    throw new Error(`standard/references/${name}.md is named "${ref.name}"`)
  return ref
}
const checkDir = join(ROOT, 'checks')
const sections = new Set(
  [...core.matchAll(/^#{2,3} (\d+(?:\.\d+)?)\.? /gm)].map((m) => m[1]),
)
// A file that more than one check needs has its original in scripts/shared/. Each check
// that lists it ships a copy, because the runner vendors a check's own folder alone.
const sharedDir = join(ROOT, 'scripts/shared')
// Each names its own place, and so do its copies. Without that, the build would write over a
// check's own file of the same name.
const isCopyOf = (file, text) => text.includes(`scripts/shared/${file}`)
for (const file of readdirSync(sharedDir))
  if (!isCopyOf(file, readFileSync(join(sharedDir, file), 'utf8')))
    throw new Error(
      `scripts/shared/${file} does not say where it is, so nobody can tell its copies from a check's own file. Write "The original is scripts/shared/${file} there" in the comment at its top, as the other files there do.`,
    )
const sharedCopies = readdirSync(checkDir).flatMap((name) => {
  const manifest = join(checkDir, name, 'check.json')
  if (!existsSync(manifest)) return []
  const { files } = JSON.parse(readFileSync(manifest, 'utf8'))
  return files
    .filter((file) => existsSync(join(sharedDir, file)))
    .map((file) => {
      const path = `checks/${name}/${file}`
      const there = join(ROOT, path)
      if (existsSync(there) && !isCopyOf(file, readFileSync(there, 'utf8')))
        throw new Error(
          `${path} has the name of scripts/shared/${file} and is no copy of it. Give it another name, or delete it when the check needs the shared one.`,
        )
      return [path, readFileSync(join(sharedDir, file), 'utf8')]
    })
})
// Before any check is read, because a check must hold every file it lists.
if (!process.argv.includes('--check'))
  for (const [file, text] of sharedCopies) writeFileSync(join(ROOT, file), text)

// A check's manifest is what consumers copy, wire in and cite, so it must match the
// folder, and each rule must name a section the core has.
function loadCheck(name) {
  const dir = join(checkDir, name)
  if (!existsSync(join(dir, 'check.json')))
    throw new Error(`a profile names check "${name}", but ${dir} is missing`)
  const check = parseCheck({
    text: readFileSync(join(dir, 'check.json'), 'utf8'),
    name,
  })
  const listed = ['check.json', ...check.files].sort().join(', ')
  const present = readdirSync(dir).sort().join(', ')
  if (listed !== present)
    throw new Error(
      `checks/${name}/check.json lists ${listed}; the folder has ${present}`,
    )
  for (const { id, section } of check.rules) {
    if (!/^standards\/[a-z][a-z-]+$/.test(id))
      throw new Error(`checks/${name}: "${id}" is not a rule ID`)
    if (!sections.has(section))
      throw new Error(
        `checks/${name}: ${id} cites §${section}, not in the core`,
      )
  }
  const wrong = check.files
    .filter((file) => /\.[cm]?[jt]s$/.test(file))
    .flatMap((file) =>
      importProblems({
        check,
        file,
        text: readFileSync(join(dir, file), 'utf8'),
      }),
    )
  if (wrong.length > 0) throw new Error(wrong.join('\n'))
  return check
}
// Root reference copies the build no longer produces.
const orphanReferences = () =>
  readdirSync(ROOT).filter(
    (f) => /^CODING_STANDARDS\.[\w-]+\.md$/.test(f) && !outputs.has(f),
  )
const referencesFor = (profiles) =>
  referenceNames({ profiles }).map(loadReference)

// Past this many lines, retro-style reviews ask for navigation pointers, and every
// review that reads the whole file pays for its length.
const LINE_BUDGET = 1000

// Every profile must assemble on its own; assemble() throws on an unknown slot, and
// loadReference() on a reference that does not exist.
for (const file of readdirSync(profileDir).filter((f) => f.endsWith('.md'))) {
  const name = file.replace(/\.md$/, '')
  const profiles = [loadProfile(name)]
  const references = referencesFor(profiles)
  profiles[0].checks.forEach(loadCheck)
  const lines = assemble({ core, profiles, references }).split('\n').length
  const over =
    lines > LINE_BUDGET
      ? `  (warning: over the ${LINE_BUDGET}-line budget)`
      : ''
  const refs = references.length
    ? `  + ${references.map((r) => r.name).join(', ')}`
    : ''
  console.log(
    `  ${name.padEnd(16)} ${String(lines).padStart(5)} lines${over}${refs}`,
  )
}
// The runner holds which checks an app must have, so that --check needs no network.
const required = readdirSync(checkDir).filter(
  (name) => loadCheck(name).required,
)
const named = Object.fromEntries(
  readdirSync(profileDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => f.replace(/\.md$/, ''))
    .map((name) => [name, loadProfile(name).checks]),
)
for (const [list, held, real] of [
  ['PROFILE_CHECKS', PROFILE_CHECKS, named],
  ['REQUIRED_CHECKS', REQUIRED_CHECKS, required],
])
  if (JSON.stringify(held) !== JSON.stringify(real))
    throw new Error(
      `${list} in scripts/standards-sync.mjs is not what standard/ and checks/ say. Set it to ${JSON.stringify(real)}`,
    )

// Every reference parses, including one no profile names yet.
for (const file of readdirSync(referenceDir).filter((f) => f.endsWith('.md')))
  loadReference(file.replace(/\.md$/, ''))

// Every check is sound, and no two rules share an ID.
const checks = readdirSync(checkDir).map(loadCheck)
const ruleIds = checks.flatMap((check) => check.rules.map((rule) => rule.id))
const repeated = ruleIds.filter((id, i) => ruleIds.indexOf(id) !== i)
if (repeated.length > 0)
  throw new Error(`two checks define ${repeated.join(', ')}`)

// Every rule says what holds it, and the number that waits for a check only falls.
const markdownIn = (dir) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({
      file: `${dir}/${f}`,
      text: readFileSync(join(ROOT, dir, f), 'utf8'),
    }))
const { problems, labels } = judgeLabels({
  texts: [
    { file: 'standard/core.md', text: core },
    ...markdownIn('standard/profiles').map(({ file, text }) => ({
      file,
      text,
      checks: parseProfile({ text }).checks,
    })),
    ...markdownIn('standard/references').map((reference) => ({
      ...reference,
      isReference: true,
    })),
  ],
  checks,
})
const countWaiting = (list) => list.filter((label) => label.waiting).length
const waiting = countWaiting(labels)
const before = labelsBefore()
if (before) {
  const { corrected, weaker } = relabelled({ before, after: labels })
  if (waiting > countWaiting(before) + corrected)
    problems.push(
      `${waiting} rules wait for a check, and ${countWaiting(before)} did before.${corrected > 0 ? ` ${corrected} more may, because their words are the same and only their label was corrected.` : ''} A new rule has a check or is a judgment in the pull request that adds it (§5.4).`,
    )
  for (const { before: old, after } of weaker)
    console.log(
      `For the reviewer: ${after.file}:${after.line} has the same words and lost ${lostBy(old, after)}: "${after.words.slice(0, 60)}"`,
    )
}
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}

/** What a label said and does not say any more. */
function lostBy(old, now) {
  const names = old.checks.filter((name) => !now.checks.includes(name))
  return [...names, ...(old.waiting && !now.waiting ? ['waiting'] : [])].join(
    ', ',
  )
}

/**
 * The labels of the last commit or, on a pull request, of the base branch. There CI checks
 * out a merge, whose first parent is the base that it was made from. The branch itself may
 * have moved on since. Null when nothing there can set a limit.
 */
function labelsBefore() {
  const git = (...args) =>
    execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' })
  const { GITHUB_BASE_REF: branch, GITHUB_REF: ref = '' } = process.env
  if (!branch && !existsSync(join(ROOT, '.git'))) {
    console.log(
      'There is no git here, so the number of rules that wait for a check has no limit.',
    )
    return null
  }
  let commit = 'HEAD'
  if (branch) {
    const [, parent] = /^refs\/pull\/\d+\/merge$/.test(ref)
      ? (git('cat-file', 'commit', 'HEAD').match(/^parent (\w+)$/m) ?? [])
      : []
    git('fetch', '--quiet', '--depth=1', 'origin', parent ?? branch)
    commit = 'FETCH_HEAD'
  }
  const labels = git('ls-tree', '-r', '--name-only', commit, 'standard')
    .split('\n')
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => readLabels(git('show', `${commit}:${file}`)).labels)
  // A commit from before the labels sets no limit.
  return labels.length === 0 ? null : labels
}

const profiles = [loadProfile('tanstack-start')]
const references = referencesFor(profiles)
const outputs = new Map([
  [
    'CODING_STANDARDS.md',
    note('standard/core.md + standard/profiles/tanstack-start.md') +
      assemble({ core, profiles, references }),
  ],
  ...references.map((r) => [
    referenceFile(r.name),
    note(`standard/references/${r.name}.md`) + r.body,
  ]),
  ...sharedCopies,
])

if (process.argv.includes('--check')) {
  const stale = [...outputs].filter(
    ([file, text]) =>
      !existsSync(join(ROOT, file)) ||
      readFileSync(join(ROOT, file), 'utf8') !== text,
  )
  if (stale.length > 0) {
    console.error(
      `${stale.map(([f]) => f).join(', ')} stale: run \`node scripts/build.mjs\` and commit.`,
    )
    process.exit(1)
  }
  const orphans = orphanReferences()
  if (orphans.length > 0) {
    console.error(
      `${orphans.join(', ')} no longer built from standard/: delete and commit.`,
    )
    process.exit(1)
  }
  console.log(
    `build:check OK — ${[...outputs.keys()].join(', ')} match standard/, every profile assembles, every check is sound, and every rule has a label. ${waiting} wait for a check.`,
  )
} else {
  for (const [file, text] of outputs) writeFileSync(join(ROOT, file), text)
  for (const file of orphanReferences()) {
    rmSync(join(ROOT, file))
    console.log(
      `build — removed ${file}, which tanstack-start no longer names.`,
    )
  }
  console.log(
    `build — wrote ${[...outputs.keys()].join(', ')} (core + tanstack-start).`,
  )
}
