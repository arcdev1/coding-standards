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

/**
 * A rule from the function that finds its violations. `find({ context, report })`
 * returns an ESLint visitor. A file reports nothing while it has exactly the number
 * of violations its baseline entry allows, everything when it has more, and the
 * stale entry when it has fewer, so an entry can only shrink.
 */
function rule(message, find) {
  return {
    meta: { type: 'problem', schema: [{ type: 'object' }] },
    create(context) {
      const at = appPath(context.filename)
      const max = context.options[0]?.allowed?.[at] ?? 0
      const found = []
      const report = (place, detail) =>
        found.push({
          ...(place.type ? { node: place } : { loc: place }),
          message: detail ?? message,
        })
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

/** A rule that refuses every node a selector matches, and `accept` turns down. */
const refuse = (selector, message, accept = () => false) =>
  rule(message, ({ context, report }) => ({
    [selector](node) {
      if (!accept(node, context)) report(node)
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

/** The expression inside `x!`, `x as T`, `x satisfies T` and `a?.b`. */
function bare(node) {
  while (
    node &&
    /^(TS(NonNull|As|Satisfies)Expression|ChainExpression)$/.test(node.type)
  )
    node = node.expression
  return node
}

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

/** The text of a string, or of a template with nothing to fill in. */
function textOf(node) {
  if (node?.type === 'TemplateLiteral' && node.quasis.length === 1)
    return node.quasis[0].value.cooked
  return typeof node?.value === 'string' ? node.value : undefined
}

const isFunction = (node) =>
  /^(FunctionDeclaration|(Arrow)?FunctionExpression)$/.test(node.type)

/** The functions around a node, nearest first. */
function functionsAround(node) {
  const found = []
  for (let parent = node.parent; parent; parent = parent.parent)
    if (isFunction(parent)) found.push(parent)
  return found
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

/** True for `db`, `tx`, `context.tx`, `conn(…)`, `tx ?? db` and `db.with(…)`. */
function isDatabase(expression) {
  const node = bare(expression)
  if (node?.type === 'Identifier') return /^(db|tx|trx)$/.test(node.name)
  if (node?.type === 'MemberExpression')
    return !node.computed && /^(db|tx|trx)$/.test(node.property.name)
  if (node?.type === 'LogicalExpression')
    return isDatabase(node.left) || isDatabase(node.right)
  if (node?.type !== 'CallExpression') return false
  const callee = bare(node.callee)
  return (
    callee.name === 'conn' ||
    (callee.property?.name === 'with' && isDatabase(callee.object))
  )
}

/** True for a query, from Drizzle's builder, `db.query` or the driver's `pool`. */
function isQuery(node) {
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
    ) && isDatabase(callee.object)
  )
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
  'Say why compliant code is not possible: `-- <reason>` after an eslint-disable, or text after @ts-expect-error.'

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
  for (
    let scope = context.sourceCode.getScope(node);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(root.name)
    if (variable) return variable.defs[0]?.type === 'Parameter'
  }
  return false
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
      // A module of a `db` folder, but not the schema, which holds no connection.
      const isDatabaseModule = (from) => {
        const path = from.startsWith('.')
          ? appPath(resolve(dirname(context.filename), from))
          : from.replace(/^[#@~]\//, 'src/')
        return (
          /^src\/(.*\/)?db(\/|\.ts$|$)/.test(path) &&
          !/(^|[/-])schema(\/|\.ts$|$)/.test(path)
        )
      }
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
          if (/^(pg|drizzle-orm)(\/|$)/.test(from) || isDatabaseModule(from))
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
}

const plugin = { meta: { name: 'arcnovus-standards' }, rules }

const SOURCE = 'src/**/*.{ts,tsx}'
// Written by the shadcn generator.
const GENERATED_UI = 'src/components/ui/**'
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
const STEPS = ['{features,playwright,e2e}/**/*.ts', 'tests-*/**/*.ts']
// What the framework calls, and what hands a service its context.
const EDGE = [
  'src/**/*-{fns,middleware}.ts',
  'src/routes/**',
  'src/{start,server}.ts',
  'src/router.tsx',
]
const REPO = 'src/**/*-repo.ts'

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
]
