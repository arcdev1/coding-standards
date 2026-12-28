// An agent starts to work with at most 5,000 characters of instructions (§5.4).
//
// The AGENTS.md and CLAUDE.md of the app load at the start of every session, and those of
// another folder when work starts there. The files of one folder count together, as a
// session loads them: a file behind a symlink once, and with each file that an `@path`
// import brings in. Imports follow the rules of Claude Code
// (https://code.claude.com/docs/en/memory#import-additional-files).
//
// Each character over the limit is one finding, at the first file of the folder. So the
// baseline holds how far the files were over the limit when the app adopted the check, and
// they cannot grow while they wait.
//
// What it leaves out:
// - A file that git does not list: an ignored one, one in the home folder, one in another
//   repository. It is there on one machine and not on another.
// - The rules in .claude/rules/, and the files that other agents have under other names.
//
// It counts a little more than Claude Code loads, never less: a comment, and an import in an
// indented code block, in an HTML block, or of a text file with an unknown ending.

import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'

import { gitEnv } from './git-ignored.mjs'

const RULE = 'standards/agent-file-size'
const LIMIT = 5000
/** The files of one folder that load together. The first one there gives the place. */
const NAMES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.claude/AGENTS.md',
  '.claude/CLAUDE.md',
]
const MAX_HOPS = 4
const AGENT_FILE = /(^|\/)(AGENTS|CLAUDE)\.md$/
// What a package brings, and what a test run or a build leaves outside src/.
const NOT_OURS =
  /^(?:.*\/)?node_modules\/|^(?!(?:.*\/)?src\/)(?:.*\/)?(?:playwright-report|test-results|blob-report|storybook-static|dist|dist-[^/]*|coverage|coverage-[^/]*)\//

export function run({ app, settings }) {
  const [unknown] = Object.keys(settings)
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". The limit is the same in every app`,
    )
  const { root, listed } = repository(app)
  const starts = agentFiles({ root, app, listed }).map(({ folder, files }) => {
    const loaded = load({ root, app, listed, files })
    const size = loaded.reduce((total, { length }) => total + length, 0)
    return { at: files[0], folder, loaded, size }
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

/** The root of the repository, and every file in it that git does not ignore. */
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
    const files = git(
      ...['-C', root, 'ls-files', '-z'],
      ...['--cached', '--others', '--exclude-standard'],
    )
    return { root, listed: new Set(files.split('\0')) }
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

/** Each folder of the app with a file that an agent loads: [{ folder, files }]. */
function agentFiles({ root, app, listed }) {
  const above = pathFrom(root, realpathSync(app))
  const prefix = above && `${above}/`
  const own = new Set(
    [...listed]
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length)),
  )
  const skills = [...own]
    .filter((path) => path.endsWith('/SKILL.md'))
    .map((path) => `${posix.dirname(path)}/`)
  const counts = (path) =>
    own.has(path) &&
    !NOT_OURS.test(path) &&
    !skills.some((skill) => path.startsWith(skill)) &&
    isFile(join(app, path))
  const folders = [...own]
    .filter((path) => AGENT_FILE.test(path))
    .map((path) => posix.dirname(path).replace(/(^|\/)\.claude$/, '') || '.')
  return [...new Set(folders)]
    .sort()
    .map((folder) => ({
      folder,
      files: NAMES.map((name) => posix.join(folder, name)).filter(counts),
    }))
    .filter(({ files }) => files.length > 0)
}

/** What a session loads with `files`, each file once: [{ path, length, imported }]. */
function load({ root, app, listed, files }) {
  const loaded = new Map()
  let next = files.map((path) => join(app, path))
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const found = next.filter(isFile).map((path) => realpathSync(path))
    next = []
    for (const file of found) {
      if (loaded.has(file) || !listed.has(pathFrom(root, file))) continue
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
      // An image or another file that is not text does not load.
      if (text.includes('\0')) continue
      loaded.set(file, {
        path: pathFrom(app, file),
        length: [...text].length,
        imported: hop > 0,
      })
      next.push(...importsIn(text).map((path) => resolve(dirname(file), path)))
    }
  }
  return [...loaded.values()]
}

// Where an agent reads no import: a comment, a fenced block, and a code span, which ends
// with its paragraph.
const NOT_READ = new RegExp(
  [
    /<!--[\s\S]*?-->/,
    /^(?:[ \t>]|[-*+] |\d+[.)] )*(?<fence>`{3,}(?=[^`\n]*$)|~{3,}).*(?:\n(?![ \t>]*\k<fence>[`~]*[ \t]*$).*)*(?:\n.*)?/,
    /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'gm',
)
// At the start of a word, with a backslash before each space of the path.
const IMPORT = /(?<![^\s*_[])@((?:\\ |[^\s\\])+)/g

/** The paths that `text` names as imports. Most lead nowhere, such as `@types/node`. */
const importsIn = (text) =>
  [...text.replace(NOT_READ, ' ').matchAll(IMPORT)].map(([, path]) =>
    path
      .replace(/\\ /g, ' ')
      // The section of a page, the address of a link, and the end of the sentence.
      .replace(/(#|\]\().*$/, '')
      .replace(/[*_.,;:!?)\]]+$/, ''),
  )

const inWords = (number) => number.toLocaleString('en-US')

function explain({ at, folder, loaded, size }) {
  const when =
    folder === '.'
      ? 'at the start of every session'
      : `when it starts to work in ${folder}/`
  const files = loaded.map(
    ({ path, length, imported }) =>
      `${path} (${inWords(length)}${imported ? ', imported' : ''})`,
  )
  return [
    `${at}: an agent loads ${inWords(size)} characters ${when}, and the limit is ${inWords(LIMIT)} (${RULE}, §5.4).`,
    ...(files.length > 1 ? [`They are in ${files.join(', ')}.`] : []),
    'Keep what every task needs, and a table that says which page to read for which work. Move the rest to those pages.',
    ...(loaded.some(({ imported }) => imported)
      ? ['Name such a page without the @, because an import loads at once.']
      : []),
    'A file that standards-baseline.json already allows over the limit may shrink, and never grow.',
  ].join(' ')
}
