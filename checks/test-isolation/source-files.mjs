// The app's own code for a check of the Arcnovus coding standard: which files there are,
// each one parsed, and where an import or a name leads.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/source-files.mjs there, and `pnpm build`
// copies it into the folder of each check that lists it in its check.json.

import { readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'

import ts from 'typescript'

import { gitIgnored } from './git-ignored.mjs'

const SKIPPED = ['node_modules', 'standards', 'dist', 'coverage']
// What a test run or a build leaves outside src/, where git may not ignore it.
const LEFTOVER =
  /^(playwright-report|test-results|blob-report|storybook-static|(dist|coverage)-.*)$/
const CODE = /(?<!\.d)\.[cm]?[jt]sx?$/

export const isTest = (path) =>
  /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|__mocks__|__fixtures__)\/|^src\/test\//.test(
    path,
  )

/**
 * `files(pattern)`, `open(path)`, `leadsTo(from, importer)`, `closure(path)` and
 * `declarationOf(name, path)`. Every path is from `app`, with forward slashes.
 */
export function sourceReader(app) {
  const { ignores } = gitIgnored(app)
  const walk = (folder) =>
    readdirSync(join(app, folder), { withFileTypes: true }).flatMap((entry) => {
      const path = posix.join(folder, entry.name)
      if (entry.name.startsWith('.') || SKIPPED.includes(entry.name)) return []
      if (!entry.isDirectory()) return ignores(path) ? [] : [path]
      return LEFTOVER.test(entry.name) ? [] : walk(path)
    })
  const all = walk('').sort()

  const parsed = new Map()
  const text = (path) => readFileSync(join(app, path), 'utf8')
  const open = (path) => {
    if (!parsed.has(path))
      parsed.set(
        path,
        ts.createSourceFile(path, text(path), ts.ScriptTarget.Latest, true),
      )
    return parsed.get(path)
  }

  const { config = {} } = ts.readConfigFile(
    join(app, 'tsconfig.json'),
    ts.sys.readFile,
  )
  const options = {
    ...ts.parseJsonConfigFileContent(
      config,
      { ...ts.sys, readDirectory: () => [] },
      app,
    ).options,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    noEmit: true,
    allowJs: true,
  }
  /** The app's file that an import leads to. Undefined for a package. */
  const leadsTo = (from, importer) => {
    const found = ts.resolveModuleName(
      from,
      join(app, importer),
      options,
      ts.sys,
    ).resolvedModule?.resolvedFileName
    if (!found) return undefined
    const path = relative(app, found).split(sep).join('/')
    return CODE.test(path) && !/(^|\/)node_modules\/|^\.\./.test(path)
      ? path
      : undefined
  }

  /** What a file imports, as [{ from, path, names }], a name as { local, original }. */
  const importsOf = (path) =>
    open(path).statements.flatMap((statement) => {
      const { moduleSpecifier, importClause } = statement
      if (!moduleSpecifier) return []
      const from = moduleSpecifier.text
      const bindings = importClause?.namedBindings ?? statement.exportClause
      const names = (bindings?.elements ?? []).map((one) => ({
        local: one.name.text,
        original: (one.propertyName ?? one.name).text,
      }))
      if (importClause?.name)
        names.push({ local: importClause.name.text, original: 'default' })
      return [{ from, path: leadsTo(from, path), names }]
    })

  /** The file and every file of the app that it imports, directly or not. */
  const closure = (path) => {
    // A Set also visits what is added to it during the walk.
    const reached = new Set([path])
    for (const one of reached)
      for (const { path: next } of importsOf(one)) if (next) reached.add(next)
    return [...reached]
  }

  /** What a name in a file stands for, as { node, path }, through imports. */
  const declarationOf = (name, path, depth = 0) => {
    let node
    const visit = (one) => {
      if (node) return
      if (
        (ts.isFunctionDeclaration(one) || ts.isVariableDeclaration(one)) &&
        one.name?.getText() === name
      )
        node = one
      else ts.forEachChild(one, visit)
    }
    visit(open(path))
    if (node) return { node, path }
    if (depth > 4) return undefined
    for (const { path: next, names } of importsOf(path)) {
      const found = names.find(({ local }) => local === name)
      if (next && found) return declarationOf(found.original, next, depth + 1)
    }
    return undefined
  }

  return {
    files: (pattern) => all.filter((path) => pattern.test(path)),
    text,
    open,
    importsOf,
    leadsTo,
    closure,
    declarationOf,
    options,
  }
}

/** Every node of `root` that `test` accepts, `root` itself included. */
export function nodesIn(root, test) {
  const found = []
  const visit = (node) => {
    if (test(node)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return found
}

/** The property `name` of an object literal, its value, or undefined. */
export const valueOf = (object, name) => {
  const property = object.properties.find(
    (one) => one.name && one.name.getText().replace(/['"]/g, '') === name,
  )
  if (!property) return undefined
  if (ts.isPropertyAssignment(property)) return property.initializer
  return ts.isShorthandPropertyAssignment(property) ? property.name : property
}
