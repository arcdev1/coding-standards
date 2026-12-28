// Reads the commands of a package script: which program each one runs, and what the
// shell does after it.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/scripts.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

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

// The arguments that a gate step may give its tool, each with the values it may have. They
// say how the tool reports, how fast it works, or ask for more. Any other argument is a
// finding: a tool gets new ones with each version, and one that this list does not know may
// check less.
const ON = /^(true)?$/
const ON_OR_OFF = /^(true|false)?$/
const VALUE = /./
const COUNT = /^[1-9]\d*%?$/
const TOOLS = {
  prettier: {
    allowed: {
      '--check': ON,
      '-c': ON,
      '--list-different': ON,
      '-l': ON,
      '--log-level': VALUE,
      '--cache': ON_OR_OFF,
      '--cache-location': VALUE,
      '--cache-strategy': VALUE,
      '--color': ON_OR_OFF,
      '--no-color': ON,
    },
  },
  eslint: {
    allowed: {
      // lint-warnings reads these two.
      '--max-warnings': VALUE,
      '--report-unused-disable-directives-severity': VALUE,
      '--report-unused-disable-directives': ON,
      '--report-unused-inline-configs': VALUE,
      '--no-inline-config': ON,
      '--format': VALUE,
      '-f': VALUE,
      '--output-file': VALUE,
      '-o': VALUE,
      '--cache': ON_OR_OFF,
      '--cache-location': VALUE,
      '--cache-file': VALUE,
      '--cache-strategy': VALUE,
      '--concurrency': VALUE,
      '--color': ON_OR_OFF,
      '--no-color': ON,
      '--stats': ON,
      '--debug': ON,
    },
  },
  tsc: {
    allowed: {
      '-p': VALUE,
      '--project': VALUE,
      '-b': ON,
      '--build': ON,
      '--force': ON,
      '-f': ON,
      '--verbose': ON,
      '--noEmit': ON,
      '--strict': ON,
      '--incremental': ON_OR_OFF,
      '--tsBuildInfoFile': VALUE,
      '--pretty': ON_OR_OFF,
      '--diagnostics': ON_OR_OFF,
      '--extendedDiagnostics': ON_OR_OFF,
      '--generateTrace': VALUE,
      // gate-script refuses it when it is on.
      '--noCheck': ON_OR_OFF,
    },
  },
  vitest: {
    first: ['run', 'watch', 'dev'],
    allowed: {
      '--run': ON,
      // vitest-config reads the file it names.
      '-c': VALUE,
      '--config': VALUE,
      '--reporter': VALUE,
      '--outputFile': VALUE,
      '--silent': /^(true|false|passed-only)?$/,
      '--color': ON_OR_OFF,
      '--no-color': ON,
      '--logHeapUsage': ON_OR_OFF,
      '--pool': VALUE,
      '--maxWorkers': COUNT,
      '--testTimeout': VALUE,
      '--hookTimeout': VALUE,
      '--teardownTimeout': VALUE,
      '--bail': VALUE,
      '--sequence.shuffle': ON,
      '--sequence.seed': VALUE,
      '--expect.requireAssertions': ON,
      '--typecheck': ON,
      '--coverage': ON_OR_OFF,
      '--coverage.enabled': ON_OR_OFF,
      '--coverage.provider': VALUE,
      '--coverage.reporter': VALUE,
      '--coverage.reportsDirectory': VALUE,
    },
  },
  bddgen: { first: ['test'], allowed: { '--verbose': ON } },
  playwright: {
    first: ['test'],
    allowed: {
      // playwright-config reads the file it names.
      '-c': VALUE,
      '--config': VALUE,
      // gate-script refuses these three.
      '--grep': VALUE,
      '-g': VALUE,
      '--grep-invert': VALUE,
      '--reporter': VALUE,
      '--output': VALUE,
      '--trace': VALUE,
      '--quiet': ON,
      '--headed': ON,
      '--workers': COUNT,
      '-j': COUNT,
      '--timeout': VALUE,
      '--global-timeout': VALUE,
      '--max-failures': VALUE,
      '-x': ON,
      '--forbid-only': ON,
      '--fail-on-flaky-tests': ON,
      '--fully-parallel': ON,
      '--repeat-each': COUNT,
      '--retries': /^0$/,
    },
  },
}
// Say nothing about which files a tool reads or which rules it applies.
const PLAIN_ENV = /^(CI|NODE_ENV|TZ|LANG|LC_ALL|FORCE_COLOR|NO_COLOR|DEBUG)=/
const MEMORY_ONLY = /^NODE_OPTIONS=(--max[-_]\S+(\s+|$))+$/

/** The words of a gate command that its tool may not get there. */
export function narrowing({ program, args, env }) {
  const { first = [], allowed } = TOOLS[program]
  const values = new Map(
    Object.entries(allowed).map(([flag, value]) => [plain(flag), value]),
  )
  const found = env.filter(
    (word) => !PLAIN_ENV.test(word) && !MEMORY_ONLY.test(word),
  )
  let sub = first
  for (let i = 0; i < args.length; i++) {
    const word = args[i]
    if (/^\d?>/.test(word)) {
      // `2>&1`, `>out.txt`, and `> out.txt`.
      if (/^\d?>>?$/.test(word)) i++
    } else if (sub.includes(word)) sub = []
    else if (!word.startsWith('-')) {
      const isProject = program === 'tsc' && word.endsWith('.json')
      if (!isProject && !/^\.\/?$/.test(word)) found.push(word)
    } else {
      const [flag, ...rest] = word.split('=')
      const allows = values.get(plain(flag, program))
      let value = rest.join('=')
      let text = word
      // The next word is the value of a flag that needs one, or of a switch.
      const next = args[i + 1]
      if (
        rest.length === 0 &&
        next !== undefined &&
        (/^(true|false)$/.test(next) ||
          (!allows?.test('') && !/^(-|\.\/?$)/.test(next)))
      ) {
        value = next
        text = `${word} ${next}`
        i++
      }
      if (!allows?.test(value)) found.push(text)
    }
  }
  return found
}

/**
 * One name for each way to write a flag: vitest takes `--max-workers` for `--maxWorkers`,
 * and tsc takes any case and one dash.
 */
function plain(flag, program) {
  const long = flag.startsWith('--') || (program === 'tsc' && flag.length > 2)
  return long
    ? `--${flag.replace(/^--?/, '').replaceAll('-', '').toLowerCase()}`
    : flag
}

/** True for a command that starts Vite's development server. */
export const startsDevServer = ({ program, args }) =>
  /^(vite|vinxi)$/.test(program) &&
  !args.some((arg) => ['build', 'preview', 'optimize', 'start'].includes(arg))
