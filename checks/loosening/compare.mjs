// Says how a change loosens the coding standard's guards. It compares two trees and runs
// nothing from either.
//
// `blocked` holds the loosenings, one line each, which only the owner approves. `notes`
// holds what changed and may or may not loosen something: it is printed and blocks nothing.
import { posix } from 'node:path'

import { ciChanges, readCi } from './ci.mjs'
import {
  calledScripts,
  checksLess,
  commandText,
  gateCommands,
  sameCommand,
} from './commands.mjs'
import { isTestConfig, testSettingChanges } from './test-settings.mjs'

const GATE_SCRIPTS = ['check', 'lint', 'typecheck', 'test', 'standards:check']
const RUNNER = 'scripts/standards-sync.mjs'
const DEFAULT_PROFILES = ['tanstack-start']
export const APPROVAL_FILE =
  /^\.(github|gitea)\/workflows\/standards-approval\.yml$/
const SHIPPED_APPROVAL_FILE = 'checks/loosening/standards-approval.yml'

const json = (tree, file) => {
  const text = tree.read(file)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${file} is not valid JSON, so it cannot be compared`)
  }
}
const quote = (reason) => (reason ? ` Reason given: "${reason}"` : '')
const lf = (text) => text?.replace(/\r\n/g, '\n') ?? null

/** Each folder that holds a vendored standard, '' for the root, on either side. */
export function appFolders(...trees) {
  const folders = trees.flatMap(({ files }) =>
    files
      .filter((file) => /(^|\/)\.standards-version$/.test(file))
      .map((file) => file.slice(0, -'.standards-version'.length)),
  )
  return [...new Set(folders)].sort()
}

/** What one side says of the standard in the app at `folder`. */
function readApp({ tree, folder }) {
  const meta = json(tree, `${folder}.standards-version`)
  const config = json(tree, `${folder}.standards.json`) ?? {}
  const baseline = json(tree, `${folder}standards-baseline.json`) ?? {}
  const names = Object.keys(meta?.checks ?? {})
  const manifests = Object.fromEntries(
    names.flatMap((name) => {
      const manifest = json(tree, `${folder}standards/${name}/check.json`)
      return manifest ? [[name, manifest]] : []
    }),
  )
  return {
    meta,
    checks: config.checks ?? {},
    profiles: (config.profiles ?? DEFAULT_PROFILES).map((p) => p.name ?? p),
    adopted: baseline.adopted ?? {},
    seeded: baseline.seeded ?? {},
    exempt: baseline.exempt ?? [],
    manifests,
    rules: new Set(
      Object.values(manifests).flatMap(({ rules }) =>
        rules.map(({ id }) => id),
      ),
    ),
    scripts: json(tree, `${folder}package.json`)?.scripts ?? {},
  }
}

// ---- the baseline ----

const PLACE = / -> |#/

/** `at` with each file it names put back to the name it had before the change. */
function placeBefore({ at, folder, renamed }) {
  const [file] = at.split('#')
  const name = at.slice(file.length)
  return (
    file
      .split(' -> ')
      .map((path) => {
        const old = renamed.get(folder + path)
        return old?.startsWith(folder) ? old.slice(folder.length) : path
      })
      .join(' -> ') + name
  )
}

/** { rule: { place: count } } of one side. A rename can put two places in one. */
function allowed({ seeded, place }) {
  return Object.fromEntries(
    Object.entries(seeded).map(([rule, entries]) => {
      const counts = {}
      for (const [at, count] of Object.entries(entries)) {
        const { key } = place(at)
        counts[key] = { count: (counts[key]?.count ?? 0) + count, at }
      }
      return [rule, counts]
    }),
  )
}

function baselineChanges({ before, after, folder, changes }) {
  const same = (at) => ({ key: at })
  const mapped = (at) => ({
    key: placeBefore({ at, folder, renamed: changes.renamed }),
  })
  const was = allowed({ seeded: before.seeded, place: same })
  const is = allowed({ seeded: after.seeded, place: mapped })
  const lines = []
  for (const [rule, counts] of Object.entries(is)) {
    // A rule that nothing held the app to before is recorded for the first time.
    const isNew = !before.rules.has(rule) && !(rule in before.adopted)
    for (const [key, { count, at }] of Object.entries(counts)) {
      const more = count - (was[rule]?.[key]?.count ?? 0)
      if (more <= 0) continue
      const edited = at
        .split(PLACE)
        .some((path) => changes.changed.has(folder + path))
      if (isNew && !(edited && /(^|\/)src\//.test(folder + at))) continue
      lines.push(
        `${rule}: ${at}, ${more} more${isNew ? ' (a new rule, in a file that this change edits)' : ''}`,
      )
    }
  }
  for (const [rule, total] of Object.entries(before.adopted))
    if (after.adopted[rule] > total)
      lines.push(
        `${rule}: its total in standards-baseline.json went from ${total} to ${after.adopted[rule]}`,
      )
  for (const rule of Object.keys(before.adopted))
    if (!(rule in after.adopted) && after.rules.has(rule))
      lines.push(
        `${rule}: gone from standards-baseline.json, so the next --baseline records every violation as old`,
      )

  const exempted = (entries, place) => {
    const found = new Map()
    for (const { rule, at, count = 1, reason } of entries) {
      const key = `${rule}\n${place(at).key}`
      const last = found.get(key)
      found.set(key, {
        rule,
        at,
        count: count + (last?.count ?? 0),
        reason: last ? `${last.reason}; ${reason}` : reason,
      })
    }
    return found
  }
  const old = exempted(before.exempt, same)
  for (const [key, entry] of exempted(after.exempt, mapped)) {
    const { rule, at, count, reason } = entry
    const last = old.get(key)
    const what = !last
      ? `new exemption${count > 1 ? ` for ${count}` : ''}`
      : count > last.count
        ? `exemption for ${count - last.count} more`
        : reason !== last.reason
          ? 'exemption with another reason'
          : null
    if (what) lines.push(`${rule}: ${at}, ${what}.${quote(reason)}`)
  }
  return { lines, notes: [] }
}

// ---- checks and their settings ----

function checkChanges({ before, after }) {
  const lines = []
  for (const name of before.profiles)
    if (!after.profiles.includes(name))
      lines.push(`profile ${name}: dropped, with its rules and checks`)
  const isOff = ({ checks }, name) => checks[name]?.off !== undefined
  for (const [name, { off }] of Object.entries(after.checks))
    if (off !== undefined && !isOff(before, name))
      lines.push(`${name}: off.${quote(off)}`)
  if (after.meta)
    for (const name of Object.keys(before.meta?.checks ?? {}))
      if (!(name in (after.meta.checks ?? {})) && !isOff(after, name))
        lines.push(`${name}: gone from .standards-version`)
  return { lines, notes: [] }
}

const isMap = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The parts of a setting that can come and go on their own. */
function parts(value) {
  if (value === undefined) return []
  if (Array.isArray(value)) return value.map((entry) => JSON.stringify(entry))
  if (isMap(value))
    return Object.entries(value).map(
      ([key, entry]) => `${JSON.stringify(key)}: ${JSON.stringify(entry)}`,
    )
  return [JSON.stringify(value)]
}

/** True when the check's manifest describes the setting: "guards (…): …", "out, schema: …". */
const describes = (manifest, key) =>
  (manifest?.settings ?? []).some((text) =>
    text
      .split(/[:(]/)[0]
      .split(',')
      .some((name) => name.trim() === key),
  )

function settingChanges({ before, after }) {
  const lines = []
  const notes = []
  for (const [name, settings] of Object.entries(after.checks)) {
    const old = before.checks[name] ?? {}
    const keys = new Set([...Object.keys(settings), ...Object.keys(old)])
    keys.delete('off')
    if (settings.off !== undefined) continue
    for (const key of keys) {
      const [was, is] = [parts(old[key]), parts(settings[key])]
      const added = is.filter((part) => !was.includes(part))
      const removed = was.filter((part) => !is.includes(part))
      if (added.length + removed.length === 0) continue
      // `"tightens": { "guards": "removed" }` in check.json: taking a guard away only
      // makes the check stricter.
      const tightens = before.manifests[name]?.tightens?.[key]
      if (tightens === 'added' && removed.length === 0) continue
      if (tightens === 'removed' && added.length === 0) continue
      const text = `${name}: setting ${key}${added.length ? `, added ${added.join(', ')}` : ''}${removed.length ? `, removed ${removed.join(', ')}` : ''}`
      // The check, or this setting of it, came with the release the change adopts.
      const isNew = !describes(before.manifests[name], key)
      ;(isNew ? notes : lines).push(text)
    }
  }
  for (const [name, old] of Object.entries(before.checks))
    if (!(name in after.checks) && old.off === undefined)
      for (const [key, value] of Object.entries(old))
        if (before.manifests[name]?.tightens?.[key] !== 'removed')
          lines.push(
            `${name}: setting ${key}, removed ${parts(value).join(', ')}`,
          )
  return { lines, notes }
}

// ---- the standard's own files ----

const numbers = (version) => version.split('.').map(Number)
function isLower(a, b) {
  const [x, y] = [numbers(a), numbers(b)]
  const at = x.findIndex((n, i) => n !== y[i])
  return at !== -1 && x[at] < y[at]
}

const body = (text) => {
  const plain = lf(text)
  const end = plain?.indexOf('-->\n\n') ?? -1
  return plain?.startsWith('<!--\n  GENERATED') && end !== -1
    ? plain.slice(end + 5)
    : plain
}

/** Where a vendored file comes from in the standard's repository, or null. */
function sourceOf(file) {
  if (file === RUNNER) return RUNNER
  const [, check] = file.match(/^standards\/(.+)$/) ?? []
  return check ? `checks/${check}` : null
}

/**
 * Compares the vendored files with the release that .standards-version names. `standard`
 * is asked only when one of them changed: ({ version, sha }) => { read, reference,
 * assemble }, or { problem }.
 */
async function ownFileChanges(input) {
  const { trees, before, after, folder, changes, standard } = input
  if (before.meta === null) return { lines: [], notes: [] }
  if (after.meta === null)
    return {
      lines: ['the coding standard is gone: no .standards-version'],
      notes: [],
    }
  const [old, now] = [before.meta.version, after.meta.version]
  if (isLower(now, old))
    return {
      lines: [`the coding standard went from ${old} to ${now}`],
      notes: [],
    }

  const own = trees.after.files
    .filter((file) => file.startsWith(folder))
    .map((file) => file.slice(folder.length))
  const vendored = own.filter((file) => sourceOf(file) !== null)
  const texts = own.filter((file) =>
    /^CODING_STANDARDS(\.[\w-]+)?\.md$/.test(file),
  )
  const approval = trees.after.files.filter((file) => APPROVAL_FILE.test(file))
  const isUpdate = before.meta.sha !== after.meta.sha
  const lines = []
  for (const file of trees.before.files)
    if (
      (APPROVAL_FILE.test(file) || file === folder + RUNNER) &&
      !trees.after.files.includes(file)
    )
      lines.push(`${file} is gone`)
  const touched = (file) => isUpdate || changes.changed.has(file)
  const compared = [
    ...vendored.filter((file) => touched(folder + file)),
    ...texts.filter((file) => touched(folder + file)),
    ...approval.filter(touched),
  ]
  if (compared.length === 0) return { lines, notes: [] }
  const release = await standard?.(after.meta)
  if (!release)
    return {
      lines,
      notes: [
        `${compared.length} files of the standard changed, and only the approval job compares them with the release`,
      ],
    }
  if (release.problem) return { lines: [...lines, release.problem], notes: [] }
  const differs = (file) =>
    lines.push(`${file} differs from the standard's release ${now}`)
  for (const file of compared) {
    if (APPROVAL_FILE.test(file)) {
      if (
        lf(trees.after.read(file)) !== lf(release.read(SHIPPED_APPROVAL_FILE))
      )
        differs(file)
    } else if (sourceOf(file)) {
      const text = trees.after.read(folder + file)
      if (lf(text) !== lf(release.read(sourceOf(file)))) differs(folder + file)
    } else {
      const [, name] = file.match(/^CODING_STANDARDS\.([\w-]+)\.md$/) ?? []
      const text = body(trees.after.read(folder + file))
      const wanted = name
        ? release.reference(name)
        : release.assemble({
            config: json(trees.after, `${folder}.standards.json`) ?? {},
            readApp: (path) => trees.after.read(posix.join(folder, path)),
          })
      if (text !== wanted) differs(folder + file)
    }
  }
  return { lines, notes: [] }
}

// ---- gate scripts ----

function scriptChanges({ before, after, trees, folder }) {
  const lines = []
  const notes = []
  const ciText = trees.before.files
    .filter((file) => /^\.(github|gitea)\/.*\.(ya?ml|sh)$/.test(file))
    .map((file) => trees.before.read(file))
    .join('\n')
  const called = calledScripts({ text: ciText, scripts: before.scripts })
  for (const name of new Set([...GATE_SCRIPTS, ...called])) {
    const [was, is] = [before.scripts[name], after.scripts[name]]
    if (was === undefined || was === is) continue
    if (is === undefined) {
      // For any other script, the comparison of what CI runs says it.
      if (GATE_SCRIPTS.includes(name))
        lines.push(`script ${name}: gone from ${folder}package.json`)
      continue
    }
    const read = ({ scripts, tree }) =>
      gateCommands({
        text: scripts[name],
        scripts,
        readShell: (path) => tree.read(posix.join(folder, path)),
      })
    const old = read({ scripts: before.scripts, tree: trees.before })
    const now = read({ scripts: after.scripts, tree: trees.after })
    for (const command of old) {
      const same = now.filter(({ tool }) => tool === command.tool)
      if (same.some((other) => sameCommand(command, other) && !other.ignored))
        continue
      const text = commandText(command)
      if (same.length === 0) {
        lines.push(`script ${name}: no longer runs \`${text}\``)
        continue
      }
      const reasons = same.map((other) =>
        checksLess({ before: command, after: other }),
      )
      const change = `script ${name}: \`${text}\` is now \`${commandText(same[0])}\``
      if (reasons.includes(null)) notes.push(change)
      else lines.push(`${change}: ${reasons[0]}`)
    }
  }
  return { lines, notes }
}

// ---- all of it ----

/**
 * What a change loosens. `before` and `after` are trees, `changes` is what git says of the
 * two, and `standard` reads a release of the coding standard.
 */
export async function compare({ before, after, changes, standard }) {
  const trees = { before, after }
  const results = []
  const scripts = { before: {}, after: {} }
  const folders = appFolders(before, after)
  for (const folder of folders) {
    const app = {
      trees,
      folder,
      changes,
      standard,
      before: readApp({ tree: before, folder }),
      after: readApp({ tree: after, folder }),
    }
    Object.assign(scripts.before, app.before.scripts)
    Object.assign(scripts.after, app.after.scripts)
    const ofApp = [
      baselineChanges(app),
      checkChanges(app),
      settingChanges(app),
      await ownFileChanges(app),
      scriptChanges(app),
    ]
    // A repository with several apps says which one each line is about.
    const name = folders.length > 1 ? `${folder || './'} ` : ''
    results.push(
      ...ofApp.map(({ lines, notes }) => ({
        lines: lines.map((line) => name + line),
        notes: notes.map((note) => name + note),
      })),
    )
  }

  // A script whose own text changed is told above. Here both sides read the old text, so
  // only what CI calls can differ.
  const called = { ...scripts.after, ...scripts.before }
  const skip = (file) => APPROVAL_FILE.test(file)
  results.push(
    ciChanges({
      before: readCi({ tree: before, scripts: called, skip }),
      after: readCi({ tree: after, scripts: called, skip }),
    }),
  )
  for (const file of before.files.filter(isTestConfig)) {
    const now = after.read(file)
    if (now !== null && now !== before.read(file))
      results.push(
        testSettingChanges({ file, before: before.read(file), after: now }),
      )
  }
  const unique = (key) => [...new Set(results.flatMap((found) => found[key]))]
  return { blocked: unique('lines'), notes: unique('notes') }
}
