// §8.1: the navigation is data, and each entry names the permission that its page needs.

import ts from 'typescript'

import { linksIn, navigationsIn, tagOf } from './routes.mjs'
import { nodesIn, valueOf } from './source-files.mjs'

export const RULE = 'standards/nav-permission'

const ADDRESS = ['to', 'href', 'url']
const PERMISSION = ['requires', 'permission', 'permissions']

const placeOf = (node, path) => ({
  file: path,
  line:
    node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line +
    1,
})

const literalIn = (object) => {
  const value = ADDRESS.map((key) => valueOf(object, key)).find(Boolean)
  return value && ts.isStringLiteralLike(value) ? value.text : undefined
}

/** The type of an entry whose permission can be left out, where the list is written. */
function openType({ reader, list, path }) {
  const holder = list.parent
  const annotation = nodesIn(
    ts.isVariableDeclaration(holder) ? holder : list,
    ts.isTypeReferenceNode,
  ).map((one) => one.typeName.getText())
  const files = [
    path,
    ...reader.importsOf(path).flatMap((one) => one.path ?? []),
  ]
  return files
    .flatMap((file) =>
      nodesIn(
        reader.open(file),
        (node) =>
          (ts.isTypeAliasDeclaration(node) ||
            ts.isInterfaceDeclaration(node)) &&
          annotation.includes(node.name.text),
      ).map((node) => ({ node, file })),
    )
    .flatMap(({ node, file }) =>
      nodesIn(node, ts.isPropertySignature)
        .filter(
          (one) => one.questionToken && PERMISSION.includes(one.name.getText()),
        )
        .map((member) => ({ member, file, name: node.name.text })),
    )
}

export function navPermission({ reader, shells, signedInPages }) {
  const found = new Map()
  const add = (at, node, path, message) =>
    found.set(at, { rule: RULE, at, ...placeOf(node, path), message })
  for (const { parts } of shells)
    for (const { node, path } of parts) {
      for (const list of nodesIn(node, ts.isArrayLiteralExpression)) {
        const entries = list.elements
          .filter(ts.isObjectLiteralExpression)
          .map((entry) => ({ entry, to: literalIn(entry) }))
          .filter(({ to }) => signedInPages.has(to))
        for (const { entry, to } of entries) {
          const isOpen =
            !entry.properties.some(ts.isSpreadAssignment) &&
            !PERMISSION.some((key) => valueOf(entry, key))
          if (isOpen)
            add(
              `${path}#${to}`,
              entry,
              path,
              `the navigation entry of ${to} names no permission. Add \`requires\`, the permission that its page needs, or null for a page that every signed-in person has (§8.1)`,
            )
        }
        if (entries.length > 0)
          for (const { member, file, name } of openType({ reader, list, path }))
            add(
              `${file}#${name}`,
              member,
              file,
              `${name} lets an entry leave \`${member.name.getText()}\` out, so a new page appears for every role. Make it required (§8.1)`,
            )
      }
      for (const navigation of navigationsIn(node)) {
        const written = linksIn(navigation).filter((link) => {
          const { attributes } = ts.isJsxElement(link)
            ? link.openingElement
            : link
          return attributes.properties.some(
            (one) =>
              ts.isJsxAttribute(one) &&
              ADDRESS.includes(one.name.getText()) &&
              one.initializer &&
              ts.isStringLiteral(one.initializer) &&
              signedInPages.has(one.initializer.text),
          )
        })
        // One link alone is the way home.
        if (written.length > 1)
          add(
            `${path}#${tagOf(navigation)}`,
            navigation,
            path,
            `the navigation holds ${written.length} links written out, and none can name a permission. List the entries as data, each with \`requires\`, and render the ones that the role is granted (§8.1)`,
          )
      }
    }
  return [...found.values()]
}
