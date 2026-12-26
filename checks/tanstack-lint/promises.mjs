// The two promise rules of typescript-eslint, for the rules of index.mjs.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The app's own typescript-eslint finds the promises, so the rules follow
// the TypeScript version the app has. index.mjs counts them against the baseline.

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
function visitorOf({ name, options, messages = {}, context, report }) {
  if (!context.sourceCode.parserServices?.program)
    throw new Error(
      `${context.id} needs type information, and ${context.filename} was parsed without it: set \`parserOptions: { projectService: true }\` for .ts and .tsx files in eslint.config.js, as @tanstack/eslint-config does with \`project: true\`.`,
    )
  return rules[name].create(
    Object.create(context, {
      options: { value: options },
      report: {
        value: ({ node, loc, messageId }) => {
          if (!returnsSafeCall(node, context))
            report(loc ?? node, messages[messageId])
        },
      },
    }),
  )
}

export const floatingPromises = ({ context, report }) =>
  visitorOf({
    name: 'no-floating-promises',
    options: [{ allowForKnownSafeCalls: SAFE_CALLS }],
    context,
    report,
  })

export const misusedPromises = ({ context, report }) =>
  visitorOf({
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
