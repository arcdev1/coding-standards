// What an app's Vite config tells the router's generator, read from its text and not run:
// a config can load .env files, or throw without them.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.

import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const CONFIGS = ['ts', 'mts', 'js', 'mjs'].map((e) => `vite.config.${e}`)
const START = 'tanstackStart'
const ROUTER = /^(tanstackRouter|TanStackRouterVite)$/
// They say how the build splits code, or add lines behind the tree.
const NO_MATTER = [
  ...['plugins', 'routeTreeFileFooter', 'codeSplittingOptions'],
  ...['autoCodeSplitting', 'enableRouteGeneration', 'verboseFileRoutes'],
  ...['disableLogging', 'tmpDir', 'routeTreeFileHeader', 'entry', 'basepath'],
]

/**
 * { options, isStart }: the generator's options in the Vite config, with the folders of
 * Start in place. `unread` names an option whose value is not written out.
 */
export function routerOptions({ ts, app }) {
  const file = CONFIGS.find((name) => existsSync(join(app, name)))
  if (!file) return { options: {} }
  const source = ts.createSourceFile(
    file,
    readFileSync(join(app, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const plugin = findPlugin({ ts, source })
  if (!plugin) return { options: {} }
  const isStart = plugin.expression.text === START
  const unread = []
  const read = plugin.arguments[0]
    ? valueOf({ ts, node: plugin.arguments[0], at: '', unread })
    : {}
  if (!isStart) return { options: read ?? {}, unread: unread[0] }
  const { srcDirectory = 'src', router = {} } = read ?? {}
  const inSource = (path) => posix.join(srcDirectory, path)
  return {
    isStart,
    unread: unread.find((at) => /^($|srcDirectory|router)/.test(at)),
    options: {
      ...router,
      routesDirectory: inSource(router.routesDirectory ?? 'routes'),
      generatedRouteTree: inSource(
        router.generatedRouteTree ?? 'routeTree.gen.ts',
      ),
    },
  }
}

/** The call of Start's plugin, or else of the router's own. */
function findPlugin({ ts, source }) {
  const calls = []
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
      calls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return (
    calls.find(({ expression }) => expression.text === START) ??
    calls.find(({ expression }) => ROUTER.test(expression.text))
  )
}

/** The value of a literal. Any other value is undefined, and its key goes in `unread`. */
function valueOf({ ts, node, at, unread }) {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (ts.isRegularExpressionLiteral(node)) {
    const [, regex, flags] = node.text.match(/^\/(.*)\/(\w*)$/s)
    return new RegExp(regex, flags)
  }
  if (ts.isArrayLiteralExpression(node))
    return node.elements.map((element) =>
      valueOf({ ts, node: element, at, unread }),
    )
  if (ts.isObjectLiteralExpression(node)) {
    const entries = node.properties.flatMap((property) => {
      const name = property.name?.text
      if (NO_MATTER.includes(name)) return []
      const key = [at, name ?? '…'].filter(Boolean).join('.')
      if (!ts.isPropertyAssignment(property) || name === undefined) {
        unread.push(key)
        return []
      }
      const { initializer } = property
      return [[name, valueOf({ ts, node: initializer, at: key, unread })]]
    })
    return Object.fromEntries(entries)
  }
  unread.push(at)
  return undefined
}
