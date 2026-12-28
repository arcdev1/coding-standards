// Says how a change loosens the coding standard's guards. It compares two trees and runs
// nothing from either.
//
// `blocked` holds the loosenings, one line each, which only the owner approves. `notes`
// holds what changed and may or may not loosen something: it is printed and blocks nothing.
import { posix } from 'node:path'

import { ciChanges, readCi, runTexts, startedBy } from './ci.mjs'
import { commentChanges, silencersIn } from './comments.mjs'
import {
  calledScripts,
  checksLess,
  commandText,
  gateCommands,
  isExplained,
  sameCommand,
  toolText,
} from './gate-commands.mjs'
import { denyChanges } from './deny-rules.mjs'
import { entryChanges } from './entry-changes.mjs'
import { hookChanges } from './hook-changes.mjs'
import { ignoreListChanges } from './ignore-lists.mjs'
import { contentOf, given, kindOf, plain } from './text.mjs'
import { toolConfigChanges } from './tool-configs.mjs'
import { changesBetween, treeOf } from './tree.mjs'

const GATE_SCRIPTS = ['check', 'lint', 'typecheck', 'test', 'standards:check']
const RUNNER = 'scripts/standards-sync.mjs'
const TEXT = /^CODING_STANDARDS(\.[\w-]+)?\.md$/
// The files of the standard in an app, and the app's answers to it.
const NAMES =
  /^(CODING_STANDARDS(\.[\w-]+)?\.md|scripts\/standards-sync\.mjs|standards\/.+|\.standards(\.json|-version)|standards-baseline\.json)$/
const ANY_CASE = new RegExp(NAMES, 'i')
/** As a disk that ignores case reads a path: some letters are the same only in capitals. */
const fold = (path) => path.toUpperCase().toLowerCase()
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

/** What TanStack Router writes. No other generated file is left out by its name. */
const GENERATED = /(^|\/)routeTree\.gen\.ts$/
const quote = (reason) => (reason ? ` Reason given: "${reason}"` : '')
// Files that decide what a gate finds, in a form this program cannot judge.
const UNREAD = new RegExp(
  [
    String.raw`(^|/)(eslint|prettier|stylelint|knip|drizzle)\.config\.[cm]?[jt]s$`,
    String.raw`(^|/)\.(prettier|stylelint|oxlint)rc(\.\w+)?$`,
    String.raw`(^|/)(biome|knip)\.jsonc?$`,
    String.raw`(^|/)(tsconfig[\w.-]*\.json|\.npmrc|\.pnpmfile\.c?js|pnpm-workspace\.yaml)$`,
  ].join('|'),
)
/** True for a file that a change adds or edits, or that arrives by a rename alone. */
const isTouched = ({ changed, renamed }, file) =>
  changed.has(file) || renamed.has(file)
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
    config,
    checks: config.checks ?? {},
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

const PLACE = / <?-> |#/
// A place that ends in `/` is a folder. The files there that an agent loads count together.
// A `.claude` or a `rules` without more is a link.
const AGENT_FILE =
  /^(|.*?\/)(?:(?:\.claude\/)?(?:AGENTS|CLAUDE)\.md|CLAUDE\.local\.md|\.claude(?:\/rules(?:\/.*)?)?)$/
const agentFolderOf = (file) => AGENT_FILE.exec(file)?.[1]

/** The path from the root of the repository. The app's own folder is `./`. */
const inRepository = (folder, path) => folder + (path === './' ? '' : path)

/**
 * The folder that moved to `now` whole: `now` holds each agent file it had, and no other. New
 * text beside a file that moved brings no entry, so the owner sees it.
 */
function folderBefore({ now, renamed, trees }) {
  const agentFiles = ({ files }, folder) =>
    files.filter((file) => agentFolderOf(file) === folder)
  const here = agentFiles(trees.after, now)
  const old = agentFolderOf(renamed.get(here[0]) ?? '')
  if (old === undefined) return undefined
  const there = agentFiles(trees.before, old)
  const isWhole =
    there.length === here.length &&
    here.every((file) => there.includes(renamed.get(file)))
  return isWhole ? old : undefined
}

/** The name that `path`, a file or a folder of the app, had before the change. */
function nameBefore({ path, folder, renamed, trees }) {
  const now = inRepository(folder, path)
  const old = path.endsWith('/')
    ? folderBefore({ now, renamed, trees })
    : renamed.get(now)
  return old?.startsWith(folder) ? old.slice(folder.length) || './' : path
}

/** `at` with each file it names put back to the name it had before the change. */
function placeBefore({ at, ...change }) {
  const [file] = at.split('#')
  const name = at.slice(file.length)
  // A pair with no direction has its files in order, so a new name can turn it round.
  const isPair = file.includes(' <-> ')
  const arrow = isPair ? ' <-> ' : ' -> '
  const old = file.split(arrow).map((path) => nameBefore({ path, ...change }))
  return (isPair ? old.sort() : old).join(arrow) + name
}

/** True when the change gives new content to `path`, or to an agent file of that folder. */
function isEdited({ path, folder, changed }) {
  const now = inRepository(folder, path)
  if (!path.endsWith('/')) return changed.has(now)
  return [...changed].some((file) => agentFolderOf(file) === now)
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

function baselineChanges({ before, after, folder, changes, trees }) {
  const same = (at) => ({ key: at })
  const mapped = (at) => ({
    key: placeBefore({ at, folder, renamed: changes.renamed, trees }),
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
        .some((path) => isEdited({ path, folder, changed: changes.changed }))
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
        kind: last && !last.kind ? null : kindOf(reason),
      })
    }
    return found
  }
  const exceptions = []
  const old = exempted(before.exempt, same)
  for (const [key, entry] of exempted(after.exempt, mapped)) {
    const { rule, at, count, reason, kind } = entry
    const last = old.get(key)
    const what = !last
      ? `new exemption${count > 1 ? ` for ${count}` : ''}`
      : count > last.count
        ? `exemption for ${count - last.count} more`
        : reason !== last.reason
          ? 'exemption with another reason'
          : null
    if (what)
      exceptions.push({
        line: `${rule}: ${at}, ${what}.${given(reason, kind)}`,
        kind,
        // The entry says nothing of the code, so its yes holds in this pull request only.
        keys: [],
      })
  }
  return { lines, notes: [], exceptions }
}

// ---- the app's own answers in .standards.json ----

const asList = (value) =>
  value === undefined || value === null ? [] : [].concat(value)

function configChanges({ before, after }) {
  const lines = []
  const notes = []
  const [was, is] = [before.config, after.config]
  const show = (value) =>
    value === undefined ? 'not set' : JSON.stringify(value)
  // Every approval after the merge belongs to this account.
  if (was.owner !== is.owner)
    lines.push(
      `owner in .standards.json: was ${show(was.owner)} and is ${show(is.owner)}`,
    )
  const [old, now] = [was, is].map((config) =>
    asList(config.references).map(show),
  )
  for (const entry of old)
    if (!now.includes(entry))
      lines.push(`references in .standards.json: dropped ${entry}`)
  for (const entry of now)
    if (!old.includes(entry))
      notes.push(`references in .standards.json: added ${entry}`)
  return { lines, notes }
}

// ---- the profiles: those of the standard, and the app's own ----

/**
 * What the entries of one profile cover, in words that differ whenever the scopes do: a
 * folder stands in quotes, so none can read as the whole app.
 */
const coverOf = (entries) =>
  [
    ...new Set(
      entries.map(({ scope }) =>
        scope ? JSON.stringify(scope) : 'the whole app',
      ),
    ),
  ]
    .sort()
    .join(' and ')

/** The entries of `list` by the profile that `keyOf` names: a profile may stand there twice. */
function byProfile(list, keyOf) {
  const found = new Map()
  for (const entry of list) {
    const key = keyOf(entry)
    found.set(key, [...(found.get(key) ?? []), entry])
  }
  return found
}

const listed = (kind, names) =>
  names.length > 0 ? `the ${kind} ${names.join(', ')}` : `no ${kind}`

/**
 * A profile decides where a label says `waiting`: by the checks and the references that it
 * lists, and by the part of the app that it covers.
 */
async function standardProfileChanges({
  before,
  after,
  trees,
  folder,
  standard,
}) {
  const lines = []
  const notes = []
  const [was, is] = [before, after].map(({ config }) =>
    byProfile(
      asList(config.profiles ?? DEFAULT_PROFILES).map((entry) =>
        typeof entry === 'string' ? { name: entry } : entry,
      ),
      ({ name }) => name,
    ),
  )
  for (const [name, entries] of was) {
    if (!is.has(name))
      lines.push(`profile ${name}: dropped, with its rules and checks`)
    else if (coverOf(is.get(name)) !== coverOf(entries))
      lines.push(
        `profile ${name}: it covered ${coverOf(entries)} and now covers ${coverOf(is.get(name))}`,
      )
  }
  const added = [...is.keys()].filter((name) => !was.has(name))
  if (added.length === 0 || after.meta === null) return { lines, notes }
  const release = await standard?.(after.meta)
  for (const name of added) {
    const start = `profile ${name}: added. It covers ${coverOf(is.get(name))}`
    const which = 'which labels of the standard that changes'
    if (release === undefined) {
      notes.push(`${start}, and only the approval job says ${which}`)
      continue
    }
    const change = release.labelsWith?.({
      config: after.config,
      readApp: (path) => trees.after.read(posix.join(folder, path)),
      name,
      added,
    })
    if (!change) lines.push(`${start}, and nobody can say here ${which}`)
    else if (change.labels.length > 0) {
      const { checks, labels } = change
      const [from, to] = labels[0]
      const count = `${labels.length} label${labels.length > 1 ? 's' : ''}`
      lines.push(
        `${start}, and brings ${listed('checks', checks)}. That changes ${count} of the standard, such as ${from} to ${to}`,
      )
    }
  }
  return { lines, notes }
}

/** What a local profile lists in its front matter. */
const LISTS = ['checks', 'references']

/**
 * The app's own profiles on one side, by their path in the repository. `lists` is null when
 * nobody can say them: with a `problem` in the profile, or without `parseProfile`, which a
 * runner from before 6.4 does not give.
 */
function ownProfiles({ tree, config, folder, parseProfile }) {
  const entries = asList(config.local).map((entry) =>
    typeof entry === 'string' ? { path: entry } : entry,
  )
  const listsOf = (text) => {
    if (text !== null && !parseProfile) return { lists: null }
    try {
      const profile = text === null ? {} : parseProfile({ text })
      const sorted = (kind) => [...new Set(profile[kind])].sort()
      return {
        lists: Object.fromEntries(LISTS.map((kind) => [kind, sorted(kind)])),
      }
    } catch (err) {
      return { lists: null, problem: err.message }
    }
  }
  const profiles = new Map()
  for (const [path, same] of byProfile(entries, (entry) =>
    posix.join(folder, entry.path),
  )) {
    const text = tree.read(path)
    profiles.set(path, {
      text,
      cover: coverOf(same),
      isPart: same.some(({ scope }) => scope),
      ...listsOf(text),
    })
  }
  return profiles
}

function ownProfileChanges(input) {
  const { before, after, trees, folder, changes, parseProfile } = input
  const lines = []
  const notes = []
  const [was, is] = [
    [trees.before, before],
    [trees.after, after],
  ].map(([tree, { config }]) =>
    ownProfiles({ tree, config, folder, parseProfile }),
  )
  const left = new Set([...was.keys()].filter((path) => !is.has(path)))
  /** The path that a profile had before: its own, or the one that it moved from. */
  const pathBefore = (path) => {
    if (was.has(path)) return path
    const from = [...left].find(
      (old) =>
        changes.renamed.get(path) === old ||
        (was.get(old).text !== null &&
          lf(was.get(old).text) === lf(is.get(path).text)),
    )
    left.delete(from)
    return from
  }
  /** What stands in the lists of `a` and not in those of `b`, in words: '' for nothing. */
  const extra = (a, b) =>
    LISTS.flatMap((kind) => {
      const names = a[kind].filter((name) => !b[kind].includes(name))
      return names.length > 0 ? listed(kind, names) : []
    }).join(' and ')
  const unread = 'and this program does not judge its text'
  for (const [path, { text, cover, isPart, lists, problem }] of is) {
    const name = `local profile ${path}`
    const from = pathBefore(path)
    if (from === undefined) {
      notes.push(`${name}: added, ${unread}`)
      const what = problem
        ? `, and nobody can say which checks and references it lists: ${problem} (${contentOf(text)})`
        : lists
          ? `, and lists ${LISTS.map((kind) => listed(kind, lists[kind])).join(' and ')}`
          : ''
      const isEmpty = LISTS.every((kind) => !lists?.[kind].length)
      if (isPart || problem || !isEmpty)
        lines.push(`${name}: added. It covers ${cover}${what}`)
      continue
    }
    if (from !== path) notes.push(`${name}: it was ${from}, ${unread}`)
    else if (isTouched(changes, path) || text === null)
      notes.push(`${path} changed, ${unread}`)
    const old = was.get(from)
    if (old.cover !== cover)
      lines.push(`${name}: it covered ${old.cover} and now covers ${cover}`)
    const why = problem ?? old.problem
    if (why && lf(old.text) !== lf(text))
      lines.push(
        `${name}: for ${cover}, nobody can say whether it lists other checks or references: ${why} (${contentOf(text ?? '')})`,
      )
    if (!lists || !old.lists) continue
    const more = extra(lists, old.lists)
    const less = extra(old.lists, lists)
    const what = [
      ...(more ? [`now lists ${more}`] : []),
      ...(less ? [`no longer lists ${less}`] : []),
    ]
    if (what.length > 0)
      lines.push(`${name}: for ${cover}, it ${what.join(', and ')}`)
  }
  for (const path of left)
    lines.push(`local profile ${path}: dropped, with its rules and checks`)
  return { lines, notes }
}

// ---- checks and their settings ----

function checkChanges({ before, after }) {
  const lines = []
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
      // The check, or this setting of it, came with the release the change adopts. One
      // that no check describes is no such setting. `"exceptions": ["entry"]` in check.json
      // names a setting that lets findings through, and the owner sees those all the same.
      const isNew =
        !describes(before.manifests[name], key) &&
        describes(after.manifests[name], key) &&
        !after.manifests[name].exceptions?.includes(key)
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

/** Where a vendored file comes from in the standard's repository, or null. */
function sourceOf(file) {
  if (file === RUNNER) return RUNNER
  const [, check] = file.match(/^standards\/(.+)$/) ?? []
  return check ? `checks/${check}` : null
}

/** True for a file that the sync writes, by its path in the app. */
const isOfStandard = (file) => sourceOf(file) !== null || TEXT.test(file)

/**
 * Compares the vendored files with the release that .standards-version names. `standard`
 * is asked only when one of them changed: ({ version, sha }) => { read, filesOf },
 * { read, textsProblem } or { problem }.
 */
async function ownFileChanges(input) {
  const { trees, before, after, folder, changes, standard } = input
  if (after.meta === null)
    return {
      lines:
        before.meta === null
          ? []
          : ['the coding standard is gone: no .standards-version'],
      notes: [],
    }
  const lines = []
  const [old, now] = [before.meta?.version, after.meta.version]
  if (old && isLower(now, old))
    lines.push(`the coding standard went from ${old} to ${now}`)

  for (const file of trees.after.files.filter((f) => isTouched(changes, f))) {
    const isOf = (path, start, names) =>
      path.startsWith(start) && names.test(path.slice(start.length))
    if (isOf(fold(file), fold(folder), ANY_CASE) && !isOf(file, folder, NAMES))
      lines.push(
        `${file}: a name of the standard in another case. A disk that ignores case puts it in the place of the real file (${contentOf(trees.after.read(file))})`,
      )
  }

  const ofApp = ({ files }) =>
    files
      .filter((file) => file.startsWith(folder))
      .map((file) => file.slice(folder.length))
      .filter(isOfStandard)
  const own = ofApp(trees.after)
  const isUpdate = before.meta?.sha !== after.meta.sha
  const touched = (file) => isUpdate || isTouched(changes, file)
  // Each file by its path in the repository. The job's own file belongs to no folder.
  const compared = [
    ...own.map((file) => folder + file),
    ...trees.after.files.filter((file) => APPROVAL_FILE.test(file)),
  ].filter(touched)
  const lost = ofApp(trees.before).filter((file) => !own.includes(file))
  for (const file of trees.before.files)
    if (APPROVAL_FILE.test(file) && !trees.after.files.includes(file))
      lines.push(`${file} is gone`)
  if (compared.length + lost.length === 0) return { lines, notes: [] }

  const release = await standard?.(after.meta)
  const canRead = release !== undefined && !release.problem
  const checks = Object.keys(after.meta.checks ?? {})
  // What the app must have: a folder that became a link, for one, has no files here.
  const wanted = checks.flatMap((name) => {
    const manifest = canRead && release.read(`checks/${name}/check.json`)
    if (!manifest) return []
    const { files } = JSON.parse(manifest)
    return ['check.json', ...files].map((file) => `standards/${name}/${file}`)
  })
  const isWanted = (file) => {
    if (file === RUNNER || file === 'CODING_STANDARDS.md') return true
    const [, name] = file.match(/^standards\/([^/]+)\//) ?? []
    return checks.includes(name) && !canRead
  }
  const missing = [...wanted, ...lost.filter(isWanted)].filter(
    (file) => !own.includes(file),
  )
  for (const file of new Set(missing)) lines.push(`${folder}${file} is gone`)
  if (compared.length === 0) return { lines, notes: [] }
  if (release === undefined)
    return {
      lines,
      notes: [
        `${compared.length} files of the standard changed, and only the approval job compares them with the release`,
      ],
    }
  const isText = (path) => TEXT.test(path.slice(folder.length))
  const problemOf = (path) =>
    release.problem ?? (isText(path) ? release.textsProblem : undefined)
  lines.push(...new Set(compared.map(problemOf).filter(Boolean)))

  let files
  const isAsReleased = (path) => {
    const text = trees.after.read(path)
    if (APPROVAL_FILE.test(path))
      return lf(text) === lf(release.read(SHIPPED_APPROVAL_FILE))
    const file = path.slice(folder.length)
    if (sourceOf(file)) return lf(text) === lf(release.read(sourceOf(file)))
    files ??=
      release.filesOf({
        config: after.config,
        readApp: (local) => trees.after.read(posix.join(folder, local)),
      }) ?? {}
    return lf(text) === files[file]
  }
  for (const path of compared) {
    const content = contentOf(trees.after.read(path))
    if (problemOf(path))
      lines.push(`${path} cannot be compared with a release (${content})`)
    else if (!isAsReleased(path))
      lines.push(
        `${path} differs from the standard's release ${now} (${content})`,
      )
  }
  return { lines, notes: [] }
}

// ---- gate scripts ----

function scriptChanges({ before, after, trees, folder }) {
  const lines = []
  const notes = []
  // A script that another one calls is told by its own name, so each side reads it alike.
  const known = { ...after.scripts, ...before.scripts }
  const calledIn = (tree, scripts) => {
    const gates = GATE_SCRIPTS.map((name) => scripts[name] ?? '')
    return calledScripts({
      text: [...runTexts(tree), ...gates].join('\n'),
      scripts,
    })
  }
  const called = [
    ...calledIn(trees.before, before.scripts),
    ...calledIn(trees.after, after.scripts),
  ]
  for (const name of new Set([...GATE_SCRIPTS, ...called])) {
    for (const side of [`pre${name}`, `post${name}`])
      if (after.scripts[side] && after.scripts[side] !== before.scripts[side])
        notes.push(`script ${side} is new or changed, and runs with ${name}`)
    const [was, is] = [before.scripts[name], after.scripts[name]]
    if (was === undefined || was === is) continue
    if (is === undefined) {
      // For any other script, the comparison of what CI runs says it.
      if (GATE_SCRIPTS.includes(name))
        lines.push(`script ${name}: gone from ${folder}package.json`)
      continue
    }
    const read = (text, tree) =>
      gateCommands({
        text,
        scripts: { ...known, [name]: text },
        readShell: (path) => {
          const shell = tree.read(posix.join(folder, path))
          return shell === null ? null : { text: shell }
        },
      })
    const now = read(is, trees.after)
    const around = { names: new Set(), content: '' }
    for (const command of read(was, trees.before)) {
      const same = now.filter(({ tool }) => tool === command.tool)
      const text = commandText(command)
      if (same.length === 0) {
        lines.push(`script ${name}: no longer runs \`${text}\``)
        continue
      }
      const why = (other) => checksLess({ before: command, after: other })
      const full = same.filter((other) => why(other) === null)
      const explained = full.filter((other) =>
        isExplained({ before: command, after: other }),
      )
      const [best] = [...explained, ...full, ...same]
      const change = `script ${name}: \`${text}\` is now \`${commandText(best)}\``
      if (full.length === 0) lines.push(`${change}: ${why(best)}`)
      else if (explained.length === 0) lines.push(change)
      else if (!explained.some((other) => sameCommand(command, other)))
        notes.push(change)
      if (best.ignored && !command.ignored) continue
      const pool = [explained, full, same].find((list) => list.length > 0)
      if (pool.some((other) => other.around === command.around)) continue
      around.names.add(toolText(command))
      around.content = contentOf(best.whole)
    }
    if (around.names.size > 0)
      lines.push(
        `script ${name}: around \`${[...around.names].join('`, `')}\`, the text changed (${around.content})`,
      )
  }
  return { lines, notes }
}

/** Settings of the package manager that change how it runs every script. */
function managerChanges({ trees, changes }) {
  const SETTING = /^\s*(script-?shell|node-?options)\b.*$/gim
  const read = (tree, file) => tree.read(file)?.match(SETTING) ?? []
  return trees.after.files
    .filter((file) => isTouched(changes, file))
    .filter((file) => /(^|\/)(\.npmrc|pnpm-workspace\.yaml)$/.test(file))
    .flatMap((file) => {
      const old = read(trees.before, file)
      return read(trees.after, file)
        .filter((line) => !old.includes(line))
        .map(
          (line) =>
            `${file}: every package script now runs with ${line.trim()}`,
        )
    })
}

// ---- CI, on each host that may run it ----

function hostChanges({ before, after, scripts }) {
  const files = [...before.files, ...after.files]
  const has = (folder) => files.some((file) => file.startsWith(folder))
  const forge = has('.gitea/workflows/')
  const isBoth = forge && has('.github/workflows/')
  // With one folder on both sides, both hosts read the same.
  const hosts = isBoth ? ['GitHub', 'Gitea'] : [forge ? 'Gitea' : 'GitHub']
  const skip = (file) => APPROVAL_FILE.test(file)
  const ran = new Set()
  const results = hosts.map((host) => {
    const was = readCi({ tree: before, scripts, skip, host })
    const is = readCi({ tree: after, scripts, skip, host })
    for (const { tool } of was.commands) ran.add(tool)
    const name = isBoth ? `CI on ${host}` : 'CI'
    return ciChanges({ before: was, after: is, name })
  })
  const [read, reads] = [before, after].map((tree) => startedBy('Gitea', tree))
  const unread = before.files.filter(
    (file) =>
      APPROVAL_FILE.test(file) &&
      after.files.includes(file) &&
      read(file) &&
      !reads(file),
  )
  results.push({
    lines: unread.map(
      (file) =>
        `Gitea no longer reads ${file}, because .gitea/workflows is there`,
    ),
    notes: [],
  })
  return { results, ran }
}

// ---- the exceptions ----

/** Says of a file whether the sync or a generator writes it. A release answers for those. */
const writtenIn = (folders) => (file) =>
  GENERATED.test(file) ||
  folders.some(
    (folder) =>
      file.startsWith(folder) && isOfStandard(file.slice(folder.length)),
  )

/** Every exception that `tree` holds: [{ rule, kind, file, code, reason }]. */
export function exceptionsIn(tree) {
  const folders = appFolders(tree)
  const isWritten = writtenIn(folders)
  const comments = tree.files
    .filter((file) => !isWritten(file))
    .flatMap((file) =>
      silencersIn({ file, text: tree.read(file) }).map(
        ({ rule, code, reason }) => ({
          ...{ rule, file, code: code.replace(/^`([^]*)`$/, '$1'), reason },
        }),
      ),
    )
  const exempt = folders.flatMap((folder) =>
    readApp({ tree, folder }).exempt.map(({ rule, at, reason }) => ({
      ...{ rule, file: folder + at, code: null, reason },
    })),
  )
  return [...comments, ...exempt].map(({ rule, ...one }) => ({
    ...{ rule, kind: kindOf(one.reason) ?? 'not given', ...one },
  }))
}

// ---- all of it ----

/**
 * What a change loosens. `before` and `after` are trees, `changes` is what git says of the
 * two, `standard` reads a release of the coding standard, and `parseProfile` is the
 * runner's own. This file cannot import the runner, which waits for it in standards:check.
 * `exceptions` holds { kind, keys } for each line of `blocked` that is one.
 */
export async function compare({
  before,
  after,
  changes,
  standard,
  parseProfile,
}) {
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
      parseProfile,
      before: readApp({ tree: before, folder }),
      after: readApp({ tree: after, folder }),
    }
    Object.assign(scripts.before, app.before.scripts)
    Object.assign(scripts.after, app.after.scripts)
    const ofApp = [
      configChanges(app),
      // An app that had no standard has no profile that changes.
      ...(app.before.meta === null
        ? []
        : [await standardProfileChanges(app), ownProfileChanges(app)]),
      baselineChanges(app),
      checkChanges(app),
      settingChanges(app),
      await ownFileChanges(app),
      scriptChanges(app),
      hookChanges(app),
      entryChanges(app),
    ]
    // A repository with several apps says which one each line is about.
    const name = folders.length > 1 ? `${folder || './'} ` : ''
    results.push(
      ...ofApp.map(({ lines, notes, exceptions = [] }) => ({
        lines: lines.map((line) => name + line),
        notes: notes.map((note) => name + note),
        exceptions: exceptions.map((one) => ({
          ...one,
          line: name + one.line,
        })),
      })),
    )
  }

  results.push(
    commentChanges({ trees, changes, isWritten: writtenIn(folders) }),
    ignoreListChanges({ trees, changes }),
    denyChanges({ trees }),
  )

  // A script whose own text changed is told above. Here both sides read the old text, so
  // only what CI calls can differ.
  const called = { ...scripts.after, ...scripts.before }
  const ci = hostChanges({ before, after, scripts: called })
  const ran = new Set(ci.ran)
  for (const text of Object.values(scripts.before))
    for (const { tool } of gateCommands({ text, scripts: scripts.before }))
      ran.add(tool)
  const { renamed } = changes
  results.push(
    ...ci.results,
    ...toolConfigChanges({ before, after, renamed, ran }),
  )
  results.push({ lines: managerChanges({ trees, changes }), notes: [] })
  const unread = (tree, isIt, what) =>
    tree.files
      .filter((file) => UNREAD.test(file) && isIt(file))
      .map((file) => `${file} ${what}, and this program does not read it`)
  results.push({
    lines: [],
    notes: [
      ...unread(after, (file) => isTouched(changes, file), 'changed'),
      ...unread(before, (file) => !after.files.includes(file), 'is gone'),
    ],
  })
  const unique = (key) => [
    ...new Set(results.flatMap((found) => found[key]).map(plain)),
  ]
  const exceptions = new Map(
    results
      .flatMap((found) => found.exceptions ?? [])
      .map(({ line, ...one }) => [plain(line), one]),
  )
  return {
    blocked: [...unique('lines'), ...exceptions.keys()],
    notes: unique('notes'),
    exceptions,
  }
}

/**
 * What the commit or tree `commit` loosens, compared with each of `starts`: every line that
 * any of them shows. `env` is what git needs to read them.
 */
export async function compareWith({ dir, starts, commit, env, ...more }) {
  const after = treeOf({ dir, commit, env })
  const lists = []
  for (const start of starts)
    lists.push(
      await compare({
        before: treeOf({ dir, commit: start, env }),
        after,
        changes: changesBetween({ dir, before: start, after: commit, env }),
        ...more,
      }),
    )
  const all = (key) => [...new Set(lists.flatMap((list) => list[key]))]
  return {
    blocked: all('blocked'),
    notes: all('notes'),
    exceptions: new Map(lists.flatMap((list) => [...list.exceptions])),
  }
}
