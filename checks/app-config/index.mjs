// Reads the app's configuration files and names against the standard. It never runs a
// config file, but for ESLint's own: a value only a run could tell stops the check until
// the app states it.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, sep } from 'node:path'

import {
  accessibility,
  designSystemPage,
  errorCodes,
  poolOptions,
  secondLibraries,
} from './app-code.mjs'
import { lintConfig } from './lint-config.mjs'
import { createReader } from './read-config.mjs'
import { commands, failureStops, hidesTool, narrowing } from './scripts.mjs'
import { parseTags } from './tags.mjs'
import { browserRuns, literalPorts } from './test-suites.mjs'
import {
  devEngines,
  importProtection,
  smokeLimit,
  strictPort,
} from './tool-settings.mjs'

const MAX_WORKERS = 8
const SCRIPT_FILES = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs']
const CODE = /\.[cm]?[jt]sx?$/

export async function run({ app, settings = {} }) {
  if (!existsSync(join(app, 'package.json')))
    throw new Error('there is no package.json here')
  const pkg = readJson(join(app, 'package.json'))
  const ts = appTypeScript(app)
  const reader = createReader({ ts, app })
  const findings = []
  const unread = []
  const statements = readStatements(settings)
  const off = rulesOff(settings)
  const tell = (rule, at, message) => {
    if (!off.has(rule))
      findings.push({ rule: `standards/${rule}`, at, message })
  }

  /**
   * The literals a list of resolved values holds, `undefined` for one left out. A value
   * the syntax tree hides is the one the app states for that very expression.
   */
  function known(rule, at, refs) {
    if (off.has(rule)) {
      for (const s of statements) if (s.at === at) s.used = true
      return []
    }
    return refs.flatMap((ref) => {
      if (!ref.unknown) return [reader.literal(ref)]
      const source = sourceHash({ app, reader, ref })
      const statement = stated(at, ref.expression)
      if (statement) {
        sameSource({ statement, source, tell })
        return [statement.value]
      }
      if (!unread.some((u) => u.at === at && u.expression === ref.expression))
        unread.push({ at, expression: ref.expression, source })
      return []
    })
  }

  /** The app's entry for an expression at a place, or undefined. */
  function stated(at, expression) {
    const statement = statements.find(
      (s) => s.at === at && squeeze(s.expression) === expression,
    )
    if (statement) statement.used = true
    return statement
  }

  const context = { app, ts, pkg, reader, tell, known, settings, off }
  gateScripts(context)
  gateArguments({ ...context, stated })
  typescript(context)
  importAlias(context)
  prettier(context)
  packageManager(context)
  toolVersions(context)
  componentsJson(context)
  const files = appFiles(app)
  await lintConfig({ ...context, files, configFile })
  secondLibraries(context)
  errorCodes({ ...context, files })
  poolOptions({ ...context, files })
  accessibility({ ...context, files })
  designSystemPage({ ...context, files, routes: `${routesFolder(app)}/` })
  fileNames({ ...context, files })
  csrf({ ...context, files })
  rootBoundary(context)
  designFile(context)
  supersededAdrs(context)
  vitest(context)
  playwright({ ...context, files })
  skipTags({ ...context, files })
  importProtection({ ...context, files })
  devEngines({ ...context, manifests: manifestsUp(app) })
  strictPort({ ...context, viteConfig: configFile(app, 'vite') })
  smokeLimit({ ...context, configFile: configFile(app, 'playwright') })

  if (unread.length > 0)
    throw new Error(
      [
        'these values are known only when the config runs. Write each as a constant, or state it in .standards.json, under "checks": { "app-config": { "values": [ … ] } }, with the value it has and the reason:',
        ...unread.map(
          ({ source, ...u }) =>
            `      ${JSON.stringify({ ...u, value: '?', reason: '?', source })}`,
        ),
      ].join('\n'),
    )
  const idle = statements.find((s) => !s.used)
  if (idle)
    throw new Error(
      `.standards.json states a value for \`${idle.expression}\` at ${idle.at}, and the config does not hold that expression there now. Read the config again, then correct or delete the entry.`,
    )
  return {
    findings,
    explain: (fresh) => fresh.map((f) => `${f.rule}: ${f.message}`),
  }
}

// ---- the app ----

function appTypeScript(app) {
  let ts
  try {
    ts = createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') throw err
    throw new Error(
      'the package typescript is not installed here: run `pnpm install`',
    )
  }
  if (typeof ts.createSourceFile !== 'function')
    throw new Error(
      `typescript ${ts.version ?? ''} has no JavaScript API: install one that has it under the name typescript, and the other under an alias`,
    )
  return ts
}

function readJson(path) {
  const text = readFileSync(path, 'utf8')
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`${basename(path)} is not JSON: ${err.message}`)
  }
}

const squeeze = (text) => text.replace(/\s+/g, ' ').trim()

function readStatements({ values = [] }) {
  for (const entry of values)
    for (const key of ['at', 'expression', 'value', 'reason'])
      if (
        entry[key] === undefined ||
        (key !== 'value' && !String(entry[key]).trim())
      )
        throw new Error(
          `.standards.json: an entry of app-config "values"${entry.at ? ` (${entry.at})` : ''} has no "${key}"`,
        )
  return values.map((entry) => ({ ...entry }))
}

/**
 * A short hash of the code behind an expression: the functions and constants of the app
 * that it reaches, or the script file that a command runs. Undefined when there is none.
 */
function sourceHash({ app, reader, ref }) {
  let texts
  if (ref.node) {
    texts = reader.sourceOf(ref.node)
    if (texts.length === 1) return undefined
  } else {
    texts = ref.expression
      .split(' ')
      .filter((word) => /\.([cm]?[jt]s|sh)$/.test(word))
      .map((word) => join(app, word))
      .filter((path) => existsSync(path))
      .map((path) => readFileSync(path, 'utf8'))
    if (texts.length === 0) return undefined
  }
  return createHash('sha256')
    .update(texts.join('\n'))
    .digest('hex')
    .slice(0, 12)
}

/** Reports a stated value whose code is not the code it was stated for. */
function sameSource({ statement, source, tell }) {
  if (source === undefined || statement.source === source) return
  // A changed hash is a new place, so an entry without one, recorded in the baseline,
  // never hides a later change.
  const { at, expression } = statement
  tell(
    'stated-value',
    statement.source === undefined ? at : `${at} ${source}`,
    `.standards.json: the code behind \`${expression}\` at ${at} ${statement.source === undefined ? 'has no recorded state' : 'changed after its value was stated'}. Read it, correct "value" if it is no longer ${JSON.stringify(statement.value)}, and set "source": "${source}" in that entry (§2)`,
  )
}

/** The rules the app turned off, without their prefix. */
function rulesOff({ rules = {} }) {
  const shipped = readJson(join(import.meta.dirname, 'check.json')).rules
  for (const [id, { off } = {}] of Object.entries(rules)) {
    if (!shipped.some((rule) => rule.id === id))
      throw new Error(
        `.standards.json: app-config "rules" names ${id}, which is not a rule of this check`,
      )
    if (typeof off !== 'string' || !off.trim())
      throw new Error(
        `.standards.json: app-config "rules" turns off ${id} without a reason. Write { "off": "why" }`,
      )
  }
  return new Set(Object.keys(rules).map((id) => id.replace('standards/', '')))
}

/** The app folder and each folder above it, up to the root of its repository. */
function foldersUp(app) {
  const folders = []
  for (let dir = app; ; dir = dirname(dir)) {
    folders.push(dir)
    if (existsSync(join(dir, '.git'))) return folders
    if (dirname(dir) === dir) return [app]
  }
}

const nearest = (app, name) =>
  foldersUp(app)
    .map((dir) => join(dir, name))
    .find((path) => existsSync(path))

// What a test run or a build leaves behind, also when git does not ignore it. Under
// src/ such a name is the app's own.
const LEFTOVER =
  /^(?!src\/|.*\/src\/)(.*\/|)(playwright-report|test-results|blob-report|storybook-static|(dist|coverage)-[^/]*)\//

/**
 * The app's own files, without what git ignores, a dot folder, a public asset or the
 * vendored checks.
 */
function appFiles(app) {
  const owned = (path) =>
    !path
      .split('/')
      .some((part) => part.startsWith('.') || part === 'node_modules') &&
    !/^(standards|public|dist|build|coverage)\//.test(path) &&
    !LEFTOVER.test(path)
  if (foldersUp(app).some((dir) => existsSync(join(dir, '.git')))) {
    const listed = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: app, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    return [...new Set(listed.split('\0'))]
      .filter((path) => path && owned(path) && existsSync(join(app, path)))
      .sort()
  }
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      const local = relative(app, path).split(sep).join('/')
      if (!owned(entry.isDirectory() ? `${local}/` : local)) return []
      return entry.isDirectory() ? walk(path) : [local]
    })
  return walk(app).sort()
}

const configFile = (app, stem) =>
  SCRIPT_FILES.map((ext) => `${stem}.config.${ext}`).find((file) =>
    existsSync(join(app, file)),
  )

// ---- §2 the gate ----

const has = (args, ...flags) => args.some((arg) => flags.includes(arg))
const GATE = [
  {
    step: 'check',
    tool: 'prettier --check',
    runs: ({ program, args }) =>
      program === 'prettier' &&
      has(args, '--check', '-c', '--list-different', '-l'),
  },
  { step: 'lint', tool: 'eslint', runs: (c) => c.program === 'eslint' },
  { step: 'typecheck', tool: 'tsc', runs: (c) => c.program === 'tsc' },
  { step: 'test', tool: 'vitest', runs: (c) => c.program === 'vitest' },
  {
    step: 'test:e2e',
    tool: 'playwright test',
    runs: (c) => c.program === 'playwright' && has(c.args, 'test'),
  },
]

function gateScripts({ pkg, tell, known }) {
  const scripts = pkg.scripts ?? {}
  for (const { step, tool, runs } of GATE) {
    const at = `package.json#scripts.${step}`
    const bad = (message) =>
      tell('gate-script', at, `package.json: the script "${step}" ${message}`)
    if (!scripts[step]?.trim()) {
      bad(`is missing. Add it, running \`${tool}\` (§2)`)
      continue
    }
    const list = commands(scripts, step)
    let index = list.findIndex(runs)
    if (index === -1) {
      // The tool may be behind a script file, which only a run could tell.
      index = list.findIndex(hidesTool)
      const stated =
        index === -1
          ? [undefined]
          : known('gate-script', at, [
              { unknown: true, expression: squeeze(list[index].text) },
            ])
      if (stated.some((value) => value !== tool)) {
        bad(`does not run \`${tool}\`. Make it (§2)`)
        continue
      }
    }
    const { args } = list[index]
    if (!failureStops(list, index))
      bad(
        `passes when \`${tool}\` fails. Put only && after it, never ||, ;, | or & (§2)`,
      )
    else if (step === 'typecheck' && switchedOn(args, '--nocheck'))
      bad('passes --noCheck, which switches the type check off. Remove it (§2)')
    else if (
      step === 'test:e2e' &&
      args.some((arg) => /^(--grep|-g|--grep-invert)(=|$)/.test(arg))
    )
      bad('runs only some scenarios. Remove the --grep filter (§11.1)')
    else if (
      step === 'test:e2e' &&
      runs(list[index]) &&
      !list.slice(0, index).some(({ program }) => program === 'bddgen')
    )
      bad(
        'does not run `bddgen` first, so Playwright runs old specs or none (§2)',
      )
  }
}

/** Reports a gate command that covers less than the whole app, or fewer of the rules. */
// It writes the tests that Playwright runs, so its last run before them counts.
const BDDGEN = {
  step: 'test:e2e',
  tool: 'bddgen',
  runs: ({ program }) => program === 'bddgen',
}

function gateArguments({ pkg, off, tell, stated }) {
  for (const { step, tool, runs } of [...GATE, BDDGEN]) {
    const at = `package.json#scripts.${step}`
    const list = commands(pkg.scripts ?? {}, step)
    const counting = list.filter(runs).slice(tool === BDDGEN.tool ? -1 : 0)
    const all = counting.map((command) => {
      const exported = list
        .slice(0, list.indexOf(command))
        .filter(({ program }) => program === 'export')
        .flatMap(({ args }) => args)
      const env = [...exported, ...command.env]
      return {
        text: [...env, command.program, ...command.args].join(' '),
        words: narrowing({ ...command, env }),
      }
    })
    // gate-script reports a step that runs no tool. One full run is enough.
    if (all.length === 0 || all.some(({ words }) => words.length === 0))
      continue
    if (all.some(({ text }) => stated(at, text)?.value === tool)) continue
    if (off.has('gate-arguments')) continue
    const [{ text, words }] = all
    tell(
      'gate-arguments',
      at,
      `package.json: the script "${step}" runs \`${text}\`, with something that is not on this check's list of what a gate step may get, because it can make the step check less. Remove ${words.map((word) => `\`${word}\``).join(', ')}, or say why the step still checks everything in .standards.json, under app-config "values": ${JSON.stringify({ at, expression: text, value: tool, reason: '?' })} (§2)`,
    )
  }
}

/** True when tsc gets `flag`, in any case, without the value false. */
function switchedOn(args, flag) {
  const at = args.findIndex((arg) => arg.toLowerCase() === flag)
  return at !== -1 && args[at + 1] !== 'false'
}

/** The file a gate step passes to its tool with one of `flags`, or undefined. */
function namedConfig({ app, pkg }, step, flags) {
  const tool = GATE.find((g) => g.step === step)
  const command = commands(pkg.scripts ?? {}, step).find(tool.runs)
  const words = command?.args.flatMap((arg) => arg.split('=')) ?? []
  const file = words[words.findIndex((word) => flags.includes(word)) + 1]
  if (!words.some((word) => flags.includes(word))) return
  if (!file || !existsSync(join(app, file)))
    throw new Error(
      `the script "${step}" names the config ${file}, which is not here`,
    )
  return file.replace(/^\.\//, '')
}

// ---- §1, §2 TypeScript ----

const FLAGS = [
  'strict',
  'noUnusedLocals',
  'noUnusedParameters',
  'noFallthroughCasesInSwitch',
  'noUncheckedSideEffectImports',
  'verbatimModuleSyntax',
]
// On when left out, since TypeScript 6.
const ON_SINCE_6 = ['strict', 'noUncheckedSideEffectImports']
const STRICT_PARTS = [
  'alwaysStrict',
  'noImplicitAny',
  'noImplicitThis',
  'strictBindCallApply',
  'strictBuiltinIteratorReturn',
  'strictFunctionTypes',
  'strictNullChecks',
  'strictPropertyInitialization',
  'useUnknownInCatchVariables',
]

/** The compiler options of each tsconfig the type check reads, `extends` applied. */
function compilerOptions(context) {
  const { app, ts } = context
  const first = namedConfig(context, 'typecheck', ['-p', '--project'])
  const pending = [first ?? 'tsconfig.json']
  const found = new Map()
  while (pending.length > 0) {
    let file = pending.shift()
    if (!CODE.test(file) && !file.endsWith('.json'))
      file = join(file, 'tsconfig.json')
    if (found.has(file)) continue
    const path = join(app, file)
    if (!existsSync(path)) throw new Error(`there is no ${file} here`)
    const say = (error) =>
      ts.flattenDiagnosticMessageText(error.messageText, ' ')
    const { config, error } = ts.readConfigFile(path, (p) =>
      readFileSync(p, 'utf8'),
    )
    if (error) throw new Error(`${file} does not parse: ${say(error)}`)
    const host = { ...ts.sys, readDirectory: () => [] }
    const { options, errors } = ts.parseJsonConfigFileContent(
      config,
      host,
      dirname(path),
      undefined,
      path,
    )
    // 18002 and 18003: no input files, because this host lists none. 5023 and 5025: an
    // option this TypeScript does not know, which says nothing about the six.
    const broken = errors.find(
      ({ code }) => ![18002, 18003, 5023, 5025].includes(code),
    )
    if (broken) throw new Error(`${file} does not load: ${say(broken)}`)
    const references = (config.references ?? []).map(({ path: to }) =>
      relative(app, join(dirname(path), to)),
    )
    // A file that only lists references compiles nothing itself.
    const lists = references.length > 0 && config.files?.length === 0
    found.set(file, lists ? null : options)
    pending.push(...references)
  }
  return [...found].filter(([, options]) => options)
}

function typescript(context) {
  const { ts, tell } = context
  const major = Number(ts.version.split('.')[0])
  context.compiled = compilerOptions(context)
  for (const [file, options] of context.compiled) {
    for (const flag of FLAGS) {
      const value = options[flag] ?? (major >= 6 && ON_SINCE_6.includes(flag))
      if (value !== true)
        tell(
          'typescript-flags',
          `${file}#${flag}`,
          `${file}: compilerOptions.${flag} is not on. Set it to true (§2)`,
        )
    }
    for (const flag of STRICT_PARTS)
      if (options[flag] === false)
        tell(
          'typescript-flags',
          `${file}#${flag}`,
          `${file}: compilerOptions.${flag} is false, which switches off a part of strict. Remove it and fix the code (§1)`,
        )
    if (options.noCheck)
      tell(
        'typescript-flags',
        `${file}#noCheck`,
        `${file}: compilerOptions.noCheck switches the type check off. Remove it (§2)`,
      )
  }
}

function importAlias({ app, pkg, compiled, tell }) {
  if (pkg.imports?.['#/*'] !== './src/*')
    tell(
      'import-alias',
      'package.json#imports',
      'package.json: "imports" does not map "#/*" to "./src/*". Add it, and import through #/ (§1)',
    )
  for (const [file, options] of compiled) {
    const base = options.baseUrl ?? options.pathsBasePath ?? app
    const [target] = options.paths?.['#/*'] ?? []
    if (!target || join(base, target) !== join(app, 'src/*'))
      tell(
        'import-alias',
        `${file}#paths`,
        `${file}: compilerOptions.paths does not map "#/*" to "./src/*". Add it, and import through #/ (§1)`,
      )
  }
}

// ---- §2 Prettier ----

// In the order Prettier looks for them.
const PRETTIER_FILES = [
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yaml',
  '.prettierrc.yml',
  '.prettierrc.json5',
  ...['js', 'ts', 'mjs', 'mts', 'cjs', 'cts'].map((e) => `.prettierrc.${e}`),
  ...['js', 'ts', 'mjs', 'mts', 'cjs', 'cts'].map(
    (e) => `prettier.config.${e}`,
  ),
  '.prettierrc.toml',
]

function prettier({ app, reader, tell, known }) {
  const wanted = { semi: false, singleQuote: true, trailingComma: 'all' }
  let path
  let keys = []
  for (const dir of foldersUp(app)) {
    const manifest = join(dir, 'package.json')
    if (existsSync(manifest) && 'prettier' in readJson(manifest)) {
      path = manifest
      keys = ['prettier']
    } else
      path = PRETTIER_FILES.map((file) => join(dir, file)).find((file) =>
        existsSync(file),
      )
    if (path) break
  }
  const file = path && relative(app, path).split(sep).join('/')
  if (/\.(ya?ml|json5|toml)$/.test(file ?? ''))
    throw new Error(
      `${file} is a format this check does not read. Move the Prettier settings to prettier.config.js`,
    )
  const config = path ? reader.follow(reader.root(path), keys) : []
  for (const [key, want] of Object.entries(wanted)) {
    const at = `${file ?? 'prettier.config.js'}#${key}`
    const shared = config.some((r) => !r.unknown && !r.merge && isText(r))
    if (shared)
      throw new Error(
        `${file} names a shared Prettier config, which this check does not read. Set the three values in prettier.config.js`,
      )
    const values = path
      ? known('prettier-config', at, reader.follow(config, [key]))
      : [undefined]
    const overrides = path
      ? reader
          .elements(reader.follow(config, ['overrides']))
          .flatMap((entry) => reader.follow([entry], ['options', key]))
          .filter((ref) => !ref.absent)
      : []
    values.push(...known('prettier-config', `${at}.overrides`, overrides))
    if (values.some((value) => value !== want))
      tell(
        'prettier-config',
        at,
        `${file ?? 'prettier.config.js'}: ${key} is not ${JSON.stringify(want)} for every file. Set it (§2)`,
      )
  }

  function isText(ref) {
    return typeof reader.literal(ref) === 'string'
  }
}

// ---- §12, §12.1 the package manager and tool versions ----

const OTHER_LOCKFILES = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
]

function packageManager({ app, pkg, tell }) {
  if (!nearest(app, 'pnpm-lock.yaml'))
    tell(
      'package-manager',
      'pnpm-lock.yaml',
      'pnpm-lock.yaml is missing. Run `pnpm install` and commit it (§12)',
    )
  for (const file of OTHER_LOCKFILES)
    if (existsSync(join(app, file)))
      tell(
        'package-manager',
        file,
        `${file} belongs to another package manager. Delete it: pnpm is the only one (§12)`,
      )
  for (const [name, script] of Object.entries(pkg.scripts ?? {})) {
    const other = script
      .split(/&&|\|\||;|\||(?<!&)&(?!&)/)
      .map((line) => line.trim().replace(/^(\w+=\S*\s+)+/, ''))
      .map((line) => line.split(/\s+/)[0])
      .find((word) => ['npm', 'npx', 'yarn', 'bun', 'bunx'].includes(word))
    if (other)
      tell(
        'package-manager',
        `package.json#scripts.${name}`,
        `package.json: the script "${name}" runs ${other}. Use pnpm, or pnpx for npx (§12)`,
      )
  }
}

/** The package.json of the app, and of each folder above it in its repository. */
const manifestsUp = (app) =>
  foldersUp(app)
    .map((dir) => join(dir, 'package.json'))
    .filter((path) => existsSync(path))
    .map((path) => readJson(path))

function toolVersions({ app, tell }) {
  const manager = manifestsUp(app)
    .map(({ packageManager: named }) => named)
    .find(Boolean)
  if (!/^pnpm@\d+\.\d+\.\d+(-[\w.]+)?(\+\S+)?$/.test(manager ?? ''))
    tell(
      'tool-versions',
      'package.json#packageManager',
      'package.json: "packageManager" does not name an exact pnpm version, such as pnpm@11.0.0. Set it (§12.1)',
    )
  const nvmrc = nearest(app, '.nvmrc')
  if (!nvmrc || !readFileSync(nvmrc, 'utf8').trim())
    tell(
      'tool-versions',
      '.nvmrc',
      '.nvmrc is missing or empty. Write the Node version in it (§12.1)',
    )
}

// ---- §0 components.json ----

function componentsJson({ app, tell }) {
  const file = 'components.json'
  if (!existsSync(join(app, file))) {
    tell(
      'components-json',
      file,
      `${file} is missing. Write it by hand, not with \`shadcn init\`, and commit it (§0)`,
    )
    return
  }
  const config = readJson(join(app, file))
  const { tailwind = {}, aliases = {} } = config
  const values = [
    ['style', config.style, 'new-york'],
    ['tsx', config.tsx, true],
    ['rsc', config.rsc, false],
    ['iconLibrary', config.iconLibrary, 'lucide'],
    ['tailwind.cssVariables', tailwind.cssVariables, true],
    ['tailwind.config', tailwind.config, ''],
  ]
  for (const [key, got, want] of values)
    if (got !== want)
      tell(
        'components-json',
        `${file}#${key}`,
        `${file}: ${key} is ${JSON.stringify(got)}. Set it to ${JSON.stringify(want)} (§0)`,
      )
  if (!tailwind.baseColor)
    tell(
      'components-json',
      `${file}#tailwind.baseColor`,
      `${file}: tailwind.baseColor is missing. Name the base that matches the app's hue (§0)`,
    )
  const wrong = ['components', 'ui', 'utils', 'lib', 'hooks'].filter((key) =>
    key === 'utils'
      ? aliases.utils !== '#/lib/utils'
      : !aliases[key]?.startsWith('#/'),
  )
  if (wrong.length > 0)
    tell(
      'components-json',
      `${file}#aliases`,
      `${file}: the aliases ${wrong.join(', ')} are not on the #/ path. Set them, with utils as "#/lib/utils" (§0)`,
    )
}

// ---- §3, §6 file names ----

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
// Each is read by a tool: Vitest, a config loader, the compiler, a route or type
// generator, playwright-bdd's steps glob.
const SUFFIXES = ['test', 'spec', 'config', 'd', 'gen', 'test-d', 'steps']

function routesFolder(app) {
  const path = join(app, 'tsr.config.json')
  const named = existsSync(path) ? readJson(path).routesDirectory : undefined
  return (named ?? 'src/routes').replace(/^\.\//, '').replace(/\/$/, '')
}

function fileNames({ app, files, settings, tell }) {
  const more = settings.suffixes ?? []
  for (const entry of more)
    if (!entry.suffix || !entry.reason)
      throw new Error(
        '.standards.json: each entry of app-config "suffixes" needs a "suffix" and a "reason" that names the tool',
      )
  const suffixes = new Set([...SUFFIXES, ...more.map(({ suffix }) => suffix)])
  const routes = `${routesFolder(app)}/`
  for (const file of files) {
    if (!CODE.test(file) || file.startsWith(routes)) continue
    const [name, ...dots] = basename(file).replace(CODE, '').split('.')
    const last = dots.at(-1)
    // A generator or a minifier chose this name.
    if (last === 'gen' || last === 'min') continue
    if (dots.includes('server'))
      tell(
        'file-suffix',
        file,
        `${file} is named *.server.*. Mark the module with the server-only import, and use a dash in its name (§6)`,
      )
    else if (last !== undefined && !suffixes.has(last))
      tell(
        'file-suffix',
        file,
        `${file} has a dot before "${last}", which no tool reads. Use a dash (§3)`,
      )
    const tagged = serviceTag(file, name)
    if (![name, ...dots].every((part) => KEBAB.test(part)))
      tell(
        'file-name',
        file,
        `${file} is not in kebab-case. Rename it, such as order-form.tsx (§3)`,
      )
    else if (tagged)
      tell(
        'file-name',
        file,
        `${file} tags the service. Name it ${tagged}: the slice name alone is the service (§3)`,
      )
  }
}

/** The slice a `<slice>-service` file in that slice's folder repeats. */
function serviceTag(file, name) {
  // `service-context.ts` in context/ is the context a service takes, not a service.
  const slice = name.match(/^(.+)-service$/)?.[1]
  const folder = basename(dirname(file))
  return slice && (folder === slice || folder === `${slice}s`)
    ? slice
    : undefined
}

// ---- §9 the entry point and the root route ----

const START = /^@tanstack\/(react-|solid-)?start/

function csrf({ app, files, reader, tell }) {
  const start = files.find((file) => /^src\/start\.[jt]sx?$/.test(file))
  if (!start) return
  const called = (name) =>
    files.some((file) => {
      if (!file.startsWith('src/') || !CODE.test(file)) return false
      const path = join(app, file)
      // Parsing every file is slow, so only one that holds the name is parsed.
      if (!readFileSync(path, 'utf8').includes(name)) return false
      const calls = reader.calls(
        path,
        (callee) => callee.name === name && START.test(callee.from ?? ''),
      )
      return calls.length > 0
    })
  if (called('createServerFn') && !called('createCsrfMiddleware'))
    tell(
      'csrf',
      start,
      `${start} turns off the framework's CSRF protection, and nothing calls createCsrfMiddleware(). Add it to requestMiddleware (§9)`,
    )
}

function rootBoundary({ app, reader, tell, known }) {
  const file = ['tsx', 'ts', 'jsx', 'js']
    .map((ext) => `${routesFolder(app)}/__root.${ext}`)
    .find((path) => existsSync(join(app, path)))
  if (!file)
    throw new Error(`there is no root route at ${routesFolder(app)}/__root.tsx`)
  const calls = reader
    .calls(join(app, file), ({ name }) => /^createRootRoute/.test(name))
    .filter((call) => call.arguments.length > 0)
  if (calls.length !== 1)
    throw new Error(`${file} does not call createRootRoute({ … }) once`)
  const options = reader.resolve(calls[0].arguments[0])
  for (const key of ['errorComponent', 'notFoundComponent']) {
    const at = `${file}#${key}`
    const missing = known(
      'root-boundary',
      at,
      reader.present(options, key),
    ).some((component) => component === undefined)
    if (missing)
      tell(
        'root-boundary',
        at,
        `${file}: the root route has no ${key}. Set one for the whole app; a router default does not count (§9)`,
      )
  }
}

// ---- §10.1 and the ADRs ----

function designFile({ app, tell }) {
  if (!nearest(app, 'DESIGN.md'))
    tell(
      'design-file',
      'DESIGN.md',
      'DESIGN.md is missing. Record the design system there, in the Google Stitch format (§10.1)',
    )
}

function supersededAdrs({ app, tell }) {
  const folder = nearest(app, 'docs/adr')
  if (!folder) return
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith('.md')) continue
    const status = readFileSync(join(folder, file), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.match(/^\W*status\W*:\W*(.*)$/i)?.[1])
      .find((value) => value !== undefined)
    if (!/^superseded\b(?!\s+in\s+part)/i.test(status ?? '')) continue
    const at = relative(app, join(folder, file)).split(sep).join('/')
    tell(
      'superseded-adr',
      at,
      `${at} is superseded. Move it to docs/adr/superseded/, so a search does not read it as current (core, "Move a superseded ADR")`,
    )
  }
}

// ---- §11 Vitest ----

const tooMany = (value) =>
  !(Number.isInteger(value) && value >= 1 && value <= MAX_WORKERS) &&
  !(typeof value === 'string' && /^[1-8]$/.test(value))

function vitest(context) {
  const { app, reader, tell, known } = context
  const file =
    namedConfig(context, 'test', ['-c', '--config']) ??
    configFile(app, 'vitest') ??
    configFile(app, 'vite')
  const label = file ?? 'vitest.config.ts'
  const config = file ? reader.root(join(app, file)) : [{ absent: true }]
  const bad = (key, message) =>
    tell('vitest-config', `${label}#test.${key}`, `${label}: ${message}`)

  // A project takes a shared value unless it sets its own.
  const projects = reader
    .elements(reader.follow(config, ['test', 'projects']))
    .map((project) =>
      typeof reader.literal(project) === 'string'
        ? { unknown: true, expression: reader.literal(project) }
        : project,
    )
  const ofProjects = (keys) =>
    projects
      .flatMap((project) => reader.follow([project], ['test', ...keys]))
      .filter((ref) => !ref.absent)
  const values = (keys) =>
    known('vitest-config', `${label}#test.${keys.join('.')}`, [
      ...reader.follow(config, ['test', ...keys]),
      ...ofProjects(keys),
    ])

  if (values(['maxWorkers']).some(tooMany))
    bad(
      'maxWorkers',
      `test.maxWorkers is not always a number from 1 to ${MAX_WORKERS}. Set it, never the CPU-based default, and no higher in a project (§11)`,
    )
  // `true`, or an object whose `tests` is true: the order inside a file.
  const sequence = ['sequence', 'shuffle']
  const shuffle = [
    ...reader.follow(config, ['test', ...sequence]),
    ...ofProjects(sequence),
  ].flatMap((ref) =>
    reader.isObject(ref) ? reader.follow([ref], ['tests']) : [ref],
  )
  if (
    known('vitest-config', `${label}#test.sequence.shuffle`, shuffle).some(
      (value) => value !== true,
    )
  )
    bad(
      'sequence.shuffle',
      'test.sequence.shuffle is not true, for every project. Set it, so no test depends on order (§11)',
    )
  if (
    known('require-assertions', `${label}#test.expect.requireAssertions`, [
      ...reader.follow(config, ['test', 'expect', 'requireAssertions']),
      ...ofProjects(['expect', 'requireAssertions']),
    ]).some((value) => value !== true)
  )
    tell(
      'require-assertions',
      `${label}#test.expect.requireAssertions`,
      `${label}: a test that asserts nothing passes. Set test.expect.requireAssertions to true, for every project (§11)`,
    )
  if (
    values(['environment']).some(
      (value) => value !== undefined && value !== 'node',
    )
  )
    bad(
      'environment',
      'the default test environment is not node. Set it to node, and put `// @vitest-environment jsdom` on the first line of a test that needs a DOM (§11)',
    )
}

// ---- §11, §11.1 Playwright ----

function playwright(context) {
  const { app, reader, tell, known } = context
  const file =
    namedConfig(context, 'test:e2e', ['-c', '--config']) ??
    configFile(app, 'playwright')
  const label = file ?? 'playwright.config.ts'
  const config = file ? reader.root(join(app, file)) : [{ absent: true }]
  const bad = (rule, key, message) =>
    tell(rule, `${label}#${key}`, `${label}: ${message}`)

  const workers = reader.follow(config, ['workers'])
  if (known('playwright-config', `${label}#workers`, workers).some(tooMany))
    bad(
      'playwright-config',
      'workers',
      `workers is not always a number from 1 to ${MAX_WORKERS}. Set it, never the CPU-based default (§11)`,
    )

  const projects = reader.elements(reader.follow(config, ['projects']))
  const motion = 'use.contextOptions.reducedMotion'
  const at = `${label}#${motion}`
  // `use.reducedMotion` wins over contextOptions, in a Playwright that has the option.
  const direct = (use) => {
    const refs = reader.follow(use, ['use', 'reducedMotion'])
    return refs.some((ref) => !ref.absent) && readsReducedMotion(app)
      ? refs
      : undefined
  }
  // A project's own contextOptions replace the shared ones whole.
  const uses = projects
    .filter((project) => !project.unknown)
    .map((project) => [project])
    .filter(
      (project) =>
        direct(project) ||
        reader
          .follow(project, ['use', 'contextOptions'])
          .some((ref) => !ref.absent),
    )
  const moves = [config, ...uses].some((use) =>
    known(
      'playwright-config',
      at,
      direct(use) ?? reader.follow(use, motion.split('.')),
    ).some((value) => value !== 'reduce'),
  )
  if (moves)
    bad(
      'playwright-config',
      motion,
      `${motion} is not "reduce". Set it there; a project with contextOptions of its own repeats it (§11.1)`,
    )

  bddConfig({ ...context, file, label, config, bad })
  browserRuns({ ...context, file })
  // The suite's own folders, and each one the config names.
  const named = [config, projects.filter((project) => !project.unknown)]
    .flatMap((refs) => reader.follow(refs, ['testDir']))
    .map((ref) => reader.literal(ref))
    .filter((folder) => typeof folder === 'string')
    .map((folder) => folder.replace(/^\.\//, '').replace(/\/$/, ''))
  literalPorts({
    ...context,
    folders: [...new Set(['features', 'playwright', 'e2e', ...named])],
  })
}

/** True when the installed Playwright has `reducedMotion` as an option of `use`. */
function readsReducedMotion(app) {
  const entry = join(app, 'node_modules/@playwright/test/package.json')
  if (!existsSync(entry))
    throw new Error(
      '@playwright/test is not installed here: run `pnpm install`',
    )
  const types = createRequire(realpathSync(entry)).resolve('playwright/test')
  return /^\s*reducedMotion: /m.test(
    readFileSync(join(dirname(types), 'types/test.d.ts'), 'utf8'),
  )
}

function bddConfig({ app, file, reader, known, label, config, bad }) {
  const calls = file
    ? reader.calls(
        join(app, file),
        ({ name, from }) =>
          from === 'playwright-bdd' && /^defineBdd(Config|Project)$/.test(name),
      )
    : []
  if (calls.length === 0) {
    bad(
      'bdd-config',
      'defineBddConfig',
      'it does not call defineBddConfig(). Generate the specs from the feature files with it (§11.1)',
    )
    return
  }
  const name = (i) =>
    calls.length === 1 ? 'defineBddConfig' : `defineBddConfig[${i}]`

  // Calls that read the same feature files share the scenarios between them.
  const groups = new Map()
  let steps = false
  calls.forEach((call, i) => {
    const options = reader.resolve(call.arguments[0] ?? call)
    const value = (key) =>
      known(
        'bdd-config',
        `${label}#${name(i)}.${key}`,
        reader.follow(options, [key]),
      )
    if (value('missingSteps').some((v) => v && v !== 'fail-on-gen'))
      steps = true
    const features = JSON.stringify(value('features').map((v) => v ?? null))
    groups.set(features, [...(groups.get(features) ?? []), value('tags')])
  })
  if (steps)
    bad(
      'bdd-config',
      'defineBddConfig.missingSteps',
      'missingSteps is changed, so an undefined step no longer fails the run. Remove it (§11.1)',
    )
  if (
    [...groups.values()].some((group) =>
      choices(group).some((tags) => !runsAllButPending(tags)),
    )
  )
    bad(
      'bdd-config',
      'defineBddConfig.tags',
      'the tags leave in @pending, or leave out a scenario without it. Use tags: "not @pending"; several calls must cover the rest between them (§11.1)',
    )

  if (
    ['grep', 'grepInvert'].some((key) =>
      reader.follow(config, [key]).some((ref) => !ref.absent),
    )
  )
    bad(
      'bdd-config',
      'grep',
      'grep or grepInvert leaves scenarios out of every run. Remove it: only @pending may (§11.1)',
    )
}

/** One value from each list, in every combination. */
const choices = (lists) =>
  lists.reduce(
    (all, list) => all.flatMap((head) => list.map((item) => [...head, item])),
    [[]],
  )

/** True when `tags` select each scenario without @pending, and none with it. */
function runsAllButPending(tags) {
  const parsed = tags.map((text) => parseTags(text ?? ''))
  const names = [...new Set(parsed.flatMap((p) => p.names))].filter(
    (name) => name !== '@pending',
  )
  if (names.length > 12)
    throw new Error('the tags of defineBddConfig() name more than 12 tags')
  for (let bits = 0; bits < 2 ** names.length; bits++) {
    const on = names.filter((_, i) => bits & (1 << i))
    if (!parsed.some((p) => p.matches(new Set(on)))) return false
    if (parsed.some((p) => p.matches(new Set([...on, '@pending']))))
      return false
  }
  return true
}

// ---- §11.1 feature files ----

function skipTags({ app, files, tell }) {
  for (const file of files) {
    if (!file.endsWith('.feature')) continue
    let tags = []
    let quoted
    for (const raw of readFileSync(join(app, file), 'utf8').split(/\r?\n/)) {
      const line = raw.trim()
      const fence = line.match(/^("""|```)/)?.[1]
      if (quoted || fence) {
        if (!quoted) quoted = fence
        else if (fence === quoted) quoted = undefined
        continue
      }
      if (line === '' || line.startsWith('#')) continue
      if (line.startsWith('@')) {
        tags.push(...line.replace(/\s#.*$/, '').split(/\s+/))
        continue
      }
      for (const tag of new Set(tags))
        if (['@skip', '@fixme', '@only'].includes(tag))
          tell(
            'skip-tag',
            `${file}#${tag} ${line}`,
            `${file}: ${tag} on "${line}" ${tag === '@only' ? 'leaves out every other scenario' : 'covers nothing'}. Remove the tag and make the scenario pass (§11.1)`,
          )
      tags = []
    }
  }
}
