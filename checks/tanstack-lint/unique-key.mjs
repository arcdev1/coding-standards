// A service that looks whether a value is taken, for a table where no unique key stops the
// second of two requests at the same time (§8).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// It reports `throw new AppError('CONFLICT', …)` when all of this holds: the throw follows
// a finder that found something, the finder compares columns of a table with `eq`, the same
// service function then inserts into that table, and no unique key names one of those
// columns, in the schema or in the SQL of a migration. A finder that also compares sizes or
// dates looks for an overlap, which a unique key cannot prevent, so it passes.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { bare, functionsAround, variableOf } from './nodes.mjs'

const EQUAL = /^(eq|and|isNull|isNotNull|ne)$/
const COMPARES =
  /^(eq|ne|and|or|not|gt|gte|lt|lte|between|notBetween|inArray|notInArray|exists|notExists|like|ilike|isNull|isNotNull|arrayOverlaps|arrayContains)$/

const calls = (node, found = []) => {
  if (ts.isCallExpression(node)) found.push(node)
  ts.forEachChild(node, (child) => void calls(child, found))
  return found
}
const nameOf = (call) => call.expression.name?.text ?? call.expression.text

/** What a name stands for, through imports and re-exports. */
function declarationOf(node, checker) {
  let symbol = checker.getSymbolAtLocation(node)
  if (symbol && symbol.flags & ts.SymbolFlags.Alias)
    symbol = checker.getAliasedSymbol(symbol)
  return symbol?.valueDeclaration
}

/** The `pgTable('order', { … }, …)` that a name stands for. */
function tableOf(node, checker) {
  const init = declarationOf(node, checker)?.initializer
  const isTable =
    init && ts.isCallExpression(init) && /table$/i.test(nameOf(init) ?? '')
  return isTable && ts.isStringLiteral(init.arguments[0]) ? init : undefined
}

const inRepo = (declaration) =>
  /-repo\.ts$/.test(declaration?.getSourceFile().fileName ?? '')

/** The table and the columns that a finder compares, or undefined when it does more. */
function lookup(finder, checker) {
  const all = calls(finder)
  if (all.some((c) => COMPARES.test(nameOf(c)) && !EQUAL.test(nameOf(c))))
    return undefined
  let hasSql = false
  const visit = (node) => {
    if (ts.isTaggedTemplateExpression(node)) hasSql = true
    ts.forEachChild(node, visit)
  }
  visit(finder)
  if (hasSql) return undefined
  const columns = all
    .filter((c) => nameOf(c) === 'eq')
    .map((c) => c.arguments[0])
    .filter((c) => c && ts.isPropertyAccessExpression(c))
    .map((c) => ({
      table: tableOf(c.expression, checker),
      name: c.name.text,
    }))
  const [{ table } = {}] = columns
  if (!table || columns.some((c) => c.table !== table)) return undefined
  return { table, columns: columns.map((c) => c.name) }
}

/** The name in the database of a column of a table. */
function columnOf(table, name) {
  const { properties = [] } = table.arguments[1] ?? {}
  return properties.find((p) => p.name?.text === name)?.initializer
}

/** True when the schema has a unique key with one of the columns. */
function isUniqueInSchema({ table, columns }) {
  const names = new RegExp(`\\.(${columns.join('|')})\\b`)
  return (
    columns.some((name) => {
      const column = columnOf(table, name)
      // A column that is made elsewhere, by a spread or a helper, can be unique there.
      return !column || /\.(unique|primaryKey)\(/.test(column.getText())
    }) ||
    table.arguments
      .slice(2)
      .some((extra) =>
        calls(extra).some(
          (c) =>
            (nameOf(c) === 'on' &&
              /\b(unique|uniqueIndex)\(/.test(c.expression.getText()) &&
              names.test(c.arguments.map((a) => a.getText()).join())) ||
            (nameOf(c) === 'primaryKey' && names.test(c.getText())),
        ),
      )
  )
}

/** The statements of the app's migrations that make a unique key or an exclusion. */
function keysInMigrations(app) {
  const config = ['ts', 'mts', 'js', 'mjs']
    .map((end) => join(app, `drizzle.config.${end}`))
    .find(existsSync)
  const out =
    config &&
    readFileSync(config, 'utf8').match(/^\s*out:\s*['"`]([^'"`$]+)/m)?.[1]
  const folder = join(app, out ?? 'drizzle')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((file) => file.endsWith('.sql'))
    .flatMap((file) => readFileSync(join(folder, file), 'utf8').split(';'))
    .filter((sql) => /\b(UNIQUE|EXCLUDE)\b/i.test(sql))
}

function isUniqueInMigrations({ table, columns, statements }) {
  const word = (text) =>
    new RegExp(`(^|\\W)${text.replace(/\W/g, '\\$&')}(\\W|$)`)
  const snake = (text) => text.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
  const names = columns.map((name) => {
    const text = columnOf(table, name)?.getText() ?? ''
    return text.match(/\(\s*['"`]([^'"`]+)/)?.[1] ?? snake(name)
  })
  return statements.some(
    (sql) =>
      word(table.arguments[0].text).test(sql) &&
      names.some((name) => word(name).test(sql)),
  )
}

/** The name in `if (rows.length > 0)`, `if (rows[0])` or `if (row)`. */
function foundName(test) {
  let node = bare(test)
  if (node?.type === 'BinaryExpression') {
    const isSome =
      (/^(>|!==?)$/.test(node.operator) && node.right.value === 0) ||
      (node.operator === '>=' && node.right.value === 1)
    if (!isSome) return undefined
    node = bare(node.left)
    if (node.property?.name !== 'length') return undefined
  }
  if (node?.type === 'MemberExpression') {
    const isFirst = node.property.name === 'length' || node.property.value === 0
    node = isFirst ? bare(node.object) : undefined
  }
  return node?.type === 'Identifier' ? node : undefined
}

export const missingUniqueKeys = ({ context, report }) => {
  const services = context.sourceCode.parserServices
  // `floating-promise` already stops on a file that was parsed without types.
  if (!services?.program) return {}
  const checker = services.program.getTypeChecker()
  const repoFunction = (call) => {
    const callee = call?.type === 'CallExpression' && bare(call.callee)
    if (!callee) return undefined
    const name = callee.type === 'MemberExpression' ? callee.property : callee
    const found = declarationOf(
      services.esTreeNodeToTSNodeMap.get(name),
      checker,
    )
    return inRepo(found) ? found : undefined
  }
  const inserts = []
  const checks = []
  return {
    CallExpression(node) {
      const written = repoFunction(node)
      if (!written) return
      for (const call of calls(written))
        if (nameOf(call) === 'insert' && call.arguments[0])
          inserts.push({ node, table: tableOf(call.arguments[0], checker) })
    },
    "ThrowStatement > NewExpression[arguments.0.value='CONFLICT']"(node) {
      let test = node.parent.parent
      if (test.type === 'BlockStatement') test = test.parent
      const name = test.type === 'IfStatement' && foundName(test.test)
      const [definition] = (name && variableOf(name, context)?.defs) || []
      let made = bare(definition?.node.init)
      if (made?.type === 'AwaitExpression') made = bare(made.argument)
      const finder = made && repoFunction(made)
      const found = finder && lookup(finder, checker)
      if (found) checks.push({ node, ...found })
    },
    'Program:exit'() {
      const app = context.cwd
      for (const { node, table, columns } of checks) {
        const [outer] = functionsAround(node).slice(-1)
        const isInserted = inserts.some(
          (i) =>
            i.table === table &&
            i.node.range[0] > node.range[1] &&
            functionsAround(i.node).at(-1) === outer,
        )
        if (!isInserted || isUniqueInSchema({ table, columns })) continue
        const statements = keysInMigrations(app)
        if (!isUniqueInMigrations({ table, columns, statements })) report(node)
      }
    },
  }
}
