// A page guard that runs only in the browser (§8.1). The server then sends the page to
// anyone, and the guard refuses the visitor afterwards.
//
// Three forms count: a route with `ssr: false`, itself or on a parent; a beforeLoad that
// returns early on the server; and one whose answer comes from the browser alone, such as
// localStorage or the client of the auth library. One that also asks a server function has
// its answer from the server.

const STORES = ['window', 'document', 'localStorage', 'sessionStorage']
/** A page that sends a signed-in person away protects nothing. */
const SIGN_IN =
  /(^|[/.])(log-?in|sign-?(in|up|on)|register|forgot|reset|verify)/i

export function browserGuards({ ts, files, parse, tree, reader, pages }) {
  const { routeOptions, trace, originalName, place } = reader
  const { option, refuses, isRoot } = pages

  const isServerFn = (node, source) => {
    const target = trace(node, source)
    let start = target?.declared
    while (
      start &&
      (ts.isCallExpression(start) || ts.isPropertyAccessExpression(start))
    )
      start = start.expression
    // A name declared with `let`, or with no value, has none to follow.
    return (
      Boolean(start) &&
      ts.isIdentifier(start) &&
      originalName(start, target.source) === 'createServerFn'
    )
  }
  /** A client of an auth library, as `createAuthClient()` makes one. */
  const isAuthClient = (node, source) => {
    const target = trace(node, source)
    const made = target?.declared
    return (
      Boolean(made) &&
      ts.isCallExpression(made) &&
      originalName(made.expression, target.source) === 'createAuthClient'
    )
  }
  const isGlobal = (node, source) =>
    ts.isIdentifier(node) &&
    STORES.includes(node.text) &&
    !source.own.has(node.text) &&
    !source.imports.has(node.text) &&
    !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)

  /** What a function reads, also in the functions of the app that it calls. */
  const sourcesOf = ({ node, source }, seen = new Set()) => {
    const found = { server: false, browser: undefined }
    if (seen.has(node)) return found
    seen.add(node)
    const visit = (n) => {
      // `typeof window` asks where the code runs, and reads nothing.
      if (ts.isTypeOfExpression(n)) return
      if (isGlobal(n, source)) found.browser ??= n.text
      if (ts.isCallExpression(n)) {
        const { expression } = n
        if (isServerFn(expression, source)) found.server = true
        const owner = ts.isPropertyAccessExpression(expression)
          ? expression.expression
          : undefined
        if (owner && isAuthClient(owner, source))
          found.browser ??= owner.getText()
        const target = trace(expression, source)
        if (target?.declared && ts.isFunctionLike(target.declared)) {
          const inner = sourcesOf(
            { node: target.declared, source: target.source },
            seen,
          )
          found.server ||= inner.server
          found.browser ??= inner.browser
        }
      }
      ts.forEachChild(n, visit)
    }
    ts.forEachChild(node, visit)
    return found
  }

  /** True for `if (typeof window === 'undefined') return` among the first statements. */
  const skipsServer = ({ node }) =>
    ts.isFunctionLike(node) &&
    node.body !== undefined &&
    ts.isBlock(node.body) &&
    node.body.statements.some((statement) => {
      if (!ts.isIfStatement(statement)) return false
      const then = ts.isBlock(statement.thenStatement)
        ? statement.thenStatement.statements[0]
        : statement.thenStatement
      return (
        then !== undefined &&
        ts.isReturnStatement(then) &&
        /^(typeof (window|document) ={2,3} ['"]undefined['"]|import\.meta\.env\.SSR)$/.test(
          statement.expression.getText(),
        )
      )
    })

  /** The route file, this one or a parent, that says `ssr: false`. */
  const withoutServer = (path) => {
    const seen = new Set()
    for (let up = path; up && !seen.has(up); up = tree.get(up)?.parent) {
      seen.add(up)
      const source = parse(up)
      const isOff = routeOptions(source).some(
        ({ options }) =>
          option(options, source, 'ssr')?.node.kind ===
          ts.SyntaxKind.FalseKeyword,
      )
      if (isOff) return up
    }
  }

  const whyBrowser = ({ path, name, guard }) => {
    const off = withoutServer(path)
    if (off) return `${off === path ? 'it' : off} has \`ssr: false\``
    if (skipsServer(guard)) return 'its beforeLoad returns early on the server'
    const { server, browser } = isRoot(name) ? {} : sourcesOf(guard)
    if (browser && !server)
      return `its answer comes from \`${browser}\`, which the server does not have`
  }

  return files
    .filter(({ text }) => /\bbeforeLoad\b/.test(text))
    .filter(({ path }) => !SIGN_IN.test(path.replace(/^.*\broutes\//, '')))
    .flatMap(({ path }) => {
      const source = parse(path)
      for (const { options, name } of routeOptions(source)) {
        const guard = option(options, source, 'beforeLoad')
        if (!guard || !refuses(guard, { follow: !isRoot(name) })) continue
        const why = whyBrowser({ path, name, guard })
        if (why)
          return [{ at: `${path}#guard`, ...place(options, source), path, why }]
      }
      return []
    })
}
