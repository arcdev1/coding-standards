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

import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
const sharedCopies = readdirSync(checkDir).flatMap((name) => {
  const manifest = join(checkDir, name, 'check.json')
  if (!existsSync(manifest)) return []
  const { files } = JSON.parse(readFileSync(manifest, 'utf8'))
  return files
    .filter((file) => existsSync(join(sharedDir, file)))
    .map((file) => [
      `checks/${name}/${file}`,
      readFileSync(join(sharedDir, file), 'utf8'),
    ])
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
const ruleIds = readdirSync(checkDir)
  .map(loadCheck)
  .flatMap((check) => check.rules.map((rule) => rule.id))
const repeated = ruleIds.filter((id, i) => ruleIds.indexOf(id) !== i)
if (repeated.length > 0)
  throw new Error(`two checks define ${repeated.join(', ')}`)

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
    `build:check OK — ${[...outputs.keys()].join(', ')} match standard/, every profile assembles, and every check is sound.`,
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
