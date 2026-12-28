// The ESLint rules of the Arcnovus coding standard for TanStack Start apps.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. An app adds its own rules in its own eslint.config.js, spreads this
// array last, and records settings in .standards.json.
//
// Every rule has a name of its own under the `standards` plugin, so no
// `no-restricted-syntax` block in the app can replace one. The rule's name is its
// ID: the standard's text cites it, and it is never renamed or reused.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { queriesInLoops } from './accepts.mjs'
import { readNames } from './app-names.mjs'
import { gitIgnored } from './git-ignored.mjs'
import {
  bare,
  functionsAround,
  isFunction,
  textOf,
  variableOf,
} from './nodes.mjs'
import { writesApart } from './one-transaction.mjs'
import { optionalScopes, requestOwners, sessionSettings } from './owner.mjs'
import { patternsFor } from './patterns.mjs'
import {
  floatingPromises,
  misusedPromises,
  namingConvention,
  parser,
  switchExhaustiveness,
  unusedCaughtErrors,
  voidPromises,
} from './promises.mjs'
import { timestampLocks } from './timestamp-lock.mjs'
import { missingUniqueKeys } from './unique-key.mjs'

// This file is <app>/standards/tanstack-lint/index.mjs.
const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const readJson = (file) =>
  existsSync(join(APP, file))
    ? JSON.parse(readFileSync(join(APP, file), 'utf8'))
    : {}

const settings = readJson('.standards.json').checks?.['tanstack-lint'] ?? {}
const submitHelpers = settings.submitHelpers ?? []
for (const name of submitHelpers)
  if (!/^[\w$]+$/.test(name))
    throw new Error(
      `.standards.json: submitHelpers entry "${name}" is not a function name`,
    )

/** The files a setting names. Each must exist, so a moved file is not forgotten. */
function filesFrom(name, fallback) {
  const files = settings[name]
  if (files === undefined) return [fallback]
  if (!Array.isArray(files))
    throw new Error(
      `.standards.json: ${name} is a list of file paths, such as ["${fallback}"]`,
    )
  for (const file of files)
    if (typeof file !== 'string' || !existsSync(join(APP, file)))
      throw new Error(
        `.standards.json: ${name} names "${file}", which is not a file here: write the path from the app's own folder, such as "${fallback}"`,
      )
  return files
}
const clockModules = filesFrom('clockModules', 'src/context/clock.ts')
const configModules = filesFrom('configModules', 'src/config/server-config.ts')
const patterns = patternsFor(readNames({ app: APP, settings, parser }))

/** { rule: { file: count } }: the violations standards-baseline.json allows. */
const allowed = (() => {
  // The runner's --baseline counts every violation, so nothing is allowed then.
  if (process.env.STANDARDS_FINDINGS) return {}
  const { seeded = {}, exempt = [] } = readJson('standards-baseline.json')
  const byRule = {}
  const add = (rule, at, count) => {
    byRule[rule] ??= {}
    byRule[rule][at] = (byRule[rule][at] ?? 0) + count
  }
  for (const [rule, entries] of Object.entries(seeded))
    for (const [at, count] of Object.entries(entries)) add(rule, at, count)
  for (const { rule, at, count = 1 } of exempt) add(rule, at, count)
  return byRule
})()

const appPath = (file) => relative(APP, file).split(sep).join('/')

/** The lines where a comment for one line switches off the rule by its name, with a reason. */
function linesWithReason({ id, sourceCode }) {
  const { directives } = sourceCode.getDisableDirectives()
  return directives
    .filter(
      ({ value, justification }) =>
        justification && value.split(',').some((name) => name.trim() === id),
    )
    .map(
      ({ type, node: { loc } }) =>
        ({
          'disable-line': loc.start.line,
          'disable-next-line': loc.end.line + 1,
        })[type],
    )
}

/**
 * A rule from the function that finds its violations. `find({ context, report })`
 * returns an ESLint visitor. A file reports nothing while it has exactly the number
 * of violations its baseline entry allows, everything when it has more, and the
 * stale entry when it has fewer, so an entry can only shrink.
 *
 * With `takesReason`, a violation whose line has a comment with a reason does not count.
 * It is still reported, for the comment to hide, under an id that `standards:check` skips.
 */
function rule(message, find, { takesReason = false } = {}) {
  return {
    meta: {
      type: 'problem',
      schema: [{ type: 'object' }],
      messages: { excused: message },
    },
    create(context) {
      const at = appPath(context.filename)
      const max = context.options[0]?.allowed?.[at] ?? 0
      const found = []
      const excused = takesReason ? linesWithReason(context) : []
      const report = (place, detail) => {
        const at = place.type ? { node: place } : { loc: place }
        // A place is a node, a range, or a point.
        const { line } = (place.loc ?? place).start ?? place
        if (excused.includes(line))
          context.report({ ...at, messageId: 'excused' })
        else found.push({ ...at, message: detail ?? message })
      }
      const visitor = find({ context, report })
      return {
        ...visitor,
        'Program:exit'(node) {
          visitor['Program:exit']?.(node)
          if (found.length > max) for (const f of found) context.report(f)
          else if (found.length < max)
            context.report({
              loc: { line: 1, column: 0 },
              message: `standards-baseline.json allows ${max} here and the file has ${found.length}: run \`node scripts/standards-sync.mjs --baseline\` to lower the entry.`,
            })
        },
      }
    },
  }
}

/**
 * A rule that refuses every node a selector matches, but not one that `accept` takes.
 * `messageFor` gives another message where the first does not fit the code.
 */
const refuse = (
  selector,
  message,
  accept = () => false,
  messageFor = () => undefined,
) =>
  rule(message, ({ context, report }) => ({
    [selector](node) {
      if (!accept(node, context)) report(node, messageFor(node, context))
    },
  }))

const isTypeOnly = (node) =>
  node.importKind === 'type' ||
  node.exportKind === 'type' ||
  (node.specifiers?.length > 0 &&
    node.specifiers.every(
      (s) => s.importKind === 'type' || s.exportKind === 'type',
    ))

/** A rule over every static import, dynamic import and re-export. */
const refuseImport = (message, matches) =>
  rule(message, ({ context, report }) => {
    const visit = (node) => {
      const from = node.source?.value
      if (typeof from === 'string' && matches({ from, node, context }))
        report(node)
    }
    return {
      ImportDeclaration: visit,
      ExportNamedDeclaration: visit,
      ExportAllDeclaration: visit,
      ImportExpression: visit,
    }
  })

/** True when `drizzle()`'s first argument is a connection string, or hides one. */
function isConnectionString(argument) {
  const node = bare(argument)
  if (!node) return true
  if (node.type === 'Literal' || node.type === 'TemplateLiteral') return true
  if (node.type === 'LogicalExpression')
    return isConnectionString(node.left) || isConnectionString(node.right)
  if (node.type === 'ObjectExpression')
    return node.properties.some((p) => p.key?.name === 'connection')
  if (node.type === 'MemberExpression')
    return (
      bare(node.object).property?.name === 'env' ||
      /(url|connectionString)$/i.test(node.property.name ?? '')
    )
  return (
    node.type === 'Identifier' && /(url|connectionString)$/i.test(node.name)
  )
}

/** True when a node runs on a call, not at module load, as `(() => …)()` does. */
const runsOnCall = (node) =>
  functionsAround(node).some(
    (f) => !(f.parent.type === 'CallExpression' && f.parent.callee === f),
  )

/** The name a function is declared, assigned or keyed under. */
const nameOf = (node) =>
  node.id?.name ?? node.parent.id?.name ?? node.parent.key?.name ?? ''

const isAssigned = (node) =>
  (node.parent.type === 'AssignmentExpression' && node.parent.left === node) ||
  (node.parent.type === 'UnaryExpression' && node.parent.operator === 'delete')

/** True for an import of the app's `db` folder, but not of the schema, which holds no connection. */
function isDatabaseModule(from, context) {
  const path = from.startsWith('.')
    ? appPath(resolve(dirname(context.filename), from))
    : from.replace(/^[#@~]\//, 'src/')
  return (
    /^src\/(.*\/)?db(\/|\.ts$|$)/.test(path) &&
    !/(^|[/-])schema(\/|\.ts$|$)/.test(path)
  )
}

/** True for a type that names a connection: one from `src/db/`, Drizzle's own, or `typeof db`. */
function isDatabaseType(type, context) {
  if (type?.type === 'TSUnionType')
    return type.types.some((t) => isDatabaseType(t, context))
  if (type?.type === 'TSTypeQuery') return /^(db|tx)$/.test(type.exprName.name)
  if (type?.type !== 'TSTypeReference' || type.typeName.type !== 'Identifier')
    return false
  const [definition] = variableOf(type.typeName, context)?.defs ?? []
  if (definition?.type === 'Type')
    return /\btypeof (db|tx)\b|\bPg(Database|Transaction)\b/.test(
      context.sourceCode.getText(definition.node),
    )
  if (definition?.type !== 'ImportBinding') return false
  const from = definition.parent.source.value
  return (
    isDatabaseModule(from, context) ||
    (/^drizzle-orm(\/|$)/.test(from) &&
      /(Database|Transaction)$/.test(definition.node.imported?.name ?? ''))
  )
}

/** The declared type of a parameter or variable, through `{ client }: { client: T }`. */
function declaredType(name) {
  const own = name.typeAnnotation?.typeAnnotation
  const target = name.parent.type === 'AssignmentPattern' ? name.parent : name
  const property = target.parent
  if (own || property.type !== 'Property') return own
  const members = property.parent.typeAnnotation?.typeAnnotation.members ?? []
  return members.find((m) => m.key?.name === property.key.name)?.typeAnnotation
    ?.typeAnnotation
}

/** True for a name that holds a connection and is not called `db`, `tx` or `trx`. */
function isRenamedDatabase(node, context) {
  const [definition] = variableOf(node, context)?.defs ?? []
  if (!definition) return false
  const { name, node: owner, parent } = definition
  if (definition.type === 'ImportBinding')
    return (
      owner.imported?.name === 'db' &&
      isDatabaseModule(parent.source.value, context)
    )
  if (isDatabaseType(declaredType(name), context)) return true
  if (definition.type === 'Variable')
    return (
      owner.id === name &&
      parent.kind === 'const' &&
      isDatabase(owner.init, context)
    )
  // db.transaction((t) => …) and inTransaction(context, (t) => …)
  const call = definition.type === 'Parameter' && owner.parent
  if (call?.type !== 'CallExpression' || owner.params[0] !== name) return false
  const callee = bare(call.callee)
  return (
    callee.name === 'inTransaction' ||
    (callee.property?.name === 'transaction' &&
      isDatabase(callee.object, context))
  )
}

/**
 * True for `db`, `tx`, `context.tx`, `conn(…)`, `tx ?? db` and `db.with(…)`. With
 * `context`, also for a connection under another name.
 */
function isDatabase(expression, context) {
  const node = bare(expression)
  if (node?.type === 'Identifier')
    return (
      /^(db|tx|trx)$/.test(node.name) ||
      (context !== undefined && isRenamedDatabase(node, context))
    )
  if (node?.type === 'MemberExpression')
    return !node.computed && /^(db|tx|trx)$/.test(node.property.name)
  if (node?.type === 'LogicalExpression')
    return isDatabase(node.left, context) || isDatabase(node.right, context)
  if (node?.type !== 'CallExpression') return false
  const callee = bare(node.callee)
  return (
    callee.name === 'conn' ||
    (callee.property?.name === 'with' && isDatabase(callee.object, context))
  )
}

/** True for a query, from Drizzle's builder, `db.query` or the driver's `pool`. */
function isQuery(node, context) {
  const callee = bare(node.callee)
  if (callee.type !== 'MemberExpression') return false
  const method = callee.property.name
  if (method === 'query') {
    const pool = bare(callee.object)
    return (pool.property?.name ?? pool.name) === 'pool'
  }
  if (/^(findMany|findFirst)$/.test(method)) {
    const table = bare(callee.object)
    return (
      table.type === 'MemberExpression' &&
      bare(table.object).property?.name === 'query'
    )
  }
  return (
    /^(select|selectDistinct|insert|update|delete|execute|\$count)$/.test(
      method,
    ) && isDatabase(callee.object, context)
  )
}

/** The function of the module's top level around a node: the outermost one. */
const moduleFunctionAround = (node) => functionsAround(node).at(-1)

/** True for a function declared, or assigned to a `const`, in an export. */
const isExported = (node) =>
  (node.type === 'FunctionDeclaration' ? node : node.parent.parent)?.parent
    ?.type === 'ExportNamedDeclaration'

/** True when the text is written in the code: a literal, or a choice between literals. */
function isConstantText(expression, context) {
  const node = bare(expression)
  if (node?.type === 'Literal') return true
  if (node?.type === 'TemplateLiteral')
    return node.expressions.every((e) => isConstantText(e, context))
  if (node?.type === 'ConditionalExpression')
    return (
      isConstantText(node.consequent, context) &&
      isConstantText(node.alternate, context)
    )
  if (node?.type === 'ObjectExpression')
    return node.properties.every((p) => isConstantText(p.value, context))
  // DIRECTIONS[sort.direction]: whatever the key is, the text is one of the table's.
  if (node?.type === 'MemberExpression')
    return isConstantText(node.object, context)
  if (node?.type === 'CallExpression')
    return (
      node.callee.name === 'String' &&
      isConstantText(node.arguments[0], context)
    )
  if (node?.type !== 'Identifier') return false
  const [definition] = variableOf(node, context)?.defs ?? []
  // A constant of another file is one by its name: KIND_PREDICATES.
  if (definition?.type === 'ImportBinding')
    return /^[A-Z][A-Z0-9_]*$/.test(node.name)
  return (
    definition?.type === 'Variable' &&
    definition.parent.kind === 'const' &&
    definition.node.id === definition.name &&
    isConstantText(definition.node.init, context)
  )
}

const isZero = (node) => node === undefined || node.value === 0

/** True for `new Promise((resolve) => setTimeout(resolve, 50))`, which only waits. */
function isSleepPromise(node) {
  const executor = node.arguments[0]
  if (!executor || !isFunction(executor)) return false
  const body = executor.body.body ?? [executor.body]
  const call = bare(body[0]?.expression ?? body[0])
  if (body.length !== 1 || call?.type !== 'CallExpression') return false
  const [wake, delay] = call.arguments
  // setTimeout(resolve, 50) and setTimeout(() => resolve(), 50). One that resolves with
  // a value is the limit of a wait for something else.
  const wakes = isFunction(wake ?? {})
    ? bare(wake.body).type === 'CallExpression' &&
      bare(wake.body).arguments.length === 0 &&
      bare(wake.body).callee
    : wake
  return (
    (call.callee.property?.name ?? call.callee.name) === 'setTimeout' &&
    wakes?.name !== undefined &&
    wakes.name === executor.params[0]?.name &&
    !isZero(delay)
  )
}

/** True for `await sleep(50)`, but not for one that a test clock moves. */
function isSleepCall(node, context) {
  const { name, object, property } = node.callee
  return (
    node.parent.type === 'AwaitExpression' &&
    (/^(sleep|delay|pause|wait|setTimeout)$/.test(name) ||
      (object?.name === 'scheduler' && property.name === 'wait')) &&
    !isZero(node.arguments[0]) &&
    !node.arguments.some((a) => /clock/i.test(context.sourceCode.getText(a)))
  )
}

/** True for `Date.now() - started`, also through a `const` and inside `Math.round(…)`. */
function isElapsedTime(expression, context) {
  const node = bare(expression)
  if (node?.type === 'CallExpression')
    return (
      node.callee.object?.name === 'Math' &&
      node.arguments.some((a) => isElapsedTime(a, context))
    )
  if (node?.type === 'BinaryExpression')
    return (
      (node.operator === '-' &&
        /^((Date|performance)\.now\(\)|new Date\(\)\.getTime\(\))$/.test(
          context.sourceCode.getText(node.left),
        ) &&
        // `Date.now() - 1000` and `Date.now() - DAY` are moments, not durations.
        /^(Identifier|MemberExpression)$/.test(node.right.type) &&
        !/^[A-Z][A-Z0-9_]*$/.test(node.right.name ?? '')) ||
      (/^[-+*/]$/.test(node.operator) && isElapsedTime(node.left, context))
    )
  if (node?.type !== 'Identifier') return false
  const [definition] = variableOf(node, context)?.defs ?? []
  return (
    definition?.type === 'Variable' &&
    definition.parent.kind === 'const' &&
    isElapsedTime(definition.node.init, context)
  )
}

/** True for a parameter that is `boolean`, or has `true` or `false` as its default. */
function isBoolean(parameter) {
  if (typeof parameter.right?.value === 'boolean') return true
  const type = (parameter.left ?? parameter).typeAnnotation?.typeAnnotation
  return (type?.types ?? [type]).some((t) => t?.type === 'TSBooleanKeyword')
}

/** True for `execute(sql`select 1`)` and `query('select 1')`, a health check that reads no table. */
function isPing(node) {
  const [statement] = node.arguments
  const text = textOf(statement?.quasi ?? statement) ?? ''
  return /^\s*select\s+1\s*;?\s*$/i.test(text)
}

/**
 * True for a mock that only wraps the real module: every member it replaces calls the
 * original, as `{ ...actual, withLedger: (…a) => { hook(); return actual.withLedger(…a) } }`.
 */
function wrapsOriginal(factory, context) {
  if (!factory || !isFunction(factory)) return false
  const last = factory.body.body?.at(-1)
  const result = bare(
    last?.type === 'ReturnStatement' ? last.argument : factory.body,
  )
  if (result?.type !== 'ObjectExpression') return false
  const original = result.properties.find((p) => p.type === 'SpreadElement')
  return (
    original?.argument.type === 'Identifier' &&
    result.properties.every(
      (p) =>
        p === original ||
        (p.key?.name &&
          context.sourceCode
            .getText(p.value)
            .includes(`${original.argument.name}.${p.key.name}(`)),
    )
  )
}

/** True inside `defineTask(…)`: Nitro calls a task, so the task reads the clock. */
function isInTask(node) {
  for (let parent = node.parent; parent; parent = parent.parent)
    if (parent.type === 'CallExpression' && parent.callee.name === 'defineTask')
      return true
  return false
}

/** True for `error.message`, by the names an error is caught under. */
function isErrorMessage(expression) {
  const node = bare(expression)
  return (
    node?.type === 'MemberExpression' &&
    node.property.name === 'message' &&
    /^(e|err|error|cause)$/.test(bare(node.object).name ?? '')
  )
}

/** True when a throw is caught in its own function, so no caller sees it. */
function isCaughtHere(node) {
  let child = node
  for (
    let parent = node.parent;
    parent && !isFunction(parent);
    child = parent, parent = parent.parent
  )
    if (
      parent.type === 'TryStatement' &&
      parent.block === child &&
      parent.handler
    )
      return true
  return false
}

/** The nearest `catch` around a node, inside the same function. */
function catchAround(node) {
  for (
    let parent = node.parent;
    parent && !isFunction(parent);
    parent = parent.parent
  )
    if (parent.type === 'CatchClause') return parent
  return undefined
}

/** False only for an object written out with no `cause` in it. */
const mayHoldCause = (options) =>
  options.type !== 'ObjectExpression' ||
  options.properties.some(
    (p) =>
      p.type === 'SpreadElement' || (p.key.name ?? p.key.value) === 'cause',
  )

/** True for `process.env.SEED ?? …` and `process.env.SEED ? … : …`. */
function hasSeedFromEnvironment(node, context) {
  for (
    let parent = node.parent;
    parent && !isFunction(parent);
    parent = parent.parent
  ) {
    const given =
      parent.type === 'LogicalExpression'
        ? parent.left
        : parent.type === 'ConditionalExpression' && parent.test
    if (
      given &&
      /process\.env\b.*SEED/i.test(context.sourceCode.getText(given))
    )
      return true
  }
  return false
}

const PALETTE_STEP =
  '(?:slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)'
const COLOR_UTILITY =
  '(?:bg|text|border(?:-[xytrblse])?|divide|outline|ring|ring-offset|inset-ring|shadow|inset-shadow|drop-shadow|text-shadow|decoration|accent|caret|fill|stroke|placeholder|from|via|to)'
const HEX = '#[0-9a-fA-F]{3,8}'
// `hsl(var(--x))` and `oklch(from var(--x) …)` take their color from a token.
const COLOR_FUNCTION =
  '(?:rgba?|hsla?|oklch)\\((?![\\s_]*(?:var\\(|from[\\s_]))'
const COLOR_CLASS = new RegExp(
  `(?<=^|[\\s:!])${COLOR_UTILITY}-(?:${PALETTE_STEP}(?![\\w-])|\\[(?:color:)?(?:${HEX}|${COLOR_FUNCTION})[^\\]]*\\])`,
  'g',
)
const COLOR_LITERAL = new RegExp(
  `^\\s*(?:${HEX}|${COLOR_FUNCTION}[^()]*\\))\\s*$`,
)
const COLOR_PROPERTY =
  /^(color|background|backgroundColor|border(Top|Right|Bottom|Left)?Color|outlineColor|textDecorationColor|caretColor|accentColor|fill|stroke)$/
// Mail, PDF and share images render with no stylesheet, so a token has no value there.
const NO_STYLESHEET =
  /^(@react-email\/|@react-pdf\/|satori$|@vercel\/og$|next\/og$)/

/** The literal colors a style value can take, through `a ? b : c` and `a ?? b`. */
function literalColors(expression) {
  const node = bare(expression)
  if (node?.type === 'ConditionalExpression')
    return [node.consequent, node.alternate].flatMap(literalColors)
  if (node?.type === 'LogicalExpression')
    return [node.left, node.right].flatMap(literalColors)
  return COLOR_LITERAL.test(textOf(node) ?? '') ? [node] : []
}

const MARKER = '@tanstack/react-start/server-only'
const DATABASE_DRIVER = /^(pg|pg-pool|@neondatabase\/serverless)$/

/** The declared return type, without `Promise<…>` and `readonly`. */
function returnTypeOf(node) {
  let type = node.returnType?.typeAnnotation
  if (type?.type === 'TSTypeReference' && type.typeName.name === 'Promise')
    type = type.typeArguments?.params[0]
  if (type?.type === 'TSTypeOperator') type = type.typeAnnotation
  return type
}

/** True for a function only ever handed to another call, as in `rows.map(toEntry)`. */
function isCallback(node, context) {
  const owner = node.type === 'FunctionDeclaration' ? node : node.parent
  const uses = context.sourceCode
    .getDeclaredVariables(owner)
    .filter((variable) => variable.name === nameOf(node))
    .flatMap((variable) => variable.references)
    .filter((reference) => !reference.init)
    .map((reference) => reference.identifier)
  return (
    uses.length > 0 &&
    uses.every(
      (use) =>
        use.parent.type === 'CallExpression' &&
        use.parent.arguments.includes(use),
    )
  )
}

/** The folder of src/ a file is in, or undefined for one directly in src/. */
const sliceOf = (file) => file.match(/^src\/([^/]+)\//)?.[1]

const SUPPRESSION_MESSAGE =
  'Say why compliant code is not possible, or why the check is wrong: `-- accepted: <reason>` or `-- false alarm: <reason>` after an eslint-disable or @ts-expect-error. Only the owner approves it (§5.3).'

/** Reports a suppression comment that gives no reason. */
function checkSuppression({ comment, report }) {
  // A blanket disable covers everything after it, its own line included, so the
  // report is placed just before the comment.
  const place = {
    start: { line: comment.loc.start.line, column: -1 },
    end: comment.loc.end,
  }
  const text = comment.value.trim()
  const lint =
    comment.type === 'Block'
      ? /^eslint-disable(-line|-next-line)?(\s|$)/
      : /^eslint-disable-(next-)?line(\s|$)/
  if (lint.test(text)) {
    if (!/\s-{2,}\s+\S/.test(text)) report(place)
    return
  }
  // TypeScript reads a directive from the last line of a block comment.
  const last = text.split('\n').at(-1)
  const ts = last.match(/^[\s/*]*@ts-(expect-error|ignore|nocheck)\b(.*)$/)
  if (!ts) return
  if (ts[1] !== 'expect-error')
    report(place, `Use @ts-expect-error with a reason, never @ts-${ts[1]}.`)
  else if (ts[2].replace(/^[\s:–—-]+/, '').trim().length < 3) report(place)
}

const comments = (message, check) =>
  rule(message, ({ context, report }) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments())
        check({ comment, report })
    },
  }))

/**
 * True for the <form> of a shared wrapper, whose `onSubmit` is a prop: the caller
 * holds the form, and its handler is the one to judge.
 */
function submitsForCaller(node, context) {
  const attribute = node.attributes.find((a) => a.name?.name === 'onSubmit')
  let root = bare(attribute?.value?.expression)
  while (root?.type === 'MemberExpression') root = bare(root.object)
  if (root?.type !== 'Identifier') return false
  return variableOf(root, context)?.defs[0]?.type === 'Parameter'
}

const submitCall = [
  "[callee.property.name='handleSubmit']",
  ...submitHelpers.map((name) => `[callee.name='${name}']`),
].join(', ')

const rules = {
  'form-submit': refuse(
    `JSXOpeningElement[name.name='form']:not(:has(JSXAttribute[name.name='onSubmit'] CallExpression:matches(${submitCall})))`,
    'A <form> is TanStack Form: submit it with form.handleSubmit() from useForm (§0).',
    submitsForCaller,
  ),
  'date-import': refuseImport(
    'Dates go through #/lib/datetime, the one module that imports date-fns (§0).',
    ({ from }) => /^(date-fns|@date-fns)(\/|$)/.test(from),
  ),
  'display-format': refuse(
    [
      'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
      "MemberExpression[object.name='Intl'][property.name=/^(DateTimeFormat|RelativeTimeFormat|NumberFormat)$/]",
      "CallExpression[callee.property.name='toFixed']",
    ].join(', '),
    'Format a date through #/lib/datetime and a number through #/lib/numbers, which fix the locale and zone (§0).',
  ),
  'fixed-wait': refuse(
    "Literal[value='networkidle'], CallExpression[callee.property.name='waitForTimeout']",
    'Wait for the response the action causes, or for what the page shows, never for network quiet or a fixed pause (§11.1).',
  ),
  'suppression-reason': comments(SUPPRESSION_MESSAGE, checkSuppression),
  'no-todo': comments(
    'Open an issue for the work and delete the comment: nothing tracks a comment (§5.3).',
    ({ comment, report }) => {
      if (
        /^[\s*/]*@?(TODO|FIXME)\b/m.test(comment.value) ||
        /^[\s*/]*@?(todo|fixme)\s*[:(]/im.test(comment.value)
      )
        report(comment.loc)
    },
  ),
  'named-export': refuse(
    "ExportDefaultDeclaration, ExportSpecifier[exported.name='default']",
    'Name the export, so its import name is stable and searchable. A file whose framework requires a default export gets an exempt entry that says so (§1).',
  ),
  'parent-chain': refuseImport(
    'Import through #/, not a chain of ../ (§1).',
    ({ from, context }) =>
      from.startsWith('../../') &&
      appPath(resolve(dirname(context.filename), from)).startsWith('src/'),
  ),
  'edge-repo-import': refuseImport(
    'Call the service: an edge, a route or a component never imports a data-access module (§8).',
    ({ from, node }) => /-repo(\.[jt]sx?)?$/.test(from) && !isTypeOnly(node),
  ),
  'repo-find-first': refuse(
    "CallExpression[callee.property.name='findFirst']",
    'Use findMany: a by-id lookup returns a collection, so a duplicate shows instead of being hidden (§7.2).',
  ),
  'repo-one-argument': rule(
    'Take one argument holding `context` and `query` (§7.2).',
    ({ report }) => ({
      'ExportNamedDeclaration > FunctionDeclaration[params.length>1]': report,
      'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)[params.length>1]':
        report,
    }),
  ),
  'repo-result': rule(
    'A data-access function never returns a Result: the service classifies what a reader returned (§5.2).',
    ({ report }) => ({
      ImportSpecifier(node) {
        if (node.imported.name === 'Result') report(node)
      },
    }),
  ),
  'version-increment': refuse(
    "Property[key.name='version'][value.type='BinaryExpression'][value.operator='+']",
    'Increment `version` in SQL: a read-modify-write loses updates (§7.3).',
  ),
  'timestamp-lock': refuse(
    "CallExpression[callee.name='eq'][arguments.0.property.name=/^(updated|modified)(At|_at)$/]",
    'Lock on an integer `version`: a timestamp loses precision on the round trip and every update conflicts (§7.3).',
  ),
  'validator-transform': refuse(
    "CallExpression[callee.property.name='transform']",
    'No .transform() in a shared schema: the form and the server judge the same value, and the service normalizes it (§8).',
  ),
  'pool-config': refuse(
    "CallExpression[callee.name='drizzle']",
    'Pass drizzle() a configured Pool: a connection string takes the driver defaults for size and timeouts (§7.5).',
    (node) => !isConnectionString(node.arguments[0]),
  ),
  'status-setter': refuseImport(
    'Throw an AppError: the error middleware is the one place that sets a status (§9).',
    ({ node }) =>
      node.specifiers?.some((s) => s.imported?.name === 'setResponseStatus') ??
      false,
  ),
  'service-clock': refuse(
    [
      ":matches(MemberExpression[object.name='Date'], MemberExpression[object.name='performance'])[property.name='now']",
      "NewExpression[callee.name='Date'][arguments.length=0]",
      "CallExpression[callee.name='Date']",
      "CallExpression[callee.name='dayjs'][arguments.length=0]",
    ].join(', '),
    'Take the time from the clock on `context`, or take `now` as an argument, so a test can set it. Only the clock module reads the real clock: name yours in the `clockModules` setting (§8, §11).',
    isInTask,
  ),
  'service-random': refuse(
    "MemberExpression[object.name='Math'][property.name='random']",
    'Take random values from the random source on `context`, which draws from node:crypto (`randomBytes`, `randomInt`), and an id from `crypto.randomUUID()` (§8).',
  ),
  'query-outside-repo': refuse(
    'CallExpression',
    "Move the query to the aggregate's `-repo.ts`, in a function that takes `{ context, query }`, and call that (§7.2).",
    (node) => !isQuery(node) || isPing(node),
  ),
  'repo-read-throws': refuse(
    'ThrowStatement',
    'A read never throws: return the collection, empty when nothing matches, and let the service throw the AppError (§7.2).',
    (node) => {
      const outermost = functionsAround(node).at(-1)
      return (
        !outermost ||
        !/^(find|list|get|load|read)(?![a-z])/.test(nameOf(outermost)) ||
        isCaughtHere(node)
      )
    },
  ),
  'repo-permission': refuseImport(
    "Check the permission in the service, and give the repository the result as the owner scope on `context`: `{ kind: 'owner', ownerId }` or `{ kind: 'all' }` (§7.2, §8.1).",
    ({ from, node, context }) =>
      !isTypeOnly(node) &&
      /(^|\/)(authz|authorization)(\/|$)|(^|[/-])permissions(\.[jt]s)?$/.test(
        from,
      ) &&
      // A table named permissions, and the authorization slice's own repository.
      !/(^|\/)db\//.test(from) &&
      !/^(authz|authorization)$/.test(sliceOf(appPath(context.filename)) ?? ''),
  ),
  'error-message-branch': rule(
    "Branch on the error's `code`: the message is for people, and new wording must not change what the program does (§9).",
    ({ report }) => {
      // `error.message !== ''` asks whether there is a message, not which one.
      const hasText = (node) => Boolean(textOf(node))
      return {
        'BinaryExpression[operator=/^[!=]==?$/]'(node) {
          if (
            (isErrorMessage(node.left) && hasText(node.right)) ||
            (isErrorMessage(node.right) && hasText(node.left))
          )
            report(node)
        },
        "CallExpression[callee.property.name='includes']"(node) {
          if (isErrorMessage(node.callee.object) && hasText(node.arguments[0]))
            report(node)
        },
        SwitchStatement({ discriminant, cases }) {
          if (
            isErrorMessage(discriminant) &&
            cases.some((branch) => hasText(branch.test))
          )
            report(discriminant)
        },
      }
    },
  ),
  'error-cause': refuse(
    "ThrowStatement > NewExpression[callee.name='AppError']",
    'Keep the caught error as the cause: `new AppError(code, message, { cause: error })` (§9).',
    (node) => {
      const [, second, third] = node.arguments
      const options =
        third ?? (second?.type === 'ObjectExpression' ? second : undefined)
      return (
        catchAround(node)?.param?.type !== 'Identifier' ||
        /^(options|opts)$/.test(second?.name ?? '') ||
        node.arguments.some((argument) => argument.type === 'SpreadElement') ||
        (options !== undefined && mayHoldCause(options))
      )
    },
  ),
  'env-in-function': refuse(
    [
      "MemberExpression[object.object.name='process'][object.property.name='env']",
      // const { KEY } = process.env
      "VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > *",
    ].join(', '),
    'Read the environment once, at startup, in `src/config/`, and take the value from `context` or as an argument. Name a config module that is elsewhere in the `configModules` setting (§8).',
    (node) => !runsOnCall(node) || isAssigned(node),
  ),
  'db-mock': rule(
    'Run the test on the throwaway PostgreSQL database, with no mock and no in-memory database (§11).',
    ({ context, report }) => {
      const visit = (node) => {
        const from = node.source?.value ?? ''
        if (
          /^(@electric-sql\/pglite|pg-mem|better-sqlite3|sql\.js|node:sqlite)(\/|$)/.test(
            from,
          ) &&
          !isTypeOnly(node)
        )
          report(node)
      }
      return {
        ImportDeclaration: visit,
        ExportNamedDeclaration: visit,
        ExportAllDeclaration: visit,
        ImportExpression: visit,
        "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock)$/]"(
          node,
        ) {
          const [target, factory] = node.arguments
          if (wrapsOriginal(factory, context)) return
          // vi.mock('#/db') and vi.mock(import('#/db'))
          const from = textOf(target) ?? textOf(target?.source) ?? ''
          if (
            /^(pg|drizzle-orm)(\/|$)/.test(from) ||
            isDatabaseModule(from, context)
          )
            report(node)
        },
      }
    },
  ),
  'test-random': refuse(
    "MemberExpression[object.name='Math'][property.name='random']",
    'Draw from a seeded source and print the seed, so a failure replays: the one in `testContext()`, or a seed read as `process.env.TEST_SEED ?? …`. Take a unique name from `crypto.randomUUID()` (§11).',
    (node, context) =>
      isAssigned(node) || hasSeedFromEnvironment(node, context),
  ),
  'test-support-import': refuseImport(
    'Production code never imports test support: take the dependency from `context`, and let the transport edge choose the test replacement (§4).',
    ({ from, node }) =>
      /^(#|@|~|\.{1,2})\/(.*\/)?(test-support|testsupport)(\/|$)/.test(from) &&
      !isTypeOnly(node),
  ),
  'color-literal': rule('Use a semantic token (§10.1).', ({ report }) => {
    let hasStylesheet = true
    const refuseColor = (node, color) => {
      if (hasStylesheet)
        report(
          node,
          `Replace \`${color}\` with a semantic token: \`bg-primary\` or \`text-muted-foreground\` in a class, \`var(--primary)\` in a style. Add a token to the entry CSS when none fits (§10.1).`,
        )
    }
    const visitText = (node, text) => {
      for (const [color] of text.matchAll(COLOR_CLASS)) refuseColor(node, color)
    }
    return {
      ImportDeclaration(node) {
        if (NO_STYLESHEET.test(node.source.value)) hasStylesheet = false
      },
      Literal(node) {
        if (typeof node.value === 'string') visitText(node, node.value)
      },
      TemplateElement(node) {
        visitText(node, node.value.cooked ?? '')
      },
      "JSXAttribute[name.name='style'] Property"(node) {
        if (COLOR_PROPERTY.test(node.key.name ?? node.key.value ?? ''))
          for (const color of literalColors(node.value))
            refuseColor(color, textOf(color))
      },
    }
  }),
  'ensure-query-data': refuse(
    "MemberExpression[property.name='ensureQueryData']",
    "Call `queryClient.query(options)`, with `staleTime: 'static'` in a loader and a minute to a few in a guard: `ensureQueryData` is deprecated and returns invalidated data (§7.5).",
  ),
  'use-session': refuse(
    "CallExpression[callee.property.name='useSession']",
    'Load the session in the route, in a guard or a loader, and read it with `Route.useRouteContext()`: `useSession()` makes a second call after the page renders (§7.5).',
  ),
  'server-only-marker': rule(
    `Make \`import '${MARKER}'\` the first import: this module builds a database client or the auth instance, and only the marker fails the build when a client file reaches it (§6).`,
    ({ report }) => {
      const built = []
      let firstImport
      let isOtherPool = false
      let neon
      return {
        ImportDeclaration(node) {
          firstImport ??= node.source.value
          if (
            !DATABASE_DRIVER.test(node.source.value) &&
            node.specifiers.some((s) => s.local.name === 'Pool')
          )
            isOtherPool = true
          if (node.source.value === '@neondatabase/serverless')
            neon = node.specifiers.find((s) => s.imported?.name === 'neon')
              ?.local.name
        },
        "NewExpression:matches([callee.name='Pool'], [callee.property.name='Pool']), CallExpression[callee.name=/^(drizzle|betterAuth)$/]"(
          node,
        ) {
          if (!runsOnCall(node)) built.push(node)
        },
        CallExpression(node) {
          if (neon && node.callee.name === neon && !runsOnCall(node))
            built.push(node)
        },
        IfStatement({ test, consequent }) {
          const first =
            consequent.type === 'BlockStatement'
              ? consequent.body[0]
              : consequent
          const flag = bare(
            test.type === 'UnaryExpression' ? test.argument : test,
          )
          if (
            first?.type === 'ThrowStatement' &&
            flag.property?.name === 'SSR' &&
            flag.object.property?.name === 'env'
          )
            report(
              test,
              `Replace this guard with \`import '${MARKER}'\` as the first import: the client build passes with the guard and ships the secrets (§6).`,
            )
        },
        'Program:exit'() {
          const first = built.find(
            (node) => !(isOtherPool && node.callee.name === 'Pool'),
          )
          if (first && firstImport !== MARKER) report(first)
        },
      }
    },
  ),
  'slice-barrel': rule(
    'Delete this index and import the specific module: a barrel pulls server code into every client file that imports from it (§4, §6).',
    ({ report }) => ({
      Program({ body }) {
        const imported = new Set(
          body
            .filter((statement) => statement.type === 'ImportDeclaration')
            .flatMap((statement) => statement.specifiers)
            .map((specifier) => specifier.local.name),
        )
        // A type is erased, so it pulls no code along.
        const first = body.find(
          (statement) =>
            !isTypeOnly(statement) &&
            (statement.type === 'ExportAllDeclaration' ||
              (statement.type === 'ExportNamedDeclaration' &&
                (statement.source ||
                  statement.specifiers.some((s) =>
                    imported.has(s.local.name),
                  )))),
        )
        if (first) report(first)
      },
    }),
  ),
  'slice-import': refuseImport(
    'Import from another slice through #/, and keep ../ for files of the same slice (§1).',
    ({ from, context }) => {
      // `../../` is standards/parent-chain's.
      if (!/^\.\.\/(?!\.\.\/)/.test(from)) return false
      if (/\.(css|scss|sass|less)(\?.*)?$/.test(from)) return false
      const target = appPath(resolve(dirname(context.filename), from))
      return (
        target.startsWith('src/') &&
        sliceOf(appPath(context.filename)) !== sliceOf(`${target}/`)
      )
    },
  ),
  'tuple-return': refuse(
    'FunctionDeclaration, VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)',
    'Return an object with named fields: the caller of a tuple has to know its order (§5.2).',
    (node, context) => {
      const type = returnTypeOf(node)
      return (
        type?.type !== 'TSTupleType' ||
        type.elementTypes.length < 2 ||
        type.elementTypes.some(
          (element) =>
            element.type === 'TSRestType' ||
            element.elementType?.type === 'TSRestType',
        ) ||
        isCallback(node, context)
      )
    },
  ),
  'foundation-import': rule(
    'Compose the component from Radix (`radix-ui`) and `cmdk`: an app has one primitive foundation (§0).',
    ({ report }) => {
      const visit = (node) => {
        const from = node.source?.value ?? ''
        if (/^@base-ui(-components)?\//.test(from)) report(node)
        else if (
          /^(neverthrow|effect|true-myth|ts-results|fp-ts)(\/|$)/.test(from)
        )
          report(
            node,
            'Use the `Result` type of `src/lib/result.ts` and return plain literals: an app adds no Result library (§5.2).',
          )
      }
      return {
        ImportDeclaration: visit,
        ExportNamedDeclaration: visit,
        ExportAllDeclaration: visit,
        ImportExpression: visit,
      }
    },
  ),
  'async-refine': refuse(
    'CallExpression[callee.property.name=/^(refine|superRefine)$/] > :matches(ArrowFunctionExpression, FunctionExpression)[async=true]',
    'Check uniqueness in the service before the write, and let the unique index decide: between an async refine and the insert, another request can insert the same value (§8).',
    (node) => node.parent.arguments[0] !== node,
  ),
  'floating-promise': rule(
    'Nobody handles the failure of this promise: `await` it, or catch the error and show or log it. Write `void` only before a call that cannot fail: it hides the failure and handles nothing (§2).',
    floatingPromises,
  ),
  'misused-promise': rule(
    'What calls this function ignores the promise it returns, so a failure is lost: catch the error in the function and show it, or call `mutate`, not `mutateAsync` (§2).',
    misusedPromises,
  ),
  'void-promise': rule(
    'On the server, `void` hides work that nobody registered, and its failure with it: `await` it, or give it to `afterResponse` with an `onFailure` (§11).',
    voidPromises,
  ),
  'switch-exhaustive': rule(
    'This switch leaves out a case of its union: name each case, and end in a `never` check, so that a new one fails the type check (§8.2).',
    switchExhaustiveness,
  ),
  'unused-caught-error': rule(
    'This `catch` takes the error and nothing reads it: an unexpected failure must not vanish. Rethrow it, or pass it on as the cause (§5.2).',
    unusedCaughtErrors,
  ),
  naming: rule('Follow the naming of TypeScript (§3).', namingConvention),
  'query-other-handle': refuse(
    'CallExpression',
    "Move the query to the aggregate's `-repo.ts`, in a function that takes `{ context, query }`, and call that. The connection has another name here than `db` or `tx`, and is one all the same (§7.2).",
    (node, context) => isQuery(node) || !isQuery(node, context) || isPing(node),
  ),
  'list-limit': rule(
    'Give the query a `.limit()`: this list grows with use. When something else bounds it, write an exempt entry in standards-baseline.json whose reason names that bound (§7.5).',
    ({ context, report }) => {
      const functions = new Map()
      const factsAt = (node) => {
        const owner = moduleFunctionAround(node)
        if (!owner) return {}
        if (!functions.has(owner))
          functions.set(owner, { name: nameOf(owner), calls: new Set() })
        return functions.get(owner)
      }
      // A helper of the same file may hold the query, or its limit.
      const has = (fact, facts, seen = new Set()) => {
        if (facts[fact]) return true
        seen.add(facts)
        return [...functions.values()].some(
          (other) =>
            !seen.has(other) &&
            facts.calls.has(other.name) &&
            has(fact, other, seen),
        )
      }
      return {
        CallExpression(node) {
          const facts = factsAt(node)
          const callee = bare(node.callee)
          if (callee.type === 'Identifier') facts.calls?.add(callee.name)
          else if (callee.property?.name === 'limit') facts.limit = true
          else if (
            /^(select|selectDistinct|findMany|execute)$/.test(
              callee.property?.name,
            ) &&
            isQuery(node, context)
          )
            facts.query = true
        },
        "ObjectExpression > Property[key.name='limit']"(node) {
          factsAt(node).limit = true
        },
        TemplateElement(node) {
          if (/\blimit\b/i.test(node.value.raw)) factsAt(node).limit = true
        },
        'Program:exit'() {
          for (const [node, facts] of functions)
            if (
              /^(list|search|page)(?![a-z])/.test(facts.name) &&
              isExported(node) &&
              has('query', facts) &&
              !has('limit', facts)
            )
              report(node)
        },
      }
    },
  ),
  'list-offset': rule(
    'Page by the last key read, with `WHERE (key) > (:last)`: the database still reads every row an offset skips. For a list that stays short, write an exempt entry in standards-baseline.json whose reason says why it does (§7.5).',
    ({ context, report }) => {
      const isInQuery = (node) => {
        for (let n = node; n; n = bare(n.object ?? n.callee))
          if (n.type === 'CallExpression' && isQuery(n, context)) return true
        return false
      }
      return {
        "CallExpression[callee.property.name='offset']"(node) {
          if (/-repo\.ts$/.test(context.filename) || isInQuery(node))
            report(node.callee.property)
        },
        "CallExpression > ObjectExpression > Property[key.name='offset']"(
          node,
        ) {
          if (isQuery(node.parent.parent, context)) report(node)
        },
        "TaggedTemplateExpression[tag.name='sql'] TemplateElement"(node) {
          if (/\boffset\s*$/i.test(node.value.raw) && !node.tail) report(node)
        },
      }
    },
  ),
  'positional-parameters': rule(
    'Take one object with named fields: a caller cannot tell the third value, or a bare `true`, by its place. At most two parameters are positional, and a boolean never stands beside another (§5.1).',
    ({ report }) => {
      const check = (node) => {
        // A component and a hook have the signature the framework gives them, and a
        // `const` with a declared type has that type's.
        if (/^([A-Z]|use[A-Z])/.test(nameOf(node))) return
        if (node.parent.id?.typeAnnotation) return
        const params = node.params.filter((p) => p.name !== 'this')
        // f(a, b, { named }) has the named form from the third value on.
        const last = params.at(-1)?.left ?? params.at(-1)
        if (
          last?.type === 'ObjectPattern' ||
          /^(options|opts)$/.test(last?.name)
        )
          params.pop()
        if (
          params.length > 2 ||
          (params.length === 2 && params.some(isBoolean))
        )
          report(node)
      }
      return {
        'ExportNamedDeclaration > FunctionDeclaration': check,
        'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)':
          check,
      }
    },
  ),
  'server-fn-file': refuse(
    "ImportDeclaration[source.value=/^@tanstack\\/(react-)?start/] ImportSpecifier[imported.name='createServerFn'], MemberExpression[property.name='createServerFn']",
    "Move the server function to the slice's `-fns.ts`: the file name tells a reader, and the checks, where the transport edge is (§4).",
  ),
  'pool-outside-db': rule(
    'Use the pool of `src/db/`: each pool holds connections of its own, and only one place can keep the budget (§7.5).',
    ({ report }) => {
      const drivers = new Set()
      return {
        ImportDeclaration(node) {
          if (DATABASE_DRIVER.test(node.source.value))
            for (const { local } of node.specifiers) drivers.add(local.name)
        },
        NewExpression(node) {
          const { object, property, name } = node.callee
          if (
            /^(Pool|Client)$/.test(property?.name ?? '')
              ? drivers.has(object.name)
              : drivers.has(name)
          )
            report(node)
        },
      }
    },
  ),
  'repo-delete-throws': refuse(
    'ThrowStatement',
    'A delete of a row that is not there does nothing: return, and throw no error (§7.2).',
    (node) => {
      const outermost = moduleFunctionAround(node)
      return (
        !outermost ||
        !/^(delete|remove)(?![a-z])/.test(nameOf(outermost)) ||
        isCaughtHere(node)
      )
    },
  ),
  'repo-error-code': refuse(
    "NewExpression[callee.name='AppError'] > .arguments:first-child, NewExpression[callee.name='AppError'] > ConditionalExpression > Literal",
    'A data-access module throws `CONFLICT` or `NOT_FOUND` and no other code: the service decides what the rest means (§7.2).',
    (node) =>
      textOf(node) === undefined || /^(CONFLICT|NOT_FOUND)$/.test(textOf(node)),
  ),
  'sql-raw': refuse(
    "CallExpression[callee.object.name='sql'][callee.property.name='raw']",
    'Pass the value as a parameter, `sql`…${value}``, or a name with `sql.identifier()`: `sql.raw()` sends the text as it is, so a value from outside can change the statement. It takes only text written in the code (§7.2).',
    (node, context) => isConstantText(node.arguments[0], context),
  ),
  'source-file': rule(
    'Lint does not read this file.',
    ({ context, report }) => ({
      Program() {
        const file = appPath(context.filename)
        const [, folder] =
          file.match(/^src\/(?:.*\/)?(build|dist|coverage|snap)\//) ?? []
        report(
          { line: 1, column: 0 },
          folder
            ? `Rename the folder \`${folder}\`: tools take that name for a build, and lint skips it (§2).`
            : /\.gen\.tsx?$/.test(file)
              ? 'Lint skips a `.gen.ts` file. Rename one that a person writes. For one that a tool writes, name the tool in an exempt entry of standards-baseline.json (§2).'
              : 'Write source in a .ts or .tsx file: the compiler and most lint rules skip the others (§2).',
        )
      },
    }),
  ),
  'ui-app-code': refuseImport(
    'Move this component out of `src/components/ui/`: that folder is for the generated primitives, and lint skips it. A primitive imports only from `components/`, `hooks/` and `lib/` (§4).',
    ({ from, context }) => {
      if (
        /^(@tanstack\/react-(start|query|form)|drizzle-orm|pg)(\/|$)/.test(from)
      )
        return true
      const target = from.startsWith('.')
        ? appPath(resolve(dirname(context.filename), from))
        : from.replace(/^[#@~]\//, 'src/')
      return (
        target.startsWith('src/') &&
        !/^src\/(components|hooks|lib)(\/|$)/.test(target)
      )
    },
  ),
  'step-database-import': refuseImport(
    'A step reaches the app as a user does. Assert on what the page shows, and put state in place through a test-only endpoint under `/api/test/`, which calls the services (§11.1).',
    ({ from, node, context }) => {
      if (isTypeOnly(node)) return false
      const path = from.startsWith('.')
        ? appPath(resolve(dirname(context.filename), from))
        : from.replace(/^[#@~]\//, 'src/')
      return (
        /^drizzle-orm(\/|$)/.test(from) ||
        DATABASE_DRIVER.test(from) ||
        /^src\/(.*\/)?db(\/|\.ts$|$)/.test(path) ||
        /^src\/.*-repo(\.ts)?$/.test(path)
      )
    },
  ),
  'test-sleep': rule(
    'Do not sleep in a test: a fixed pause is too short on a slow machine and wasted on a fast one. Move the clock (`testContext()` has one, or `vi.useFakeTimers()`), or wait for the result: `vi.waitFor()` in Vitest, `expect.poll()` in a step (§11).',
    ({ context, report }) => ({
      "NewExpression[callee.name='Promise']"(node) {
        if (isSleepPromise(node)) report(node)
      },
      CallExpression(node) {
        if (isSleepCall(node, context)) report(node)
      },
    }),
  ),
  'test-elapsed-time': refuse(
    "CallExpression[callee.name='expect']",
    'Do not assert how long the code took: the answer depends on the machine. Pass a test clock in and assert the time it shows, or assert order and counts (§11).',
    (node, context) => !isElapsedTime(node.arguments[0], context),
  ),
  'owner-from-request': rule(
    'This comes from the request and goes into `context`, so a client can act for another owner. Take the owner from the session. Where the caller may pick another account, check that right, and disable this rule on this line with the reason: `// eslint-disable-next-line standards/owner-from-request -- false alarm: <where the right is checked>`, which only the owner approves. A value that is no owner goes in `query` or `input` (§8).',
    requestOwners,
    { takesReason: true },
  ),
  'optional-scope': rule(
    "A caller can leave this out, and the query then runs for every owner. Make the scope a required field of a required `context`, as a closed union: `{ kind: 'owner', ownerId }` or `{ kind: 'all' }`. A filter that a caller may leave out goes in `query` (§7.2).",
    optionalScopes,
  ),
  'session-setting': rule(
    "This setting outlives its transaction, and the next request gets the connection with it. Send `select set_config('app.tenant_id', ${tenantId}, true)` as the first statement of the transaction. Set what is the same for every request on the database or the role, in a migration (§7.5).",
    sessionSettings,
  ),
  'timestamp-lock-type': rule(
    'This update compares a timestamp and sets it, so the timestamp is its lock. It loses precision on the round trip, and every update conflicts. Lock on an integer `version` (§7.3).',
    timestampLocks,
  ),
  'writes-apart': rule(
    'This function writes twice, and its handle opens no transaction, so a failure of the second write leaves the first. Put both in one transaction: the one of the caller, or a new one (§7.2).',
    writesApart,
  ),
  'unique-key': rule(
    'No unique key stops the second of two requests that insert the same value at the same time. Add a unique index on the column. The look before it stays, for its message (§8).',
    missingUniqueKeys,
  ),
  'script-sql-raw': refuse(
    "CallExpression[callee.object.name='sql'][callee.property.name='raw']",
    'Pass the value as a parameter, `sql`…${value}``, or a name with `sql.identifier()`: a script sends what `sql.raw()` holds as it is, on a real database (§7.2).',
    (node, context) => isConstantText(node.arguments[0], context),
  ),
  'query-in-loop': rule(
    'Never run a query in a loop: load or write all rows with one statement (§7.5).',
    queriesInLoops,
  ),
  ...Object.fromEntries(
    patterns.map(({ name, selector, message, accept, messageFor }) => [
      name,
      selector
        ? refuse(selector, message, accept, messageFor)
        : rule(message, () => ({})),
    ]),
  ),
}

const plugin = { meta: { name: 'arcnovus-standards' }, rules }

const SOURCE = 'src/**/*.{ts,tsx}'
// Written by the shadcn generator.
const GENERATED_UI = 'src/components/ui/**'
const git = gitIgnored(APP)
// What a build writes beside the source, or in a folder of any other name.
const IGNORED_BY_GIT = (file) => git.ignores(appPath(file))
const NOT_OURS = [
  // What a test run or a build leaves behind. Under src/ such a name is the app's own.
  ...[
    'dist',
    'dist-*',
    'build',
    'coverage',
    'coverage-*',
    'playwright-report',
    'test-results',
    'blob-report',
    'storybook-static',
    '.output',
    '.features-gen',
  ].map((folder) => `**/${folder}/**`),
  '!src/**',
  IGNORED_BY_GIT,
  // standards/source-file refuses a file here, so no other rule reads it.
  'src/**/{build,dist,coverage,snap}/**',
  // Written by the router plugin.
  '**/*.gen.ts',
  // Vendored agent skills.
  '.claude/**',
  '.agents/**',
  '.cursor/**',
]
const TESTS = [
  '**/*.{test,spec}.{ts,tsx}',
  '**/__tests__/**',
  'src/test/**',
  'src/test-support/**',
]
// TESTS and the other homes of test code. Apart, because a wider TESTS would leave
// stale entries in the baselines of the rules that use it.
const TEST_CODE = [
  ...TESTS,
  'src/**/{test-support,testsupport,devsupport}/**',
  'src/routes/api/test/**',
]
const TEST_FOLDER = '{test,tests}/**/*.ts'
const TEST_FILES = ['**/*.{test,spec}.{ts,tsx}', '**/__tests__/**/*.{ts,tsx}']
const STEPS = ['{features,playwright,e2e}/**/*.ts', 'tests-*/**/*.ts']
// What the framework calls, and what hands a service its context.
const EDGE = [
  'src/**/*-{fns,middleware}.ts',
  'src/routes/**',
  'src/{start,server}.ts',
  'src/router.tsx',
]
const REPO = 'src/**/*-repo.ts'
// A script that only this parser reads: the app's own config parses .js, .ts and .tsx.
const OTHER_SCRIPTS = 'src/**/*.{jsx,mjs,cjs,mts,cts}'

const block = ({ files, ignores = [], names, generatedUi = false }) => ({
  name: `standards/${names[0]}`,
  files,
  ignores: [...NOT_OURS, ...(generatedUi ? [] : [GENERATED_UI]), ...ignores],
  plugins: { standards: plugin },
  rules: Object.fromEntries(
    names.map((name) => [
      `standards/${name}`,
      ['error', { allowed: allowed[`standards/${name}`] ?? {} }],
    ]),
  ),
})

export default [
  // This folder is checked where it is written, and by hash in the app.
  { name: 'standards/vendored', ignores: ['standards/**'] },
  // A disable comment that hides nothing is left from code that is gone.
  {
    name: 'standards/unused-disables',
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  // The framework's config skips these names everywhere.
  {
    name: 'standards/source-folders',
    ignores: ['build', 'dist', 'coverage', 'snap'].map(
      (folder) => `!src/**/${folder}/**`,
    ),
  },
  {
    name: 'standards/other-scripts',
    files: [OTHER_SCRIPTS],
    languageOptions: { parser },
  },
  block({ files: ['src/**/*.tsx'], names: ['form-submit'] }),
  block({
    files: [SOURCE],
    ignores: ['src/lib/datetime.ts', 'src/lib/datetime/**'],
    names: ['date-import'],
  }),
  block({
    files: [SOURCE],
    ignores: [
      'src/lib/datetime.ts',
      'src/lib/datetime/**',
      'src/lib/numbers.ts',
      ...TESTS,
    ],
    names: ['display-format'],
  }),
  block({
    files: STEPS,
    names: ['fixed-wait'],
  }),
  block({
    files: ['**/*.{ts,tsx,js,mjs}'],
    names: ['suppression-reason', 'no-todo'],
  }),
  block({
    files: [SOURCE],
    ignores: ['src/routes/**', 'src/server.ts', 'src/test/**', '**/*.d.ts'],
    names: ['named-export'],
  }),
  block({ files: [SOURCE], names: ['parent-chain'] }),
  block({
    files: [
      'src/**/*-{fns,middleware,queries}.ts',
      'src/routes/**/*.ts',
      'src/**/*.tsx',
    ],
    ignores: TESTS,
    names: ['edge-repo-import'],
  }),
  block({
    files: [REPO],
    names: [
      'repo-find-first',
      'repo-one-argument',
      'repo-result',
      'version-increment',
      'timestamp-lock',
    ],
  }),
  block({
    files: ['src/**/*-validators.ts'],
    names: ['validator-transform'],
  }),
  block({ files: [SOURCE], ignores: TESTS, names: ['pool-config'] }),
  block({
    files: [SOURCE],
    ignores: ['src/**/*-middleware.ts', ...TESTS],
    names: ['status-setter'],
  }),
  block({
    files: ['src/**/*.ts'],
    ignores: [
      ...clockModules,
      ...EDGE,
      'src/{components,hooks,config}/**',
      'src/**/use-*.ts',
      'src/db/*schema.ts',
      ...TEST_CODE,
    ],
    names: ['service-clock'],
  }),
  block({
    files: [SOURCE],
    ignores: [REPO, 'src/db/**', ...TEST_CODE],
    names: ['query-outside-repo'],
  }),
  block({
    files: [REPO],
    ignores: TEST_CODE,
    names: ['repo-read-throws', 'repo-permission'],
  }),
  block({
    files: [SOURCE],
    ignores: TEST_CODE,
    names: [
      'service-random',
      'error-message-branch',
      'error-cause',
      'color-literal',
      'ensure-query-data',
      'use-session',
      'server-only-marker',
      'tuple-return',
      'async-refine',
    ],
  }),
  block({
    files: [SOURCE],
    ignores: ['src/config/**', ...configModules, ...TEST_CODE],
    names: ['env-in-function'],
  }),
  block({ files: [...TEST_CODE, TEST_FOLDER], names: ['db-mock'] }),
  block({
    files: [...TEST_CODE, TEST_FOLDER, ...STEPS],
    names: ['test-random'],
  }),
  block({
    files: [SOURCE],
    ignores: [...EDGE, 'src/context/**', ...clockModules, ...TEST_CODE],
    names: ['test-support-import'],
  }),
  block({
    files: ['src/**/index.{ts,tsx}'],
    ignores: ['src/routes/**', 'src/db/**', ...TEST_CODE],
    names: ['slice-barrel'],
  }),
  block({
    files: [SOURCE],
    ignores: ['src/routes/**', 'src/db/**', ...TEST_CODE],
    names: ['slice-import'],
  }),
  block({
    files: [SOURCE],
    ignores: TEST_CODE,
    generatedUi: true,
    names: ['foundation-import'],
  }),
  block({
    // Named, because another folder can be a project with its own types, which the app's
    // ESLint has not.
    files: ['{src,server,scripts,features,playwright,e2e,test*}/**/*.{ts,tsx}'],
    ignores: ['**/*.d.ts'],
    generatedUi: true,
    names: ['floating-promise', 'misused-promise'],
  }),
  block({
    // What the server runs: a component shows its own failure.
    files: ['src/**/*.ts'],
    ignores: [
      ...TEST_CODE,
      '**/*.d.ts',
      'src/{components,hooks}/**',
      'src/routes/!(api)/**',
      'src/routes/*.ts',
    ],
    names: ['void-promise'],
  }),
  block({
    files: [SOURCE],
    ignores: [...TEST_CODE, '**/*.d.ts'],
    names: ['switch-exhaustive', 'unused-caught-error', 'naming'],
  }),
  block({
    files: [SOURCE],
    ignores: [REPO, 'src/db/**', ...TEST_CODE],
    names: ['query-other-handle'],
  }),
  block({
    files: [REPO],
    ignores: TEST_CODE,
    names: ['list-limit', 'repo-delete-throws', 'repo-error-code'],
  }),
  block({
    files: [SOURCE],
    ignores: TEST_CODE,
    names: ['list-offset', 'positional-parameters', 'sql-raw'],
  }),
  block({
    files: [SOURCE],
    ignores: ['src/**/*-fns.ts', ...TEST_CODE],
    names: ['server-fn-file'],
  }),
  block({
    files: [SOURCE],
    ignores: ['src/db/**', ...TEST_CODE],
    names: ['pool-outside-db'],
  }),
  {
    ...block({
      files: [
        'src/**/*.{js,jsx,mjs,cjs,mts,cts}',
        'src/**/*.gen.{ts,tsx}',
        'src/**/{build,dist,coverage,snap}/**/*.{ts,tsx}',
      ],
      names: ['source-file'],
    }),
    ignores: [
      IGNORED_BY_GIT,
      '**/routeTree.gen.ts',
      '**/*.d.{ts,mts,cts}',
      ...TEST_CODE,
    ],
  },
  block({
    files: [`${GENERATED_UI}/*.{ts,tsx}`],
    generatedUi: true,
    names: ['ui-app-code'],
  }),
  block({ files: ['features/**/*.ts'], names: ['step-database-import'] }),
  block({
    files: [...STEPS, ...TEST_FILES],
    names: ['test-sleep'],
  }),
  block({ files: TEST_FILES, names: ['test-elapsed-time'] }),
  block({
    files: [SOURCE],
    ignores: [REPO, ...TEST_CODE],
    names: ['owner-from-request'],
  }),
  block({ files: [REPO], ignores: TEST_CODE, names: ['optional-scope'] }),
  block({ files: [SOURCE], ignores: TEST_CODE, names: ['session-setting'] }),
  block({
    files: [REPO],
    ignores: TEST_CODE,
    names: ['timestamp-lock-type', 'writes-apart'],
  }),
  block({ files: [SOURCE], ignores: TEST_CODE, names: ['unique-key'] }),
  block({ files: [SOURCE], ignores: TEST_CODE, names: ['query-in-loop'] }),
  block({ files: ['scripts/**/*.ts'], names: ['script-sql-raw'] }),
  ...patterns.map(({ name, files, ignores }) =>
    block({ files, ignores, names: [name] }),
  ),
]
