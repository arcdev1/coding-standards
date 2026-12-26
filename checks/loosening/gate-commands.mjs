// Reads which gate tools a script runs, through package scripts and shell files, and
// whether a changed command checks less than it did.

const TOOLS = new Set([
  ...['eslint', 'oxlint', 'biome', 'stylelint', 'tsc', 'vue-tsc', 'knip'],
  ...['vitest', 'jest', 'playwright', 'prettier', 'drizzle-kit', 'depcruise'],
  ...['gitleaks', 'trufflehog', 'actionlint', 'zizmor', 'shellcheck'],
  ...['ruff', 'mypy', 'pyright', 'pytest', 'cargo', 'gradle', 'gradlew'],
])
// Tools that check only when asked to.
const CHECKS_WITH = {
  prettier: /^(--check|-c|--list-different|-l)$/,
  playwright: /^test$/,
  'drizzle-kit': /^check$/,
  cargo: /^(test|clippy|--check)$/,
  gradle: /^:?([\w-]+:)*(test|check|build|ktlintCheck|detekt)$/,
}
CHECKS_WITH.gradlew = CHECKS_WITH.gradle
// A script of the app's own is a gate by its name, or by the flag.
const GATE_NAME =
  /(^|[-_.])(check|checks|lint|typecheck|verify|audit|validate|crap|scan)([-_.]|$)|^tests?[-_.]|[-_.]tests?$/
const WRITES = /^--(write|fix|baseline|init|update|help|version)$/

const WRAPPERS = {
  'cross-env': [],
  command: [],
  env: ['-u', '--unset', '-C', '--chdir'],
  exec: [],
  nice: ['-n'],
  nohup: [],
  sudo: ['-u'],
  time: [],
  timeout: ['-k', '-s'],
  'xvfb-run': ['-s', '--server-args', '-n', '--server-num'],
}
const LAUNCHERS = ['docker', 'podman', 'uv', 'poetry', 'mise', 'dotenvx', 'op']
const NODE_VALUES = ['-r', '--require', '--import', '--loader', '--env-file']
const PNPM_VALUES = ['-C', '--dir', '-F', '--filter', '--prefix']
const KEYWORD = /^(if|then|elif|else|do|while|until|!|\{|\}|\)|fi|done)$/

/** [{ words, next, passes }]: each command of a shell text, and the operator after it. */
function split(text) {
  const source = text
    .replace(/\$\{\{[\s\S]*?\}\}/g, '<expression>')
    .replace(/\\\r?\n/g, ' ')
    .replace(/^\s*#.*$/gm, '')
  const pieces =
    source.match(
      /"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\$\{[^}]*\}|\$\(|\d?[<>]&\d?|&>>?|&&|\|\||[;|&()`\n]|[^\S\n]+|(?:\\.|[^\s;|&()`"'$]|\$(?![({]))+/g,
    ) ?? []
  const list = [{ words: [''], next: '' }]
  for (const piece of pieces) {
    const { words } = list.at(-1)
    if (/^(&&|\|\||[;|&()`\n]|\$\()$/.test(piece)) {
      list.at(-1).next = piece
      list.push({ words: [''], next: '' })
    } else if (/^\s/.test(piece)) words.push('')
    else words[words.length - 1] += piece.replace(/^(["'])([\s\S]*)\1$/, '$2')
  }
  return list
    .map(({ words, next }) => {
      // A redirection says where the output goes, not what runs.
      const kept = words
        .filter(Boolean)
        .filter(
          (word, i, all) =>
            !/^\d?[<>]/.test(word) && !/^\d?(>>?|<)$/.test(all[i - 1] ?? ''),
        )
      // `|| true` passes, and `|| { echo …; exit 1; }` does not.
      const passes = /^(true|:|exit 0|echo) /.test(`${kept.join(' ')} `)
      while (KEYWORD.test(kept[0] ?? '')) kept.shift()
      return { words: kept, next, passes }
    })
    .filter(({ words }) => words.length > 0)
}

function afterFlags(words, valued = []) {
  let at = 0
  while (words[at]?.startsWith('-')) at += valued.includes(words[at]) ? 2 : 1
  return words.slice(at)
}

const nameOf = (path) =>
  path.replace(/^.*\//, '').replace(/\.([cm]?[jt]s|sh|py)$/, '')

/**
 * What one command runs: a package script, a text of shell, a shell file, or a tool. It is
 * null when it runs no program this file can name.
 */
function target(words, scripts) {
  let rest = words
  for (;;) {
    const [first, ...others] = rest
    if (first === undefined) return null
    if (/^\w+=/.test(first)) rest = others
    else if (Object.hasOwn(WRAPPERS, first)) {
      rest = afterFlags(others, WRAPPERS[first])
      if (first === 'timeout') rest = rest.slice(1)
    } else if (/^(npx|pnpx|bunx)$/.test(first)) rest = afterFlags(others)
    else if (/^(pnpm|npm|yarn)$/.test(first)) {
      const [verb, ...args] = afterFlags(others, PNPM_VALUES)
      if (/^(exec|dlx|x)$/.test(verb)) rest = afterFlags(args)
      else {
        const called = /^run(-script)?$/.test(verb) ? afterFlags(args) : [verb]
        const [script, ...more] = called[0] === verb ? [verb, ...args] : called
        if (Object.hasOwn(scripts, script ?? '')) return { script, args: more }
        return { tool: `${first} ${verb}`, args }
      }
    } else if (/^(bash|sh|zsh)$/.test(first)) {
      if (/^-\w*c$/.test(others[0] ?? '')) return { text: others[1] ?? '' }
      const [file, ...args] = afterFlags(others)
      return file ? { tool: nameOf(file), file, args } : null
    } else if (/^(node|tsx|python3?)$/.test(first)) {
      if (others.includes('--test'))
        return {
          tool: 'node --test',
          args: others.filter((w) => w !== '--test'),
        }
      const [file, ...args] = afterFlags(others, NODE_VALUES)
      return file ? { tool: nameOf(file), file, args } : null
    } else if (LAUNCHERS.includes(first)) {
      const at = others.findIndex((word) => TOOLS.has(nameOf(word)))
      if (at === -1) return null
      rest = others.slice(at)
    } else return { tool: nameOf(first), file: first, args: others }
  }
}

/** The variables a command is given in front of it: `CI=1 cross-env A=b tool`. */
function envOf(words) {
  const isEnv = (word) => /^\w+=/.test(word)
  const end = words.findIndex(
    (word) => !isEnv(word) && !Object.hasOwn(WRAPPERS, word),
  )
  return words.slice(0, end).filter(isEnv)
}

function isGate({ tool, args }) {
  if (args.some((arg) => WRITES.test(arg))) return false
  if (Object.hasOwn(CHECKS_WITH, tool))
    return args.some((arg) => CHECKS_WITH[tool].test(arg))
  return TOOLS.has(tool) || GATE_NAME.test(tool) || args.includes('--check')
}

/**
 * The gate commands `text` leads to, as [{ tool, args, ignored }]. `scripts` are the
 * package scripts it may call, and `readShell` gives the text of a shell file or null.
 */
export function gateCommands({ text, scripts, readShell = () => null }) {
  const walk = (source, seen) =>
    split(source).flatMap(({ words, next }, i, list) => {
      const run = target(words, scripts)
      if (!run) return []
      const ignored = next === '||' && list[i + 1]?.passes === true
      const mark = (found) =>
        ignored ? found.map((leaf) => ({ ...leaf, ignored })) : found
      if (run.text !== undefined) return mark(walk(run.text, seen))
      if (run.script !== undefined) {
        const { script } = run
        if (seen.includes(script)) return []
        const inner = walk(scripts[script], [...seen, script])
        // The package manager adds the arguments to the end of the script.
        const args = run.args.filter((arg) => arg !== '--')
        const last = inner.at(-1)
        if (last && args.length > 0)
          inner.splice(-1, 1, { ...last, args: [...last.args, ...args] })
        return mark(inner)
      }
      if (isGate(run))
        return mark([{ ...run, env: envOf(words), ignored: false }])
      const shell = /\.sh$/.test(run.file ?? '') ? readShell(run.file) : null
      if (shell === null || seen.includes(run.file)) return []
      return mark(walk(shell, [...seen, run.file]))
    })
  return walk(text, [])
}

/** The names of the package scripts `text` calls, and those they call. */
export function calledScripts({ text, scripts }) {
  const found = new Set()
  const walk = (source) => {
    for (const { words } of split(source)) {
      const run = target(words, scripts)
      if (run?.text !== undefined) walk(run.text)
      if (run?.script === undefined || found.has(run.script)) continue
      found.add(run.script)
      walk(scripts[run.script])
    }
  }
  walk(text)
  return [...found]
}

// ---- does a command check less than it did? ----

const SHORT = {
  '-c': '--config',
  '-g': '--grep',
  '-p': '--project',
  '-t': '--testNamePattern',
}
const VALUED = [
  ...['--config', '--exclude', '--ext', '--grep', '--grep-invert', '--shard'],
  ...['--ignore-path', '--ignore-pattern', '--max-warnings', '--project'],
  ...['--reporter', '--rule', '--testNamePattern', '--workers', '--manifest'],
]
const NARROWS =
  /^--(exclude|grep|grep-invert|ignore-path|ignore-pattern|rule|no-config-lookup|testNamePattern|changed|only-changed|last-failed|related|passWithNoTests|pass-with-no-tests|tolerant|project|dir)$/
const STRICT =
  /^--(coverage|max-warnings|strict|forbid-only|report-unused-disable-directives)$/
// Says how a run is done and never what it checks.
const NEUTRAL = /^--(shard|reporter|workers|run|no-color|color|cache)$/
const SUBCOMMANDS = ['run', 'test', '.', './']

/** The flags of a command as { '--flag': value }, and the paths it names. */
function read({ tool, args }) {
  const flags = {}
  const paths = []
  for (let i = 0; i < args.length; i += 1) {
    const [name, ...value] = args[i].split('=')
    const flag = tool === 'prettier' ? name : (SHORT[name] ?? name)
    if (!flag.startsWith('-')) {
      if (!SUBCOMMANDS.includes(args[i])) paths.push(args[i])
    } else if (NEUTRAL.test(flag)) {
      if (VALUED.includes(flag) && value.length === 0) i += 1
    } else if (value.length > 0) flags[flag] = value.join('=')
    else flags[flag] = VALUED.includes(flag) ? (args[(i += 1)] ?? '') : ''
  }
  return { flags, paths }
}

/** The tool as a person knows it: `eslint`, or `check.mjs` for a file of the app's own. */
export const toolText = ({ tool, file }) =>
  file && !TOOLS.has(tool) ? file.replace(/^.*\//, '') : tool

export const commandText = (command) =>
  [
    ...(command.env ?? []),
    toolText(command),
    ...command.args,
    ...(command.ignored ? ['|| true'] : []),
  ]
    .join(' ')
    .replace(/\s+/g, ' ')

export const sameCommand = (a, b) => {
  const key = (command) => {
    const { flags, paths } = read(command)
    return JSON.stringify([
      command.tool,
      [...(command.env ?? [])].sort(),
      Object.entries(flags).sort(),
      paths.sort(),
    ])
  }
  return key(a) === key(b)
}

/** Why `after` checks less than `before`, as a phrase, or null when nothing shows that. */
export function checksLess({ before, after }) {
  if (after.ignored && !before.ignored) return 'its failure is ignored'
  const was = read(before)
  const is = read(after)
  for (const [flag, value] of Object.entries(is.flags))
    if (NARROWS.test(flag) && was.flags[flag] !== value)
      return `${flag}${value && ` ${value}`} is new`
  for (const [flag, value] of Object.entries(was.flags)) {
    if (!STRICT.test(flag)) continue
    if (!(flag in is.flags)) return `${flag} is gone`
    if (flag === '--max-warnings' && Number(is.flags[flag]) > Number(value))
      return `${flag} went from ${value} to ${is.flags[flag]}`
  }
  // Only a known tool's paths are known to say what it reads.
  if (!TOOLS.has(before.tool) && before.tool !== 'node --test') return null
  const gone = was.paths.filter((path) => !is.paths.includes(path))
  if (is.paths.length > 0 && was.paths.length === 0)
    return `it reads only ${is.paths.join(' ')}`
  if (is.paths.length > 0 && gone.length > 0)
    return `it no longer reads ${gone.join(' ')}`
  return null
}
