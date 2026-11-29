#!/usr/bin/env node
// build.mjs — builds the canonical repo's root CODING_STANDARDS.md (the core plus
// the tanstack-start profile) and the reference files that profile names
// (CODING_STANDARDS.<name>.md) from standard/, and checks every profile assembles.
//
// The root files are what consumers on the pre-profile runner fetch, and what a
// reader browsing this repo sees. They are build output: edit standard/, then run
// this.
//
//   node scripts/build.mjs           rebuild the root files
//   node scripts/build.mjs --check   fail if a root file is stale, a profile fails to
//                                    assemble against the core, or a profile names
//                                    a reference standard/references/ lacks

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
  parseProfile,
  parseReference,
  referenceFile,
  referenceNames,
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
// Every reference parses, including one no profile names yet.
for (const file of readdirSync(referenceDir).filter((f) => f.endsWith('.md')))
  loadReference(file.replace(/\.md$/, ''))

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
    `build:check OK — ${[...outputs.keys()].join(', ')} match standard/, and every profile assembles.`,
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
