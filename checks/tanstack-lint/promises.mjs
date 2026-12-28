// The rules of typescript-eslint that rules of index.mjs wrap, with their settings.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The app's own typescript-eslint runs them, so they follow the TypeScript
// version the app has. index.mjs counts them against the baseline.

import { bare, functionsAround, variableOf } from './nodes.mjs'

/** The app's typescript-eslint: its parser and its rules, from the package that has it. */
async function loadTypeScriptLint() {
  for (const name of ['@tanstack/eslint-config', 'typescript-eslint']) {
    let module
    try {
      module = await import(name)
    } catch (err) {
      if (err.code === 'ERR_MODULE_NOT_FOUND' && err.message.includes(name))
        continue
      throw err
    }
    const blocks = module.tanstackConfig ?? [
      {
        plugins: { '@typescript-eslint': module.plugin },
        languageOptions: { parser: module.parser },
      },
    ]
    const block = blocks.find((b) => b.plugins?.['@typescript-eslint'])
    if (block)
      return {
        parser: block.languageOptions.parser,
        rules: block.plugins['@typescript-eslint'].rules,
      }
  }
  throw new Error(
    'standards/tanstack-lint finds no typescript-eslint: run `pnpm install`, or `pnpm add -D @tanstack/eslint-config` when package.json does not name it (§2).',
  )
}
const { parser, rules } = await loadTypeScriptLint()
export { parser }

// A page change and a refetch of what is stale: the router and the query cache handle
// their failures themselves.
const SAFE_CALLS = [
  {
    from: 'package',
    package: '@tanstack/router-core',
    name: ['UseNavigateResult', 'NavigateFn', 'InvalidateFn'],
  },
  {
    from: 'package',
    package: '@tanstack/query-core',
    name: ['invalidateQueries'],
  },
]

const SAFE_NAMES = new Set(SAFE_CALLS.flatMap(({ name }) => name))

/** True for `() => navigate(…)`: no-misused-promises has no list of safe calls. */
function returnsSafeCall(node, { sourceCode }) {
  // In JSX the finding is on the braces around the handler.
  const handler =
    node?.type === 'JSXExpressionContainer' ? node.expression : node
  const call = handler?.type === 'ArrowFunctionExpression' && handler.body
  if (call?.type !== 'CallExpression') return false
  const type = sourceCode.parserServices.getTypeAtLocation(call.callee)
  return SAFE_NAMES.has((type.aliasSymbol ?? type.symbol)?.name)
}

/** The visitor of a typescript-eslint rule, whose findings go to `report`. */
function visitorOf({ name, options, context, report, typed = true }) {
  if (typed && !context.sourceCode.parserServices?.program)
    throw new Error(
      `${context.id} needs type information, and ${context.filename} was parsed without it: set \`parserOptions: { projectService: true }\` for .ts and .tsx files in eslint.config.js, as @tanstack/eslint-config does with \`project: true\`.`,
    )
  return rules[name].create(
    Object.create(context, {
      options: { value: options },
      report: { value: report },
    }),
  )
}

/** A promise rule, without the calls that handle their own failure. */
const promiseRule = ({ name, options, messages = {}, context, report }) =>
  visitorOf({
    name,
    options,
    context,
    report: ({ node, loc, messageId }) => {
      if (!returnsSafeCall(node, context))
        report(loc ?? node, messages[messageId])
    },
  })

export const floatingPromises = ({ context, report }) =>
  promiseRule({
    name: 'no-floating-promises',
    options: [{ allowForKnownSafeCalls: SAFE_CALLS }],
    context,
    report,
  })

export const misusedPromises = ({ context, report }) =>
  promiseRule({
    name: 'no-misused-promises',
    options: [],
    messages: {
      conditional: 'A promise is always true here: `await` it first (§2).',
      predicate:
        'A promise is always true here, so the predicate keeps everything: `await` the answers first (§2).',
      spread: 'A promise has nothing to spread: `await` it first (§2).',
    },
    context,
    report,
  })

/** A hook or query module, or one that takes a hook: the browser runs it. */
const isClientModule = ({ filename, sourceCode }) =>
  /(^|[\\/])use-[^\\/]+\.ts$|-queries\.ts$/.test(filename) ||
  sourceCode.ast.body.some(
    (node) =>
      node.type === 'ImportDeclaration' &&
      node.importKind !== 'type' &&
      /^(react|@tanstack\/react-[\w-]+)$/.test(node.source.value) &&
      node.specifiers.some((s) => /^use[A-Z]/.test(s.imported?.name)),
  )

/** True when a function, such as the one that `finally` gets, returns a promise. */
const returnsPromise = (node, { sourceCode }) =>
  sourceCode.parserServices
    .getTypeAtLocation(node)
    .getCallSignatures()
    .some((signature) => signature.getReturnType().getProperty('then'))

/**
 * True for a promise that cannot fail: `.catch(…)` or `.then(yes, no)` ends its chain, with
 * at most a `.finally(…)` after it, also through a `const` of the same function.
 */
function isHandledBefore(node, context) {
  const call = bare(node)
  if (call?.type === 'Identifier') {
    const [definition] = variableOf(call, context)?.defs ?? []
    return (
      definition?.type === 'Variable' &&
      definition.parent.kind === 'const' &&
      functionsAround(definition.node)[0] === functionsAround(call)[0] &&
      isHandledBefore(definition.node.init, context)
    )
  }
  if (call?.type !== 'CallExpression') return false
  const { arguments: given, callee } = call
  const method = callee.property?.name
  if (method === 'catch') return given.length > 0
  if (method === 'then') return given.length > 1
  return (
    method === 'finally' &&
    !given.some((argument) => returnsPromise(argument, context)) &&
    isHandledBefore(callee.object, context)
  )
}

/** `void` before work that can fail. A promise without `void` is `floating-promise`'s. */
export const voidPromises = ({ context, report }) =>
  isClientModule(context)
    ? {}
    : visitorOf({
        name: 'no-floating-promises',
        options: [{ ignoreVoid: false, allowForKnownSafeCalls: SAFE_CALLS }],
        context,
        report: ({ node }) => {
          if (
            node.expression?.operator === 'void' &&
            !isHandledBefore(node.expression.argument, context)
          )
            report(node)
        },
      })

/**
 * True when a `default` takes what a `string` or a `number` holds. Such a type has no list
 * of cases, also with `null` beside it, so no `never` check fits.
 */
function isOpen(node, { sourceCode }) {
  const { program, getTypeAtLocation } = sourceCode.parserServices
  const type = getTypeAtLocation(node)
  const checker = program.getTypeChecker()
  return (
    node.parent.cases.some(({ test }) => test === null) &&
    (type.types ?? [type]).some((part) =>
      /^(string|number|bigint)$/.test(checker.typeToString(part)),
    )
  )
}

export const switchExhaustiveness = ({ context, report }) =>
  visitorOf({
    name: 'switch-exhaustiveness-check',
    options: [{ considerDefaultExhaustiveForUnions: false }],
    context,
    report: ({ node }) => {
      if (!isOpen(node, context)) report(node)
    },
  })

export const unusedCaughtErrors = ({ context, report }) =>
  visitorOf({
    name: 'no-unused-vars',
    // Every other unused name is left to the app's own config and to the compiler.
    options: [{ args: 'none', varsIgnorePattern: '.*', caughtErrors: 'all' }],
    typed: false,
    context,
    report: ({ node, loc }) => report(loc ?? node),
  })

const NAMES = [
  { selector: 'typeLike', format: ['PascalCase'] },
  { selector: 'function', format: ['camelCase', 'PascalCase'] },
  {
    selector: 'variable',
    format: ['camelCase', 'PascalCase', 'UPPER_CASE'],
    leadingUnderscore: 'allow',
    trailingUnderscore: 'allow',
  },
  {
    selector: 'parameter',
    format: ['camelCase', 'PascalCase'],
    leadingUnderscore: 'allow',
  },
  // A property that is taken apart has the name that its owner gave it.
  {
    selector: ['variable', 'parameter'],
    modifiers: ['destructured'],
    format: null,
  },
  // Node's names, which an ES module makes itself.
  {
    selector: 'variable',
    filter: { regex: '^__(dirname|filename)$', match: true },
    format: null,
  },
]

export const namingConvention = ({ context, report }) =>
  visitorOf({
    name: 'naming-convention',
    options: NAMES,
    typed: false,
    context,
    report: ({ node, data }) =>
      report(
        node,
        `\`${data.name}\` breaks the naming of TypeScript: camelCase for values and functions, PascalCase for types and components, UPPER_CASE for constants (§3).`,
      ),
  })
