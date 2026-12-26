// Reads which gate tools a script runs, through package scripts and shell files, what stands
// around each, and whether a changed command checks less than it did.
import { contentOf } from './text.mjs'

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

const PIECES = new RegExp(
  [
    String.raw`(?<![^\s;|&()])#[^\n]*`,
    String.raw`\$\{\{[\s\S]*?\}\}`,
    String.raw`"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\$\{[^}]*\}|\$\(`,
    String.raw`\d?[<>]&\d?|&>>?|&&|\|\||[;|&()` +
      '`' +
      String.raw`\n]|[^\S\n]+`,
    String.raw`(?:\\.|[^\s;|&()"'$` + '`' + String.raw`\\]|\$(?![({]))+`,
    String.raw`[\s\S]`,
  ].join('|'),
  'g',
)
// Output that goes to a log, or nowhere, and the other output with it.
const TO_A_LOG = /^((\d?|&)>>?([\w./$"{}-]*\.log"?|\/dev\/null)|2>&1)$/
const REDIRECTS = /^\d?[<>]|^&>/

/**
 * Each command of a shell text: its `words`, the `keywords` and the `redirects` it stands
 * with, its `raw` text, the operator after it, and whether it always passes.
 */
function split(text) {
  const pieces = text.replace(/\\\r?\n/g, ' ').match(PIECES) ?? []
  const list = [{ words: [''], raw: '', next: '' }]
  let open = 0
  for (const piece of pieces) {
    const command = list.at(-1)
    if (piece.startsWith('#')) continue
    if (/^(&&|\|\||[;|&()`\n]|\$\()$/.test(piece)) {
      command.next = piece
      if (/\($/.test(piece)) open += 1
      // `a | b)` with nothing open is a label of a `case`, and runs nothing.
      else if (piece === ')' && open === 0)
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (i < list.length - 1 && list[i].next !== '|') break
          list[i].words = []
        }
      else if (piece === ')') open -= 1
      list.push({ words: [''], raw: '', next: '' })
      continue
    }
    command.raw += /^\s/.test(piece) ? ' ' : piece
    if (/^\s/.test(piece)) command.words.push('')
    else
      command.words[command.words.length - 1] += piece.replace(
        /^(["'])([\s\S]*)\1$/,
        '$2',
      )
  }
  return list.map(({ words, raw, next }) => {
    // A redirection says where the output goes, not what runs.
    const all = words.filter(Boolean)
    const isRedirect = (word, i) =>
      REDIRECTS.test(word) || /^(\d?(>>?|<)|&>>?)$/.test(all[i - 1] ?? '')
    const kept = all.filter((word, i) => !isRedirect(word, i))
    // `|| true` passes, and `|| { echo …; exit 1; }` does not.
    const passes = /^(true|:|exit 0|echo) /.test(`${kept.join(' ')} `)
    const start = kept.findIndex((word) => !KEYWORD.test(word))
    const at = start === -1 ? kept.length : start
    return {
      words: kept.slice(at),
      keywords: kept.slice(0, at).join(' '),
      redirects: all
        .filter(isRedirect)
        .join(' ')
        .replace(/> /g, '>')
        .split(' ')
        .filter((word) => !TO_A_LOG.test(word))
        .join(' '),
      raw: raw.trim(),
      next,
      passes,
    }
  })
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
 * null when it runs no program this file can name. `head` is what stands in front of that.
 */
function target(words, scripts) {
  let rest = words
  const upTo = (count) => words.slice(0, words.length - count).join(' ')
  for (;;) {
    const [first, ...others] = rest
    if (first === undefined) return null
    const front = upTo(rest.length)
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
        if (Object.hasOwn(scripts, script ?? ''))
          return { script, args: more, head: upTo(more.length + 1) }
        const head = upTo(args.length)
        return { tool: `${first} ${verb}`, args, head }
      }
    } else if (/^(bash|sh|zsh)$/.test(first)) {
      const at = others.findIndex((word) => !/^-/.test(word))
      const flags = at === -1 ? others : others.slice(0, at)
      if (flags.some((flag) => /^-\w*c$/.test(flag)))
        return {
          text: others[at] ?? '',
          head: upTo(others.length - flags.length),
        }
      const [file, ...args] = afterFlags(others)
      const head = upTo(args.length + 1)
      return file ? { tool: nameOf(file), file, args, head } : null
    } else if (/^(node|tsx|python3?)$/.test(first)) {
      if (others.includes('--test'))
        return {
          tool: 'node --test',
          args: others.filter((w) => w !== '--test'),
          head: `${front} ${first} --test`.trim(),
        }
      const [file, ...args] = afterFlags(others, NODE_VALUES)
      const head = upTo(args.length + 1)
      return file ? { tool: nameOf(file), file, args, head } : null
    } else if (LAUNCHERS.includes(first)) {
      const at = others.findIndex((word) => TOOLS.has(nameOf(word)))
      if (at === -1) return null
      rest = others.slice(at)
    } else
      return { tool: nameOf(first), file: first, args: others, head: front }
  }
}

function isGate({ tool, args }) {
  if (args.some((arg) => WRITES.test(arg))) return false
  if (Object.hasOwn(CHECKS_WITH, tool))
    return args.some((arg) => CHECKS_WITH[tool].test(arg))
  return TOOLS.has(tool) || GATE_NAME.test(tool) || args.includes('--check')
}

// Ways to start a program that change nothing about it.
const PLAIN = {
  script: /^(pnpm|npm|yarn)( run)?$/,
  text: /^(bash|sh) -c$/,
  shell: /^(bash|sh)?$/,
  tool: /^(pnpm exec|npx)?$/,
}
const SHEBANG = /^#!\s*(\/usr)?\/bin\/(env )?(ba)?sh\s*$/
const STOPS_AT_FAILURE = /^set -[eux]+(o pipefail)?$/

const headOf = (kind, head) => (PLAIN[kind].test(head) ? '' : head)

/** How a gate is started, or '' for the usual way. A new version of an image is no change. */
function headOfGate({ tool, file, head }) {
  if (head === tool) return ''
  const text =
    file === undefined
      ? head
      : TOOLS.has(file)
        ? headOf('tool', head)
        : `${head} ${file}`.trim()
  return /\b(docker|podman) /.test(text)
    ? text.replace(/:v?\d[\w.-]*(@sha256:\w+)?(?= |$)/g, '')
    : text
}

/**
 * A shell text as { stops, items }. Each item is a command: a `gate`, the `inner` text of a
 * script that leads to one, or neither. `stops` is true when a failure ends the text.
 */
function parseText({ text, stops, scripts, readShell, seen = [] }) {
  const commands = split(text)
  const [first] = commands.filter(({ raw }) => raw)
  const inside = (more) =>
    parseText({ stops: false, scripts, readShell, seen, ...more })
  const items = commands.map((command, i) => {
    const { words } = command
    const run = target(words, scripts)
    if (!run || (command === first && STOPS_AT_FAILURE.test(command.raw)))
      return command
    // Its text becomes a part of this one.
    if (/^(source|\.)$/.test(words[0])) {
      const read = readShell(words[1] ?? '')?.text ?? ''
      return { ...command, raw: `${command.raw} (${contentOf(read)})` }
    }
    const item = { ...command }
    if (run.text !== undefined) {
      item.head = headOf('text', run.head)
      item.inner = inside({ text: run.text })
    } else if (run.script !== undefined) {
      if (seen.includes(run.script)) return command
      item.head = headOf('script', run.head)
      item.inner = inside({
        text: scripts[run.script],
        seen: [...seen, run.script],
      })
      // The package manager adds the arguments to the end of the script.
      const last = gatesOf(item.inner).at(-1)
      last?.args.push(...run.args.filter((arg) => arg !== '--'))
    } else if (isGate(run)) {
      item.head = headOfGate(run)
      item.gate = { ...run, args: [...run.args], ignored: false }
    } else {
      const shell = /\.sh$/.test(run.file ?? '') ? readShell(run.file) : null
      if (shell === null || seen.includes(run.file)) return command
      const [line] = shell.text.split('\n')
      item.head = [
        headOf('shell', run.head),
        line.startsWith('#!') && !SHEBANG.test(line) ? line : '',
        shell.twins ?? '',
      ]
        .filter(Boolean)
        .join(' ')
      item.inner = inside({ text: shell.text, seen: [...seen, run.file] })
    }
    const gates = item.gate ? [item.gate] : gatesOf(item.inner)
    if (gates.length === 0) return command
    const then = commands.slice(i + 1).find(({ raw }) => raw)
    if (command.next === '||' && then?.passes)
      for (const gate of gates) gate.ignored = true
    return item
  })
  const isStopped = stops || STOPS_AT_FAILURE.test(first?.raw ?? '')
  return {
    stops: isStopped && !/\bset\s+\+/.test(text),
    items: items.filter(
      (item) => item.raw !== first?.raw || !STOPS_AT_FAILURE.test(item.raw),
    ),
  }
}

const gatesOf = ({ items }) =>
  items.flatMap(({ gate, inner }) =>
    gate ? [gate] : inner ? gatesOf(inner) : [],
  )

/** The commands between two line ends or semicolons, with those that are empty left out. */
function statementsOf({ items }) {
  const statements = [[]]
  for (const item of items) {
    statements.at(-1).push(item)
    if (/^[;\n]$/.test(item.next)) statements.push([])
  }
  return statements.filter((list) =>
    list.some(({ raw, next }) => raw || !/^[;\n]?$/.test(next)),
  )
}

// A program by its path, with no variable, option or wrapper.
const PROGRAM = /^((node|tsx|python3?|bash|sh) )?[\w./-]+$/
// `|| exit 1`, and the same after a message.
const STILL_FAILS =
  /(?<=<this>) \|\| (exit [1-9]\d?|\{ echo [^\n$`&|<>]*\nexit [1-9]\d?\n\})(?=\n|$)/g

const isChain = (statement) =>
  statement.slice(0, -1).every(({ next }) => next === '&&')

/** True for a command that runs gates, and nothing that could touch another one. */
function isPure({ keywords, redirects, head, gate, inner }) {
  if (keywords || redirects) return false
  if (gate) return !head || PROGRAM.test(head)
  if (head) return false
  if (!inner) return false
  const statements = statementsOf(inner)
  return (
    (inner.stops || statements.length === 1) &&
    statements.every((list) => isChain(list) && list.every(isPure))
  )
}

/**
 * The text with each gate as its name. With `own`, that gate is `<this>`, and the others
 * are left out where their coming and going changes nothing for it: as a statement of
 * their own where a failure stops the text, and in a last chain of `&&`.
 */
function show(node, own) {
  const holdsOwn = ({ gate, inner }) =>
    gate ? gate === own : inner ? gatesOf(inner).includes(own) : false
  const canDrop = (item) => own && isPure(item) && !holdsOwn(item)
  const textOf = (item) => {
    const { keywords, head, redirects, gate, inner, raw } = item
    if (!gate && !inner) return raw
    const text = gate
      ? `<${gate === own ? 'this' : gate.tool}>`
      : show(inner, holdsOwn(item) ? own : undefined)
    return [keywords, head, text.includes('\n') ? `(${text})` : text, redirects]
      .filter(Boolean)
      .join(' ')
  }
  const statements = statementsOf(node)
  return statements
    .map((list, i) => {
      const isLast = i === statements.length - 1
      let kept = list
      if (isChain(list) && isLast) kept = list.filter((item) => !canDrop(item))
      else if (isChain(list) && node.stops && list.every(canDrop)) kept = []
      return kept
        .map((item, at) => {
          const isEnd =
            at === kept.length - 1 && /^[;\n]?$|^&&$/.test(item.next)
          return isEnd ? textOf(item) : `${textOf(item)} ${item.next}`
        })
        .join(' ')
    })
    .filter(Boolean)
    .join('\n')
    .replace(STILL_FAILS, '')
}

/**
 * The gate commands `text` leads to, as [{ tool, args, ignored, around, whole }]. `scripts`
 * are the package scripts it may call, `readShell` gives a shell file as { text } or null,
 * and `stops` says that the shell ends at the first failure. `around` is what stands around
 * the gate, to compare. `whole` is the text with every gate, to name in a line.
 */
export function gateCommands({
  text,
  scripts,
  readShell = () => null,
  stops = false,
}) {
  const node = parseText({ text, stops, scripts, readShell })
  const whole = show(node)
  return gatesOf(node).map((gate) => ({
    ...gate,
    around: show(node, gate),
    whole,
  }))
}

/** `text`, and that of each package script and shell file it leads to. */
export function reachedText({ text, scripts, readShell }) {
  const seen = new Set()
  const walk = (source) => {
    if (seen.has(source)) return
    seen.add(source)
    for (const { words } of split(source)) {
      const run = target(words, scripts)
      if (run?.text !== undefined) walk(run.text)
      else if (run?.script !== undefined) walk(scripts[run.script])
      else
        for (const word of words)
          if (/\.sh$/.test(word)) walk(readShell(word)?.text ?? '')
    }
  }
  walk(text)
  return [...seen].join('\n')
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
const NEUTRAL = /^--(reporter|workers|run|no-color|color|cache)$/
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
      const given = VALUED.includes(flag) && value.length === 0
      const text = given ? (args[(i += 1)] ?? '') : value.join('=')
      // A file, or a value the shell makes, can be anything.
      if (!/^[\w%,-]*$/.test(text)) flags[flag] = text
    } else if (value.length > 0) flags[flag] = value.join('=')
    else flags[flag] = VALUED.includes(flag) ? (args[(i += 1)] ?? '') : ''
  }
  return { flags, paths }
}

/** The tool as a person knows it: `eslint`, or `check.mjs` for a file of the app's own. */
export const toolText = ({ tool, file }) =>
  file && !TOOLS.has(tool) ? file.replace(/^.*\//, '') : tool

export const commandText = (command) =>
  [toolText(command), ...command.args, ...(command.ignored ? ['|| true'] : [])]
    .join(' ')
    .replace(/\s+/g, ' ')

export const sameCommand = (a, b) => {
  const key = (command) => {
    const { flags, paths } = read(command)
    return JSON.stringify([
      command.tool,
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

/** True when every difference is one that this program knows to check as much or more. */
export function isExplained({ before, after }) {
  const [was, is] = [read(before), read(after)]
  const names = new Set([...Object.keys(was.flags), ...Object.keys(is.flags)])
  for (const flag of names) {
    if (was.flags[flag] === is.flags[flag]) continue
    const isStricter = flag in is.flags ? STRICT : NARROWS
    if (!isStricter.test(flag)) return false
  }
  if (sameList(was.paths, is.paths)) return true
  if (!TOOLS.has(before.tool)) return false
  // It reads all, or more than it did.
  return is.paths.length === 0 || was.paths.every((p) => is.paths.includes(p))
}

const sameList = (a, b) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
