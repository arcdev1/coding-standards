// How the suites run: against a build, with every test asserting something, and on ports
// no other run has.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { HOLE, createEvaluator } from './evaluate.mjs'
import { commands, startsDevServer } from './scripts.mjs'

const CODE = /\.[cm]?[jt]sx?$/

// ---- §11.1 the browser suite ----

/** What a run with no variable set does, and one in CI. */
const RUNS = [
  { env: {}, name: 'with no variable set' },
  { env: { CI: 'true' }, name: 'in CI' },
]

export function browserRuns(context) {
  const { app, ts, pkg, reader, file, off, tell, known } = context
  if (!file) return
  const config = reader.exported(join(app, file), 'default')
  const bad = (rule, key, message) =>
    tell(rule, `${file}#${key}`, `${file}: ${message}`)

  if (!off.has('forbid-only')) {
    const { evaluate, property, truth } = createEvaluator({
      ts,
      definition: reader.definition,
      env: { CI: 'true' },
    })
    const values = property(evaluate(config), 'forbidOnly')
    if (values.some((v) => truth(v) !== true))
      bad(
        'forbid-only',
        'forbidOnly',
        'one test left at .only passes the whole suite in CI. Set forbidOnly: Boolean(process.env.CI) (§11)',
      )
  }

  if (off.has('built-server')) return
  for (const { env, name } of RUNS) {
    const { evaluate, elements, property } = createEvaluator({
      ts,
      definition: reader.definition,
      env,
    })
    const texts = elements(property(evaluate(config), 'webServer')).flatMap(
      (server) => property([server], 'command'),
    )
    const dev = texts
      .filter((v) => typeof v.value === 'string')
      .flatMap(({ value }) => devCommand({ app, pkg, text: value }))
    // A program that is itself unknown may be any server.
    const hidden = texts.filter(
      (v) =>
        v.unknown ||
        (typeof v.value === 'string' &&
          programs(pkg, v.value).some(({ program }) => program.includes(HOLE))),
    )
    const stated =
      hidden.length > 0
        ? known('built-server', `${file}#webServer`, [
            { unknown: true, expression: 'webServer.command' },
          ])
        : []
    if (stated.some((value) => value !== 'build')) dev.push('webServer.command')
    if (dev.length > 0) {
      bad(
        'built-server',
        'webServer',
        `${name}, the browser suite runs on the development server: \`${dev[0]}\`. Serve a build, and let a variable such as E2E_SERVER=dev switch one local run (§11.1)`,
      )
      return
    }
  }
}

const NAME = '(this command)'
const programs = (pkg, text) => commands({ ...pkg.scripts, [NAME]: text }, NAME)

/** Each whole-line comment, and each block comment, taken out. */
const withoutComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|#).*$/gm, '')

/** The commands of `text` that start the development server. */
function devCommand({ app, pkg, text }) {
  return programs(pkg, text)
    .filter((command) => {
      if (startsDevServer(command)) return true
      // A script file of the app that starts it.
      return [command.program, ...command.args].some((word) => {
        if (word.includes(HOLE) || !/\.([cm]?[jt]s|sh)$/.test(word))
          return false
        const path = join(app, word)
        return (
          !/node_modules/.test(word) &&
          existsSync(path) &&
          /\bvite(\.js)?['"`]?[,\s]+\[?\s*['"`]?(dev|serve)\b/.test(
            withoutComments(readFileSync(path, 'utf8')),
          )
        )
      })
    })
    .map((command) => command.text.replaceAll(HOLE, '…'))
}

// ---- §11 ports ----

const PORT_FLAG = /(--port[= ]|PORT=)["']?[1-9]/g
const LOCAL_ADDRESS = /https?:\/\/(localhost|127\.0\.0\.1):[1-9]/g
// PostgreSQL, Redis and Mailpit: one of each serves every run on a machine.
const SHARED = /[^\d](5432|6379|1025|8025)$/
const UNIT_TEST = /\.test\.[cm]?[jt]sx?$/
const TEST_CONFIG = /^(vitest|playwright)(\.[\w-]+)*\.config\.[cm]?[jt]s$/

export function literalPorts({
  app,
  ts,
  pkg,
  files,
  reader,
  folders,
  off,
  tell,
}) {
  if (off.has('literal-port')) return
  const report = (at, found) =>
    !SHARED.test(found) &&
    tell(
      'literal-port',
      at,
      `${at.replace('#scripts.', ': the script "').replace(/^(package\.json: .*)$/, '$1"')} names the port in \`${found}\`, so two runs on one machine meet. Derive the port from the worktree, and stop when it is not set, with no default (§11)`,
    )
  for (const [name, script] of Object.entries(pkg.scripts ?? {}))
    for (const [found] of script.matchAll(
      new RegExp(PORT_FLAG.source + '\\d*', 'g'),
    ))
      report(`package.json#scripts.${name}`, found)

  const browser = (file) =>
    folders.some((folder) => file.startsWith(`${folder}/`)) &&
    !UNIT_TEST.test(file)
  for (const file of files) {
    const isScript = /^scripts\//.test(file) && !UNIT_TEST.test(file)
    const isConfig = TEST_CONFIG.test(file)
    const patterns = [
      ...(isScript || isConfig ? [PORT_FLAG] : []),
      ...(isConfig || browser(file) ? [LOCAL_ADDRESS] : []),
    ].map((pattern) => new RegExp(pattern.source + '\\d*', 'g'))
    if (CODE.test(file)) {
      const listens =
        /^scripts\//.test(file) || UNIT_TEST.test(file) || browser(file)
      if (patterns.length === 0 && !listens) continue
      const text = readFileSync(join(app, file), 'utf8')
      // Parsing is slow, so only a file that could hold one is parsed.
      if (
        !patterns.some((pattern) => text.search(pattern) !== -1) &&
        !/\.listen\(/.test(text)
      )
        continue
      const { texts, ports } = read(ts, reader.open(join(app, file)))
      for (const pattern of patterns)
        for (const piece of texts)
          for (const [found] of piece.matchAll(pattern)) report(file, found)
      if (listens) for (const port of ports) report(file, port)
    } else if (isScript && /\.(sh|bash|zsh)$/.test(file)) {
      const text = readFileSync(join(app, file), 'utf8').replace(
        /(^|\s)#.*$/gm,
        '',
      )
      for (const pattern of patterns)
        for (const [found] of text.matchAll(pattern)) report(file, found)
    }
  }
}

/** The texts a file holds, and each `.listen(3000)`, so a comment never counts. */
function read(ts, source) {
  const texts = []
  const ports = []
  const visit = (node) => {
    // A message to a person names a port as an example.
    if (
      (ts.isCallExpression(node) &&
        /^console\./.test(node.expression.getText())) ||
      (ts.isNewExpression(node) && /Error$/.test(node.expression.getText()))
    )
      return
    if (ts.isStringLiteralLike(node)) texts.push(node.text)
    if (ts.isTemplateExpression(node))
      texts.push(
        [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(
          HOLE,
        ),
      )
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'listen'
    ) {
      const [first] = node.arguments
      const port =
        first && ts.isObjectLiteralExpression(first)
          ? first.properties.find((p) => p.name?.getText() === 'port')
              ?.initializer
          : first
      if (port && ts.isNumericLiteral(port) && port.text !== '0')
        ports.push(`listen(${port.text})`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { texts, ports }
}
