// Settings of the app's own tools that make each of them refuse what the standard forbids:
// Start's import protection, the package manager, the port, and the smoke run's limit.
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'

import { createEvaluator } from './evaluate.mjs'
import { commands, startsDevServer } from './scripts.mjs'

const CODE = /\.[cm]?[jt]sx?$/
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/

// ---- §4 what the browser may import from a slice ----

/** The modules of the slices and the database that the browser never needs. */
function serverModules({ app, files }) {
  const code = files.filter(
    (file) => file.startsWith('src/') && CODE.test(file) && !TEST.test(file),
  )
  const repos = code.filter((file) => /-repo\.[cm]?[jt]s$/.test(file))
  // The service of a data-access file has its name without `-repo`.
  const services = repos
    .map((file) => file.replace(/-repo(\.\w+)$/, '$1'))
    .filter((file) => code.includes(file))
  // The schema beside the client may be client-safe, so only the client itself counts.
  const database = code.filter(
    (file) =>
      dirname(file) === 'src/db' &&
      /^import (?!type\b).*from ['"](pg|drizzle-orm\/node-postgres)['"]/m.test(
        readFileSync(join(app, file), 'utf8'),
      ),
  )
  return [...new Set([...database, ...repos, ...services])].sort()
}

export function importProtection(context) {
  const { app, files, reader, off, tell, known } = context
  if (off.has('import-protection')) return
  const modules = serverModules(context)
  if (modules.length === 0) return
  // The plugin may be set up in a file that the Vite config imports.
  const calls = files
    .filter(
      (file) =>
        CODE.test(file) &&
        !TEST.test(file) &&
        readFileSync(join(app, file), 'utf8').includes('tanstackStart('),
    )
    .flatMap((file) =>
      reader
        .calls(join(app, file), ({ from }) =>
          /^@tanstack\/\w+-start\/plugin\/vite$/.test(from ?? ''),
        )
        .map((call) => ({ file, call })),
    )
  const setting = 'importProtection.client.files'
  for (const { file, call } of calls) {
    const at = `${file}#${setting}`
    const options = call.arguments[0]
      ? reader.resolve(call.arguments[0])
      : [{ absent: true }]
    const follow = (...keys) =>
      reader.follow(options, ['importProtection', ...keys])
    const read = (...keys) => known('import-protection', at, follow(...keys))
    // `behavior` is one word, or one for each command; without it a build fails.
    const behavior = follow('behavior').flatMap((ref) =>
      reader.isObject(ref) ? reader.follow([ref], ['build']) : [ref],
    )
    if (
      read('enabled').includes(false) ||
      known('import-protection', at, behavior).includes('mock')
    ) {
      tell(
        'import-protection',
        `${file}#importProtection`,
        `${file}: importProtection is off for a build, so a server module can reach the browser. Remove enabled: false and behavior "mock" for the build (§4)`,
      )
      continue
    }
    const patterns = (key) =>
      known(
        'import-protection',
        at,
        reader.elements(follow('client', key)),
      ).flat()
    const denied = patterns('files')
    const left = patterns('excludeFiles')
    const matches = (list, module) =>
      list.some((pattern) => matchesPattern(pattern, module))
    const open = modules.filter(
      (module) => !matches(denied, module) || matches(left, module),
    )
    if (denied.length === 0)
      tell(
        'import-protection',
        at,
        `${file}: a build lets the browser import a slice's service and data access. Set importProtection: { client: { files: [${suggested(open)}] } } on tanstackStart(), and the build then names each such import (§4)`,
      )
    else
      for (const module of open)
        tell(
          'import-protection',
          `${at} ${module}`,
          `${file}: ${setting} does not deny ${module}, so a build lets the browser import it. Add it to the list (§4)`,
        )
  }

  /** A text is a glob, and a regular expression stands as it is written. */
  function matchesPattern(pattern, module) {
    if (typeof pattern === 'string') return posix.matchesGlob(module, pattern)
    const [, body, flags] = pattern?.text?.match(/^\/(.*)\/(\w*)$/s) ?? []
    return body !== undefined && new RegExp(body, flags).test(module)
  }

  function suggested(open) {
    const isRepo = (module) => /-repo\.\w+$/.test(module)
    return [
      ...(open.some(isRepo) ? ['**/*-repo.ts'] : []),
      ...open.filter((module) => !isRepo(module)),
    ]
      .map((pattern) => `'${pattern}'`)
      .join(', ')
  }
}

// ---- §12 the package manager ----

export function devEngines({ manifests, tell }) {
  const stops = manifests.some(({ devEngines: engines }) => {
    const managers = [engines?.packageManager ?? []].flat()
    return (
      managers.length > 0 &&
      // npm stops when `onFail` is left out.
      managers.every(
        ({ name, onFail = 'error' }) => name === 'pnpm' && onFail === 'error',
      )
    )
  })
  if (!stops)
    tell(
      'dev-engines',
      'package.json#devEngines',
      'package.json: nothing stops npm here. Add "devEngines": { "packageManager": { "name": "pnpm", "onFail": "error" } }, and npm then refuses to install or to run a script (§12)',
    )
}

// ---- §11 the port ----

const STARTS_VITE = /\bvite(\.js)?['"`]?[,\s]+\[?\s*['"`]?(dev|serve)\b/

/** The texts of the app's own script files that start Vite's dev server. */
const viteStarters = (app, list) =>
  list
    .flatMap(({ program, args }) => [program, ...args])
    .filter((word) => /\.([cm]?[jt]s|sh)$/.test(word))
    .map((word) => join(app, word))
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path, 'utf8'))
    .filter((text) => STARTS_VITE.test(text))

export function strictPort({ app, pkg, reader, viteConfig, off, tell, known }) {
  if (off.has('strict-port')) return
  const scripts = pkg.scripts ?? {}
  const all = Object.keys(scripts).flatMap((name) => commands(scripts, name))
  const starts = all.filter(startsDevServer)
  const starters = starts.length > 0 ? [] : viteStarters(app, all)
  // No script starts the dev server, so none can move to another port.
  if (starts.length === 0 && starters.length === 0) return
  const isStrict = ({ args }) =>
    args.some((arg) => /^--strictPort(=true)?$/.test(arg))
  if (
    starts.every(isStrict) &&
    starters.every((text) => /\bstrictPort\b/.test(text))
  )
    return
  const file = viteConfig ?? 'vite.config.ts'
  const at = `${file}#server.strictPort`
  const values = viteConfig
    ? known(
        'strict-port',
        at,
        reader.follow(reader.root(join(app, file)), ['server', 'strictPort']),
      )
    : [undefined]
  if (values.some((value) => value !== true))
    tell(
      'strict-port',
      at,
      `${file}: when its port is taken, the dev server moves to the next one, and tests and open pages still point at the old one. Set server.strictPort to true, so the start fails and names the port (test-harness §1)`,
    )
}

// ---- §11.1 the smoke run ----

export function smokeLimit({ app, ts, pkg, reader, configFile, off, tell }) {
  if (off.has('smoke-limit')) return
  const scripts = pkg.scripts ?? {}
  for (const [name, text] of Object.entries(scripts)) {
    // A gate step that runs only some scenarios is gate-script's to report.
    if (name === 'test:e2e' || !text.includes('@smoke')) continue
    for (const { program, args } of commands(scripts, name)) {
      const words = args.flatMap((arg) => arg.split(/=(.*)/s).filter(Boolean))
      const after = (...flags) =>
        words[words.findIndex((word) => flags.includes(word)) + 1]
      const has = (...flags) => words.some((word) => flags.includes(word))
      if (basename(program) !== 'playwright' || !has('test')) continue
      if (!has('--grep', '-g') || !after('--grep', '-g')?.includes('@smoke'))
        continue
      if (has('--global-timeout') && after('--global-timeout') !== '0') continue
      const file = has('-c', '--config') ? after('-c', '--config') : configFile
      if (file && existsSync(join(app, file)) && limitsRun(file)) continue
      tell(
        'smoke-limit',
        `package.json#scripts.${name}`,
        `package.json: the script "${name}" runs the @smoke scenarios with no limit on the whole run, so the set can grow past its two minutes unseen. Add --global-timeout=<milliseconds>, with room for the start of the server (§11.1)`,
      )
    }
  }

  /** True when the config itself limits a run in CI. */
  function limitsRun(file) {
    const { evaluate, property, truth } = createEvaluator({
      ts,
      definition: reader.definition,
      env: { CI: 'true' },
    })
    const config = reader.exported(join(app, file), 'default')
    const values = config ? property(evaluate(config), 'globalTimeout') : []
    return values.length > 0 && values.every((v) => truth(v) !== false)
  }
}
