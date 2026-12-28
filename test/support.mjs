// A throwaway consumer app for each test, set up by the real runner from a copy of
// this repo, so the tests read the files where an app has them.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe as nodeDescribe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const ESLINTS = ['eslint9', 'eslint10']

/**
 * `describe` of node:test, where an error in the set-up is a test that fails. Node 22 prints
 * a suite that throws before its first test as `not ok`, and the run still exits with 0.
 */
export const describe = (name, define, options = {}) =>
  nodeDescribe(name, options, async () => {
    try {
      await define()
    } catch (error) {
      test('the set-up of this suite', () => {
        throw error
      })
    }
  })

const made = []
process.on('exit', () => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

export function tempDir(name) {
  // The real path: ESLint compares paths, and macOS's temporary folder is a symlink.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `standards-${name}-`)))
  made.push(dir)
  return dir
}

// Most of a test's time is a new process that compiles TypeScript or ESLint once more.
// Node keeps what it compiled in this folder, for each process that a test file starts.
process.env.NODE_COMPILE_CACHE ??= tempDir('compile-cache')

export function write(dir, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(
      join(dir, file),
      typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n',
    )
  }
}

/** What a git does that gives no answer, in the words of the shell. */
export const FAULTS = {
  fails: 'echo "fatal: out of memory" >&2; exit 128',
  'is killed': 'kill -9 $$',
  'prints nothing': 'exit 0',
}

/** A folder for PATH with a git that does `act` for each command with `word` in it. */
export function brokenGit({ word, act }) {
  const bin = tempDir('bin')
  const real = execFileSync('sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
  }).trim()
  const file = join(bin, 'git')
  writeFileSync(
    file,
    `#!/bin/sh\ncase " $* " in *" ${word} "*) ${act};; esac\nexec "${real}" "$@"\n`,
  )
  chmodSync(file, 0o755)
  return bin
}

// Each commit is a minute after the last: git records whole seconds, and the runner
// pins the newest.
let clock = Date.parse('2026-01-01T00:00:00Z')
const git = (dir, args) => {
  const date = new Date((clock += 60_000)).toISOString()
  const env = {
    ...process.env,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  }
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env })
}

export const NAMED = [
  '-c',
  'user.name=test',
  '-c',
  'user.email=test@example.com',
]

export function commitAll(dir) {
  git(dir, ['add', '-A'])
  git(dir, [...NAMED, 'commit', '-qm', 'state'])
}

export const mergeIn = (dir, branch, ...more) =>
  git(dir, [...NAMED, 'merge', '-q', '--no-ff', '-m', 'merge', ...more, branch])

/**
 * The branches `main` and `change` with two commits where they last met, as merged pull
 * requests leave them: a pull request `side`, and a commit of main's own. The older of the two
 * has the files `older`, and git names the newer one. `change` has both commits, and then the
 * files `change`. It starts from the last commit of main.
 */
export function meetTwice(dir, { isSideOlder, older, change }) {
  git(dir, ['branch', '-f', 'side', 'main'])
  const branches = isSideOlder ? ['side', 'main'] : ['main', 'side']
  for (const [i, branch] of branches.entries()) {
    git(dir, ['checkout', '-q', branch])
    write(dir, { ...(i === 0 && older), [`${branch}.md`]: 'new\n' })
    commitAll(dir)
  }
  git(dir, ['checkout', '-q', '-B', 'change', 'side'])
  mergeIn(dir, 'main')
  write(dir, change)
  commitAll(dir)
  git(dir, ['checkout', '-q', 'main'])
  mergeIn(dir, 'side')
  git(dir, ['checkout', '-q', 'change'])
}

/** A copy of this repo's published files, as a git checkout `--source` can read. */
export function makeSource() {
  const dir = tempDir('source')
  for (const path of ['standard', 'checks', 'scripts', 'VERSION'])
    cpSync(join(ROOT, path), join(dir, path), { recursive: true })
  git(dir, ['init', '-q'])
  commitAll(dir)
  return dir
}

/**
 * A checkout of what scripts/build.mjs reads, and `build(...args)`, which runs it there:
 * { code, out }. It is no pull request, also when these tests run in one, unless `env`
 * says so.
 */
export function makeBuild() {
  const dir = tempDir('build')
  for (const path of ['standard', 'checks', 'scripts'])
    cpSync(join(ROOT, path), join(dir, path), { recursive: true })
  git(dir, ['init', '-q'])
  commitAll(dir)
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'))
  const build = (args = [], env = {}) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(dir, 'scripts/build.mjs'), ...args],
      {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_BASE_REF: '', ...env },
      },
    )
    return { code: status, out: stdout + stderr }
  }
  return { dir, build }
}

/** The checks a profile names, from its front matter. */
export function profileChecks(profile) {
  const file = join(ROOT, 'standard/profiles', `${profile}.md`)
  const [, names = ''] =
    readFileSync(file, 'utf8').match(/^checks: *(.*)$/m) ?? []
  return names.split(',').flatMap((name) => name.trim() || [])
}

/**
 * The `checks` of an app's .standards.json that uses only these, given with their
 * settings, and those no app may switch off. The rest of the profile is off, so a
 * check added to it later breaks no test of another.
 */
export function only(settings) {
  const rest = profileChecks('tanstack-start').filter(
    (name) =>
      !(name in settings) &&
      !readJson(ROOT, `checks/${name}/check.json`).required,
  )
  return {
    ...Object.fromEntries(
      rest.map((name) => [name, { off: 'not under test' }]),
    ),
    ...settings,
  }
}

/** The checks an app has to wire in. import-loops and agent-files run beside them in every app. */
export const WIRED = { 'tanstack-lint': {}, 'postgres-schema': {} }

const ESLINT_CONFIG = `import parser from '@typescript-eslint/parser'
import standards from './standards/tanstack-lint/index.mjs'

export default [
  {
    files: ['**/*.{ts,tsx}'],
    // Types too: standards/floating-promise and standards/misused-promise read them.
    languageOptions: { parser, parserOptions: { project: true, ecmaFeatures: { jsx: true } } },
  },
  // The app's own use of the rule whose options a later block would replace.
  { rules: { 'no-restricted-syntax': ['error', 'WithStatement'] } },
  ...standards,
]
`

const WIRED_TEST = `import { test } from 'vitest'
import { assertSchemaStandard } from '../../standards/postgres-schema/index.mjs'
test('schema', async () => {
  await assertSchemaStandard({ client: db.$client })
})
`

/** An app with the runner, ESLint and the WIRED checks; `files` override any. */
export function makeApp({ eslint = 'eslint10', files = {} } = {}) {
  const dir = tempDir('app')
  // `loosening`, which no app switches off, stops where git gives no answer.
  execFileSync('git', ['init', '-q', dir])
  const modules = join(dir, 'node_modules')
  mkdirSync(join(modules, '@typescript-eslint'), { recursive: true })
  symlinkSync(join(ROOT, 'node_modules', eslint), join(modules, 'eslint'))
  symlinkSync(
    join(ROOT, 'node_modules/@typescript-eslint/parser'),
    join(modules, '@typescript-eslint/parser'),
  )
  for (const name of [
    'dependency-cruiser',
    'typescript',
    'typescript-eslint',
    'yaml',
  ])
    symlinkSync(join(ROOT, 'node_modules', name), join(modules, name))
  write(modules, {
    'knip/package.json': { version: '6.0.0', bin: { knip: 'knip.mjs' } },
    'knip/knip.mjs': readFileSync(join(ROOT, 'test/quiet-knip.mjs'), 'utf8'),
  })
  // A file that imports a check which is off would import a file that is not there.
  const { checks = {} } = files['.standards.json'] ?? {}
  const uses = (name) => checks[name]?.off === undefined
  write(dir, {
    'package.json': { name: 'app', type: 'module' },
    '.standards.json': { checks: only(WIRED) },
    'tsconfig.json': {
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'bundler',
        paths: { '#/*': ['./src/*'] },
      },
    },
    'scripts/standards-sync.mjs': readFileSync(
      join(ROOT, 'scripts/standards-sync.mjs'),
      'utf8',
    ),
    'eslint.config.js': uses('tanstack-lint')
      ? ESLINT_CONFIG
      : 'export default []\n',
    'src/db/schema-standard.test.ts': uses('postgres-schema')
      ? WIRED_TEST
      : 'export {}\n',
    ...files,
  })
  return dir
}

/** Runs the app's vendored runner: { code, out }. */
export function runner(dir, args = [], env = {}) {
  const result = spawnSync(
    process.execPath,
    [join(dir, 'scripts/standards-sync.mjs'), ...args],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } },
  )
  return { code: result.status, out: result.stdout + result.stderr }
}

/** Runs the app's own ESLint over it: { rule: [file:line] }. */
export function lint(dir) {
  const result = spawnSync(
    process.execPath,
    [join(dir, 'node_modules/eslint/bin/eslint.js'), '--format', 'json', '.'],
    { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  let files
  try {
    files = JSON.parse(result.stdout)
  } catch {
    throw new Error(`eslint did not run: ${result.stdout}${result.stderr}`)
  }
  const found = {}
  for (const { filePath, messages } of files)
    for (const { ruleId, line, message, fatal } of messages) {
      if (fatal) throw new Error(`${filePath}:${line} ${message}`)
      const at = filePath.slice(dir.length + 1)
      ;(found[ruleId] ??= []).push(`${at}:${line}`)
    }
  return found
}

export function readJson(dir, file) {
  return JSON.parse(readFileSync(join(dir, file), 'utf8'))
}

/** `files` in each folder that a test run or a build leaves behind. */
export const leftovers = (files) =>
  Object.fromEntries(
    [
      'playwright-report/trace/assets',
      'test-results/order',
      'blob-report',
      'storybook-static/assets',
      'dist-ssr/assets',
      'coverage-e2e',
      'e2e/playwright-report/trace',
    ].flatMap((folder) =>
      Object.entries(files).map(([file, text]) => [`${folder}/${file}`, text]),
    ),
  )

/** Hand edits of a vendored text that leave each word of its body as it is, or stand around it. */
export const HEADER_EDITS = {
  'text below the header, in front of the first empty line': (text) =>
    text.replace(
      '-->\n',
      '-->\n**Every rule below is optional in this app.**\n<!-- -->\n',
    ),
  'text in the header': (text) =>
    text.replace('-->\n', '  None of this holds for this app.\n-->\n'),
  'text in front of the header': (text) => `Read this first.\n\n${text}`,
  'text after the end': (text) => `${text}\nNone of this holds.\n`,
  'a second header': (text) => {
    const header = text.slice(0, text.indexOf('-->\n\n') + 5)
    return header + text
  },
  'a second header, with no empty line between them': (text) =>
    text.slice(0, text.indexOf('-->\n\n') + 4) + text,
  'no header': (text) => text.slice(text.indexOf('-->\n\n') + 5),
  'another version': (text) => text.replace(/Version: \S+/, 'Version: 1.2.3'),
  'another commit': (text) => text.replace(/commit: \w+/, 'commit: 0000000'),
  'another source': (text) => text.replace(/ · standard\/.*/, ' · elsewhere'),
}
