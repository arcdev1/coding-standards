// What the accessibility rules read: the code of the two checks, and the stylesheet.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

export const BROWSER_CHECK = 'features/steps/a11y.ts'
export const TOKEN_TEST = 'src/styles.contrast.test.ts'
export const STYLES = 'src/styles.css'
const SCRIPT = /(?<!\.d)\.[cm]?[jt]sx?$/

const isFile = (path) => existsSync(path) && statSync(path).isFile()

export function filesUnder(app, folder) {
  if (!existsSync(join(app, folder))) return []
  return readdirSync(join(app, folder), { recursive: true })
    .map((path) => posix.join(folder, path.replaceAll('\\', '/')))
    .filter((path) => !path.includes('node_modules/') && SCRIPT.test(path))
    .filter((path) => isFile(join(app, path)))
    .sort()
}

/** The file of the app that an import names, or undefined for a package. */
function resolve(app, from, name) {
  const path = name.startsWith('.')
    ? posix.join(posix.dirname(from), name)
    : /^[#@~]\//.test(name)
      ? posix.join('src', name.slice(2))
      : undefined
  if (path === undefined) return undefined
  const bare = path.replace(/\.[cm]?jsx?$/, '')
  return [
    path,
    ...[bare, `${path}/index`].flatMap((stem) =>
      ['.ts', '.tsx', '.mts', '.js', '.mjs'].map((end) => stem + end),
    ),
  ].find((one) => isFile(join(app, one)))
}

/** What the code of one file names. A comment names nothing. */
function factsOf(ts, app, path) {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(app, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const facts = { path, source, names: new Set(), texts: [], imports: [] }
  const visit = (node) => {
    if (ts.isIdentifier(node)) facts.names.add(node.text)
    if (ts.isNumericLiteral(node)) facts.texts.push(node.text)
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node) ||
      node.kind === ts.SyntaxKind.RegularExpressionLiteral
    )
      facts.texts.push(node.text)
    if (ts.isThrowStatement(node)) facts.names.add('throw')
    if (ts.isTemplateExpression(node)) facts.names.add('${}')
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(source) === 'auto' &&
      node.initializer.kind === ts.SyntaxKind.TrueKeyword
    )
      facts.names.add('auto: true')
    const from =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined
    if (from && ts.isStringLiteralLike(from)) facts.imports.push(from.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return facts
}

/** Some files read as one: does the code name this, or write that? */
export function together(files) {
  const names = new Set(files.flatMap((file) => [...file.names]))
  const texts = files.flatMap((file) => file.texts)
  return {
    files,
    paths: files.map(({ path }) => path),
    imports: files.flatMap((file) => file.imports),
    texts,
    /** A name in the code, or in code that a string holds. */
    names: (...any) =>
      any.some(
        (name) => names.has(name) || texts.some((text) => text.includes(name)),
      ),
    /** True when a text holds `word` as a whole word. */
    writes: (word) =>
      texts.some((text) => text.split(/[^\w-]+/).includes(word)),
  }
}

export function makeReader({ ts, app }) {
  const known = new Map()
  const factsAt = (path) => {
    if (!known.has(path)) known.set(path, factsOf(ts, app, path))
    return known.get(path)
  }
  /** A file and all the files of the app that it imports. */
  const withImports = (paths) => {
    const seen = new Set(paths)
    for (const path of seen)
      for (const name of factsAt(path).imports) {
        const file = resolve(app, path, name)
        if (file && SCRIPT.test(file)) seen.add(file)
      }
    return [...seen]
  }
  return { factsAt, withImports, resolve: (...of) => resolve(app, ...of) }
}

/**
 * The browser check: its file, what that imports, and the steps files that import it, where
 * the hook and the fixture may stand. Undefined when no steps file uses axe.
 */
export function browserCheck({ app, reader, folder }) {
  const steps = filesUnder(app, folder)
  const usesAxe = (path) =>
    reader.factsAt(path).imports.some((name) => /^@?axe-/.test(name))
  const main = isFile(join(app, BROWSER_CHECK))
    ? [BROWSER_CHECK]
    : [...steps, ...filesUnder(app, 'src/test')].filter(usesAxe)
  if (main.length === 0) return undefined
  const importers = steps.filter((path) =>
    reader
      .factsAt(path)
      .imports.some((name) => main.includes(reader.resolve(path, name))),
  )
  const paths = [...new Set([...reader.withImports(main), ...importers])]
  const others = steps.filter((path) => !paths.includes(path))
  return {
    at: main[0],
    code: together(paths.map(reader.factsAt)),
    otherSteps: together(others.map(reader.factsAt)),
  }
}

/** The rules of a stylesheet, as { selectors, media, values }, its own imports in place. */
export function readStyles(app, path = STYLES) {
  if (!isFile(join(app, path))) return undefined
  const text = readFileSync(join(app, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(
      /@import\s+(?:url\()?['"](\.[^'"]+\.css)['"][^;]*;/g,
      (_, name) => {
        const file = join(app, posix.dirname(path), name)
        return isFile(file)
          ? readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
          : ''
      },
    )
  const rules = []
  const open = [{ head: '', values: new Map() }]
  let part = ''
  const declare = () => {
    const [, name, value] = part.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+)$/) ?? []
    if (name) open.at(-1).values.set(name, value.trim())
    part = ''
  }
  for (const char of text)
    if (char === '{') {
      open.push({ head: part.trim(), values: new Map() })
      part = ''
    } else if (char === '}') {
      declare()
      if (open.length === 1) continue
      const { head, values } = open.pop()
      rules.push({
        selectors: head.split(',').map((one) => one.trim()),
        media: open.map((one) => one.head).join(' '),
        values,
      })
    } else if (char === ';') declare()
    else part += char
  return rules
}

/** The name of the theme that a rule sets tokens for, or undefined when it sets none. */
export function themeOf({ selectors, media, values }) {
  if (values.size === 0) return undefined
  for (const selector of selectors) {
    const [, name] =
      selector.match(
        /^(?::root|html)?(?:\.|\[data-(?:theme|mode)=['"]?)(dark|light|theme-[\w-]+|(?<==['"]?)[\w-]+)['"]?\]?$/,
      ) ?? []
    if (name) return name
  }
  if (!selectors.some((one) => /^(:root|html|@theme.*)$/.test(one)))
    return undefined
  return /prefers-color-scheme:\s*dark/.test(media) ? 'dark' : 'light'
}
