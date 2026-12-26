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

/** What a command runs: { program, args }, or { script, args } for a package script. */
function target(words, scripts) {
  let rest = words
  for (;;) {
    const [first, ...others] = rest
    if (first === undefined) return { args: [] }
    if (/^\w+=/.test(first)) rest = others
    else if (Object.hasOwn(WRAPPERS, first))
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
 * A script's commands as { text, program, args, next }, with the app's own scripts it
 * calls put in their place.
 */
export function commands(scripts, name, seen = []) {
  return split(scripts[name] ?? '').flatMap(({ words, next }) => {
    const { script, program, args } = target(words, scripts)
    if (!script || !scripts[script] || [...seen, name].includes(script))
      return [{ text: words.join(' '), program: program ?? '', args, next }]
    const inner = commands(scripts, script, [...seen, name])
    // pnpm adds the arguments to the end of the script it runs.
    return inner.map((command, i) =>
      i < inner.length - 1
        ? command
        : {
            ...command,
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
