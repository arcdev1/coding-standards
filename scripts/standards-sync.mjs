#!/usr/bin/env node
// standards-sync.mjs — vendored, self-contained sync runner for the Arcnovus
// coding standard.
//
// Vendored from arcdev1/coding-standards; identical across every consumer repo.
// Do not fork it locally — edit it upstream.
//
// The canonical standard is a core (standard/core.md) plus stack profiles
// (standard/profiles/<name>.md). A consumer names its profiles in
// <dest>/.standards.json; with no config file it gets the tanstack-start profile:
//
//   {
//     "profiles": ["tanstack-start"],                      // or { "name", "scope" }
//     "local": [{ "path": "docs/standards/local.md", "scope": "frontend/" }]
//   }
//
// A local profile is a file in the consumer repo, written in the same slot format,
// for the rules only that project has. The runner fills each `<!-- profile: ID -->`
// marker in the core with the matching `<!-- slot: ID -->` block of every profile, in
// order, and labels the blocks when more than one profile fills a slot.
//
// A reference (standard/references/<name>.md) holds the mechanics of one technology
// several stacks share (a database, an ORM), too detailed for the standard itself.
// A profile names the references it uses in its front matter (`references: a, b`),
// and .standards.json may add more (`"references": ["postgres"]`). Each one is
// vendored beside the standard as CODING_STANDARDS.<name>.md, and the core's
// `<!-- references -->` marker lists them, so a reader opens one only when the
// change at hand touches that technology.
//
// A check (checks/<name>/) is code an app runs: lint rules, or a test's assertion. A
// profile names its checks in its front matter (`checks: a, b`), and .standards.json
// may switch one off with a reason or carry its settings:
//
//   { "checks": { "postgres-schema": { "off": "DynamoDB, no PostgreSQL" } } }
//
// A check whose check.json says `"required": true` cannot be switched off.
//
// "owner", beside "checks", is the number of the owner's account on the host. Every check
// of the "run" kind receives it.
//
// Each one is vendored, byte for byte, to <dest>/standards/<name>/. A check of the
// "run" kind is run by --check itself. For any other kind, the app wires it
// in with a few lines that --init prints. What the check found on the day the app
// adopted it goes in <dest>/standards-baseline.json, which only shrinks.
//
// Modes:
//   (default)  Fetch VERSION, the core and the named profiles at the canonical main
//              HEAD; if the local .standards-version SHA differs (or the file was
//              hand-edited, or a local profile changed), write:
//                <dest>/CODING_STANDARDS.md          generated header + body (no timestamp)
//                <dest>/CODING_STANDARDS.<name>.md   one per reference, same header
//                <dest>/.standards-version           { version, sha, profiles, bodyHash, … }
//                <dest>/standards/<name>/*           the checks, verbatim
//   --check    Network-free: recompute the local body hash (and each reference's, each
//              check file's and each local profile's hash) and compare them, and each
//              generated header, to .standards-version; fail if a vendored file was hand-edited, a local
//              profile changed without a re-sync, a check of the app's profiles is
//              missing, or a label names a check that the app does not have. Fail too if
//              a check is not wired in, or the baseline grew. Run the lint rules with
//              their own config, where no comment or block of the app can hide a
//              violation. A rule that needs types is left to the app's lint script, and
//              --check looks that nothing switches it off. ESLint needs the app's
//              packages installed.
//   --init     Print what this app still has to do to adopt the standard, with the
//              exact commands and lines. Syncs first when no check is vendored yet, and
//              edits no file of the app's own.
//   --baseline Run the checks and record what they find in standards-baseline.json: a
//              rule's first run seeds it, and every later run only lowers it.
//   --exceptions  Print each exception of the app as JSON, with its rule, kind, file, code
//              and reason, and a count for each rule and kind. Sends nothing anywhere.
//   --help     Print what this does and each flag. Changes nothing.
//
// A flag that is not here is refused before anything is written.
//
// Fetch: uses `gh api` when available (authenticated — higher rate limit, and works
// even if the canonical repo is private); otherwise falls back to unauthenticated
// HTTPS (raw.githubusercontent.com + api.github.com), so any Node 18+ environment
// can sync the public canonical repo with no gh install and no token.
//
// dest defaults to process.cwd(); override with STANDARDS_DEST=<path> or --dest <path>.
// --source <dir> reads the standard from a local checkout of the canonical repo
// instead of fetching it, to rehearse a change before it is merged.

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  rmdirSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CANONICAL_REPO = 'arcdev1/coding-standards'
const DEFAULT_BRANCH = 'main'
const STANDARD_PATH = 'CODING_STANDARDS.md'
const CORE_PATH = 'standard/core.md'
const PROFILE_DIR = 'standard/profiles'
const REFERENCE_DIR = 'standard/references'
const CHECK_DIR = 'checks'
const CHECK_MANIFEST = 'check.json'
const VENDORED_CHECKS = 'standards'
const BASELINE_FILE = 'standards-baseline.json'
const NAME = /^[\w-]+$/
// One flat folder per check. Markdown is refused: every consumer's CI treats it as
// documentation, and a check is code.
const CHECK_FILE = /^(?!.*\.md$)[\w-]+(\.[\w-]+)+$/i
const REFERENCE_FILE = /^CODING_STANDARDS\.([\w-]+)\.md$/
const VERSION_PATH = 'VERSION'
const CONFIG_FILE = '.standards.json'
const DEFAULT_PROFILES = ['tanstack-start']
// The checks each profile names, and those no app may switch off. They stand here so that
// --check misses a check that somebody deleted together with its record. `pnpm
// build:check` compares both lists with the profiles and the manifests.
export const PROFILE_CHECKS = {
  'capacitor-pwa': [
    'import-loops',
    'dead-code',
    'copied-code',
    'ci-workflows',
    'migrations',
    'indexed-access',
    'agent-files',
    'loosening',
  ],
  'kotlin-spring': ['agent-files'],
  'python-fastapi': ['ci-workflows', 'agent-files', 'loosening'],
  'rust-cli': ['agent-files'],
  'tanstack-start': [
    'tanstack-lint',
    'postgres-schema',
    'import-loops',
    'dead-code',
    'copied-code',
    'generated-code',
    'ci-workflows',
    'migrations',
    'permission-census',
    'app-config',
    'indexed-access',
    'text-entries',
    'bdd-coverage',
    'statement-counts',
    'other-owner',
    'owner-scope',
    'test-isolation',
    'signed-in',
    'accessibility-suites',
    'host-rules',
    'client-canary',
    'agent-files',
    'loosening',
  ],
}
export const REQUIRED_CHECKS = [
  'agent-files',
  'dead-code',
  'import-loops',
  'loosening',
]
const HEADER_SIGNATURE = '<!--\n  GENERATED — DO NOT EDIT.'

// ---- assembly: core + profiles → one standard ----

/**
 * Assembles the standard from the core text and the profiles, in order. Each
 * profile is { name, title, scope?, slots: Map<id, text> }. Throws when a profile
 * fills a slot the core does not have, so a typo can't drop rules silently.
 */
export function assemble({ core, profiles, references = [] }) {
  const markers = new Set(
    [...core.matchAll(/^<!-- profile: (\S+) -->$/gm)].map((m) => m[1]),
  )
  for (const profile of profiles) {
    for (const id of profile.slots.keys()) {
      if (!markers.has(id))
        throw new Error(`profile ${profile.name} fills unknown slot "${id}"`)
    }
  }
  const body = core.replace(/^<!-- profile: (\S+) -->$/gm, (_, id) =>
    fillSlot({ id, profiles }),
  )
  const assembled = renumberChecklist(lf(body).replace(/\n{3,}/g, '\n\n'))
  return assembled
    .replace(/^<!-- references -->$/m, () => referenceList(references))
    .replace(/^<!-- contents -->$/m, () => contentsFor(assembled))
}

const labelNames = ({ name, rules }) => [
  name,
  ...rules.map(({ id }) => id.replace(/^standards\//, '')),
]

const CHECK_LABEL = /\[check: ([\w:, -]+)((?:; [\w: ]+)*)\](?!\()/g

/** Every name that a label may give to one of these checks. */
const namesHere = (checks) =>
  new Set(['standards:check', ...checks.flatMap(labelNames)])

/**
 * The text with its labels as they hold in one app. `checks` are the manifests of the
 * checks that the app has. One that it lacks holds nothing there, so its name gives way to
 * `waiting`. One of `partial` reads only a part of the code that the text is about, so its
 * label says `waiting` too.
 */
export function labelsFor({ text, checks, partial = [] }) {
  const here = namesHere(checks)
  const inPart = new Set(partial.flatMap(labelNames))
  return text.replace(CHECK_LABEL, (label, names, rest) => {
    const named = names.split(', ')
    const held = named.filter((name) => here.has(name))
    if (held.length === named.length && !held.some((n) => inPart.has(n)))
      return label
    const others = rest.split('; ').filter((p) => p && p !== 'waiting')
    const check = held.length > 0 ? [`check: ${held.join(', ')}`] : []
    return `[${[...check, 'waiting', ...others].join('; ')}]`
  })
}

/**
 * The checks that hold only a part of an app: those that one of its profiles brings and
 * another does not. `profiles` are the stacks of the app and its other scoped parts.
 */
export function partialChecks({ profiles, checks }) {
  return checks.filter(({ name }) => {
    const bring = profiles.filter((profile) => profile.checks.includes(name))
    return bring.length > 0 && bring.length < profiles.length
  })
}

/**
 * The text of the standard and of each reference as the sync writes them for one app,
 * without their headers: { body, references, profiles }, the last two parsed, and `core`,
 * the part of the body that no profile fills. filesFor() adds the headers. `profiles` and
 * `locals` are
 * { text, scope }, `references` are texts, and `checks` are the manifests of the checks
 * that the app has.
 */
export function textsFor({ core, profiles, locals, references, checks }) {
  const own = locals.map(parseProfile)
  // A local profile without a scope adds rules to the whole app, and is no part of it.
  const parts = [
    ...profiles.map(parseProfile),
    ...own.filter(({ scope }) => scope),
  ]
  /** `readers` are the profiles that the text is for. */
  const labelled = (text, readers) =>
    labelsFor({
      text,
      checks,
      partial: partialChecks({ profiles: readers, checks }),
    })
  const parsedReferences = references.map((text) => {
    const { name } = parseReference({ text })
    const readers = parts.filter((p) => p.references.includes(name))
    return parseReference({
      text: labelled(text, readers.length > 0 ? readers : parts),
    })
  })
  const parsedProfiles = [
    ...profiles.map(({ text, scope }, i) =>
      parseProfile({ text: labelled(text, [parts[i]]), scope }),
    ),
    // A local profile keeps its labels: the checks they name are the app's own.
    ...own,
  ]
  const labelledCore = labelled(core, parts)
  return {
    core: labelledCore,
    body: assemble({
      core: labelledCore,
      profiles: parsedProfiles,
      references: parsedReferences,
    }),
    references: parsedReferences,
    profiles: parsedProfiles,
  }
}

/** The file a reference is vendored to, beside the standard. */
export function referenceFile(name) {
  return `CODING_STANDARDS.${name}.md`
}

/**
 * The reference names a set of profiles uses, plus any extras the consumer adds,
 * deduplicated in first-seen order.
 */
export function referenceNames({ profiles, extra = [] }) {
  return [...new Set([...profiles.flatMap((p) => p.references), ...extra])]
}

/** Parses a reference file: front matter (name, title, summary) and its body. */
export function parseReference({ text }) {
  const source = lf(text)
  const front = source.match(/^---\n([\s\S]*?)\n---\n/)
  const meta = front ? frontMatter(front[1]) : {}
  if (!meta.name) throw new Error('reference has no `name` in its front matter')
  return {
    name: meta.name,
    title: meta.title ?? meta.name,
    summary: meta.summary ?? '',
    body: source.slice(front ? front[0].length : 0).trim() + '\n',
  }
}

function referenceList(references) {
  if (references.length === 0) return '_None for this stack._'
  return references
    .map(
      (r) =>
        `- [\`${referenceFile(r.name)}\`](${referenceFile(r.name)}): **${r.title}.** ${r.summary}`,
    )
    .join('\n')
}

function frontMatter(block) {
  const meta = {}
  for (const line of block.split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*)$/)
    if (kv) meta[kv[1]] = kv[2].trim()
  }
  return meta
}

/**
 * Lists every numbered section with its subsections, linked by the anchors GitHub
 * and editors derive from the headings, so a reader or agent can jump to the rules
 * for the change at hand without reading the whole file.
 */
function contentsFor(text) {
  const lines = []
  for (const m of text.matchAll(/^(#{2,3}) (.+)$/gm)) {
    const [, level, title] = m
    const link = `[${title}](#${anchorFor(title)})`
    if (level === '##' && /^\d+\. /.test(title)) lines.push(`- ${link}`)
    else if (level === '###' && lines.length > 0)
      lines[lines.length - 1] += ` · ${link}`
  }
  return lines.join('\n')
}

// GitHub's heading anchor: lowercase, punctuation dropped, each space a hyphen.
function anchorFor(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/ /g, '-')
}

/** Parses a profile file: front matter (name, title, summary) and its slot blocks. */
export function parseProfile({ text, scope }) {
  const source = lf(text)
  const front = source.match(/^---\n([\s\S]*?)\n---\n/)
  const meta = front ? frontMatter(front[1]) : {}
  const slots = new Map()
  for (const m of source.matchAll(
    /^<!-- slot: (\S+) -->\n([\s\S]*?)\n<!-- \/slot -->$/gm,
  )) {
    if (slots.has(m[1]))
      throw new Error(`profile ${meta.name ?? '?'} fills slot "${m[1]}" twice`)
    slots.set(m[1], m[2].trim())
  }
  const list = (value) =>
    (value ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  return {
    name: meta.name ?? 'local',
    title: meta.title ?? 'Local rules',
    scope,
    references: list(meta.references),
    checks: list(meta.checks),
    slots,
  }
}

/** Parses a check's manifest, and throws on one the runner could not vendor safely. */
export function parseCheck({ text, name }) {
  const check = JSON.parse(text)
  if (check.name !== name)
    throw new Error(
      `${CHECK_DIR}/${name}/${CHECK_MANIFEST} names itself "${check.name}"`,
    )
  for (const file of check.files)
    if (!CHECK_FILE.test(file))
      throw new Error(`check ${name} lists a file it cannot ship: "${file}"`)
  return check
}

/**
 * The checks an app gets: those its profiles name, plus any .standards.json gives
 * settings for, less those it switches off.
 */
export function checkNames({ profiles, config }) {
  const named = profiles.flatMap((p) => p.checks)
  for (const [name, { off }] of Object.entries(config)) {
    if (!NAME.test(name)) throw fatal(`unknown check name "${name}"`)
    if (off === undefined) continue
    if (typeof off !== 'string' || !off.trim())
      throw fatal(
        `${CONFIG_FILE}: "off" of check ${name} is the reason, as text`,
      )
    if (!named.includes(name))
      throw fatal(
        `${CONFIG_FILE} switches off "${name}", which no profile names`,
      )
  }
  return [...new Set([...named, ...Object.keys(config)])].filter(
    (name) => config[name]?.off === undefined,
  )
}

function fillSlot({ id, profiles }) {
  const fills = profiles.filter((p) => p.slots.has(id))
  if (fills.length === 0) return ''
  if (fills.length === 1) return fills[0].slots.get(id)
  // A checklist slot holds list items, which a label line would break.
  if (id === '14') return fills.map((p) => p.slots.get(id)).join('\n')
  return fills.map((p) => `${labelFor(p)}\n\n${p.slots.get(id)}`).join('\n\n')
}

function labelFor(profile) {
  return profile.scope
    ? `**${profile.title}** (\`${profile.scope}\`):`
    : `**${profile.title}:**`
}

// §14 is one ordered list that profiles extend, so its numbers are reassigned.
function renumberChecklist(text) {
  const start = text.indexOf('\n## 14. ')
  if (start === -1) return text
  let n = 0
  const tail = text.slice(start).replace(/^\d+\. /gm, () => `${++n}. `)
  return text.slice(0, start) + tail
}

// ---- args, hashing, header ----

const FLAGS = {
  '--check':
    'Check the app against the vendored standard and the baseline. Uses no network.',
  '--init':
    'Print what is left to do to adopt the standard. Syncs first when no check is here yet.',
  '--baseline': 'Run the checks and record what they find in the baseline.',
  '--exceptions': 'Print each exception of the app as JSON.',
  '--dest':
    '<folder>  The folder of the app. Without it: STANDARDS_DEST, or the present folder.',
  '--source':
    '<folder>  Read the standard from a checkout of its repository, not from the network.',
  '--help': 'Print this, and change nothing.',
}
const USAGE = `node scripts/standards-sync.mjs [flag]

Copies the Arcnovus coding standard into an app, and checks the app against it.
Without a flag, it syncs: it writes the newest standard and its checks into the folder of
the app.

${Object.entries(FLAGS)
  .map(([flag, says]) => `  ${flag.padEnd(12)}  ${says}`)
  .join('\n')}`

// Not `parseArgs` of node:util: pnpm hands on the `--` of `pnpm standards:sync -- --init`,
// and that function reads no flag after it.
function parseArgs(argv) {
  const args = {
    mode: 'sync',
    dest: process.env.STANDARDS_DEST || process.cwd(),
    source: null,
  }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dest') args.dest = argv[++i]
    else if (argv[i] === '--source') args.source = resolve(argv[++i])
    else if (Object.hasOwn(FLAGS, argv[i])) {
      if (args.mode !== 'help') args.mode = argv[i].slice(2)
    } else if (argv[i].startsWith('-') && argv[i] !== '--')
      throw new Error(
        `standards-sync does not know ${argv[i]}. It wrote nothing. It knows ${Object.keys(FLAGS).join(', ')}.`,
      )
  }
  args.dest = resolve(args.dest)
  return args
}

// Normalize line endings so hashing is CRLF- and autocrlf-insensitive.
function lf(text) {
  return text.replace(/\r\n/g, '\n')
}

function sha256(text) {
  return createHash('sha256').update(lf(text), 'utf8').digest('hex')
}

// The body is everything after the generated header's `-->\n\n` separator. Returns input
// unchanged if no header.
const HEADER_END = '-->\n\n'
function stripHeader(fileText) {
  const text = lf(fileText)
  if (!text.startsWith(HEADER_SIGNATURE)) return text
  const idx = text.indexOf(HEADER_END)
  return idx === -1 ? text : text.slice(idx + HEADER_END.length)
}

/**
 * What stands above a vendored text, to the byte. `sha` is the commit that the app pins, and
 * `reference` the name of the reference, for a text that is one.
 */
function headerFor({ version, sha, profileNames, reference }) {
  const from = reference
    ? `${REFERENCE_DIR}/${reference}.md`
    : `standard/ (core + ${profileNames.join(', ')})`
  return (
    `<!--\n` +
    `  GENERATED — DO NOT EDIT.\n` +
    `  Source: ${CANONICAL_REPO} · ${from}\n` +
    `  Version: ${version} · commit: ${sha.slice(0, 7)}\n` +
    `  Edit upstream (${CANONICAL_REPO})${reference ? '' : ", or this repo's local profile,"} and re-run\n` +
    `  \`pnpm standards:sync\`. Local edits here are overwritten on the next sync.\n` +
    `-->\n\n`
  )
}

/**
 * The standard and its references as the sync of `version` at `sha` writes them, headers
 * included: { file: text }. `texts` is what textsFor() gives. The check `loosening` compares
 * an app's files with these.
 */
export function filesFor({ texts, version, sha }) {
  const { body, references, profiles } = texts
  const profileNames = profiles.map(({ name }) => name)
  return Object.fromEntries([
    [STANDARD_PATH, headerFor({ version, sha, profileNames }) + body],
    ...references.map(({ name, body: text }) => [
      referenceFile(name),
      headerFor({ version, sha, reference: name }) + text,
    ]),
  ])
}

// ---- config ----

function readConfig(dest) {
  const p = join(dest, CONFIG_FILE)
  const raw = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}
  const profiles = (raw.profiles ?? DEFAULT_PROFILES).map((entry) =>
    typeof entry === 'string' ? { name: entry } : entry,
  )
  const local = []
    .concat(raw.local ?? [])
    .map((entry) => (typeof entry === 'string' ? { path: entry } : entry))
  const references = [].concat(raw.references ?? [])
  const checks = raw.checks ?? {}
  for (const [name, value] of Object.entries(checks))
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw fatal(
        `${CONFIG_FILE}: "${name}" under "checks" is not an object. Write its settings, { "off": "<why it cannot apply>" }, or delete the entry.`,
      )
  const { owner } = raw
  if (owner !== undefined && !(Number.isSafeInteger(owner) && owner > 0))
    throw fatal(
      `${CONFIG_FILE}: "owner" is the number of the owner's account on the host, such as 12345, without quotes. A name can change hands.`,
    )
  return { profiles, local, references, checks, owner }
}

const refusedOff = (name) =>
  `${CONFIG_FILE} switches off ${name}, which every app runs. Delete its "off" and sync again. Then run \`node scripts/standards-sync.mjs --baseline\`, which records what the app already has.`

function readLocalProfiles({ dest, local }) {
  return local.map((entry) => {
    const text = readFileSync(join(dest, entry.path), 'utf8')
    return { entry, text, hash: `sha256:${sha256(text)}` }
  })
}

// ---- fetch: gh first (auth), then unauthenticated HTTPS (public) ----

function gh(pathArgs, { raw = false } = {}) {
  const extra = raw ? ['-H', 'Accept: application/vnd.github.raw'] : []
  return execFileSync('gh', ['api', ...extra, ...pathArgs], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function viaGh() {
  return {
    head: () =>
      gh([
        `repos/${CANONICAL_REPO}/commits/${DEFAULT_BRANCH}`,
        '-q',
        '.sha',
      ]).trim(),
    file: (path, ref) =>
      gh([`repos/${CANONICAL_REPO}/contents/${path}?ref=${ref}`], {
        raw: true,
      }),
    lastCommit: (path, ref) => {
      const out = gh([
        `repos/${CANONICAL_REPO}/commits?path=${path}&sha=${ref}&per_page=1`,
        '-q',
        '.[0] | [.sha, .commit.committer.date] | @tsv',
      ]).trim()
      const [sha, date] = out.split('\t')
      return { sha, date }
    },
  }
}

function viaCheckout(dir) {
  const git = (args) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  return {
    head: () => git(['rev-parse', 'HEAD']),
    file: (path) => readFileSync(join(dir, path), 'utf8'),
    lastCommit: (path) => {
      const [sha, date] = git([
        'log',
        '-1',
        '--format=%H%x09%cI',
        '--',
        path,
      ]).split('\t')
      return { sha, date }
    },
  }
}

async function httpGet(url, { json = false } = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'standards-sync',
      Accept: json ? 'application/vnd.github+json' : 'text/plain',
    },
  })
  if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`)
  return json ? res.json() : res.text()
}

function viaHttp() {
  const api = `https://api.github.com/repos/${CANONICAL_REPO}`
  return {
    head: async () =>
      (await httpGet(`${api}/commits/${DEFAULT_BRANCH}`, { json: true })).sha,
    file: (path, ref) =>
      httpGet(
        `https://raw.githubusercontent.com/${CANONICAL_REPO}/${ref}/${path}`,
      ),
    lastCommit: async (path, ref) => {
      const commits = await httpGet(
        `${api}/commits?path=${path}&sha=${ref}&per_page=1`,
        { json: true },
      )
      const c = Array.isArray(commits) && commits[0]
      return { sha: c && c.sha, date: c && c.commit.committer.date }
    },
  }
}

// A configuration error no other fetch path would fix.
function fatal(message) {
  return Object.assign(new Error(message), { fatal: true })
}

// Only a definite absence is fatal; a network error keeps its own message and the
// next fetch path.
function isAbsent(err) {
  const detail = `${err.code ?? ''} ${err.message ?? err} ${err.stderr ?? ''}`
  return /ENOENT|HTTP 404|Not Found/.test(detail)
}

/** One check's manifest and files, as { name, manifest, files: { file: text } }. */
async function fetchCheck({ name, source, head }) {
  const dir = `${CHECK_DIR}/${name}`
  let text
  try {
    text = await source.file(`${dir}/${CHECK_MANIFEST}`, head)
  } catch (err) {
    if (!isAbsent(err)) throw err
    throw fatal(
      `check "${name}" does not exist in ${CHECK_DIR}/ at ${head.slice(0, 7)}`,
    )
  }
  const manifest = parseCheck({ text, name })
  const texts = await Promise.all(
    manifest.files.map((file) => source.file(`${dir}/${file}`, head)),
  )
  const files = { [CHECK_MANIFEST]: text }
  manifest.files.forEach((file, i) => (files[file] = texts[i]))
  return { name, manifest, files }
}

/**
 * Fetches the core, the named profiles, their references and checks, and VERSION at
 * one main HEAD, plus the newest commit that touched any of them: the SHA this
 * consumer pins.
 */
async function fetchCanonical({
  profiles,
  references,
  checks,
  localChecks,
  source,
}) {
  const profilePaths = profiles.map((p) => `${PROFILE_DIR}/${p.name}.md`)
  const attempt = async (source) => {
    const head = await source.head()
    if (!head) throw new Error('empty main HEAD SHA')
    const [core, version, ...profileTexts] = await Promise.all([
      source.file(CORE_PATH, head),
      source.file(VERSION_PATH, head),
      ...profilePaths.map((p) => source.file(p, head)),
    ])
    // The references come from the profiles' front matter, so they are fetched
    // once the profiles are in, at the same HEAD.
    const names = referenceNames({
      profiles: profileTexts.map((text) => parseProfile({ text })),
      extra: references,
    })
    for (const name of names)
      if (!/^[\w-]+$/.test(name))
        throw fatal(
          `unknown reference name "${name}" (letters, digits, - and _ only)`,
        )
    const referencePaths = names.map((n) => `${REFERENCE_DIR}/${n}.md`)
    const referenceTexts = await Promise.all(
      names.map(async (name, i) => {
        let text
        try {
          text = await source.file(referencePaths[i], head)
        } catch (err) {
          if (!isAbsent(err)) throw err
          throw fatal(
            `reference "${name}" does not exist in ${REFERENCE_DIR}/ at ${head.slice(0, 7)}`,
          )
        }
        const got = parseReference({ text }).name
        if (got !== name)
          throw fatal(
            `${referencePaths[i]} names itself "${got}", not "${name}"`,
          )
        return text
      }),
    )
    const wanted = checkNames({
      profiles: [
        ...profileTexts.map((text) => parseProfile({ text })),
        { checks: localChecks },
      ],
      config: checks,
    })
    for (const [name, { off }] of Object.entries(checks)) {
      if (off === undefined) continue
      const manifest = `${CHECK_DIR}/${name}/${CHECK_MANIFEST}`
      const check = parseCheck({
        text: await source.file(manifest, head),
        name,
      })
      if (check.required) throw fatal(refusedOff(name))
    }
    const fetchedChecks = await Promise.all(
      wanted.map((name) => fetchCheck({ name, source, head })),
    )
    const paths = [
      CORE_PATH,
      ...profilePaths,
      ...referencePaths,
      ...wanted.map((name) => `${CHECK_DIR}/${name}`),
    ]
    const touched = await Promise.all(
      paths.map((p) => source.lastCommit(p, head)),
    )
    const newest = touched.reduce((a, b) =>
      new Date(b.date) > new Date(a.date) ? b : a,
    )
    if (!newest.sha) throw new Error('no commit SHA for the standard')
    return {
      core,
      version: version.trim(),
      profileTexts,
      referenceTexts,
      checks: fetchedChecks,
      sha: newest.sha,
      shortSha: newest.sha.slice(0, 7),
    }
  }
  if (source) return attempt(viaCheckout(source))
  try {
    return await attempt(viaGh())
  } catch (ghErr) {
    if (ghErr.fatal) throw ghErr
    try {
      return await attempt(viaHttp())
    } catch (httpErr) {
      if (httpErr.fatal) throw httpErr
      const ghMsg = (ghErr.stderr || ghErr.message || '')
        .toString()
        .trim()
        .split('\n')[0]
      throw new Error(
        `Could not fetch the canonical standard from ${CANONICAL_REPO}.\n` +
          `  via gh:    ${ghMsg}\n` +
          `  via https: ${httpErr.message}\n` +
          `Check network access, or install/auth gh (\`gh api user\`).`,
      )
    }
  }
}

// ---- modes ----

function readLocalMeta(dest) {
  const p = join(dest, '.standards-version')
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

async function runCheck(dest) {
  const mdPath = join(dest, STANDARD_PATH)
  const meta = readLocalMeta(dest)
  if (!existsSync(mdPath) || !meta) {
    console.error(
      `standards:check FAILED — missing ${STANDARD_PATH} or .standards-version in ${dest}. ` +
        `Run \`pnpm standards:sync\`.`,
    )
    process.exit(1)
  }
  const localHash = `sha256:${sha256(stripHeader(readFileSync(mdPath, 'utf8')))}`
  if (localHash !== meta.bodyHash) {
    console.error(
      `standards:check FAILED — ${STANDARD_PATH} was hand-edited (body hash mismatch).\n` +
        `  expected ${meta.bodyHash}\n  got      ${localHash}\n` +
        `This file is generated; edit upstream (${CANONICAL_REPO}) or the local profile, ` +
        `and re-run \`pnpm standards:sync\`.`,
    )
    process.exit(1)
  }
  for (const [file, hash] of Object.entries(meta.referenceHashes ?? {})) {
    const path = join(dest, file)
    const got = existsSync(path)
      ? `sha256:${sha256(stripHeader(readFileSync(path, 'utf8')))}`
      : null
    if (got !== hash) {
      console.error(
        `standards:check FAILED — ${file} is ${got ? 'hand-edited (body hash mismatch)' : 'missing'}.\n` +
          `This file is generated; edit upstream (${CANONICAL_REPO}) and re-run \`pnpm standards:sync\`.`,
      )
      process.exit(1)
    }
  }
  // The hashes are of the text below the header, and say nothing of what stands in it.
  for (const file of [
    STANDARD_PATH,
    ...Object.keys(meta.referenceHashes ?? {}),
  ])
    if (!hasOwnHeader({ dest, meta, file })) {
      console.error(
        `standards:check FAILED — the header of ${file} is not the one that the sync wrote.\n` +
          `It is generated, as the rest of the file is. Re-run \`pnpm standards:sync\`.`,
      )
      process.exit(1)
    }
  const { local } = readConfig(dest)
  const recorded = meta.localHashes ?? {}
  const locals = readLocalProfiles({ dest, local })
  for (const { entry, hash } of locals) {
    if (recorded[entry.path] !== hash) {
      console.error(
        `standards:check FAILED — local profile ${entry.path} changed since the last sync.\n` +
          `Re-run \`pnpm standards:sync\` so ${STANDARD_PATH} includes it.`,
      )
      process.exit(1)
    }
  }
  const problems = checkFileProblems({ dest, meta })
  const checks = problems.length === 0 ? readVendoredChecks({ dest, meta }) : []
  // Wiring and baseline are read through the vendored manifests, so they say nothing
  // until those are intact.
  if (problems.length === 0) {
    problems.push(...labelProblems({ dest, meta, checks, locals }))
    for (const check of checks) {
      const unwired = await wiringProblems({ dest, check })
      problems.push(...unwired)
      if (unwired.length > 0) continue
      if (check.wiring.kind === 'run')
        problems.push(...(await runProblems({ dest, check })))
      if (check.wiring.kind === 'eslint')
        problems.push(...(await lintProblems({ dest, check })))
    }
    problems.push(...baselineProblems({ dest, checks }))
  }
  if (problems.length > 0) {
    console.error(
      `standards:check FAILED\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        `\`node scripts/standards-sync.mjs --init\` prints the lines each check needs.`,
    )
    process.exit(1)
  }
  const names = Object.keys(meta.checks ?? {})
  console.log(
    `standards:check OK — vendored ${STANDARD_PATH} matches v${meta.version} (${meta.sha.slice(0, 7)})` +
      `${names.length ? `, and ${names.join(', ')} ${names.length > 1 ? 'are' : 'is'} wired in` : ''}.`,
  )
  const typed = checks.flatMap(typedRules)
  if (typed.length > 0)
    console.log(
      `Not run here, because ${typed.length > 1 ? 'they need' : 'it needs'} types: ${typed.join(', ')}. The app's own \`lint\` script runs ${typed.length > 1 ? 'them' : 'it'}.`,
    )
}

/** True when a vendored text starts with the header of the sync that `meta` records. */
function hasOwnHeader({ dest, meta, file }) {
  const header = headerFor({
    version: meta.version,
    sha: meta.sha,
    profileNames: meta.profiles ?? DEFAULT_PROFILES,
    reference: file.match(REFERENCE_FILE)?.[1],
  })
  return lf(readFileSync(join(dest, file), 'utf8')).startsWith(header)
}

/**
 * The labels that name a check this app does not have. A runner from before the labels
 * copies them as they are written for an app with every check. A local profile's lines
 * are the app's own, and so are the checks that they name.
 */
function labelProblems({ dest, meta, checks, locals }) {
  const here = namesHere(checks)
  const own = new Set(locals.flatMap(({ text }) => lf(text).split('\n')))
  return [STANDARD_PATH, ...Object.keys(meta.referenceHashes ?? {})].flatMap(
    (file) => {
      const lines = lf(readFileSync(join(dest, file), 'utf8')).split('\n')
      const missing = lines
        .filter((line) => !own.has(line))
        .flatMap((line) => [...line.matchAll(CHECK_LABEL)])
        .flatMap(([, names]) => names.split(', '))
        .filter((name) => !here.has(name))
      const names = [...new Set(missing)]
      if (names.length === 0) return []
      const more = names.length > 3 ? ` and ${names.length - 3} more` : ''
      return [
        `${file} says that ${names.slice(0, 3).join(', ')}${more} hold${names.length > 1 ? '' : 's'} a rule, and this app has no such check. Copy the current scripts/standards-sync.mjs and re-run \`pnpm standards:sync\`.`,
      ]
    },
  )
}

// ---- checks: vendored files, wiring, baseline ----

const checkPath = (name, file) => `${VENDORED_CHECKS}/${name}/${file}`

/** Every file under `dir`, as paths relative to it with forward slashes. */
function filesUnder(dir, skip = () => false) {
  if (!existsSync(dir)) return []
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      if (skip(entry.name)) return []
      if (entry.isDirectory()) return walk(path)
      return [relative(dir, path).split(sep).join('/')]
    })
  return walk(dir)
}

const hashFile = (path) =>
  existsSync(path) ? `sha256:${sha256(readFileSync(path, 'utf8'))}` : null

/** What differs between standards/ and what the last sync wrote there. */
function checkFileProblems({ dest, meta }) {
  const problems = []
  const recorded = new Set()
  for (const [name, files] of Object.entries(meta.checks ?? {}))
    for (const [file, hash] of Object.entries(files)) {
      const path = checkPath(name, file)
      recorded.add(path)
      const got = hashFile(join(dest, path))
      if (got !== hash)
        problems.push(
          `${path} is ${got ? 'hand-edited' : 'missing'}. It is generated: change it upstream (${CANONICAL_REPO}) and re-run \`pnpm standards:sync\`.`,
        )
    }
  for (const file of filesUnder(join(dest, VENDORED_CHECKS))) {
    const path = `${VENDORED_CHECKS}/${file}`
    if (!recorded.has(path))
      problems.push(
        `${path} is not part of the standard: ${VENDORED_CHECKS}/ holds generated files alone. Move or delete it.`,
      )
  }
  return [...problems, ...missingChecks({ dest, meta })]
}

/** Which checks this app must have and has not, by .standards.json and its profiles. */
function missingChecks({ dest, meta }) {
  const config = readConfig(dest)
  const locals = readLocalProfiles({ dest, local: config.local }).map(
    ({ text }) => parseProfile({ text }),
  )
  const names = [...config.profiles, ...locals].map((p) => p.name)
  if (names.join() !== (meta.profiles ?? names).join())
    return [
      `${CONFIG_FILE} changed its profiles since the last sync: re-run \`pnpm standards:sync\`.`,
    ]
  const unknown = config.profiles.find(({ name }) => !(name in PROFILE_CHECKS))
  if (unknown)
    return [
      `this runner does not know the profile ${unknown.name}: copy the current scripts/standards-sync.mjs and re-run \`pnpm standards:sync\`.`,
    ]
  const refused = REQUIRED_CHECKS.filter(
    (name) => config.checks[name]?.off !== undefined,
  )
  const vendored = Object.keys(meta.checks ?? {})
  const changed = Object.entries(config.checks)
    .filter(
      ([name, { off }]) => (off === undefined) !== vendored.includes(name),
    )
    .map(([name]) => name)
  const wanted = config.profiles
    .flatMap(({ name }) => PROFILE_CHECKS[name])
    .concat(locals.flatMap((p) => p.checks))
  const missing = [...new Set(wanted)].filter(
    (name) => !vendored.includes(name) && !(name in config.checks),
  )
  return [
    ...refused.map(refusedOff),
    ...changed.map(
      (name) =>
        `${CONFIG_FILE} changed check ${name} since the last sync: re-run \`pnpm standards:sync\`.`,
    ),
    ...missing.map(
      (name) =>
        `the check ${name} is missing from ${VENDORED_CHECKS}/, and ${CONFIG_FILE} does not switch it off: re-run \`pnpm standards:sync\`.`,
    ),
  ]
}

function readVendoredChecks({ dest, meta }) {
  return Object.keys(meta.checks ?? {}).map((name) =>
    parseCheck({
      text: readFileSync(join(dest, checkPath(name, CHECK_MANIFEST)), 'utf8'),
      name,
    }),
  )
}

/** The app's own ESLint, from its node_modules, or null when it is not installed. */
async function appESLint(dest) {
  let entry
  try {
    entry = createRequire(join(dest, 'package.json')).resolve('eslint')
  } catch {
    return null
  }
  const module = await import(pathToFileURL(entry).href)
  return module.ESLint ?? module.default.ESLint
}

/** A manifest's package, "name" or "name@version", as { name, version? }. */
function parsePackage(entry) {
  const at = entry.indexOf('@', 1)
  if (at === -1) return { name: entry }
  return { name: entry.slice(0, at), version: entry.slice(at + 1) }
}

/** Which packages the check pins to a version are missing, or of another major. */
function packageProblems({ dest, check }) {
  const major = (version) => version.split('.')[0]
  return check.packages.flatMap((entry) => {
    const { name, version } = parsePackage(entry)
    if (!version) return []
    const path = join(dest, 'node_modules', name, 'package.json')
    const got = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8')).version
      : null
    if (got && major(got) === major(version)) return []
    return [
      `${check.name} needs ${entry}, and ${got ? `${got} is` : 'none is'} installed: run \`pnpm install\`, or \`pnpm add -D ${entry}\` if package.json does not name that version.`,
    ]
  })
}

/** Why `check` is not in force in this app; empty when it is. */
async function wiringProblems({ dest, check }) {
  const { wiring } = check
  const packages = packageProblems({ dest, check })
  if (packages.length > 0) return packages
  if (wiring.kind === 'run') return []
  if (wiring.kind === 'eslint') return eslintProblems({ dest, check })
  if (wiring.kind === 'test') {
    const { problem } = findWiredTest({ dest, check })
    return problem ? [problem] : []
  }
  return [
    `${check.name} is wired in a way this runner does not know ("${wiring.kind}"): sync again with the current scripts/standards-sync.mjs.`,
  ]
}

/**
 * Asks ESLint for the final config of a file each rule covers. That sees what the text
 * of the config cannot show: a later block that turns a rule off, or an ignored folder.
 */
async function eslintProblems({ dest, check }) {
  const ESLint = await appESLint(dest)
  if (!ESLint)
    return [
      `${check.name} needs eslint, which is not installed here: run \`pnpm install\` before \`standards:check\`.`,
    ]
  const eslint = new ESLint({ cwd: dest })
  const configs = new Map()
  const configFor = async (probe) => {
    if (!configs.has(probe))
      configs.set(probe, await eslint.calculateConfigForFile(join(dest, probe)))
    return configs.get(probe)
  }
  const missing = []
  const off = []
  try {
    for (const { id, probe } of check.rules) {
      const setting = (await configFor(probe))?.rules?.[id]
      const severity = Array.isArray(setting) ? setting[0] : setting
      if (severity === undefined) missing.push(id)
      else if (severity !== 2 && severity !== 'error')
        off.push(`${id} is not an error for ${probe}`)
    }
  } catch (err) {
    return [`the ESLint config does not load: ${err.message}`]
  }
  if (missing.length === check.rules.length)
    return [
      `${check.name} is not wired in: ${check.wiring.file} does not spread standards/${check.name}/index.mjs.`,
    ]
  return [
    ...missing.map(
      (id) => `${check.name}: ${id} reaches no file, so its folder is ignored`,
    ),
    ...off.map((line) => `${check.name}: ${line}`),
  ]
}

/** The rules of a check that need type information, which ESLint takes long to get. */
const typedRules = (check) =>
  check.rules.filter(({ typed }) => typed).map(({ id }) => id)

/** Whether an ESLint comment switches off the rule `id`. */
function switchesOff({ comment, id }) {
  const [text] = comment.value.trim().split(/\s-{2,}\s/)
  const [, names] =
    text.match(/^eslint-disable(?:-next-line|-line)?(?:\s+([^]*))?$/) ?? []
  if (names !== undefined)
    return names.split(',').some((name) => name.trim() === id)
  return (
    /^eslint-disable(-next-line|-line)?$/.test(text) ||
    (comment.type === 'Block' && /^eslint\s/.test(text) && text.includes(id))
  )
}

/**
 * Lints the app with a check's own config in place of the app's, so no comment, ignored
 * folder or later block there can hide a violation. Rules that need types do not run.
 * Returns { found: [{ rule, at, line, message }], typed, settings, problems }: `typed`
 * holds the files of each rule that needs types, `settings` how each is shipped, and
 * `problems` the comments that switch one off.
 */
async function lintVendored({ dest, check }) {
  const ESLint = await appESLint(dest)
  const { probe } = check.rules.find((rule) => /\.tsx?$/.test(rule.probe))
  const appConfig = await new ESLint({ cwd: dest }).calculateConfigForFile(
    join(dest, probe),
  )
  const parser = appConfig?.languageOptions?.parser
  if (!/typescript/.test(parser?.meta?.name))
    throw new Error(
      `the app's ESLint config gives ${probe} no TypeScript parser, such as the one of @tanstack/eslint-config`,
    )
  const load = (file) =>
    import(pathToFileURL(join(dest, checkPath(check.name, file))).href)
  const { default: shipped } = await load('index.mjs')
  const appPath = (file) => relative(dest, file).split(sep).join('/')

  const typed = Object.fromEntries(typedRules(check).map((id) => [id, []]))
  const problems = []
  // Stands in for a rule that needs types, on the same files.
  const standIn = (id) => ({
    create: (context) => ({
      Program() {
        const at = appPath(context.filename)
        typed[id].push(at)
        for (const comment of context.sourceCode.getAllComments())
          if (switchesOff({ comment, id }))
            problems.push(
              `${at}:${comment.loc.start.line} has a comment that switches off ${id}. Delete it and correct the code. For a real exception, add an "exempt" entry with a reason to ${BASELINE_FILE}.`,
            )
      },
    }),
  })
  const standInName = (id) => `standards-runner/${id.split('/')[1]}`
  const plugin = {
    rules: Object.fromEntries(
      Object.keys(typed).map((id) => [id.split('/')[1], standIn(id)]),
    ),
  }
  const config = shipped.map((block) =>
    Object.keys(block.rules ?? {}).some((id) => id in typed)
      ? {
          ...block,
          plugins: { ...block.plugins, 'standards-runner': plugin },
          rules: Object.fromEntries(
            Object.entries(block.rules).map(([id, setting]) =>
              id in typed ? [standInName(id), 'error'] : [id, setting],
            ),
          ),
        }
      : block,
  )
  // What git ignores is not the app's. The rules know that too; this saves reading it.
  if (check.files.includes('git-ignored.mjs')) {
    const { gitIgnored } = await load('git-ignored.mjs')
    const { ignores } = gitIgnored(dest)
    config.unshift({ ignores: [(file) => ignores(appPath(file))] })
  }
  const eslint = new ESLint({
    cwd: dest,
    allowInlineConfig: false,
    errorOnUnmatchedPattern: false,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
        languageOptions: { parser },
      },
      ...config,
    ],
  })
  const results = await eslint.lintFiles(['.'])
  if (results.length === 0) throw new Error('ESLint found no file to read')
  const settings = Object.assign({}, ...shipped.map(({ rules }) => rules))
  return { found: messagesOf({ results, appPath }), typed, settings, problems }
}

/** The findings in ESLint's results. Throws when it could not read a file. */
function messagesOf({ results, appPath }) {
  return results.flatMap(({ filePath, messages }) =>
    messages.flatMap(({ ruleId, messageId, line, message, fatal }) => {
      const at = appPath(filePath)
      if (fatal) throw new Error(`${at}:${line} ${message}`)
      // The rule itself takes a comment with a reason, and found one on this line.
      if (messageId === 'excused') return []
      return ruleId ? [{ rule: ruleId, at, line, message }] : []
    }),
  )
}

/**
 * Where the app's own ESLint, which runs the rules that need types, does not run one as
 * it is shipped: off, at warn, with other options, or in an ignored file.
 */
async function typedRuleProblems({ dest, check, typed, settings }) {
  const ESLint = await appESLint(dest)
  const eslint = new ESLint({ cwd: dest })
  const problems = []
  for (const [id, files] of Object.entries(typed))
    for (const at of files) {
      const config = await eslint.calculateConfigForFile(join(dest, at))
      const [severity, ...options] = [config?.rules?.[id] ?? 'off'].flat()
      const [, ...shipped] = settings[id]
      let state
      if (config === undefined)
        state = 'not run, because the config ignores it,'
      else if (severity !== 2 && severity !== 'error') state = 'not an error'
      else if (JSON.stringify(options) !== JSON.stringify(shipped))
        state = 'given other options'
      if (state)
        problems.push(
          `${id} is ${state} for ${at}. Take that out of the app's ESLint config.`,
        )
    }
  return problems
}

/**
 * The findings that the app's own ESLint does not report as errors on the same line, so
 * a comment or the app's config hides them. It reads only the files that have a finding,
 * and without types, which no rule here needs.
 */
async function hiddenFindings({ dest, found }) {
  const ESLint = await appESLint(dest)
  const rules = new Set(found.map(({ rule }) => rule))
  const eslint = new ESLint({
    cwd: dest,
    ruleFilter: ({ ruleId }) => rules.has(ruleId),
    overrideConfig: {
      files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
      languageOptions: {
        parserOptions: { project: false, projectService: false },
      },
    },
  })
  const files = [...new Set(found.map(({ at }) => join(dest, at)))]
  const results = await eslint.lintFiles(files)
  const appPath = (file) => relative(dest, file).split(sep).join('/')
  const shown = new Set(
    results.flatMap(({ filePath, messages }) =>
      messages
        .filter(({ severity }) => severity === 2)
        .map(({ ruleId, line }) => `${ruleId} at ${appPath(filePath)}:${line}`),
    ),
  )
  const all = found.map(({ rule, at, line }) => `${rule} at ${at}:${line}`)
  return [...new Set(all)].filter((place) => !shown.has(place))
}

/** What the shipped lint rules find that the baseline does not allow. */
async function lintProblems({ dest, check }) {
  let result
  let hidden = []
  try {
    result = await lintVendored({ dest, check })
    if (result.found.length > 0)
      hidden = await hiddenFindings({ dest, found: result.found })
    result.problems.push(
      ...(await typedRuleProblems({ dest, check, ...result })),
    )
  } catch (err) {
    return [`${check.name} could not judge this app: ${err.message}`]
  }
  const places = new Map()
  for (const { rule, at, line, message } of result.found) {
    const key = `${rule}: ${at}\n${message}`
    places.set(key, [...(places.get(key) ?? []), line])
  }
  const lines = [...places].map(([key, at]) => {
    const [place, ...message] = key.split('\n')
    const more = at.length > 5 ? ` and ${at.length - 5} more` : ''
    return `${place}:${at.slice(0, 5).join(', ')}${more} ${message.join(' ')}`
  })
  if (hidden.length > 0) {
    const more = hidden.length > 5 ? ` and ${hidden.length - 5} more` : ''
    lines.push(
      `A comment, or the app's ESLint config, hides from the app's own lint: ${hidden.slice(0, 5).join(', ')}${more}. That does not count for a rule of ${check.name}. For a real exception, add an "exempt" entry with a reason to ${BASELINE_FILE}.`,
    )
  }
  return [...lines, ...result.problems]
}

/**
 * Runs a check of the "run" kind. Its index.mjs exports
 * `run({ app, settings, owner, parseProfile })`, which returns { findings: [{ rule, at }], explain?(fresh) } and throws when it cannot
 * judge the app. `explain` turns the findings the baseline does not allow into messages.
 */
async function runVendored({ dest, check }) {
  const path = join(dest, checkPath(check.name, 'index.mjs'))
  const { checks, owner } = readConfig(dest)
  const settings = checks[check.name] ?? {}
  let result
  try {
    const { run } = await import(pathToFileURL(path).href)
    result = await run({ app: dest, settings, owner, parseProfile })
  } catch (err) {
    throw new Error(`${check.name} could not judge this app: ${err.message}`)
  }
  if (!Array.isArray(result?.findings))
    throw new Error(`${check.name} returned no findings array`)
  const listed = new Set(check.rules.map(({ id }) => id))
  const stray = result.findings.find((f) => !listed.has(f?.rule))
  if (stray !== undefined)
    throw new Error(
      `${check.name} reported ${stray?.rule}, which its ${CHECK_MANIFEST} does not list`,
    )
  return result
}

/** What a check of the "run" kind finds beyond the baseline, and what it lists in vain. */
async function runProblems({ dest, check }) {
  let result
  try {
    result = await runVendored({ dest, check })
  } catch (err) {
    return [err.message]
  }
  const { adopted, seeded, exempt } = readBaseline(dest)
  const fresh = []
  const problems = []
  for (const { id } of check.rules) {
    // baselineProblems() asks for the first --baseline run.
    if (!(id in adopted)) continue
    const allowed = { ...seeded[id] }
    for (const { rule, at, count = 1 } of exempt)
      if (rule === id) allowed[at] = (allowed[at] ?? 0) + count
    const found = result.findings.filter(({ rule }) => rule === id)
    const counts = {}
    for (const { at } of found) counts[at] = (counts[at] ?? 0) + 1
    // One by one: a check can find more than a single call takes as arguments.
    for (const finding of found)
      if (counts[finding.at] > (allowed[finding.at] ?? 0)) fresh.push(finding)
    const stale = Object.keys(allowed).filter(
      (at) => (counts[at] ?? 0) < allowed[at],
    )
    if (stale.length > 0)
      problems.push(
        `${BASELINE_FILE} allows more of ${id} than there is, at ${stale[0]}${stale.length > 1 ? ` and ${stale.length - 1} more` : ''}: run \`node scripts/standards-sync.mjs --baseline\`, and delete an "exempt" entry by hand.`,
      )
  }
  if (fresh.length === 0) return problems
  const messages =
    result.explain?.(fresh) ?? fresh.map(({ rule, at }) => `${rule}: ${at}`)
  return [...messages, ...problems]
}

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/
const NOT_SOURCE = (name) =>
  name.startsWith('.') ||
  ['node_modules', VENDORED_CHECKS, 'dist', 'coverage'].includes(name)

/** The app's test file that calls a check's assertion, or why none counts. */
function findWiredTest({ dest, check }) {
  const { imports, call, file } = check.wiring
  const callers = filesUnder(dest, NOT_SOURCE)
    .filter((path) => TEST_FILE.test(path))
    .map((path) => {
      const text = readFileSync(join(dest, path), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
      return { path, text }
    })
    .filter(
      ({ text }) =>
        text.includes(imports) && new RegExp(`\\b${call}\\s*\\(`).test(text),
    )
  if (callers.length === 0)
    return {
      problem: `${check.name} is not wired in: no test calls ${call}() from ${imports} (${file} is the usual place).`,
    }
  // `skipIf` stays allowed: an app with a database-free lane guards its tests with it.
  const running = callers.find(
    ({ text }) =>
      !/\.(skip|todo)\b|\bx(it|test|describe)\s*\(|\bskip\s*:\s*true/.test(
        text,
      ),
  )
  if (!running)
    return {
      problem: `${check.name}: ${callers[0].path} skips the test. Remove the skip, or switch the check off with a reason in ${CONFIG_FILE}.`,
    }
  return { path: running.path }
}

// ---- the baseline ----

function readBaseline(dest) {
  const path = join(dest, BASELINE_FILE)
  const raw = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  return {
    adopted: raw.adopted ?? {},
    seeded: raw.seeded ?? {},
    exempt: raw.exempt ?? [],
  }
}

const sum = (entries) => Object.values(entries).reduce((a, b) => a + b, 0)
const isCount = (n) => Number.isInteger(n) && n > 0

/**
 * What breaks the baseline's own rules: a rule not adopted yet, more seeded violations
 * than the change that adopted the rule found, an entry with no reason, or an entry
 * for a file that is gone. The checks themselves compare the counts with the code.
 */
function baselineProblems({ dest, checks }) {
  const { adopted, seeded, exempt } = readBaseline(dest)
  const kinds = new Map(
    checks.flatMap((c) => c.rules.map((r) => [r.id, c.wiring.kind])),
  )
  const problems = []
  const waiting = [...kinds.keys()].filter((id) => !(id in adopted))
  if (waiting.length > 0)
    problems.push(
      `${BASELINE_FILE} does not record ${waiting.length === kinds.size ? 'any rule yet' : waiting.join(', ')}: run \`node scripts/standards-sync.mjs --baseline\` once, in the pull request that wires the check in.`,
    )
  for (const [id, entries] of Object.entries(seeded)) {
    if (!Object.values(entries).every(isCount))
      problems.push(`${BASELINE_FILE}: every count under ${id} is 1 or more.`)
    else if (sum(entries) > (adopted[id] ?? 0))
      problems.push(
        `${BASELINE_FILE}: ${id} lists ${sum(entries)} seeded violations and was adopted with ${adopted[id] ?? 0}. Fix the new code, or add an "exempt" entry with a reason.`,
      )
  }
  for (const { rule, at, count = 1, reason } of exempt) {
    if (!rule || !at || !isCount(count))
      problems.push(
        `${BASELINE_FILE}: an exempt entry needs a rule, an "at", and a count of 1 or more.`,
      )
    else if (typeof reason !== 'string' || !reason.trim())
      problems.push(
        `${BASELINE_FILE}: the exempt entry of ${rule} for ${at} has no reason.`,
      )
  }
  const listed = [
    ...Object.keys(adopted).map((id) => ({ id })),
    ...Object.entries(seeded).flatMap(([id, entries]) =>
      Object.keys(entries).map((at) => ({ id, at })),
    ),
    ...exempt.map(({ rule, at }) => ({ id: rule, at })),
  ]
  const unknown = new Set(
    listed.filter(({ id }) => id && !kinds.has(id)).map(({ id }) => id),
  )
  for (const id of unknown)
    problems.push(
      `${BASELINE_FILE} names ${id}, which no check here has. Run \`node scripts/standards-sync.mjs --baseline\`.`,
    )
  for (const { id, at } of listed)
    if (at && kinds.get(id) === 'eslint' && !existsSync(join(dest, at)))
      problems.push(
        `${BASELINE_FILE}: ${id} lists ${at}, which is gone. Run \`node scripts/standards-sync.mjs --baseline\`.`,
      )
  return problems
}

/**
 * Every violation of a lint check. The app's own ESLint config runs the rules that need
 * types, because it says how the app gives them.
 */
async function allLintFindings({ dest, check }) {
  const { found, typed } = await lintVendored({ dest, check })
  const files = [...new Set(Object.values(typed).flat())]
  if (files.length === 0) return found
  const ESLint = await appESLint(dest)
  const eslint = new ESLint({
    cwd: dest,
    allowInlineConfig: false,
    ruleFilter: ({ ruleId }) => ruleId in typed,
  })
  const results = await eslint.lintFiles(files.map((at) => join(dest, at)))
  const appPath = (file) => relative(dest, file).split(sep).join('/')
  return [...found, ...messagesOf({ results, appPath })]
}

/** { rule: { at: count } } for every rule of `check`, with the baseline left out. */
async function findingsOf({ dest, check }) {
  const found = Object.fromEntries(check.rules.map(({ id }) => [id, {}]))
  const add = (rule, at) => {
    if (rule in found) found[rule][at] = (found[rule][at] ?? 0) + 1
  }
  const dir = mkdtempSync(join(tmpdir(), 'standards-findings-'))
  const file = join(dir, 'findings.json')
  try {
    if (check.wiring.kind === 'run') {
      const { findings } = await runVendored({ dest, check })
      for (const { rule, at } of findings) add(rule, at)
    } else if (check.wiring.kind === 'eslint') {
      for (const { rule, at } of await allLintFindings({ dest, check }))
        add(rule, at)
    } else {
      const { path } = findWiredTest({ dest, check })
      execFileSync(join(dest, 'node_modules/.bin/vitest'), ['run', path], {
        cwd: dest,
        env: { ...process.env, STANDARDS_FINDINGS: file },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      })
      if (!existsSync(file))
        throw new Error(
          `${path} skipped itself: set the test database it needs, and run this again`,
        )
      for (const { rule, at } of JSON.parse(readFileSync(file, 'utf8')))
        add(rule, at)
    }
    return found
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The baseline after one more run. A rule seen for the first time is adopted with
 * everything found; for any other, a seeded count can only fall.
 */
export function nextBaseline({ baseline, found, shipped }) {
  const keep = (map) =>
    Object.fromEntries(Object.entries(map).filter(([id]) => shipped.has(id)))
  const adopted = keep(baseline.adopted)
  const seeded = keep(baseline.seeded)
  const exempt = baseline.exempt.filter(({ rule }) => shipped.has(rule))
  for (const [id, counts] of Object.entries(found)) {
    const first = !(id in adopted)
    const entries = {}
    for (const [at, count] of Object.entries(counts)) {
      const excused = exempt
        .filter((e) => e.rule === id && e.at === at)
        .reduce((total, e) => total + (e.count ?? 1), 0)
      const left = Math.max(0, count - excused)
      const next = first ? left : Math.min(left, seeded[id]?.[at] ?? 0)
      if (next > 0) entries[at] = next
    }
    if (first) adopted[id] = sum(entries)
    if (Object.keys(entries).length > 0) seeded[id] = entries
    else delete seeded[id]
  }
  const sorted = (map) =>
    Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)))
  return {
    adopted: sorted(adopted),
    seeded: sorted(
      Object.fromEntries(
        Object.entries(seeded).map(([id, entries]) => [id, sorted(entries)]),
      ),
    ),
    exempt,
  }
}

async function runBaseline(dest) {
  const meta = readLocalMeta(dest)
  if (!meta?.checks)
    throw new Error(
      'No check is vendored here: run `pnpm standards:sync` first.',
    )
  const checks = readVendoredChecks({ dest, meta })
  const found = {}
  const failures = []
  // The vendored lint config reads this once, when it is first imported, and then
  // allows nothing. So it is set before anything loads the app's ESLint config.
  process.env.STANDARDS_FINDINGS = '1'
  for (const check of checks) {
    const problems = await wiringProblems({ dest, check })
    if (problems.length > 0) {
      failures.push(...problems)
      continue
    }
    try {
      Object.assign(found, await findingsOf({ dest, check }))
    } catch (err) {
      const output = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim()
      failures.push(`${check.name} did not run: ${output || err.message}`)
    }
  }
  const before = readBaseline(dest)
  const after = nextBaseline({
    baseline: before,
    found,
    shipped: new Set(checks.flatMap((c) => c.rules.map((r) => r.id))),
  })
  writeFileSync(
    join(dest, BASELINE_FILE),
    JSON.stringify(after, null, 2) + '\n',
  )
  for (const id of Object.keys(found).sort()) {
    const left = sum(after.seeded[id] ?? {})
    if (!(id in before.adopted)) console.log(`${id}: adopted with ${left}`)
    else if (left < sum(before.seeded[id] ?? {}))
      console.log(`${id}: ${sum(before.seeded[id])} → ${left}`)
  }
  if (failures.length > 0) {
    console.error(
      `standards:baseline — not recorded:\n${failures.map((f) => `  - ${f}`).join('\n')}`,
    )
    process.exit(1)
  }
  console.log(
    `standards:baseline — ${BASELINE_FILE} is current. A violation it does not list still fails its check.`,
  )
}

// ---- init ----

const SCRIPTS = {
  'standards:sync': 'node scripts/standards-sync.mjs',
  'standards:check': 'node scripts/standards-sync.mjs --check',
}
const FORMATTER_IGNORES = [
  STANDARD_PATH,
  'CODING_STANDARDS.*.md',
  '.standards-version',
  'scripts/standards-sync.mjs',
  // Anchored, so a folder such as docs/standards/ is still formatted.
  `/${VENDORED_CHECKS}/`,
]
const CI_FILES =
  /^(\.github|\.gitea)\/workflows\/.+\.ya?ml$|^[\w.-]*pipelines[\w.-]*\.ya?ml$/

/** The CI files of the repository that holds `dest`, as absolute paths. */
function ciFiles(dest) {
  let root = dest
  while (!existsSync(join(root, '.git')) && root !== dirname(root))
    root = dirname(root)
  if (!existsSync(join(root, '.git'))) root = dest
  return [
    ...['.github', '.gitea'].flatMap((d) =>
      filesUnder(join(root, d)).map((f) => `${d}/${f}`),
    ),
    ...readdirSync(root),
  ]
    .filter((f) => CI_FILES.test(f))
    .map((f) => join(root, f))
}

async function runExceptions(dest) {
  const entry = join(dest, checkPath('loosening', 'index.mjs'))
  if (!existsSync(entry))
    throw new Error(
      '--exceptions needs the check `loosening`, and this app does not have it.',
    )
  const { exceptionsOf } = await import(pathToFileURL(entry).href)
  console.log(JSON.stringify(exceptionsOf({ app: dest }), null, 2))
}

async function runInit({ dest, source }) {
  // Refuses a broken .standards.json before anything reads a part of it.
  readConfig(dest)
  // Nothing vendored yet, or vendored by a runner that knew no checks.
  if (!readLocalMeta(dest)?.checks) await runSync({ dest, source })
  const meta = readLocalMeta(dest)
  const checks = readVendoredChecks({ dest, meta })
  const pkgPath = join(dest, 'package.json')
  const pkg = existsSync(pkgPath)
    ? JSON.parse(readFileSync(pkgPath, 'utf8'))
    : {}
  const steps = []
  const step = (title, todo) => steps.push({ title, todo })

  const scripts = Object.entries(SCRIPTS).filter(
    ([name]) => !pkg.scripts?.[name],
  )
  step('package.json has the standards scripts', [
    ...(scripts.length ? ['Add to "scripts" in package.json:', ''] : []),
    ...scripts.map(([name, run]) => `  "${name}": "${run}",`),
  ])

  const installed = { ...pkg.dependencies, ...pkg.devDependencies }
  // A workspace package may hold what its check uses. A pinned one is read at the root.
  const anywhere = filesUnder(dest, NOT_SOURCE)
    .filter((path) => path.endsWith('/package.json'))
    .map((path) => JSON.parse(readFileSync(join(dest, path), 'utf8')))
    .reduce(
      (all, p) => ({ ...all, ...p.dependencies, ...p.devDependencies }),
      installed,
    )
  const packages = [...new Set(checks.flatMap((c) => c.packages))].filter(
    (entry) => {
      const { name, version } = parsePackage(entry)
      return !(name in (version ? installed : anywhere))
    },
  )
  step(
    'The packages the checks use are installed',
    packages.length ? ['Run:', '', `  pnpm add -D ${packages.join(' ')}`] : [],
  )

  const ignorePath = join(dest, '.prettierignore')
  const ignored = existsSync(ignorePath)
    ? readFileSync(ignorePath, 'utf8')
        .split('\n')
        .map((l) => l.trim().replace(/^\//, ''))
    : []
  const unignored = FORMATTER_IGNORES.filter(
    (line) => !ignored.includes(line.replace(/^\//, '')),
  )
  step('The formatter leaves the generated files alone', [
    ...(unignored.length
      ? ["Add to .prettierignore (or your formatter's ignore file):", '']
      : []),
    ...unignored.map((line) => `  ${line}`),
  ])

  for (const check of checks) {
    const problems = await wiringProblems({ dest, check })
    if (check.wiring.kind === 'run' && problems.length === 0)
      problems.push(...(await runProblems({ dest, check })))
    step(
      `${check.name}: ${check.title}`,
      problems.length
        ? [
            ...problems,
            '',
            ...(check.wiring.lines
              ? [
                  `Add to ${check.wiring.file}:`,
                  '',
                  ...check.wiring.lines.map((l) => (l ? `  ${l}` : '')),
                  '',
                ]
              : []),
            ...(check.settings.length > 0
              ? [
                  `Settings go in ${CONFIG_FILE}, under "checks": { "${check.name}": { … } }:`,
                  ...check.settings.map((s) => `  - ${s}`),
                ]
              : []),
            ...(check.required
              ? []
              : [
                  `An app the check cannot apply to switches it off with a reason:`,
                  `  "checks": { "${check.name}": { "off": "<why it cannot apply>" } }`,
                  `and then runs standards:sync again.`,
                ]),
          ]
        : [],
    )
  }

  if (checks.length > 0) {
    const problems = baselineProblems({ dest, checks })
    step(
      `${BASELINE_FILE} records what the checks found on adoption`,
      problems.length
        ? [
            ...problems,
            '',
            'Once every check above is wired in, and with the test database running, run once and commit the file:',
            '',
            '  node scripts/standards-sync.mjs --baseline',
          ]
        : [],
    )
  }

  const inCi = ciFiles(dest).some((f) =>
    /standards:check|standards-sync\.mjs --check/.test(readFileSync(f, 'utf8')),
  )
  step(
    'CI runs standards:check',
    inCi
      ? []
      : [
          'Add a CI step after the package install:',
          '',
          '  pnpm standards:check',
        ],
  )

  const todo = steps.filter((s) => s.todo.length > 0)
  console.log(
    `standards:init — v${meta.version} in ${dest}. This command edits none of the app's own files.\n`,
  )
  steps.forEach(({ title, todo: lines }, i) => {
    console.log(`${i + 1}. [${lines.length ? 'to do' : 'done'}] ${title}`)
    for (const line of lines) console.log(line ? `   ${line}` : '')
    if (lines.length) console.log('')
  })
  console.log(
    todo.length === 0
      ? 'Everything is in place.'
      : `${todo.length} left. Do them in order, in one pull request with the sync, and run \`node scripts/standards-sync.mjs --init\` again after each. When none is left, \`pnpm standards:check\`, \`pnpm lint\` and \`pnpm test\` pass.`,
  )
}

async function runSync({ dest, source }) {
  const config = readConfig(dest)
  const locals = readLocalProfiles({ dest, local: config.local })
  // A local profile may name canonical references in its front matter too.
  const localParsed = locals.map(({ text }) => parseProfile({ text }))
  const localRefs = localParsed.flatMap((p) => p.references)
  const { core, version, profileTexts, referenceTexts, checks, sha, shortSha } =
    await fetchCanonical({
      ...config,
      references: [...config.references, ...localRefs],
      localChecks: localParsed.flatMap((p) => p.checks),
      source,
    })
  const checkHashes = Object.fromEntries(
    checks.map(({ name, files }) => [
      name,
      Object.fromEntries(
        Object.entries(files).map(([f, text]) => [f, `sha256:${sha256(text)}`]),
      ),
    ]),
  )
  const texts = textsFor({
    core,
    profiles: config.profiles.map(({ scope }, i) => ({
      text: profileTexts[i],
      scope,
    })),
    locals: locals.map(({ entry, text }) => ({ text, scope: entry.scope })),
    references: referenceTexts,
    checks: checks.map(({ manifest }) => manifest),
  })
  const { body, references, profiles } = texts
  const expectedBodyHash = `sha256:${sha256(body)}`
  const referenceHashes = Object.fromEntries(
    references.map((r) => [referenceFile(r.name), `sha256:${sha256(r.body)}`]),
  )
  const localHashes = Object.fromEntries(
    locals.map(({ entry, hash }) => [entry.path, hash]),
  )
  const local = readLocalMeta(dest)

  // Skip only when the files are BOTH current (SHA matches) AND untampered (each text is
  // what the last sync wrote, its header too). A hand-edit or a changed local profile
  // leaves the SHA equal but a text different, so this still repairs it — sync is
  // self-healing. The header names the version of that sync: a release that touches
  // nothing of this app's leaves its files as they are.
  const isWritten = ([file, text]) => {
    const path = join(dest, file)
    return existsSync(path) && lf(readFileSync(path, 'utf8')) === text
  }
  const textsCurrent =
    local?.sha === sha &&
    local.profiles?.join() === profiles.map(({ name }) => name).join() &&
    Object.keys(local.referenceHashes ?? {})
      .sort()
      .join() === Object.keys(referenceHashes).sort().join() &&
    Object.entries(filesFor({ texts, version: local.version, sha })).every(
      isWritten,
    )
  const checksCurrent =
    JSON.stringify(local?.checks ?? {}) === JSON.stringify(checkHashes) &&
    Object.entries(checkHashes).every(([name, files]) =>
      Object.entries(files).every(
        ([f, hash]) => hashFile(join(dest, checkPath(name, f))) === hash,
      ),
    )
  if (textsCurrent && checksCurrent) {
    console.log(
      `standards:sync — already up to date (v${version}, ${shortSha}). No changes.`,
    )
    return
  }

  const profileNames = profiles.map((p) => p.name)
  const meta = {
    version,
    sha,
    shortSha,
    profiles: profileNames,
    bodyHash: expectedBodyHash,
    referenceHashes,
    localHashes,
    checks: checkHashes,
    source: CANONICAL_REPO,
    syncedAt: new Date().toISOString(),
  }
  for (const [file, text] of Object.entries(filesFor({ texts, version, sha })))
    writeFileSync(join(dest, file), text)
  // A reference the last sync vendored and this one does not is removed, by the
  // exact name the last sync recorded.
  for (const file of Object.keys(local?.referenceHashes ?? {})) {
    if (!(file in referenceHashes) && REFERENCE_FILE.test(file))
      rmSync(join(dest, file), { force: true })
  }
  // So is one no record names (a lost .standards-version), when its generated
  // header says it is a vendored reference.
  for (const file of readdirSync(dest)) {
    if (file in referenceHashes || !REFERENCE_FILE.test(file)) continue
    const text = lf(readFileSync(join(dest, file), 'utf8'))
    if (
      text.startsWith(HEADER_SIGNATURE) &&
      text.includes(`· ${REFERENCE_DIR}/`)
    )
      rmSync(join(dest, file), { force: true })
  }
  for (const { name, files } of checks) {
    mkdirSync(join(dest, VENDORED_CHECKS, name), { recursive: true })
    for (const [file, text] of Object.entries(files))
      writeFileSync(join(dest, checkPath(name, file)), lf(text))
  }
  removeDroppedChecks({ dest, before: local?.checks ?? {}, after: checkHashes })
  writeFileSync(
    join(dest, '.standards-version'),
    JSON.stringify(meta, null, 2) + '\n',
  )

  let action
  if (!local) action = `wrote v${version} (${shortSha})`
  else if (local.sha !== sha) action = `updated ${local.shortSha} → ${shortSha}`
  else action = `rebuilt (v${version}, ${shortSha})`
  const extras = [
    ...references.map((r) => referenceFile(r.name)),
    ...checks.map((c) => `${VENDORED_CHECKS}/${c.name}/`),
  ]
  console.log(
    `standards:sync — ${action} with ${profileNames.join(' + ')} in ${dest}` +
      `${extras.length ? `, and ${extras.join(', ')}` : ''}.`,
  )
  if (checks.length > 0)
    console.log(
      'Run `node scripts/standards-sync.mjs --init` to see whether each check is wired in.',
    )
}

/** Removes the check files the last sync wrote and this one does not, by exact name. */
function removeDroppedChecks({ dest, before, after }) {
  for (const [name, files] of Object.entries(before)) {
    if (!NAME.test(name)) continue
    const dir = join(dest, VENDORED_CHECKS, name)
    for (const file of Object.keys(files))
      if (CHECK_FILE.test(file) && !after[name]?.[file])
        rmSync(join(dir, file), { force: true })
    for (const folder of [dir, join(dest, VENDORED_CHECKS)])
      if (existsSync(folder) && readdirSync(folder).length === 0)
        rmdirSync(folder)
  }
}

if (isMain()) {
  try {
    const { mode, dest, source } = parseArgs(process.argv.slice(2))
    if (mode === 'help') console.log(USAGE)
    else if (mode === 'check') await runCheck(dest)
    else if (mode === 'init') await runInit({ dest, source })
    else if (mode === 'baseline') await runBaseline(dest)
    else if (mode === 'exceptions') await runExceptions(dest)
    else await runSync({ dest, source })
  } catch (err) {
    console.error(err.message || err)
    process.exit(1)
  }
}

// True when this file is the script node was asked to run, not a module that
// build.mjs imported. Compare real paths: node resolves symlinks for the main
// module, so on macOS a run from /var/folders/… loads /private/var/folders/….
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}
