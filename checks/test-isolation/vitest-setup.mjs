// Which files Vitest loads before the tests, and whether they call isolateTestRun().

import { posix } from 'node:path'

import ts from 'typescript'

import { nodesIn, valueOf } from './source-files.mjs'

const CONFIG =
  /(^|\/)(vite|vitest)(\.[\w-]+)*\.(config|workspace)\.[cm]?[jt]s$|(^|\/)vitest\.workspace\.[cm]?[jt]s$/
const MODULE = /(^|\/)standards\/test-isolation\/setup\.mjs$/

/** The texts that a value holds, through a constant of the same file. */
function textsIn(node) {
  const names = nodesIn(node, ts.isIdentifier).map((one) => one.text)
  const constants = nodesIn(
    node.getSourceFile(),
    (one) =>
      ts.isVariableDeclaration(one) && names.includes(one.name.getText()),
  )
  return [node, ...constants].flatMap((one) =>
    nodesIn(one, ts.isStringLiteralLike).map(({ text }) => text),
  )
}

/** The calls of isolateTestRun() in a file, or in what it imports, by argument. */
export function isolationCalls({ reader, path }) {
  return reader.closure(path).flatMap((file) => {
    const names = reader
      .importsOf(file)
      .filter(({ from }) => MODULE.test(from))
      .flatMap((one) => one.names)
      .filter(({ original }) => original === 'isolateTestRun')
      .map(({ local }) => local)
    return nodesIn(
      reader.open(file),
      (node) =>
        ts.isCallExpression(node) && names.includes(node.expression.getText()),
    ).map((node) => node.arguments[0])
  })
}

/**
 * Each suite, as { at, file, line, setups, globalSetups }: the app's files that Vitest
 * loads for it. One in "projects" has its parent's files only when it extends it.
 */
export function suites(reader) {
  return reader.files(CONFIG).flatMap((path) => {
    const paths = (test, key) => {
      const value = test && valueOf(test, key)
      return value
        ? textsIn(value)
            .flatMap((text) => [
              posix.join(posix.dirname(path), text),
              posix.normalize(text),
            ])
            .filter(
              (one, i, all) =>
                reader.files(/./).includes(one) && all.indexOf(one) === i,
            )
        : []
    }
    // A config that another one is merged with counts as a part of it.
    const parts = reader
      .closure(path)
      .filter((file) => CONFIG.test(file))
      .flatMap((file) =>
        nodesIn(
          reader.open(file),
          (node) =>
            ts.isPropertyAssignment(node) &&
            node.name.getText() === 'test' &&
            ts.isObjectLiteralExpression(node.initializer),
        ),
      )
      .map((node) => ({ test: node.initializer, holder: node.parent }))
    const parentOf = ({ holder }) =>
      parts.find(
        ({ test }) =>
          test !== holder &&
          valueOf(test, 'projects')?.getSourceFile() ===
            holder.getSourceFile() &&
          nodesIn(valueOf(test, 'projects'), (one) => one === holder).length >
            0,
      )
    const tops = parts.filter((part) => !parentOf(part))
    const inherited = (key) => tops.flatMap(({ test }) => paths(test, key))
    const place = (node) => {
      const source = node.getSourceFile()
      return {
        file: source.fileName,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      }
    }
    const projects = parts
      .filter((part) => parentOf(part))
      .map(({ test, holder }, i) => {
        const extending = valueOf(holder, 'extends')
        const isExtending =
          extending && extending.kind !== ts.SyntaxKind.FalseKeyword
        const all = (key) => [
          ...paths(test, key),
          ...(isExtending ? inherited(key) : []),
        ]
        const name = valueOf(test, 'name')
        return {
          at: `${path}#${name ? textsIn(name)[0] : `project-${i + 1}`}`,
          ...place(holder),
          setups: all('setupFiles'),
          globalSetups: all('globalSetup'),
        }
      })
    if (projects.length > 0) return projects
    // Projects named by folder have a config of their own.
    if (
      parts.length === 0 ||
      tops.some(({ test }) => valueOf(test, 'projects'))
    )
      return []
    return [
      {
        at: `${path}#test`,
        ...place(tops[0].test),
        setups: inherited('setupFiles'),
        globalSetups: inherited('globalSetup'),
      },
    ]
  })
}
