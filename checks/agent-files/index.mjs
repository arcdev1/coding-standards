// An agent starts to work with at most 5,000 characters of instructions (§5.4).
//
// The AGENTS.md and CLAUDE.md of the app load at the start of every session, with the rules
// in .claude/rules/ that have no `paths`. Those of another folder load when work starts
// there. The files of one folder count together, as a session loads them: a file behind a
// symlink once, and with each file that an `@path` import brings in. Imports follow the
// rules of Claude Code (https://code.claude.com/docs/en/memory#import-additional-files).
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
// It reads Markdown without a parser. Only what is surely code or a comment hides an import,
// and the rest counts. So it can count more than Claude Code loads: an import in an indented
// code block, in a comment in the middle of a line, in a code span over two lines or in an
// HTML block, one after a fence that does not close as it opened, and one of a text file with
// an unknown ending.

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
  '.claude/AGENTS.md',
  '.claude/CLAUDE.md',
]
const MAX_HOPS = 4
const AGENT_FILE = /(^|\/)(AGENTS|CLAUDE)\.md$/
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
    .filter((path) => path.endsWith('/SKILL.md'))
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

// The start of a line, before its text: the marks of a quote and of a list item.
const LEAD = /^(?:[ \t>]|(?:[-*+]|\d+[.)])(?=[ \t]))*/
const SPAN = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g

/** `text` without its comments and its fenced blocks, as far as they surely are that. */
function withoutBlocks(text) {
  const lines = text.split('\n')
  const kept = []
  let inHtml = false
  let afterBlank = true
  // Where the text of the last list item starts, or 0 outside a list.
  let itemAt = 0
  for (let at = 0; at < lines.length; at += 1) {
    const [lead] = LEAD.exec(lines[at])
    const start = lines[at].slice(lead.length)
    const [fence] = /^`{3,}(?=[^`]*$)|^~{3,}/.exec(start) ?? []
    // Four spaces further is no fence, but a code span of the item.
    const width = lead.replace(/\t/g, '    ').length
    const isTooFar = itemAt > 0 && !afterBlank && width >= itemAt + 4
    if (/[^\s>]/.test(lead) || (afterBlank && start && width < itemAt))
      itemAt = lead.length
    afterBlank = lines[at].trim() === ''
    if (afterBlank) inHtml = false
    // One of these goes on over blank lines.
    if (/^<(?:pre|script|style|textarea)\b/i.test(start))
      return [...kept, ...lines.slice(at)]
    if (!fence && !start.startsWith('<!--')) {
      inHtml ||= /^<[a-z/!?]/i.test(start)
      kept.push(lines[at])
      continue
    }
    // Each line of it starts as the first one does, with spaces for the mark of an item.
    const inside = lead.replace(/[^\s>]/g, ' ')
    const close = fence
      ? new RegExp(`^[ \\t>]*${fence}${fence[0]}*[ \\t]*$`)
      : /-->/
    let end = fence ? at + 1 : at
    while (
      end < lines.length &&
      !close.test(lines[end]) &&
      (end === at ||
        lines[end].startsWith(inside) ||
        lines[end].trimEnd() === inside.trimEnd())
    )
      end += 1
    const last = lines[end] ?? ''
    const isClosed = fence
      ? last.startsWith(inside + fence)
      : close.test(last) && (end === at || last.startsWith(inside))
    // From here on nobody can say which fence opens and which one closes.
    if (!isClosed || (fence && (inHtml || isTooFar)))
      return [...kept, ...lines.slice(at)]
    // A dot stays in its place, because it was no blank line.
    kept.push(`${lead}. ${fence ? '' : last.replace(/^.*?-->/, '')}`)
    at = end
  }
  return kept
}

/**
 * The lines of `text` where an import can be. A code span hides one only where each backtick
 * has its pair on the same line, and not in a list, where Claude Code reads what is in it.
 */
function openLines(text) {
  const blocks = [[]]
  for (const line of withoutBlocks(text))
    if (line.trim() === '') blocks.push([])
    else blocks[blocks.length - 1].push(line)
  return blocks.flatMap((block) => {
    const rest = block.map((line) => line.replace(SPAN, ' '))
    const isPaired = !/`/.test(rest.join('')) && !/\\`/.test(block.join('\n'))
    // A backtick without a pair can turn what is in a span and what is not round.
    if (!isPaired) return block.map((line) => line.replace(/`/g, ' '))
    const isParagraph = block.every((line) =>
      /^(?:>[ \t]?)*(?![-*+][ \t]|\d+[.)][ \t])[^\s>]/.test(line),
    )
    return isParagraph ? rest : block
  })
}

// At the start of a word, with a backslash before each space of the path.
const IMPORT = /(?<![^\s*_[>])@((?:\\ |[^\s\\])+)/g

/** The paths that `text` names as imports. Most lead nowhere, such as `@types/node`. */
const importsIn = (text) =>
  [...openLines(text).join('\n').matchAll(IMPORT)].map(([, path]) =>
    path
      .replace(/\\ /g, ' ')
      // The section of a page, the address of a link, a tag, and the end of the sentence.
      .replace(/(#|\]\(|<).*$/, '')
      .replace(/(?<![*_.,;:!?)\]])[*_.,;:!?)\]]+$/, ''),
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
