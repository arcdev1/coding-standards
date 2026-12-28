// Every server function and route handler of the app: where it is, which guard it names,
// and what it takes.
//
// The app's own TypeScript parses the source. A constant or a function is followed to where
// the app declares it, and no type is resolved: what cannot be followed says so in `why`.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/edges.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ROUTE_TREE, sourceFiles } from './files.mjs'

const ROUTES = [
  'createFileRoute',
  'createRoute',
  'createRootRoute',
  'createRootRouteWithContext',
]
/** Server routes of older TanStack Start versions, whose shape is not read here. */
const OLD_ROUTES = [
  'createAPIFileRoute',
  'createServerFileRoute',
  'createServerRootRoute',
  'createServerRoute',
]
const METHODS = 'ANY GET POST PUT PATCH DELETE OPTIONS HEAD'.split(' ')

/** The files of the app, and a parser that reads each of them once. */
export function readApp({ app, dirs }) {
  const ts = appTypeScript(app)
  const found = sourceFiles({ ts, app, dirs })
  const byPath = new Map(found.files.map((file) => [file.path, file]))
  const parsed = new Map()
  const parse = (path) => {
    if (!parsed.has(path))
      parsed.set(path, parseFile({ ts, file: byPath.get(path) }))
    return parsed.get(path)
  }
  return { ts, ...found, parse }
}

function appTypeScript(app) {
  let ts
  try {
    ts = createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    throw new Error(
      `it reads the source with the app's own typescript, which does not load (${err.code ?? err.message}): run \`pnpm install\``,
    )
  }
  if (typeof ts.createSourceFile !== 'function')
    throw new Error(
      `typescript ${ts.version} has no JavaScript API to parse with: install a version that has`,
    )
  return ts
}

/**
 * Every edge, as { at, name, path, line, level, why }, and the reader that found them. A
 * server function also has `takes`, the schemas and functions that check its input. A
 * handler of a route has its `address`. Both have the `handler` itself.
 */
export function findEdges({ ts, files, names, parse, homes, fileOf }) {
  const kinds = guardKinds({ ts, files, names, parse, homes })
  const reader = makeReader({ ts, names, kinds, parse, files, fileOf, homes })

  // A builder is a server function without its handler, `const authed =
  // createServerFn().middleware([…])`, which others start from. One can start from
  // another, so look again until no new one turns up.
  const builders = new Map()
  let chains
  let known
  do {
    known = builders.size
    chains = files
      .filter(
        ({ text }) =>
          /createServerFn|\bhandler\b/.test(text) || builders.size > 0,
      )
      .flatMap(({ path }) =>
        reader.serverFns({ source: parse(path), builders }),
      )
    for (const chain of chains) if (chain.builder) builders.set(chain.at, chain)
  } while (builders.size > known)

  const routes = files
    .filter(({ text }) => /\bcreate\w*Route/.test(text))
    .flatMap(({ path }) => reader.routes(parse(path)))
  return {
    edges: [...chains.filter(({ builder }) => !builder), ...routes],
    tree: reader.tree,
    reader,
  }
}

function parseFile({ ts, file: { path, text } }) {
  const { DefaultKeyword } = ts.SyntaxKind
  const node = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const [error] = node.parseDiagnostics ?? []
  if (error) {
    const { line } = node.getLineAndCharacterOfPosition(error.start)
    throw new Error(
      `${path}:${line + 1} does not parse: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`,
    )
  }
  // Local name → where it comes from: an import, or the file's own top level.
  const imports = new Map()
  const own = new Map()
  // Exported name → its local name, or its name in another module.
  const exports = new Map()
  const stars = []
  for (const statement of node.statements) {
    if (ts.isImportDeclaration(statement)) {
      const { name, namedBindings } = statement.importClause ?? {}
      const from = statement.moduleSpecifier.text
      if (name) imports.set(name.text, { name: 'default', from })
      if (namedBindings && ts.isNamespaceImport(namedBindings))
        imports.set(namedBindings.name.text, { name: '*', from })
      else
        for (const el of namedBindings?.elements ?? [])
          imports.set(el.name.text, {
            name: (el.propertyName ?? el.name).text,
            from,
          })
    } else if (ts.isVariableStatement(statement)) {
      const isConst = Boolean(
        statement.declarationList.flags & ts.NodeFlags.Const,
      )
      for (const d of statement.declarationList.declarations)
        if (ts.isIdentifier(d.name))
          own.set(d.name.text, isConst ? (d.initializer ?? null) : null)
    } else if (ts.isFunctionDeclaration(statement)) {
      const name = statement.name?.text ?? 'default'
      own.set(name, statement)
      if (statement.modifiers?.some((m) => m.kind === DefaultKeyword))
        exports.set('default', { name })
    } else if (ts.isExportAssignment(statement))
      own.set('default', statement.expression)
    else if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier?.text
      if (!statement.exportClause) stars.push(from)
      else if (ts.isNamedExports(statement.exportClause))
        for (const el of statement.exportClause.elements)
          exports.set(el.name.text, {
            name: (el.propertyName ?? el.name).text,
            from,
          })
    }
  }
  return { path, node, imports, own, exports, stars }
}

const allNames = ({ guards, signedIn, testGuards }) => [
  ...guards,
  ...signedIn,
  ...testGuards,
]

/**
 * The file that declares each guard. None for a guard of a package and for a constant
 * of the build, which the app does not declare. Throws when the settings leave it open.
 */
export function guardHomes({ files, names, parse }) {
  return new Map(
    allNames(names).map(({ name, file }) => {
      const declared = files
        .filter(({ text }) => text.includes(name))
        .map(({ path }) => path)
        .filter((path) => parse(path).own.has(name))
      if (file && !declared.includes(file))
        throw new Error(
          `its settings name ${file}#${name}, and ${declared.length > 0 ? `${declared.join(' and ')} declares it` : 'no file it reads declares that'}`,
        )
      if (!file && declared.length > 1)
        throw new Error(
          `${name} is declared in ${declared.join(' and ')}. Say in .standards.json which one is the guard, as ${declared.map((path) => `"${path}#${name}"`).join(' or ')}, or give the other another name`,
        )
      return [name, file ?? declared[0]]
    }),
  )
}

/**
 * Whether each guard is a middleware ("value") or a function that makes one
 * ("factory"), from its declaration. Unknown when the app does not declare it once.
 */
function guardKinds({ ts, files, names, parse, homes }) {
  const kinds = new Map()
  for (const { name } of allNames(names)) {
    const found = files
      .filter(({ path, text }) =>
        homes ? path === homes.get(name) : text.includes(name),
      )
      .flatMap(({ path }) => {
        const declared = parse(path).own.get(name)
        if (!declared) return []
        if (ts.isFunctionLike(declared))
          return [{ kind: 'factory', takes: declared.parameters.length }]
        return ts.isCallExpression(declared) ? [{ kind: 'value' }] : [{}]
      })
    if (found.length === 1) kinds.set(name, found[0])
  }
  return kinds
}

/**
 * Reads the edges of a file. With `homes`, the file that declares each guard, a guard
 * counts only when its name leads there. Without, any guard of that name counts.
 */
function makeReader({ ts, names, kinds, parse, files, fileOf, homes }) {
  const levels = [
    ...names.testGuards.map(({ name }) => [name, 'testGuards']),
    ...names.guards.map(({ name }) => [name, 'guard']),
    ...names.signedIn.map(({ name }) => [name, 'signedIn']),
  ]
  const levelOf = new Map(levels)

  const unwrap = (node) => {
    while (
      node &&
      (ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isNonNullExpression(node))
    )
      node = node.expression
    return node
  }

  /** The name a guard or a builder was declared under, whatever this file calls it. */
  const originalName = (node, { imports, own }) => {
    if (ts.isIdentifier(node)) {
      if (own.has(node.text)) return node.text
      const name = imports.get(node.text)?.name
      return name === 'default' || name === undefined ? node.text : name
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      imports.get(node.expression.text)?.name === '*'
    )
      return node.name.text
  }

  /** Where a module declares what it exports as `name`, through any re-export. */
  const exported = (path, name, seen = new Set()) => {
    if (!path || seen.has(`${path}#${name}`)) return
    seen.add(`${path}#${name}`)
    const source = parse(path)
    const listed = source.exports.get(name)
    if (listed?.from)
      return exported(fileOf(listed.from, path), listed.name, seen)
    const local = listed?.name ?? name
    if (source.own.has(local)) return { source, name: local }
    const imported = listed && source.imports.get(local)
    if (imported)
      return exported(fileOf(imported.from, path), imported.name, seen)
    for (const from of source.stars) {
      const found = exported(fileOf(from, path), name, seen)
      if (found) return found
    }
  }

  /**
   * Where the app declares what a name stands for, or undefined. `path` receives each
   * place on the way there.
   */
  const trace = (node, source, path = []) => {
    const seen = new Set()
    for (;;) {
      let found
      if (ts.isIdentifier(node)) {
        const imported = source.imports.get(node.text)
        if (source.own.has(node.text)) found = { source, name: node.text }
        else if (imported)
          found = exported(fileOf(imported.from, source.path), imported.name)
      } else if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression)
      ) {
        const imported = source.imports.get(node.expression.text)
        if (imported?.name === '*')
          found = exported(fileOf(imported.from, source.path), node.name.text)
      }
      if (!found) return
      const key = `${found.source.path}#${found.name}`
      path.push(key)
      const declared = unwrap(found.source.own.get(found.name))
      // `const start = authed` is another name for the same thing.
      if (!declared || !ts.isIdentifier(declared) || seen.has(key))
        return { ...found, key, declared }
      seen.add(key)
      if (!trace(declared, found.source)) return { ...found, key, declared }
      node = declared
      source = found.source
    }
  }

  /** What `node` stands for, and the file that says so. The node itself if unknown. */
  const resolve = (node, source) => {
    node = unwrap(node)
    const found = trace(node, source)
    return found?.declared
      ? { node: found.declared, source: found.source }
      : { node, source }
  }

  /** Whether a file gives `name` a meaning below its top level, or by destructuring. */
  const redeclares = ({ node: file, own }, name) => {
    const visit = (node) => {
      const isDeclared =
        (ts.isVariableDeclaration(node) ||
          ts.isBindingElement(node) ||
          ts.isParameter(node) ||
          ts.isFunctionDeclaration(node) ||
          ts.isClassDeclaration(node)) &&
        node.name &&
        ts.isIdentifier(node.name) &&
        node.name.text === name
      const isOwn =
        own.has(name) &&
        (node.parent === file || node.parent?.parent?.parent === file)
      return (isDeclared && !isOwn) || ts.forEachChild(node, visit) || false
    }
    return file.text.includes(name) && visit(file)
  }

  /** Why a name is not the guard it says it is, or undefined. */
  const isAnother = (node, source, name) => {
    if (!homes) return
    const home = homes.get(name)
    const path = []
    trace(node, source, path)
    const isIt = home ? path.includes(`${home}#${name}`) : path.length === 0
    const written = ts.isIdentifier(node) ? node : node.expression
    if (isIt && !redeclares(source, written.text)) return
    return `${name} here is not the one that ${home ? `${home} declares` : 'the settings mean, which the app does not declare'}`
  }

  /** The strongest guard among `found`, with the near misses as the reason. */
  const best = (found) => {
    const level = ['testGuards', 'guard', 'signedIn'].find((l) =>
      found.some((f) => f.level === l),
    )
    const why = [...new Set(found.map((f) => f.why).filter(Boolean))]
    const guards = [...new Set(found.flatMap((f) => f.guards ?? []))]
    return { level, guards, why: why.join('; ') || undefined }
  }

  /** A permission request that asks for nothing: `{}` or `{ order: [] }`. */
  const asksNothing = (call) => {
    const arg = unwrap(call.arguments[0])
    if (!arg) return true
    return (
      ts.isObjectLiteralExpression(arg) &&
      arg.properties.every(
        (p) =>
          ts.isPropertyAssignment(p) &&
          ts.isArrayLiteralExpression(unwrap(p.initializer)) &&
          unwrap(p.initializer).elements.length === 0,
      )
    )
  }

  /** One entry of a middleware list, or the call that wraps a handler. */
  const readGuard = (node, source) => {
    node = unwrap(node)
    const called = ts.isCallExpression(node)
    const name = originalName(called ? node.expression : node, source)
    const level = levelOf.get(name)
    if (!level) {
      const target = resolve(node, source)
      return target.node !== node && !ts.isIdentifier(target.node)
        ? readGuard(target.node, target.source)
        : {}
    }
    const other = isAnother(called ? node.expression : node, source, name)
    if (other) return { why: other }
    const { kind, takes } = kinds.get(name) ?? {}
    if (kind === 'factory' && !called)
      return { why: `${name} is named but never called` }
    if (kind === 'value' && called)
      return { why: `${name} is a middleware, and is called here` }
    if (level === 'guard' && called && takes > 0 && asksNothing(node))
      return { why: `${name} is called with no permission` }
    return { level, guards: [name] }
  }

  const readMiddleware = (written, from) => {
    if (!written) return []
    const { node: list, source } = resolve(written, from)
    if (!ts.isArrayLiteralExpression(list))
      return [{ why: 'its middleware list is not written out' }]
    return list.elements.flatMap((el) =>
      ts.isSpreadElement(el)
        ? readMiddleware(el.expression, source)
        : [readGuard(el, source)],
    )
  }

  const place = (node, source) => ({
    path: source.path,
    line:
      source.node.getLineAndCharacterOfPosition(node.getStart(source.node))
        .line + 1,
  })

  const edge = ({ node, source, name, ...rest }) => ({
    at: `${source.path}#${name}`,
    name,
    key: `${source.path}:${node.getStart(source.node)}#${name}`,
    ...place(node, source),
    ...rest,
  })

  /** From the innermost call of a chain to its end: `a().b().c()`. */
  const chainFrom = (root) => {
    const calls = []
    let node = root
    for (;;) {
      const access = node.parent
      if (
        !ts.isPropertyAccessExpression(access) ||
        access.expression !== node ||
        !ts.isCallExpression(access.parent) ||
        access.parent.expression !== access
      )
        return { calls, end: node }
      node = access.parent
      calls.push({
        method: access.name.text,
        args: node.arguments,
        call: node,
      })
    }
  }

  /** What checks the input of a chain: its own validators, and those of its middleware. */
  const validatorsOf = (calls, source) =>
    calls.flatMap(({ method, args }) => {
      if (/^(input)?validator$/i.test(method) && args[0])
        return [{ node: args[0], source }]
      return method === 'middleware'
        ? middlewareValidators(args[0], source)
        : []
    })
  const middlewareValidators = (written, from) => {
    if (!written) return []
    const { node: list, source } = resolve(written, from)
    if (!ts.isArrayLiteralExpression(list)) return []
    return list.elements.flatMap((el) => {
      if (ts.isSpreadElement(el))
        return middlewareValidators(el.expression, source)
      const made = resolve(el, source)
      let start = made.node
      while (
        ts.isCallExpression(start) &&
        ts.isPropertyAccessExpression(start.expression)
      )
        start = start.expression.expression
      return validatorsOf(chainFrom(start).calls, made.source)
    })
  }

  const nameOf = (node, source) => {
    let up = node.parent
    while (
      ts.isParenthesizedExpression(up) ||
      ts.isAsExpression(up) ||
      ts.isSatisfiesExpression(up)
    )
      up = up.parent
    if (ts.isVariableDeclaration(up) && ts.isIdentifier(up.name))
      return {
        name: up.name.text,
        topLevel: source.own.has(up.name.text),
      }
    if (ts.isPropertyAssignment(up)) return { name: up.name.getText() }
    if (ts.isExportAssignment(up)) return { name: 'default', topLevel: true }
    return {}
  }

  /** Every server function of a file, and every builder of one. */
  const serverFns = ({ source, builders }) => {
    const found = []
    const builderOf = (node) => builders.get(trace(node, source)?.key)
    const read = new Set()
    const visit = (node) => {
      ts.forEachChild(node, visit)
      const isName =
        ts.isIdentifier(node) ||
        (ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          source.imports.get(node.expression.text)?.name === '*')
      if (!isName || !isReference(node)) return
      const isStart =
        originalName(node, source) === 'createServerFn' &&
        !source.own.has('createServerFn')
      const from = isStart ? undefined : builderOf(node)
      if (!isStart && !from) return
      const called =
        ts.isCallExpression(node.parent) && node.parent.expression === node
      // `authed()` and `authed` both start from the builder.
      const { calls, end } = chainFrom(called ? node.parent : node)
      const { name = '(unnamed)', topLevel } = nameOf(end, source)
      const handler = calls.find(({ method }) => method === 'handler')
      const finished = Boolean(handler)
      if (handler) read.add(handler.call)
      const builder = !finished && (calls.length > 0 || called) && topLevel
      if (!finished && !builder) {
        // An import of a builder that is only passed on declares no edge.
        if (isStart)
          found.push(
            edge({
              node,
              source,
              name: 'createServerFn',
              serverFn: true,
              why: 'createServerFn is used in a way this check cannot follow',
            }),
          )
        return
      }
      const guards = calls
        .filter(({ method }) => method === 'middleware')
        .flatMap(({ args }) => readMiddleware(args[0], source))
      found.push(
        edge({
          node: end,
          source,
          name,
          builder,
          serverFn: true,
          takes: [...(from?.takes ?? []), ...validatorsOf(calls, source)],
          handler: handler && resolve(handler.args[0], source),
          ...best(
            from
              ? [...guards, { level: from.level, guards: from.guards }]
              : guards,
          ),
        }),
      )
    }
    visit(source.node)

    // A chain that ends in .handler(…) and starts from a name nobody could trace may
    // be a server function. Start publishes only one that a variable holds, so
    // `return auth.handler(request)` is something else.
    const visitUntraced = (node) => {
      ts.forEachChild(node, visitUntraced)
      if (
        !ts.isCallExpression(node) ||
        !ts.isPropertyAccessExpression(node.expression) ||
        node.expression.name.text !== 'handler' ||
        read.has(node)
      )
        return
      const { name, topLevel } = nameOf(chainFrom(node).end, source)
      const takesFunction = node.arguments.some((arg) =>
        ts.isFunctionLike(unwrap(arg)),
      )
      if (topLevel === undefined && !takesFunction) return
      found.push(
        edge({
          node,
          source,
          name: name ?? '(unnamed)',
          serverFn: true,
          why: 'it ends in .handler(…), and what it starts from cannot be traced to createServerFn',
        }),
      )
    }
    visitUntraced(source.node)
    return found
  }

  /** Not a declaration, a type, or a name of something else. */
  const isReference = (node) => {
    const { parent } = node
    if (ts.isPropertyAccessExpression(parent)) return parent.expression === node
    if (ts.isExportSpecifier(parent)) return Boolean(parent.propertyName)
    return !(
      ts.isImportSpecifier(parent) ||
      ts.isImportClause(parent) ||
      ts.isTypeQueryNode(parent) ||
      ts.isTypeReferenceNode(parent) ||
      ts.isQualifiedName(parent) ||
      ts.isBindingElement(parent) ||
      ((ts.isVariableDeclaration(parent) ||
        ts.isPropertyAssignment(parent) ||
        ts.isParameter(parent) ||
        ts.isFunctionLike(parent)) &&
        parent.name === node)
    )
  }

  // ---- routes ----

  const property = (object, name) =>
    object.properties.find((p) => p.name && keyOf(p) === name)
  const keyOf = (p) =>
    ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)
      ? p.name.text
      : undefined
  const valueOf = (p, source) => {
    if (ts.isPropertyAssignment(p)) return resolve(p.initializer, source)
    if (ts.isShorthandPropertyAssignment(p)) return resolve(p.name, source)
    return { node: p, source }
  }
  /** Whether every key of an object literal is written in place. */
  const isPlain = (object) =>
    object.properties.every((p) => p.name && keyOf(p) !== undefined)

  /** Whether an object, or what a function returns, could hold a `server` key. */
  const mayHoldServer = (written, from) => {
    const start = unwrap(written)
    const { node, source } = resolve(
      ts.isCallExpression(start) ? start.expression : start,
      from,
    )
    if (!ts.isFunctionLike(node) && !ts.isObjectLiteralExpression(node))
      return true
    let object = node
    if (ts.isFunctionLike(node)) object = returnedBy(node)
    if (!object || !ts.isObjectLiteralExpression(object)) return true
    return object.properties.some((p) =>
      ts.isSpreadAssignment(p)
        ? mayHoldServer(p.expression, source)
        : [undefined, 'server'].includes(keyOf(p)),
    )
  }

  /** What a function returns, when returning it is all the function does. */
  const returnedBy = ({ body }) => {
    if (!body || !ts.isBlock(body)) return unwrap(body)
    const [only, more] = body.statements
    return only && !more && ts.isReturnStatement(only)
      ? unwrap(only.expression)
      : undefined
  }

  /** `({ createHandlers }) => createHandlers({ … })` is its object. */
  const handlersObject = ({ node, source }) => {
    if (ts.isFunctionLike(node)) {
      const call = returnedBy(node)
      if (call && ts.isCallExpression(call) && call.arguments[0])
        return handlersObject(resolve(call.arguments[0], source))
    }
    return ts.isObjectLiteralExpression(node) ? { node, source } : undefined
  }

  /** A value that is always true, so that `!value` closes nothing. */
  const isAlwaysTrue = (name) => {
    const home = homes?.get(name)
    if (!home) return false
    let node = unwrap(parse(home).own.get(name))
    if (!node) return false
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      ts.isObjectLiteralExpression(node) ||
      ts.isArrayLiteralExpression(node)
    )
      return true
    while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node))
      node = node.expression
    return originalName(node, parse(home)) === 'createMiddleware'
  }

  /** The guard for tests that a handler starts with, as `best` takes it, if any. */
  const refusesOutsideTests = ({ node: fn, source }) => {
    if (!ts.isFunctionLike(fn) || !fn.body) return
    // `({ request }) => shiftNow(request)` starts where shiftNow does.
    const call = returnedBy(fn)
    if (call && ts.isCallExpression(call) && ts.isIdentifier(call.expression)) {
      const target = resolve(call.expression, source)
      return target.node === fn ? undefined : refusesOutsideTests(target)
    }
    const first = ts.isBlock(fn.body) ? fn.body.statements[0] : undefined
    if (!first || !ts.isIfStatement(first)) return
    const then = ts.isBlock(first.thenStatement)
      ? first.thenStatement.statements[0]
      : first.thenStatement
    if (!then || !(ts.isReturnStatement(then) || ts.isThrowStatement(then)))
      return
    const closes = (condition) => {
      const node = unwrap(condition)
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken
      )
        return [closes(node.left), closes(node.right)].reduce((a, b) =>
          a?.level ? a : (b ?? a),
        )
      if (
        !ts.isPrefixUnaryExpression(node) ||
        node.operator !== ts.SyntaxKind.ExclamationToken
      )
        return
      const flag = unwrap(node.operand)
      const called = ts.isCallExpression(flag)
      const written = called ? flag.expression : flag
      const name = originalName(written, source)
      // `!enabled` is never true when `enabled` is a function nobody called.
      if (
        levelOf.get(name) !== 'testGuards' ||
        (kinds.get(name)?.kind === 'factory' && !called)
      )
        return
      if (!called && isAlwaysTrue(name))
        return { why: `!${name} is never true, so it closes nothing` }
      const why = isAnother(written, source, name)
      return why ? { why } : { level: 'testGuards', guards: [name] }
    }
    return closes(first.expression)
  }

  /** The `server` block of a route's options, or why it cannot be read. */
  const serverBlock = (options, from) => {
    const { node: object, source } = resolve(options, from)
    if (!ts.isObjectLiteralExpression(object))
      return { at: options, why: 'its options cannot be followed' }
    const server = property(object, 'server')
    if (!server) {
      const hidden = object.properties.some((p) =>
        ts.isSpreadAssignment(p)
          ? mayHoldServer(p.expression, source)
          : keyOf(p) === undefined,
      )
      return hidden
        ? {
            at: object,
            why: 'its options may hold a server block out of sight',
          }
        : undefined
    }
    const block = valueOf(server, source)
    return ts.isObjectLiteralExpression(block.node)
      ? { block }
      : { at: server, why: 'its server block cannot be followed' }
  }

  const middlewareOf = ({ node, source }) => {
    const listed = property(node, 'middleware')
    if (!listed) return []
    const value = valueOf(listed, source)
    return readMiddleware(value.node, value.source)
  }

  /**
   * Each route file's place in the generated route tree: { parent, address }, where a
   * layout with no address of its own has none.
   */
  const tree = new Map()
  for (const { path } of files.filter((f) => ROUTE_TREE.test(f.path))) {
    const generated = parse(path)
    const importOf = (name) => {
      const imported = generated.imports.get(name)
      if (imported) return fileOf(imported.from, path)
      let node = generated.own.get(name)
      while (
        node &&
        (ts.isCallExpression(node) ||
          ts.isPropertyAccessExpression(node) ||
          ts.isAsExpression(node))
      )
        node = node.expression
      return node && ts.isIdentifier(node) && node.text !== name
        ? importOf(node.text)
        : undefined
    }
    // A route with a lazy file alone: `.lazy(() => import('./routes/a.lazy'))`.
    const lazyFile = (node) => {
      const visit = (n) =>
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword &&
        n.arguments[0]
          ? fileOf(n.arguments[0].text, path)
          : ts.forEachChild(n, visit)
      return node ? visit(node) : undefined
    }
    const routeFile = (name) =>
      importOf(name) ?? lazyFile(generated.own.get(name))
    for (const [name, node] of generated.own) {
      const child = node && routeFile(name)
      const visit = (n) => {
        if (ts.isPropertyAssignment(n) && keyOf(n) === 'getParentRoute') {
          const parent = ts.isFunctionLike(n.initializer)
            ? returnedBy(n.initializer)
            : undefined
          if (parent && ts.isIdentifier(parent))
            tree.set(child, {
              parent: routeFile(parent.text),
              address: property(n.parent, 'path')?.initializer.text,
            })
        } else ts.forEachChild(n, visit)
      }
      if (child) visit(node)
    }
  }

  /**
   * Start runs a parent route's server.middleware before a child's handler, so a child
   * has the guards of its parents.
   */
  const inherited = (path) => {
    const guards = []
    const seen = new Set([path])
    for (
      let up = tree.get(path)?.parent;
      up && !seen.has(up);
      up = tree.get(up)?.parent
    ) {
      seen.add(up)
      const source = parse(up)
      for (const { options } of routeOptions(source)) {
        const { block } = serverBlock(options, source) ?? {}
        if (block) guards.push(...middlewareOf(block))
      }
    }
    // A near miss on a parent is that route's own to report.
    return guards.map(({ level, guards: names }) => ({ level, guards: names }))
  }

  /** A route's address, or else what the name of its file says. */
  const addressOf = (address, path) =>
    address ??
    path
      .replace(/^.*\broutes\//, '')
      .replace(/\.[^./]*$/, '')
      .replaceAll('.', '/')

  /** Whether an address is under /api/test. */
  const isForTests = (written) => {
    // `_layout` and `(group)` are no part of the address.
    const parts = written
      .split('/')
      .filter((part) => part && !/^(_|\(.*\)$)/.test(part))
    return parts[0] === 'api' && parts[1] === 'test'
  }

  const routeEdges = ({ options, address: written }, source) => {
    const address = addressOf(written, source.path)
    const forTests = isForTests(address)
    const read = serverBlock(options, source)
    if (!read) return []
    const { block } = read
    if (!block)
      return [
        edge({
          node: read.at,
          source,
          name: 'server',
          forTests,
          address,
          why: read.why,
        }),
      ]
    const shared = [...middlewareOf(block), ...inherited(source.path)]
    const handlers = property(block.node, 'handlers')
    if (!handlers && isPlain(block.node)) return []
    const methods = handlers && handlersObject(valueOf(handlers, block.source))
    if (!methods || !isPlain(methods.node)) {
      const { level, guards, why } = best(shared)
      return [
        edge({
          node: options,
          source,
          name: 'handlers',
          forTests,
          address,
          level,
          guards,
          why: why ?? 'its handlers cannot all be followed',
        }),
      ]
    }
    return methods.node.properties
      .filter((p) => METHODS.includes(keyOf(p)))
      .map((p) => {
        const guards = [...shared]
        let handler = valueOf(p, methods.source)
        if (ts.isObjectLiteralExpression(handler.node)) {
          guards.push(...middlewareOf(handler))
          const inner = property(handler.node, 'handler')
          if (inner) handler = valueOf(inner, handler.source)
        }
        if (ts.isCallExpression(handler.node))
          guards.push(readGuard(handler.node, handler.source))
        const refusal = refusesOutsideTests(handler)
        if (refusal) guards.push(refusal)
        const { line } = place(p, methods.source)
        return {
          ...edge({
            node: options,
            source,
            name: keyOf(p),
            forTests,
            address,
            handler,
            ...best(guards),
          }),
          ...(methods.source === source ? { line } : {}),
        }
      })
  }

  /** Every route a file creates, as { options, name, address }. */
  const routeOptions = (source) => {
    const found = []
    const visit = (node) => {
      ts.forEachChild(node, visit)
      if (!ts.isCallExpression(node)) return
      const name = originalName(node.expression, source)
      if (!ROUTES.includes(name)) return
      // createRoute(options); createFileRoute(path)(options); …()(options)
      let call = node
      while (
        ts.isCallExpression(call.parent) &&
        call.parent.expression === call
      )
        call = call.parent
      const direct = name === 'createRoute' || name === 'createRootRoute'
      const [first] = node.arguments
      const route = {
        name,
        address:
          !direct && first && ts.isStringLiteralLike(first)
            ? first.text
            : undefined,
      }
      if (call.arguments[0] && (direct || call !== node))
        found.push({ ...route, options: call.arguments[0] })
      for (const { method, args } of chainFrom(call).calls)
        if (method === 'update' && args[0])
          found.push({ ...route, options: args[0] })
    }
    visit(source.node)
    return found
  }

  const routes = (source) => {
    const found = routeOptions(source).flatMap((o) => routeEdges(o, source))
    const visit = (node) => {
      ts.forEachChild(node, visit)
      if (!ts.isCallExpression(node)) return
      const name = originalName(node.expression, source)
      if (OLD_ROUTES.includes(name))
        found.push(
          edge({
            node,
            source,
            name,
            why: `${name} is an older API this check cannot read; use createFileRoute with a server block`,
          }),
        )
    }
    visit(source.node)
    return found
  }

  return {
    serverFns,
    routes,
    tree,
    // What the reader of the pages needs too.
    resolve,
    trace,
    valueOf,
    keyOf,
    returnedBy,
    originalName,
    routeOptions,
    place,
    isTree: (path) => ROUTE_TREE.test(path),
    /** Whether a call hands a list with a guard in force to .middleware(). */
    namesGuard: (call, source) =>
      ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === 'middleware' &&
      Boolean(best(readMiddleware(call.arguments[0], source)).level),
  }
}
