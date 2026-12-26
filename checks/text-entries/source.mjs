// The app's files, their syntax trees, and where a name in them is declared.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, sep } from 'node:path'
import { gitIgnored } from './git-ignored.mjs'

const SCRIPT = /(?<!\.d)\.[cm]?[jt]sx?$/
/** An import that leads to no text of the app, and that TypeScript does not resolve. */
const ASSET =
  /\?|\.(s?css|svg|png|jpe?g|webp|avif|gif|ico|woff2?|pdf|html|mdx?|txt|wasm)$/

export function appTypeScript(app) {
  let ts
  try {
    ts = createRequire(join(app, 'package.json'))('typescript')
  } catch (err) {
    throw new Error(
      `it reads the source with the app's own typescript, which does not load (${err.code ?? err.message}): run \`pnpm install\``,
    )
  }
  if (typeof ts.createSourceFile !== 'function')
    throw new Error(
      `typescript ${ts.version} has no JavaScript API to parse with: install a version that has`,
    )
  return ts
}

/** Every script and JSON file under `dir`, but no dot folder, node_modules or build output. */
function filesUnder({ app, dir, ignores }) {
  let names
  try {
    names = readdirSync(join(app, dir))
  } catch (err) {
    throw new Error(`the folder ${dir} cannot be read (${err.code})`)
  }
  return names.sort().flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return []
    const path = `${dir}/${name}`
    if (statSync(join(app, path)).isDirectory())
      return filesUnder({ app, dir: path, ignores })
    if (ignores(path)) return []
    return SCRIPT.test(name) || name.endsWith('.json') ? [path] : []
  })
}

export function makeSource({ ts, app }) {
  // What a build wrote is there on one machine and not on another.
  const { ignores } = gitIgnored(app)
  const texts = new Map()
  const read = (path) => {
    if (!texts.has(path)) texts.set(path, readText(app, path))
    return texts.get(path)
  }
  const modules = new Map()
  /** A file's tree, its top-level names and its exports. */
  const parse = (path) => {
    if (!modules.has(path))
      modules.set(path, parseModule({ ts, path, text: read(path) }))
    return modules.get(path)
  }
  const fileOf = moduleResolver({ ts, app })
  const scopes = new Map()

  /** The declarations a name has where `id` stands, from the inside out. */
  function declarationsOf(id) {
    for (let at = id.parent; at; at = at.parent) {
      if (!scopes.has(at)) scopes.set(at, namesIn({ ts, node: at }))
      const found = scopes.get(at)?.get(id.text)
      if (found) return found
    }
    return []
  }

  /**
   * Where a module declares its export `name`, through any file that passes it on:
   * { path, name, node }. Undefined when a package declares it, or nothing does.
   */
  function exported(path, name, seen = new Set()) {
    if (seen.has(`${path}#${name}`)) return
    seen.add(`${path}#${name}`)
    const { exports, stars, own, json } = parse(path)
    if (json) return name === 'default' ? { path, name, node: json } : undefined
    const passed = exports.get(name)
    if (passed?.from) {
      const file = fileOf(passed.from, path)
      return file && passed.name !== '*'
        ? exported(file, passed.name, seen)
        : undefined
    }
    const local = passed?.name ?? name
    if (own.has(local)) return { path, name, node: own.get(local) }
    const imported = passed && importOf(parse(path), local)
    if (imported) {
      const file = fileOf(imported.from, path)
      return file && exported(file, imported.name, seen)
    }
    for (const from of stars) {
      const file = fileOf(from, path)
      const found = file && exported(file, name, seen)
      if (found) return found
    }
  }

  return {
    ts,
    app,
    read,
    parse,
    fileOf,
    declarationsOf,
    exported,
    filesUnder: (dir) => filesUnder({ app, dir, ignores }),
  }
}

function readText(app, path) {
  try {
    return readFileSync(join(app, path), 'utf8')
  } catch (err) {
    throw new Error(`${path} cannot be read (${err.code})`)
  }
}

function parseModule({ ts, path, text }) {
  const isJson = path.endsWith('.json')
  const file = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    isJson ? ts.ScriptKind.JSON : undefined,
  )
  const [error] = file.parseDiagnostics ?? []
  if (error) {
    const { line } = file.getLineAndCharacterOfPosition(error.start)
    throw new Error(
      `${path}:${line + 1} does not parse: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`,
    )
  }
  if (isJson)
    return { path, file, json: file.statements[0]?.expression, own: new Map() }

  const own = new Map()
  const exports = new Map()
  const stars = []
  const imports = []
  const isExported = (node) =>
    node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  const isDefault = (node) =>
    node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const { name, namedBindings } = statement.importClause ?? {}
      const from = statement.moduleSpecifier.text
      if (name) imports.push({ local: name.text, name: 'default', from })
      if (namedBindings && ts.isNamespaceImport(namedBindings))
        imports.push({ local: namedBindings.name.text, name: '*', from })
      else
        for (const el of namedBindings?.elements ?? [])
          imports.push({
            local: el.name.text,
            name: (el.propertyName ?? el.name).text,
            from,
          })
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations)
        for (const name of boundNames({ ts, name: d.name })) {
          own.set(name.text, name.parent)
          if (isExported(statement)) exports.set(name.text, { name: name.text })
        }
    } else if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      const name = statement.name?.text ?? 'default'
      own.set(name, statement)
      if (isExported(statement))
        exports.set(isDefault(statement) ? 'default' : name, { name })
    } else if (ts.isExportAssignment(statement)) {
      own.set('default', statement.expression)
      exports.set('default', { name: 'default' })
    } else if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier?.text
      if (!statement.exportClause) stars.push(from)
      else if (ts.isNamedExports(statement.exportClause))
        for (const el of statement.exportClause.elements)
          exports.set(el.name.text, {
            name: (el.propertyName ?? el.name).text,
            from,
          })
      else exports.set(statement.exportClause.name.text, { name: '*', from })
    }
  }
  return { path, file, own, exports, stars, imports }
}

const importOf = (module, local) =>
  module.imports.find((entry) => entry.local === local)

/** The identifiers a declaration binds: one, or those of a pattern. */
function boundNames({ ts, name }) {
  if (ts.isIdentifier(name)) return [name]
  return name.elements.flatMap((el) =>
    ts.isOmittedExpression(el) ? [] : boundNames({ ts, name: el.name }),
  )
}

/** The names a node declares for what is inside it: name → its declarations. */
function namesIn({ ts, node }) {
  const names = new Map()
  const add = (name, declaration) =>
    names.set(name, [...(names.get(name) ?? []), declaration])
  const bind = (pattern) => {
    for (const id of boundNames({ ts, name: pattern })) add(id.text, id.parent)
  }
  const bindList = (list) => {
    if (list && ts.isVariableDeclarationList(list))
      for (const d of list.declarations) bind(d.name)
  }
  if (ts.isFunctionLike(node)) {
    for (const parameter of node.parameters ?? []) bind(parameter.name)
    if (ts.isFunctionExpression(node) && node.name) add(node.name.text, node)
  } else if (
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForStatement(node)
  )
    bindList(node.initializer)
  else if (ts.isCatchClause(node) && node.variableDeclaration)
    bind(node.variableDeclaration.name)
  else if (
    ts.isBlock(node) ||
    ts.isSourceFile(node) ||
    ts.isCaseOrDefaultClause(node)
  )
    for (const statement of node.statements) {
      if (ts.isVariableStatement(statement)) bindList(statement.declarationList)
      else if (
        (ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name
      )
        add(statement.name.text, statement)
      else if (ts.isImportDeclaration(statement)) {
        const { name, namedBindings } = statement.importClause ?? {}
        if (name) add(name.text, statement.importClause)
        if (namedBindings && ts.isNamespaceImport(namedBindings))
          add(namedBindings.name.text, namedBindings)
        else
          for (const el of namedBindings?.elements ?? []) add(el.name.text, el)
      }
    }
  return names.size > 0 ? names : undefined
}

/**
 * Which of the app's files an import names, by its paths and aliases. Undefined for a
 * package. An alias or a relative path that leads nowhere stops the check, because a
 * text behind it would go unread.
 */
function moduleResolver({ ts, app }) {
  const { config = {} } = ts.readConfigFile(
    join(app, 'tsconfig.json'),
    ts.sys.readFile,
  )
  // Only the options are wanted, so no file is listed.
  const host = { ...ts.sys, readDirectory: () => [] }
  const options = {
    ...ts.parseJsonConfigFileContent(config, host, app).options,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    allowJs: true,
    resolveJsonModule: true,
    preserveSymlinks: true,
  }
  const aliases = Object.keys(options.paths ?? {})
    .filter((key) => key !== '*')
    .map((key) => key.replace(/\*.*$/, ''))
  const isOwn = (from) =>
    /^[.#]/.test(from) || aliases.some((alias) => from.startsWith(alias))
  const cache = ts.createModuleResolutionCache(app, (name) => name, options)
  const known = new Map()
  const resolve = (from, importer) => {
    const { resolvedModule } = ts.resolveModuleName(
      from,
      join(app, importer),
      options,
      ts.sys,
      cache,
    )
    const path =
      resolvedModule &&
      relative(app, resolvedModule.resolvedFileName).split(sep).join('/')
    if (path && !/(^|\/)node_modules\//.test(path) && !path.startsWith('../'))
      return SCRIPT.test(path) || path.endsWith('.json') ? path : undefined
    if (!path && isOwn(from) && !ASSET.test(from))
      throw new Error(
        `${importer} imports ${from}, which leads to no file. Generate the file, or correct the import`,
      )
  }
  return (from, importer) => {
    const key = `${importer}\0${from}`
    if (!known.has(key)) known.set(key, resolve(from, importer))
    return known.get(key)
  }
}

export const exists = (app, path) => existsSync(join(app, path))
