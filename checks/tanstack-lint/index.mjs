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
}

const plugin = { meta: { name: 'arcnovus-standards' }, rules }

const SOURCE = 'src/**/*.{ts,tsx}'
const NOT_OURS = [
  // Generated by shadcn and the router plugin.
  'src/components/ui/**',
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

const block = ({ files, ignores = [], names }) => ({
  name: `standards/${names[0]}`,
  files,
  ignores: [...NOT_OURS, ...ignores],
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
    files: ['{features,playwright,e2e}/**/*.ts', 'tests-*/**/*.ts'],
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
    files: ['src/**/*-repo.ts'],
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
]
