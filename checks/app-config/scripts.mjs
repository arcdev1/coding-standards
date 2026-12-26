// Reads the commands of a package script: which program each one runs, and what the
// shell does after it.

const PIECE =
  /"(?:\\.|[^"\\])*"|'[^']*'|\d?>&\d?|&>>?|&&|\|\||[;|&\n]|\s+|[^\s;|&"']+/g
const OPERATORS = ['&&', '||', ';', '|', '&', '\n']
// Run what follows them, after their own flags; the flags listed take a value.
const WRAPPERS = {
  'cross-env': [],
  command: [],
  env: ['-u', '--unset', '-C', '--chdir'],
  exec: [],
  time: [],
  'xvfb-run': ['-s', '--server-args', '-n', '--server-num'],
}
// Run what follows `--`.
const ENV_LOADERS = ['dotenv', 'dotenvx', 'doppler', 'infisical', 'op']
const PNPM_VALUES = ['-C', '--dir', '-F', '--filter']
const NODE_VALUES = [
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '--env-file',
  '-C',
  '--conditions',
]
const RUNNERS = [
  'tsx',
  'bash',
  'sh',
  'zsh',
  'turbo',
  'nx',
  'make',
  'just',
  'concurrently',
  'npm-run-all',
  'run-s',
  'run-p',
]

/** [{ words, next }]: each command, and the operator after it, '' at the end. */
function split(script) {
  const found = [{ words: [''], next: '' }]
  for (const piece of script.match(PIECE) ?? []) {
    const { words } = found.at(-1)
    if (OPERATORS.includes(piece)) {
      found.at(-1).next = piece === '\n' ? ';' : piece
      found.push({ words: [''], next: '' })
    } else if (/^\s/.test(piece)) words.push('')
    else words[words.length - 1] += piece.replace(/^(["'])(.*)\1$/s, '$2')
  }
  const kept = found
    .map(({ words, next }) => ({ words: words.filter(Boolean), next }))
    .filter(({ words, next }) => words.length > 0 || next === '&')
  // A `;` that ends the script has nothing after it.
  if (kept.at(-1)?.next === ';') kept.at(-1).next = ''
  return kept
}

/** `words` from the first that is not a flag, or the value of one in `valued`. */
function afterFlags(words, valued = []) {
  let at = 0
  while (words[at]?.startsWith('-')) at += valued.includes(words[at]) ? 2 : 1
  return words.slice(at)
}

/**
 * What a command runs: { program, args }, or { script, args } for a package script, and
 * the variables it sets, as ["NAME=value"].
 */
function target(words, scripts) {
  const env = []
  return { ...programOf(words, scripts, env), env }
}

function programOf(words, scripts, env) {
  let rest = words
  for (;;) {
    const [first, ...others] = rest
    if (first === undefined) return { args: [] }
    if (/^\w+=/.test(first)) {
      env.push(first)
      rest = others
    } else if (Object.hasOwn(WRAPPERS, first))
      rest = afterFlags(others, WRAPPERS[first])
    else if (ENV_LOADERS.includes(first) && others.includes('--'))
      rest = others.slice(others.indexOf('--') + 1)
    else if (first === 'pnpx') rest = afterFlags(others)
    else if (first === 'pnpm') {
      const [verb, ...args] = afterFlags(others, PNPM_VALUES)
      if (verb === 'exec' || verb === 'dlx') rest = afterFlags(args)
      else if (verb === 'run') return { script: args[0], args: args.slice(1) }
      else if (Object.hasOwn(scripts, verb ?? '')) return { script: verb, args }
      else rest = [verb, ...args].filter(Boolean)
    } else if (first === 'node') {
      const [file, ...args] = afterFlags(others, NODE_VALUES)
      return { program: toolName(file ?? first), args }
    } else return { program: toolName(first), args: others }
  }
}

/** `node_modules/…/bin/eslint.js` is eslint; any other path stays a path. */
const toolName = (path) =>
  /(^|\/)node_modules\//.test(path)
    ? path.replace(/^.*\//, '').replace(/\.[cm]?js$/, '')
    : path

/**
 * A script's commands as { text, program, args, env, next }, with the app's own scripts it
 * calls put in their place.
 */
export function commands(scripts, name, seen = []) {
  return split(scripts[name] ?? '').flatMap(({ words, next }) => {
    const { script, program, args, env } = target(words, scripts)
    if (!script || !scripts[script] || [...seen, name].includes(script))
      return [
        { text: words.join(' '), program: program ?? '', args, env, next },
      ]
    const inner = commands(scripts, script, [...seen, name])
    // pnpm adds the arguments to the end of the script it runs.
    return inner.map((command, i) =>
      i < inner.length - 1
        ? { ...command, env: [...env, ...command.env] }
        : {
            ...command,
            env: [...env, ...command.env],
            args: [...command.args, ...args],
            next: command.next || next,
          },
    )
  })
}

/** True when the script behind a command could run any tool. */
export const hidesTool = ({ program }) =>
  RUNNERS.includes(program) ||
  program.includes('/') ||
  /\.([cm]?[jt]s|sh)$/.test(program)

/** True when a failure of the command at `index` fails the whole script. */
export const failureStops = (list, index) =>
  list.slice(index).every(({ next }) => next === '&&' || next === '')

const TOOLS = {
  prettier: {
    values: ['--log-level', '--cache-location', '--cache-strategy', '--plugin'],
    refused: [
      '--config',
      '--no-config',
      '--ignore-path',
      '--write',
      '-w',
      '--version',
      '-v',
      '--help',
      '-h',
      '--find-config-path',
      '--file-info',
      '--support-info',
    ],
  },
  eslint: {
    values: [
      '--max-warnings',
      '--format',
      '-f',
      '--output-file',
      '-o',
      '--cache-location',
      '--cache-file',
      '--cache-strategy',
      '--concurrency',
      '--flag',
      '--report-unused-disable-directives-severity',
      '--report-unused-inline-configs',
    ],
    refused: [
      '-c',
      '--config',
      '--no-config-lookup',
      '--rule',
      '--ignore-pattern',
      '--ext',
      '--quiet',
      '--fix',
      '--fix-dry-run',
      '--suppress-all',
      '--suppress-rule',
      '--suppressions-location',
      '--pass-on-unpruned-suppressions',
      '--print-config',
      '--env-info',
      '--init',
      '--version',
      '-v',
      '--help',
      '-h',
    ],
  },
  tsc: {
    values: ['-p', '--project', '--tsBuildInfoFile', '--pretty', '--noCheck'],
    // The type check's own flags; `--noCheck` is refused by gate-script.
    refused: [
      '--version',
      '-v',
      '--help',
      '-h',
      '--all',
      '--init',
      '--showConfig',
      '--listFilesOnly',
    ],
  },
  vitest: {
    first: ['run', 'watch', 'dev'],
    values: [
      '-c',
      '--config',
      '--reporter',
      '--outputFile',
      '--pool',
      '--maxWorkers',
      '--testTimeout',
      '--hookTimeout',
      '--teardownTimeout',
      '--bail',
      '--mode',
      '--coverage.provider',
      '--coverage.reporter',
      '--coverage.reportsDirectory',
    ],
    refused: [
      '--exclude',
      '-t',
      '--testNamePattern',
      '--changed',
      '--related',
      '--shard',
      '--dir',
      '-r',
      '--root',
      '--project',
      '--passWithNoTests',
      '--allowOnly',
      '--dangerouslyIgnoreUnhandledErrors',
      '--update',
      '-u',
      '--version',
      '-v',
      '--help',
      '-h',
    ],
  },
  playwright: {
    first: ['test'],
    values: [
      '-c',
      '--config',
      '--reporter',
      '--workers',
      '-j',
      '--retries',
      '--timeout',
      '--global-timeout',
      '--max-failures',
      '--output',
      '--trace',
      '--repeat-each',
      '--tsconfig',
    ],
    // `--grep` is refused by gate-script.
    elsewhere: ['--grep', '-g', '--grep-invert'],
    refused: [
      '--project',
      '--no-deps',
      '--list',
      '--test-list',
      '--test-list-invert',
      '--shard',
      '--last-failed',
      '--only-changed',
      '--pass-with-no-tests',
      '--ignore-snapshots',
      '--update-snapshots',
      '-u',
      '--ui',
      '--version',
      '-V',
      '--help',
      '-h',
    ],
  },
}
// Say nothing about which files a tool reads or which rules it applies.
const PLAIN_ENV = /^(CI|NODE_ENV|TZ|LANG|LC_ALL|FORCE_COLOR|NO_COLOR|DEBUG)=/
const MEMORY_ONLY = /^NODE_OPTIONS=(--max[-_]\S+(\s+|$))+$/

/** The words of a gate command that make its tool check less than the whole app. */
export function narrowing({ program, args, env }) {
  const { first = [], values, elsewhere = [], refused } = TOOLS[program]
  const found = env.filter(
    (word) => !PLAIN_ENV.test(word) && !MEMORY_ONLY.test(word),
  )
  let sub = first
  for (let i = 0; i < args.length; i++) {
    const [flag] = args[i].split('=')
    const hasValue = !args[i].includes('=')
    if (/^\d?>/.test(args[i])) {
      // `2>&1`, `>out.txt`, and `> out.txt`.
      if (/^\d?>>?$/.test(args[i])) i++
    } else if (sub.includes(args[i])) sub = []
    else if (!args[i].startsWith('-')) {
      const isProject = program === 'tsc' && args[i].endsWith('.json')
      if (!isProject && !/^(\.\/?|true|false)$/.test(args[i]))
        found.push(args[i])
    } else if (elsewhere.includes(flag)) i += hasValue ? 1 : 0
    else if (refused.some((name) => sameFlag(name, flag))) {
      found.push(args[i])
      // Its value is part of the same fault.
      if (hasValue && args[i + 1] && !/^-|^\.$/.test(args[i + 1])) i++
    } else if (hasValue && values.includes(flag)) i++
  }
  return found
}

/** tsc and vitest take a flag in any case, and vitest `--test-name-pattern` too. */
const sameFlag = (a, b) => {
  const plain = (flag) =>
    flag.length > 2 ? flag.slice(2).replaceAll('-', '').toLowerCase() : flag
  return a.startsWith('--') === b.startsWith('--') && plain(a) === plain(b)
}

/** True for a command that starts Vite's development server. */
export const startsDevServer = ({ program, args }) =>
  /^(vite|vinxi)$/.test(program) &&
  !args.some((arg) => ['build', 'preview', 'optimize', 'start'].includes(arg))
