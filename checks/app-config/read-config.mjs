// Reads a value out of a config file's syntax tree, and never runs the file. Every
// answer is a list: a conditional gives both of its branches. What only a run could
// tell comes back as `unknown`, with the expression that hides it.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'

const ABSENT = { absent: true }
const EXTENSIONS = ['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs']
const CONFIG_PACKAGES = new Set([
  'vitest/config',
  'vite',
  '@playwright/test',
  'playwright/test',
])
const PLAYWRIGHT = new Set(['@playwright/test', 'playwright/test'])
// What a Playwright device descriptor sets.
const DEVICE_KEYS = new Set([
  'userAgent',
  'screen',
  'viewport',
  'deviceScaleFactor',
  'isMobile',
  'hasTouch',
  'defaultBrowserType',
])

export function createReader({ ts, app }) {
  const files = new Map()

  /** The parsed file. Throws when it cannot be read or does not parse. */
  function open(path) {
    if (files.has(path)) return files.get(path)
    const text = readFileSync(path, 'utf8')
    const json = /\.json$|\/\.prettierrc$/.test(path)
    const source = ts.createSourceFile(
      path,
      text,
      ts.ScriptTarget.Latest,
      true,
      json ? ts.ScriptKind.JSON : undefined,
    )
    const [error] = source.parseDiagnostics
    if (error)
      throw new Error(
        `${path.slice(app.length + 1)} does not parse: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`,
      )
    files.set(path, source)
    return source
  }

  const quote = (node) => node.getText().replace(/\s+/g, ' ')
  const unknown = (node) => ({ unknown: true, expression: quote(node), node })
  const nameOf = (node) =>
    node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node))
      ? node.text
      : undefined

  /** { from, name } when `identifier` is imported by its file. */
  function importOf(identifier) {
    for (const statement of identifier.getSourceFile().statements) {
      if (!ts.isImportDeclaration(statement) || !statement.importClause)
        continue
      const from = statement.moduleSpecifier.text
      const { name, namedBindings } = statement.importClause
      if (name?.text === identifier.text) return { from, name: 'default' }
      if (namedBindings && ts.isNamedImports(namedBindings))
        for (const item of namedBindings.elements)
          if (item.name.text === identifier.text)
            return { from, name: (item.propertyName ?? item.name).text }
    }
  }

  /** The app file a relative or `#/` import names, or undefined. */
  function moduleFile(from, importer) {
    const base = from.startsWith('.')
      ? join(dirname(importer), from)
      : from.startsWith('#/')
        ? join(app, 'src', from.slice(2))
        : undefined
    if (!base) return
    const stem = base.replace(/\.[cm]?js$/, '')
    return [base, ...EXTENSIONS.map((ext) => stem + ext)].find(
      (path) =>
        EXTENSIONS.includes(extname(path)) &&
        existsSync(path) &&
        statSync(path).isFile(),
    )
  }

  /** The expression a file exports under `name`, or undefined. */
  function exported(path, name) {
    const source = open(path)
    for (const statement of source.statements) {
      if (ts.isExportAssignment(statement) && name === 'default')
        return statement.expression
      if (
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      )
        for (const declaration of statement.declarationList.declarations)
          if (nameOf(declaration.name) === name) return declaration.name
      if (
        ts.isExportDeclaration(statement) &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      )
        for (const item of statement.exportClause.elements) {
          if (item.name.text !== name) continue
          const local = item.propertyName ?? item.name
          if (!statement.moduleSpecifier) return local
          const next = moduleFile(statement.moduleSpecifier.text, path)
          return next && exported(next, local.text)
        }
      if (
        name === 'default' &&
        ts.isExpressionStatement(statement) &&
        ts.isBinaryExpression(statement.expression) &&
        quote(statement.expression.left) === 'module.exports'
      )
        return statement.expression.right
    }
  }

  /** What declares `identifier` in its own file: a declaration, or undefined. */
  function declarationOf(identifier) {
    const { text } = identifier
    const binds = (name) =>
      ts.isIdentifier(name)
        ? name.text === text
        : name.elements.some((e) => e.name && binds(e.name))
    for (let scope = identifier.parent; scope; scope = scope.parent) {
      for (const parameter of scope.parameters ?? [])
        if (binds(parameter.name)) return parameter
      for (const statement of scope.statements ?? []) {
        if (ts.isVariableStatement(statement))
          for (const declaration of statement.declarationList.declarations)
            if (binds(declaration.name)) return declaration
        if (
          (ts.isFunctionDeclaration(statement) ||
            ts.isClassDeclaration(statement) ||
            ts.isEnumDeclaration(statement)) &&
          statement.name?.text === text
        )
          return statement
      }
    }
  }

  const changedNames = new Map()
  /** True when the file writes to a property of `name`, or hands it to Object.assign. */
  function changes(source, name) {
    if (!changedNames.has(source)) {
      const names = new Set()
      const rootOf = (node) => {
        while (
          ts.isPropertyAccessExpression(node) ||
          ts.isElementAccessExpression(node) ||
          ts.isNonNullExpression(node)
        )
          node = node.expression
        return nameOf(node)
      }
      const visit = (node) => {
        if (
          ts.isBinaryExpression(node) &&
          node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        )
          names.add(rootOf(node.left))
        if (ts.isDeleteExpression(node)) names.add(rootOf(node.expression))
        if (ts.isCallExpression(node)) {
          const callee = quote(node.expression)
          if (callee === 'Object.assign' && node.arguments[0])
            names.add(rootOf(node.arguments[0]))
          if (/\.(push|unshift|splice|pop|shift)$/.test(callee))
            names.add(rootOf(node.expression))
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      changedNames.set(source, names)
    }
    return changedNames.get(source).has(name)
  }

  function resolveIdentifier(node, seen) {
    if (node.text === 'undefined') return [ABSENT]
    const declaration = declarationOf(node)
    if (declaration) {
      if (
        !ts.isVariableDeclaration(declaration) ||
        !ts.isIdentifier(declaration.name) ||
        !declaration.initializer ||
        !(declaration.parent.flags & ts.NodeFlags.Const) ||
        changes(node.getSourceFile(), node.text)
      )
        return [unknown(node)]
      return resolve(declaration.initializer, seen)
    }
    const imported = importOf(node)
    if (!imported) return [unknown(node)]
    const path = moduleFile(imported.from, node.getSourceFile().fileName)
    const target = path && exported(path, imported.name)
    if (!target || changes(node.getSourceFile(), node.text))
      return [unknown(node)]
    return resolve(target, seen)
  }

  /** The values a config function returns. */
  function returned(fn, seen) {
    if (!ts.isBlock(fn.body)) return resolve(fn.body, seen)
    const found = []
    const visit = (node) => {
      if (ts.isFunctionLike(node)) return
      if (ts.isReturnStatement(node))
        found.push(...(node.expression ? resolve(node.expression, seen) : []))
      else ts.forEachChild(node, visit)
    }
    visit(fn.body)
    return found.length > 0 ? found : [unknown(fn)]
  }

  function resolveCall(node, seen) {
    const callee = ts.isIdentifier(node.expression) && node.expression
    const imported = callee && !declarationOf(callee) && importOf(callee)
    if (!imported || !CONFIG_PACKAGES.has(imported.from)) return [unknown(node)]
    const args = node.arguments.flatMap((arg) =>
      ts.isSpreadElement(arg) ? [] : [arg],
    )
    if (args.length === 0 || args.length < node.arguments.length)
      return [unknown(node)]
    const config = (arg) =>
      ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)
        ? returned(arg, seen)
        : resolve(arg, seen)
    if (['defineConfig', 'defineProject'].includes(imported.name)) {
      // Playwright merges the top level and `use`; it replaces everything below.
      return args
        .map(config)
        .reduce((low, high) => merged({ low, high, depth: 2, node }))
    }
    if (imported.name === 'mergeConfig')
      return merged({
        low: config(args[0]),
        high: args[1] ? config(args[1]) : [ABSENT],
        depth: Infinity,
        node,
      })
    return [unknown(node)]
  }

  const isObject = (ref) =>
    ref.merge || (ref.node && ts.isObjectLiteralExpression(ref.node))
  function merged({ low, high, depth, node }) {
    return high.flatMap((top) => {
      if (top.absent) return low
      if (top.unknown || depth === 0 || !isObject(top)) return [top]
      return low.map((base) =>
        base.absent ? top : { merge: { base, top, depth, node } },
      )
    })
  }

  /** Every value an expression can have, down to a literal, an object or an array. */
  function resolve(node, seen = []) {
    if (seen.includes(node)) return [unknown(node)]
    const next = (inner) => resolve(inner, [...seen, node])
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node)
    )
      return next(node.expression)
    if (ts.isConditionalExpression(node))
      return [...next(node.whenTrue), ...next(node.whenFalse)]
    if (ts.isBinaryExpression(node)) {
      const { kind } = node.operatorToken
      // `on && { … }`: the object, or nothing.
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken)
        return [ABSENT, ...next(node.right)]
      if (
        kind === ts.SyntaxKind.QuestionQuestionToken ||
        kind === ts.SyntaxKind.BarBarToken
      )
        return next(node.left).flatMap((left) => {
          if (left.absent) return next(node.right)
          if (left.unknown) return [left, ...next(node.right)]
          const value = literal(left)
          const falls =
            kind === ts.SyntaxKind.BarBarToken ? !value : value === null
          return falls ? next(node.right) : [left]
        })
      return [unknown(node)]
    }
    if (ts.isIdentifier(node)) return resolveIdentifier(node, [...seen, node])
    if (ts.isPropertyAccessExpression(node))
      return next(node.expression).flatMap((ref) =>
        ref.unknown ? [unknown(node)] : get(ref, node.name.text),
      )
    if (ts.isElementAccessExpression(node)) {
      const root = node.expression
      const imported = ts.isIdentifier(root) && importOf(root)
      if (imported?.name === 'devices' && PLAYWRIGHT.has(imported.from))
        return [{ device: true, node }]
      const key = nameOf(node.argumentExpression)
      if (key === undefined || ts.isIdentifier(node.argumentExpression))
        return [unknown(node)]
      return next(root).flatMap((ref) =>
        ref.unknown ? [unknown(node)] : get(ref, key),
      )
    }
    if (ts.isCallExpression(node)) return resolveCall(node, [...seen, node])
    if (
      ts.isObjectLiteralExpression(node) ||
      ts.isArrayLiteralExpression(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isNumericLiteral(node) ||
      ts.isRegularExpressionLiteral(node) ||
      [
        ts.SyntaxKind.TrueKeyword,
        ts.SyntaxKind.FalseKeyword,
        ts.SyntaxKind.NullKeyword,
      ].includes(node.kind)
    )
      return [{ node }]
    return [unknown(node)]
  }

  /** An expression as it stands, for a key whose presence is all that counts. */
  const asWritten = (node) =>
    nameOf(node) === 'undefined' ? [ABSENT] : [{ node }]

  /** Every value `key` can have in one resolved object. */
  function get(ref, key, read = resolve) {
    if (ref.absent || ref.unknown) return [ref]
    if (ref.device) return DEVICE_KEYS.has(key) ? [unknown(ref.node)] : [ABSENT]
    if (ref.merge) {
      const { base, top, depth, node } = ref.merge
      const low = get(base, key, read)
      const high = get(top, key, read)
      // Playwright merges projects by name; nothing here needs that.
      if (
        depth !== Infinity &&
        key === 'projects' &&
        low.some((r) => !r.absent) &&
        high.some((r) => !r.absent)
      )
        return [unknown(node)]
      return merged({ low, high, depth: depth - 1, node })
    }
    if (!ts.isObjectLiteralExpression(ref.node)) return [ABSENT]
    const found = []
    for (const property of [...ref.node.properties].reverse()) {
      if (ts.isSpreadAssignment(property)) {
        const spread = resolve(property.expression).flatMap((r) =>
          get(r, key, read),
        )
        found.push(...spread.filter((r) => !r.absent))
        if (!spread.some((r) => r.absent)) return found
        continue
      }
      if (ts.isComputedPropertyName(property.name)) {
        const { expression } = property.name
        if (!ts.isStringLiteralLike(expression)) {
          found.push(unknown(property))
          continue
        }
        if (expression.text !== key) continue
      } else if (property.name.text !== key) continue
      if (ts.isPropertyAssignment(property))
        return [...found, ...read(property.initializer)]
      if (ts.isShorthandPropertyAssignment(property))
        return [...found, ...read(property.name)]
      // A method or a getter.
      return [
        ...found,
        read === resolve ? unknown(property) : { node: property },
      ]
    }
    return [...found, ABSENT]
  }

  /** A literal's value; an object, array or pattern gives its own text. */
  function literal(ref) {
    const { node } = ref
    if (!node || ref.device) return undefined
    if (ts.isStringLiteralLike(node)) return node.text
    if (ts.isNumericLiteral(node)) return Number(node.text)
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false
    if (node.kind === ts.SyntaxKind.NullKeyword) return null
    return { text: quote(node) }
  }

  const follow = (refs, keys) =>
    keys.reduce((found, key) => found.flatMap((ref) => get(ref, key)), refs)

  /** What a file's config object is. */
  function root(path) {
    const source = open(path)
    if (source.scriptKind === ts.ScriptKind.JSON)
      return source.statements.length > 0
        ? resolve(source.statements[0].expression)
        : [ABSENT]
    const config = exported(path, 'default')
    if (!config)
      throw new Error(
        `${path.slice(app.length + 1)} has no default export, so its settings cannot be read`,
      )
    return ts.isArrowFunction(config) || ts.isFunctionExpression(config)
      ? returned(config, [])
      : resolve(config)
  }

  /** The elements of an array; an entry that cannot be read is `unknown`. */
  function elements(refs) {
    return refs.flatMap((ref) => {
      if (ref.absent) return []
      if (ref.unknown) return [ref]
      if (!ref.node || !ts.isArrayLiteralExpression(ref.node))
        return [unknown(ref.node ?? ref.merge.node)]
      return ref.node.elements.flatMap((element) =>
        ts.isSpreadElement(element)
          ? elements(resolve(element.expression))
          : resolve(element),
      )
    })
  }

  /** Every call in a file of a function `test({ name, from })` accepts. */
  function calls(path, test) {
    const found = []
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        let callee = node.expression
        while (ts.isCallExpression(callee)) callee = callee.expression
        if (ts.isIdentifier(callee)) {
          const imported = importOf(callee)
          if (
            test({ name: imported?.name ?? callee.text, from: imported?.from })
          )
            found.push(node)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(open(path))
    return found
  }

  return {
    calls,
    elements,
    follow,
    isObject,
    literal,
    /** What each object holds under `key`, unread: a component is only there or not. */
    present: (refs, key) => refs.flatMap((ref) => get(ref, key, asWritten)),
    resolve,
    root,
  }
}
