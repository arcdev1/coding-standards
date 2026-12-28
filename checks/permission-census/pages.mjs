// The pages of the app, and whether something refuses a visitor before a page loads.
//
// A page's guard is a `beforeLoad` on its own route or on a parent route. The generated
// route tree says which route is whose parent.

const LAZY = ['createLazyFileRoute', 'createLazyRoute']
const ROOTS = ['createRootRoute', 'createRootRouteWithContext']
const LAZY_FILE = /\.lazy(?=\.[jt]sx?$)/

export function pageReader({ ts, files, parse, tree, reader }) {
  const { resolve, trace, valueOf, keyOf, returnedBy, originalName } = reader
  const { routeOptions, namesGuard, place } = reader
  const paths = new Set(files.map(({ path }) => path))

  /**
   * An option of a route, also from a helper that is spread into the options, as
   * { node, source }. Null when it may be there out of sight.
   */
  const option = (written, from, key) => {
    let { node, source } = resolve(written, from)
    if (ts.isCallExpression(node)) {
      ;({ node, source } = resolve(node.expression, source))
      if (!ts.isFunctionLike(node)) return null
      node = returnedBy(node)
    }
    if (!node || !ts.isObjectLiteralExpression(node)) return null
    // The last one written wins.
    for (const p of [...node.properties].reverse()) {
      if (ts.isSpreadAssignment(p)) {
        const found = option(p.expression, source, key)
        if (found !== undefined) return found
      } else if (keyOf(p) === key) return valueOf(p, source)
      else if (keyOf(p) === undefined) return null
    }
  }

  const isRouterCall = (node, source) =>
    ts.isIdentifier(node) &&
    ['redirect', 'notFound'].includes(originalName(node, source)) &&
    /^@tanstack\//.test(source.imports.get(node.text)?.from ?? '')

  /**
   * Whether code can refuse a visitor: it throws, or answers with redirect() or
   * notFound(). `follow` also looks into the app's functions that it calls. A server
   * function that names a guard refuses as well.
   */
  const refuses = ({ node, source }, { follow, seen = new Set() }) => {
    if (seen.has(node)) return false
    seen.add(node)
    const visit = (n) => {
      if (ts.isThrowStatement(n)) return true
      if (ts.isCallExpression(n)) {
        if (isRouterCall(n.expression, source)) return true
        if (follow) {
          if (namesGuard(n, source)) return true
          const target = trace(n.expression, source)
          if (
            target?.declared &&
            refuses(
              { node: target.declared, source: target.source },
              { follow, seen },
            )
          )
            return true
        }
      }
      return ts.forEachChild(n, visit) || false
    }
    return visit(node)
  }

  /** The guard of one route file: true, false, or why it is none. */
  const ownGuard = (path) => {
    const source = parse(path)
    let why
    for (const { options, name } of routeOptions(source)) {
      const value = option(options, source, 'beforeLoad')
      if (value === undefined) continue
      if (value === null) {
        why = 'its options cannot all be followed'
        continue
      }
      // The root is the parent of the sign-in page too. One that only loads the session
      // would pass for the guard of every page, so its refusal has to be in sight.
      const isRoot = ROOTS.includes(name)
      if (refuses(value, { follow: !isRoot })) return { guarded: true }
      why = `the beforeLoad of ${path} refuses nobody that this check can see`
    }
    return { guarded: false, why }
  }

  const guardOf = (path) => {
    const first = ownGuard(path)
    const seen = new Set()
    for (let up = path; up && !seen.has(up); up = tree.get(up)?.parent) {
      seen.add(up)
      if (ownGuard(up).guarded) return { guarded: true }
    }
    return first
  }

  /** Whether the address of a layout shows a page inside it: its index. */
  const hasIndex = (path) =>
    [...tree].some(
      ([child, { parent, address }]) =>
        parent === path &&
        (address === '/' || (address === undefined && hasIndex(child))),
    )

  /** The routes of a file that show a page, as [{ node, name, main }]. */
  const pagesIn = (source) => {
    const { path } = source
    const lazy = LAZY_FILE.test(path)
      ? lazyCalls(source).map((node) => {
          const main = path.replace(LAZY_FILE, '')
          return { node, main: paths.has(main) ? main : path }
        })
      : []
    const routes = routeOptions(source)
      .filter(({ name }) => !ROOTS.includes(name))
      .filter(({ options }) =>
        ['component', 'loader'].some((key) => {
          const value = option(options, source, key)
          // Out of sight is no proof of a page, unless the route serves nothing else.
          return value || (value === null && !option(options, source, 'server'))
        }),
      )
      .map(({ options }) => ({ node: options, main: path }))
    return [...routes, ...lazy]
  }

  const lazyCalls = (source) => {
    const found = []
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        LAZY.includes(originalName(node.expression, source))
      )
        found.push(node)
      ts.forEachChild(node, visit)
    }
    visit(source.node)
    return found
  }

  /** Every page with no guard. A page in two files, one of them lazy, counts once. */
  const unguarded = () => {
    const open = new Map()
    for (const { path, text } of files) {
      if (!/\bcreate\w*Route/.test(text)) continue
      const source = parse(path)
      for (const { node, main } of pagesIn(source)) {
        const { address, parent } = tree.get(main) ?? {}
        if (open.has(main) || (parent && address === undefined)) continue
        if (hasIndex(main)) continue
        const { guarded, why } = guardOf(main)
        if (guarded) continue
        open.set(main, {
          at: `${main}#page`,
          ...place(node, source),
          path: main,
          why: parent
            ? why
            : `${main} is not in the route tree, so its parent is not known: generate the tree again`,
        })
      }
    }
    if (open.size > 0 && !files.some(({ path }) => reader.isTree(path)))
      throw new Error(
        'the app has pages and no routeTree.gen.ts, so no page’s parent is known: generate it, as the dev server and the build do, and run this again',
      )
    return [...open.values()]
  }
  return { unguarded, option, refuses, isRoot: (name) => ROOTS.includes(name) }
}
