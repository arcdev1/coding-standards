// The addresses of the app, from the route tree that TanStack Router generates.

/**
 * The routes as [{ address, file, isPage }]. An address is as the user sees it: `/docs`
 * for `/docs/`, and `/docs/*` for `/docs/$`. A layout and its index are one address. A
 * route that only answers requests, with `server` and nothing to show, is no page.
 */
export function readRoutes({ ts, tree, treePath, readRoute }) {
  const file = ts.createSourceFile(treePath, tree, ts.ScriptTarget.Latest, true)
  const imports = new Map()
  const madeFrom = new Map()
  let listed
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const names = statement.importClause?.namedBindings
      if (names && ts.isNamedImports(names))
        for (const { name } of names.elements)
          imports.set(name.text, statement.moduleSpecifier.text)
    } else if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList
        .declarations)
        madeFrom.set(name.text, firstName({ ts, node: initializer }))
    } else if (
      ts.isInterfaceDeclaration(statement) &&
      statement.name.text === 'FileRoutesByTo'
    )
      listed = statement.members
  }
  if (!listed?.length)
    throw new Error(
      `${treePath} lists no route in FileRoutesByTo: generate it again, as the dev server and the build do`,
    )

  const sourceOf = (name) => {
    const seen = new Set()
    for (let at = name; at && !seen.has(at); at = madeFrom.get(at)) {
      if (imports.has(at)) return imports.get(at)
      seen.add(at)
    }
  }
  return listed.map(({ name, type }) => {
    const from = sourceOf(type.exprName?.text)
    // A route with only a lazy part has no import here, and it is a page.
    return {
      address: asAddress(name.text),
      isPage: from === undefined || showsPage({ ts, ...readRoute(from) }),
    }
  })
}

/** The first name in `BlogRouteImport.update({…})` or `BlogRoute._addFileChildren(…)`. */
function firstName({ ts, node }) {
  let at = node
  while (
    at &&
    (ts.isCallExpression(at) ||
      ts.isPropertyAccessExpression(at) ||
      ts.isAsExpression(at))
  )
    at = at.expression
  return at && ts.isIdentifier(at) ? at.text : undefined
}

export const asAddress = (path) =>
  path.replace(/\/\$$/, '/*').replace(/(.)\/$/, '$1')

/** Whether a route file shows something: all do, but those that only have a `server`. */
function showsPage({ ts, path, text }) {
  const file = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const keys = new Set()
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'createFileRoute'
    )
      for (const property of node.arguments[0]?.properties ?? [])
        keys.add(property.name?.text ?? '…')
    ts.forEachChild(node, visit)
  }
  visit(file)
  return !(
    keys.has('server') &&
    !['component', 'loader', 'beforeLoad', '…'].some((key) => keys.has(key))
  )
}

/**
 * The route that an address of a step leads to, or undefined: { address, isEnd }, where
 * `isEnd` says that a value stands before it. A `\0` in it is a value that is not known,
 * which only a `$name` can take.
 */
export function makeRouteOf(routes) {
  const known = routes.map((route) => ({
    route,
    parts: route.address.split('/').slice(1),
  }))
  // `/clips/new` is its own page and no `/clips/$id`.
  const rank = ({ parts }) =>
    parts
      .map((part) => (part === '*' ? 2 : part.startsWith('$') ? 1 : 0))
      .join('')
  known.sort((a, b) => (rank(a) < rank(b) ? -1 : 1))
  const whole = (address) => {
    const parts = asAddress(address).split('/').slice(1)
    return known.find(({ parts: own }) => {
      const isSplat = own.at(-1) === '*'
      if (isSplat ? parts.length < own.length : parts.length !== own.length)
        return false
      return own.every(
        (part, i) =>
          part === '*' ||
          part === parts[i] ||
          (part.startsWith('$') && parts[i] !== ''),
      )
    })?.route
  }
  // `${clip}/hand-over` starts with an address that is not known. Its end can say enough.
  const byEnd = (end) => {
    const found = routes.filter(({ address }) => address.endsWith(end))
    return found.length === 1 ? found[0] : undefined
  }
  return ({ address, isEnd }) =>
    (isEnd && address !== '/' && byEnd(asAddress(address))) || whole(address)
}
