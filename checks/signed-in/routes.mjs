// The routes of the app, which of them ask for a sign-in, and what a layout renders.

import ts from 'typescript'

import { isTest, nodesIn, valueOf } from './source-files.mjs'

const ROUTE = /^create(Lazy)?FileRoute$/
const SIGN_IN = /^\/([\w-]+\/)*(log-?in|sign-?in)\b/i

/** The address of a route's ID: `/_app/(admin)/orders/` is `/orders`. */
const addressOf = (id) =>
  '/' +
  id
    .split('/')
    .filter((part) => part && !part.startsWith('_') && !/^\(.*\)$/.test(part))
    .map((part) => part.replace(/_$/, ''))
    .join('/')

const isAbove = (one, other) =>
  one.id !== other.id && other.id.startsWith(`${one.id.replace(/\/$/, '')}/`)

export const tagOf = (node) =>
  (ts.isJsxElement(node) ? node.openingElement : node).tagName?.getText()
export const isTag = (node) =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)

export function routeReader(reader) {
  const byId = new Map()
  for (const path of reader.files(/^src\/.*\.[cm]?[jt]sx?$/)) {
    if (isTest(path) || !/create(Lazy)?FileRoute/.test(reader.text(path)))
      continue
    for (const node of nodesIn(reader.open(path), ts.isCallExpression)) {
      const inner = node.expression
      const [options] = node.arguments
      if (
        !ts.isCallExpression(inner) ||
        !ROUTE.test(inner.expression.getText()) ||
        !options ||
        !ts.isObjectLiteralExpression(options) ||
        !inner.arguments[0] ||
        !ts.isStringLiteralLike(inner.arguments[0])
      )
        continue
      const id = inner.arguments[0].text
      const route = byId.get(id) ?? { id, path, address: addressOf(id) }
      for (const key of ['beforeLoad', 'component']) {
        const value = valueOf(options, key)
        if (value) route[key] = { node: value, path }
      }
      byId.set(id, route)
    }
  }
  const routes = [...byId.values()]

  /**
   * The code that a piece of code leads to: itself, and each function and constant of the
   * app that it names, and what these name.
   */
  const reach = ({ node, path }, steps) => {
    const reached = new Map([[node, { node, path, step: 0 }]])
    // A Map also visits what is added to it during the walk.
    for (const [, one] of reached) {
      if (one.step === steps) continue
      const names = new Set(
        nodesIn(
          one.node,
          (part) =>
            ts.isIdentifier(part) &&
            !(
              ts.isPropertyAccessExpression(part.parent) &&
              part.parent.name === part
            ),
        ).map((part) => part.text),
      )
      for (const name of names) {
        const found = reader.declarationOf(name, one.path)
        if (found && !reached.has(found.node) && !isTest(found.path))
          reached.set(found.node, { ...found, step: one.step + 1 })
      }
    }
    return [...reached.values()]
  }

  /** Sends someone to the sign-in page. A mention of its address is not enough. */
  const sendsToSignIn = (node) =>
    nodesIn(
      node,
      (one) =>
        ts.isCallExpression(one) && one.expression.getText() === 'redirect',
    ).some((call) =>
      nodesIn(call, ts.isStringLiteralLike).some(({ text }) =>
        SIGN_IN.test(text),
      ),
    )
  const asks = new Map(
    routes.map((route) => [
      route,
      route.beforeLoad !== undefined &&
        reach(route.beforeLoad, 2).some(({ node }) => sendsToSignIn(node)),
    ]),
  )
  const isSignedIn = (route) =>
    asks.get(route) ||
    routes.some((other) => asks.get(other) && isAbove(other, route))
  const signedInPages = new Set(
    routes.filter(isSignedIn).map(({ address }) => address),
  )

  /**
   * Each layout that asks for a sign-in and has a navigation, outside every other one, as
   * { route, parts, pages }. A layout with no navigation, as for a first setup, is none,
   * and neither is one whose navigation is a table of contents.
   */
  const layouts = routes
    .filter((route) => asks.get(route) && route.component)
    .map((route) => ({
      route,
      parts: reach(route.component, 4),
      pages: routes.filter((other) => isAbove(route, other)).length,
    }))
    .filter(
      ({ parts }) =>
        parts.some(({ node }) =>
          nodesIn(node, isTag).some((tag) => tagOf(tag) === 'Outlet'),
        ) &&
        parts.some(({ node }) =>
          navigationsIn(node).some((one) => !isContents(one, parts)),
        ),
    )
  const shells = layouts.filter(
    ({ route }) => !layouts.some((other) => isAbove(other.route, route)),
  )
  return { shells, signedInPages }
}

const LINK = /(^|\.)(\w*Link|a)$/

export const linksIn = (node) =>
  nodesIn(node, (one) => isTag(one) && LINK.test(tagOf(one)))

/** The elements in a piece of code that hold a navigation. */
export const navigationsIn = (node) =>
  nodesIn(
    node,
    (one) =>
      isTag(one) &&
      (/Sidebar$/.test(tagOf(one)) ||
        (tagOf(one) === 'nav' && linksIn(one).length > 0)),
  )

/** Whether a value starts with `#`: a text, a template, or a constant of the same file. */
function isAnchor(value) {
  if (!value) return false
  if (ts.isJsxExpression(value)) return isAnchor(value.expression)
  if (ts.isStringLiteralLike(value)) return value.text.startsWith('#')
  if (ts.isTemplateExpression(value)) return value.head.text.startsWith('#')
  if (!ts.isIdentifier(value)) return false
  const declared = nodesIn(
    value.getSourceFile(),
    (one) => ts.isVariableDeclaration(one) && one.name.getText() === value.text,
  )
  return (
    declared.length === 1 &&
    Boolean(declared[0].parent.flags & ts.NodeFlags.Const) &&
    !ts.isIdentifier(declared[0].initializer ?? value) &&
    isAnchor(declared[0].initializer)
  )
}

const leadsToAnchor = (link) => {
  const { attributes } = ts.isJsxElement(link) ? link.openingElement : link
  const addresses = attributes.properties.filter(
    (one) =>
      ts.isJsxSpreadAttribute(one) || /^(href|to)$/.test(one.name.getText()),
  )
  return (
    addresses.length > 0 &&
    addresses.every(
      (one) => ts.isJsxAttribute(one) && isAnchor(one.initializer),
    )
  )
}

/**
 * A `nav` whose every link leads to a place on the same page, also the links of a component
 * inside it. `parts` holds the code that the layout leads to.
 */
function isContents(navigation, parts) {
  if (tagOf(navigation) !== 'nav') return false
  const inside = new Set(nodesIn(navigation, isTag).map(tagOf))
  const components = parts.filter(({ node }) =>
    inside.has(node.name?.getText()),
  )
  return [navigation, ...components.map(({ node }) => node)]
    .flatMap(linksIn)
    .every(leadsToAnchor)
}
