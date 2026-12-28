// An exported function of a data-access module that reads, updates or deletes the rows of
// an owned table, and never names an owner (§7.2).
//
// A table is owned when it has a column for its owner and at least one function limits it
// by that owner, or when the settings name it. So a table that every caller may read is
// left alone, and the one finder where somebody forgot the filter is found.
//
// A lookup by a secret, such as a token from an email, needs no owner: whoever has the
// secret may see the row.

const REPO = /-repo\.[cm]?[jt]s$/
const TABLE = /^((pg|mysql|sqlite)?Table|table|\w*[cC]reateTable)$/
const OWNER =
  /^(owner|user|organi[sz]ation|org|tenant|workspace|account|team|company|customer|member)_?id$/i
const SECRET = /(token|secret|hash|code|key)$/i
/** What `context` holds beside an owner. */
const NO_SCOPE = /^(db|tx|trx|transaction|conn|connection|now|clock|logger)$/
const FILTERS = /^(eq|inArray|where|and|or|having)$/

export function missingScopes({ ts, files, parse, reader, owned }) {
  const { resolve, trace, keyOf, place } = reader

  const calleeOf = ({ expression }) =>
    ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : ts.isIdentifier(expression)
        ? expression.text
        : ''

  /** The keys of an object of columns, also of a helper that is spread into it. */
  const columnsOf = (written, from) => {
    const { node, source } = resolve(written, from)
    if (!ts.isObjectLiteralExpression(node)) return []
    return node.properties.flatMap((p) =>
      ts.isSpreadAssignment(p)
        ? columnsOf(p.expression, source)
        : [keyOf(p)].filter(Boolean),
    )
  }

  // `file#name` of each table with a column for its owner → { name, dbName }
  const tables = new Map()
  for (const { path, text } of files) {
    if (!/[tT]able\b/.test(text)) continue
    const source = parse(path)
    for (const [name, node] of source.own) {
      if (!node || !ts.isCallExpression(node)) continue
      const [first, columns] = node.arguments
      if (!TABLE.test(calleeOf(node)) || !columns) continue
      if (columnsOf(columns, source).some((column) => OWNER.test(column)))
        tables.set(`${path}#${name}`, { name, dbName: first.text })
    }
  }
  const tableNamed = (name) =>
    [...tables].find(([, table]) => table.name === name)?.[0]

  /** The owned table that a call reads, updates or deletes, or undefined. */
  const tableOf = (call, source) => {
    const { expression, arguments: args } = call
    if (!ts.isPropertyAccessExpression(expression)) return
    const method = expression.name.text
    if (/^(from|update|delete)$/.test(method) && args[0]) {
      const key = trace(args[0], source)?.key
      return tables.has(key) ? key : undefined
    }
    // db.query.order.findMany(…)
    const table = expression.expression
    if (
      /^find(Many|First)$/.test(method) &&
      ts.isPropertyAccessExpression(table) &&
      ts.isPropertyAccessExpression(table.expression) &&
      table.expression.name.text === 'query'
    )
      return tableNamed(table.name.text)
  }

  const isContext = (node) =>
    node !== undefined &&
    ((ts.isIdentifier(node) && node.text === 'context') ||
      (ts.isPropertyAccessExpression(node) && node.name.text === 'context'))

  /** Whether a node is an argument of a filter. `select({ … }).where(…)` holds none. */
  const isInFilter = (node) => {
    for (let at = node; at.parent; at = at.parent) {
      const { parent } = at
      if (ts.isStatement(parent)) return false
      if (
        ts.isCallExpression(parent) &&
        parent.expression !== at &&
        FILTERS.test(calleeOf(parent))
      )
        return true
      if (ts.isPropertyAssignment(parent) && keyOf(parent) === 'where')
        return true
    }
    return false
  }

  /** The fields that a pattern takes from `context`. */
  const takenFromContext = (node) => {
    if (!ts.isObjectBindingPattern(node.name)) return []
    const isIt =
      (ts.isBindingElement(node) &&
        (node.propertyName ?? node.name).getText() === 'context') ||
      (ts.isVariableDeclaration(node) && isContext(node.initializer))
    return isIt
      ? node.name.elements.map((el) => (el.propertyName ?? el.name).getText())
      : []
  }

  /** { tables, hasScope, isLookup } of a function, and of the ones it asks for a clause. */
  const read = (fn, source, seen = new Set()) => {
    const found = { tables: new Set(), hasScope: false, isLookup: false }
    if (seen.has(fn)) return found
    seen.add(fn)
    const visit = (node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        isContext(node.expression) &&
        !NO_SCOPE.test(node.name.text)
      )
        found.hasScope = true
      if (
        (ts.isBindingElement(node) || ts.isVariableDeclaration(node)) &&
        takenFromContext(node).some((name) => !NO_SCOPE.test(name))
      )
        found.hasScope = true
      if (
        (ts.isPropertyAccessExpression(node) && OWNER.test(node.name.text)) ||
        (ts.isPropertyAssignment(node) && OWNER.test(keyOf(node) ?? ''))
      )
        found.hasScope ||= isInFilter(node)
      if (ts.isCallExpression(node)) {
        const table = tableOf(node, source)
        if (table) found.tables.add(table)
        const [column] = node.arguments
        if (
          calleeOf(node) === 'eq' &&
          column &&
          ts.isPropertyAccessExpression(column) &&
          SECRET.test(column.name.text)
        )
          found.isLookup = true
        const target = trace(node.expression, source)
        if (target?.declared && ts.isFunctionLike(target.declared)) {
          const inner = read(target.declared, target.source, seen)
          // A function with a query of its own has the scope of that query.
          if (inner.tables.size === 0) found.hasScope ||= inner.hasScope
        }
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(fn, visit)
    return found
  }

  const isExported = (statement) =>
    statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  const functions = files
    .filter(({ path }) => REPO.test(path))
    .flatMap(({ path }) => {
      const source = parse(path)
      return source.node.statements.filter(isExported).flatMap((statement) => {
        const declared = ts.isFunctionDeclaration(statement)
          ? [[statement.name, statement]]
          : ts.isVariableStatement(statement)
            ? statement.declarationList.declarations.map((d) => [
                d.name,
                d.initializer,
              ])
            : []
        return declared
          .filter(([name, fn]) => name && fn && ts.isFunctionLike(fn))
          .map(([name, fn]) => ({
            name: name.text,
            ...place(statement, source),
            ...read(fn, source),
          }))
      })
    })

  const limited = new Set(
    functions
      .filter(({ hasScope }) => hasScope)
      .flatMap((fn) => [...fn.tables]),
  )
  const isOwned = (key) => {
    const { name, dbName } = tables.get(key)
    return limited.has(key) || owned.includes(name) || owned.includes(dbName)
  }
  return functions
    .filter(({ hasScope, isLookup }) => !hasScope && !isLookup)
    .flatMap(({ name, path, line, tables: used }) => {
      const key = [...used].find(isOwned)
      return key
        ? [
            {
              rule: 'standards/missing-scope',
              at: `${path}#${name}`,
              path,
              line,
              problem: `${name} reads or writes \`${tables.get(key).name}\`, whose rows belong to an owner, and names no owner. A caller then reaches the rows of everybody`,
              fix: "Take a required `scope` in `context`, such as { kind: 'owner', ownerId } | { kind: 'all' }, and put it in the WHERE (§7.2). If every caller may reach every row",
            },
          ]
        : []
    })
}
