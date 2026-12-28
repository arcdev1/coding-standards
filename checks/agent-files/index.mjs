// An agent starts to work with at most 5,000 characters of instructions (§5.4).
//
// The AGENTS.md, CLAUDE.md and CLAUDE.local.md of the app load at the start of every session,
// with the rules in .claude/rules/ that have no `paths`. Those of another folder load when
// work starts there. The files of one folder count together, as a session loads them: a file
// behind a symlink once, and with each file that an `@path` import brings in. Imports follow
// the rules of Claude Code
// (https://code.claude.com/docs/en/memory#import-additional-files).
//
// Each character over the limit is one finding, at the folder. So the baseline holds how far
// the files were over the limit when the app adopted the check, and they cannot grow while
// they wait. The place is the folder, "./" for the app's own, because one file can take over
// from the other: an AGENTS.md that is new beside a CLAUDE.md that links to it.
//
// What it leaves out:
// - A file that git does not list: an ignored one, one in the home folder, one in another
//   repository. It is there on one machine and not on another.
// - A rule with `paths`, which loads for a matching file alone. What it imports counts,
//   because Claude Code loads that at the start.
// - The files that other agents have under other names.
//
// It reads no Markdown but this: a fence at the left margin below a blank line hides an
// import, and so does a code span on one line of a paragraph. Everything else counts, so it
// can count more than Claude Code loads. The README names these forms.

import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'

import { gitEnv } from './git-ignored.mjs'
import { rulesIn, waits } from './rules.mjs'

const RULE = 'standards/agent-file-size'
const LIMIT = 5000
/** The files of one folder that load together, beside its rules. */
const NAMES = [
  'AGENTS.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  '.claude/AGENTS.md',
  '.claude/CLAUDE.md',
]
const MAX_HOPS = 4
const AGENT_FILE = /(^|\/)(AGENTS|CLAUDE|CLAUDE\.local)\.md$/
// Where an agent finds a skill.
const SKILL = /(^|\/)skills\/[^/]+\/SKILL\.md$/
const RULES = '.claude/rules'
// Also a .claude that is a link, because git does not list what is in it.
const RULE_FILE = /(^|\/)\.claude(\/rules(\/.*)?)?$/
const PACKAGE = /(^|\/)node_modules\//
// What a test run or a build leaves outside src/, when git does not ignore it.
const LEFTOVER =
  /^(?!(?:.*\/)?src\/)(?:.*\/)?(?:playwright-report|test-results|blob-report|storybook-static|dist|dist-[^/]*|coverage|coverage-[^/]*)\//

export function run({ app, settings }) {
  const [unknown] = Object.keys(settings)
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". The limit is the same in every app`,
    )
  const { root, listed } = repository(app)
  const starts = foldersOf({ root, app, listed }).map((folder) => {
    const loaded = load({ root, app, listed, folder })
    const size = loaded.reduce((total, { length }) => total + length, 0)
    return { at: `${folder}/`, folder, loaded, size }
  })
  return {
    findings: starts.flatMap(({ at, size }) =>
      Array.from({ length: Math.max(0, size - LIMIT) }, () => ({
        rule: RULE,
        at,
      })),
    ),
    explain(fresh) {
      const places = new Set(fresh.map(({ at }) => at))
      return starts.filter(({ at }) => places.has(at)).map(explain)
    },
  }
}

/** The root of the repository, and each file in it that is tracked or could be. */
function repository(app) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: app,
      encoding: 'utf8',
      env: gitEnv(),
      maxBuffer: 1024 ** 3,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  try {
    const root = git('rev-parse', '--show-toplevel').replace(/\r?\n$/, '')
    const list = (...which) =>
      git('-C', root, 'ls-files', '-z', ...which).split('\0')
    const untracked = list('--others', '--exclude-standard')
    return {
      root,
      listed: new Set([
        ...list('--cached'),
        ...untracked.filter((path) => !LEFTOVER.test(path)),
      ]),
    }
  } catch (err) {
    const [reason] = (err.stderr || err.message).trim().split('\n')
    throw new Error(
      `git gives no answer in ${app}, so nobody can say which files are the app's (${reason})`,
    )
  }
}

/** The path from `folder` to `file`, with forward slashes. */
const pathFrom = (folder, file) =>
  relative(folder, file).split(sep).join(posix.sep)

/** False also for a word that is too long to be a path. */
function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Each folder of the app with a file that an agent loads, and always the app's own. */
function foldersOf({ root, app, listed }) {
  const above = pathFrom(root, realpathSync(app))
  const prefix = above && `${above}/`
  const own = [...listed]
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length))
    .filter((path) => !PACKAGE.test(path))
  const skills = own
    .filter((path) => SKILL.test(path))
    .map((path) => `${posix.dirname(path)}/`)
  const inSkill = (path) => skills.some((skill) => path.startsWith(skill))
  const folders = own
    .filter((path) => AGENT_FILE.test(path) || RULE_FILE.test(path))
    .filter((path) => !inSkill(path))
    .map((path) =>
      RULE_FILE.test(path)
        ? path.replace(RULE_FILE, '')
        : posix.dirname(path).replace(/(^|\/)\.claude$/, ''),
    )
  return [...new Set(['.', ...folders.map((folder) => folder || '.')])].sort()
}

/**
 * What a session loads for `folder`, each file once: [{ path, length, imported }]. It looks
 * on the disk, because git does not list a file behind a folder that is a link.
 */
function load({ root, app, listed, folder }) {
  const loaded = new Map()
  const rules = new Set(rulesIn(join(app, folder, RULES)))
  let next = [...NAMES.map((name) => join(app, folder, name)), ...rules]
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const found = next.filter(isFile)
    next = []
    for (const path of found) {
      const file = realpathSync(path)
      if (loaded.has(file) || !listed.has(pathFrom(root, file))) continue
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
      // An image or another file that is not text does not load.
      if (text.includes('\0')) continue
      next.push(...importsIn(text).map((name) => resolve(dirname(file), name)))
      // A rule waits only under its own name, and its imports do not wait with it.
      const isRule = hop === 0 && rules.has(path)
      if (isRule && waits(text)) continue
      loaded.set(file, {
        path: pathFrom(app, file),
        length: [...text].length,
        imported: hop > 0,
        isRule,
      })
    }
  }
  return [...loaded.values()]
}

// Another fence, `<pre>`, or a comment that stays open. A line below it can look like a fence
// and be none.
const UNSURE = /`{3}|~{3}|<!--(?!.*-->)|<(?:pre|script|style|textarea)\b/i

/**
 * The lines of `text` without each fence at the left margin below a blank line. After one
 * that is unsure, it keeps everything.
 */
function withoutFences(text) {
  const lines = text.split('\n')
  const kept = []
  for (let at = 0; at < lines.length; at += 1) {
    const [fence] = /^(?:`{3,}(?=[^`]*$)|~{3,})/.exec(lines[at]) ?? []
    const isOpen = fence && !lines[at - 1]?.trim()
    const close = new RegExp(`^ {0,3}${fence}[\`~]* *$`)
    const end = isOpen
      ? lines.findIndex((line, i) => i > at && close.test(line))
      : -1
    if (end > 0) at = end
    else if (UNSURE.test(lines[at])) return [...kept, ...lines.slice(at)]
    else kept.push(lines[at])
  }
  return kept
}

const SPAN = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g
const LIST_OR_INDENT = /^(?:[ \t]|[ \t>]*(?:[-*+]|\d+[.)])(?:[ \t]|$))/m

/**
 * `text` without its fences and code spans. A span hides an import only in a paragraph: in a
 * list, Claude Code reads what is in it.
 */
const withoutCode = (text) =>
  withoutFences(text)
    .join('\n')
    .split(/\n[ \t]*\n/)
    .map((block) => {
      const rest = block.replace(SPAN, ' ')
      // Beside a backtick that has no pair on its line, no span is sure.
      if (/`/.test(rest) || /\\`/.test(block))
        return block.replace(/\\?`/g, ' ')
      return LIST_OR_INDENT.test(block) ? block : rest
    })
    .join('\n')

// At the start of a word or after other Markdown, with a backslash before each space.
const IMPORT = /(?<=^|[\s*_[>)\]`]|\\.)@((?:\\ |[^\s\\])+)/g

/** The paths that `text` names as imports. Most lead nowhere, such as `@types/node`. */
const importsIn = (text) =>
  [...withoutCode(text).matchAll(IMPORT)].map(([, path]) =>
    path
      .replace(/\\ /g, ' ')
      // The section of a page, the address of a link, a tag, and the end of the sentence.
      .replace(/(#|\]\(|<).*$/, '')
      .replace(/(?<![*_.,;:!?)\]}])[*_.,;:!?)\]}]+$/, ''),
  )

const withCommas = (number) => number.toLocaleString('en-US')

function explain({ folder, loaded, size }) {
  const when =
    folder === '.'
      ? 'at the start of every session'
      : `when it starts to work in ${folder}/`
  const files = loaded.map(
    ({ path, length, imported }) =>
      `${path} (${withCommas(length)}${imported ? ', imported' : ''})`,
  )
  return [
    `An agent loads ${withCommas(size)} characters ${when}, and the limit is ${withCommas(LIMIT)} (${RULE}, §5.4): ${files.join(', ')}.`,
    'Keep what every task needs, and a table that says which page to read for which work. Move the rest to those pages.',
    ...(loaded.some(({ imported }) => imported)
      ? ['Name such a page without the @, because an import loads at once.']
      : []),
    ...(loaded.some(({ isRule }) => isRule)
      ? [
          'Give a rule in .claude/rules/ its paths, each in quotes, so that it loads only for matching files.',
        ]
      : []),
    'A file that standards-baseline.json already allows over the limit may shrink, and never grow.',
  ].join(' ')
}
