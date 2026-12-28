// `import.meta.glob(…)` and an `import()` whose path holds an expression. `import-loops` adds
// them to the imports that dependency-cruiser reports. `dead-code` asks which files a glob
// starts, as knip judges no export of those.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/late-imports.mjs there, and `pnpm build` copies
// it into the folder of each check that lists it in its check.json.

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, posix } from 'node:path'

const SCRIPT = /\.[cm]?[jt]sx?$/
const MAY_HOLD_ONE = /\bimport\s*\(|\bimport\.meta\.glob/

function loadTypeScript(app) {
  const ts = createRequire(join(app, 'package.json'))('typescript')
  if (typeof ts.createSourceFile !== 'function')
    throw new Error(
      `typescript ${ts.version} has no JavaScript API to parse with: install a version that has`,
    )
  return ts
}

/** A pattern as a path from the package's folder, or null when it is none. */
function fromRoot({ source, pattern }) {
  if (/^\.{1,2}\//.test(pattern))
    return posix.join(posix.dirname(source), pattern)
  if (/^[#@~]\//.test(pattern)) return posix.join('src', pattern.slice(2))
  return pattern.startsWith('/') ? pattern.slice(1) : null
}

/** The files of `files` that the patterns of a glob match, without `source` itself. */
function matchesOf({ source, patterns, files }) {
  const at = (pattern) => fromRoot({ source, pattern })
  const wanted = patterns.filter((p) => !p.startsWith('!')).map(at)
  const refused = patterns.filter((p) => p.startsWith('!'))
  const out = refused.map((p) => at(p.slice(1)))
  const isIn = (file, list) => list.some((p) => p && posix.matchesGlob(file, p))
  return files.filter(
    (file) => file !== source && isIn(file, wanted) && !isIn(file, out),
  )
}

/** `raw` or `url` when the options of `import.meta.glob` ask for a file's text or address. */
function textAskedBy({ ts, options }) {
  if (!options || !ts.isObjectLiteralExpression(options)) return undefined
  return options.properties
    .filter(
      (p) =>
        ts.isPropertyAssignment(p) && ['as', 'query'].includes(p.name.text),
    )
    .map((p) => /\b(raw|url)\b/.exec(p.initializer.getText())?.[1])
    .find(Boolean)
}

/** Whether `Object.keys(…)` holds the call, which then names files and loads none. */
function readsNames({ ts, call }) {
  const outer = call.parent
  return (
    ts.isCallExpression(outer) &&
    outer.arguments[0] === call &&
    outer.expression.getText() === 'Object.keys'
  )
}

/**
 * The calls in one file: [{ line, written, patterns, computed, gives }]. `patterns` is null
 * when unknown, `computed` stands for an `import()`, and `gives` is `raw`, `url` or `names`
 * for a glob that loads no file as code.
 */
function callsIn({ ts, source, text }) {
  const file = ts.createSourceFile(source, text, ts.ScriptTarget.Latest, true)
  const calls = []
  const add = ({ node, written, patterns, computed = false, gives }) =>
    calls.push({
      line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      written: written.replace(/\s+/g, ' '),
      patterns,
      computed,
      gives,
    })
  const visit = (node) => {
    ts.forEachChild(node, visit)
    if (!ts.isCallExpression(node)) return
    const [first, options] = node.arguments
    if (!first) return
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      if (ts.isStringLiteralLike(first)) return
      // Vite reads `./x/${name}.ts` as a glob too.
      const pattern = ts.isTemplateExpression(first)
        ? [first.head, ...first.templateSpans.map((s) => s.literal)]
            .map((part) => part.text)
            .join('*')
        : null
      add({
        ...{ node, written: first.getText(), computed: true },
        patterns: pattern && [pattern],
      })
    } else if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isMetaProperty(node.expression.expression) &&
      /^glob(Eager)?$/.test(node.expression.name.text)
    ) {
      const list = ts.isArrayLiteralExpression(first) ? first.elements : [first]
      const literal = list.every(ts.isStringLiteralLike)
      add({
        ...{ node, written: first.getText() },
        patterns: literal ? list.map((e) => e.text) : null,
        gives:
          textAskedBy({ ts, options }) ??
          (readsNames({ ts, call: node }) ? 'names' : undefined),
      })
    }
  }
  visit(file)
  return calls
}

/**
 * Adds to `modules`, read in the package `folder`, the files that a glob or a computed
 * `import()` leads to, each marked `late`. `unknown` lists the calls that lead to no
 * file this check can name: [{ source, line, written }].
 */
export function addLateImports({ app, folder, modules }) {
  const files = modules.map((m) => m.source).filter((f) => SCRIPT.test(f))
  let ts
  const unknown = []
  const added = modules.map((module) => {
    const { source, dependencies } = module
    if (!SCRIPT.test(source) || source.startsWith('../')) return module
    const file = join(app, folder, source)
    // One that is not there is an import that leads to no file: index.mjs reports it.
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (!MAY_HOLD_ONE.test(text)) return module
    ts ??= loadTypeScript(app)
    const calls = callsIn({ ts, source, text }).filter(({ gives }) => !gives)
    const late = calls.flatMap((call) => {
      const { line, written, patterns } = call
      const found = patterns ? matchesOf({ source, patterns, files }) : []
      // A glob may match no script: `*.md` leads to none.
      if (!patterns || (call.computed && found.length === 0))
        unknown.push({ source, line, written })
      return found.map((resolved) => ({
        ...{ resolved, module: written, line, late: true },
        dependencyTypes: [],
      }))
    })
    return { source, dependencies: [...dependencies, ...late] }
  })
  return { modules: added, unknown }
}

/** Whether a pattern takes in a file of any name in any folder of src/. */
const takesAll = ({ source, pattern }) =>
  ['ts', 'tsx', 'js', 'jsx'].some(
    (ending) =>
      matchesOf({ source, patterns: [pattern], files: [`src/a/b.${ending}`] })
        .length > 0,
  )

/**
 * The files of `files` that a glob in one of `sources` starts, as knip counts them: it reads
 * the pattern alone, and passes over a glob for the text of a file. Every path is from the
 * package's `folder`. A pattern for all of src/ starts none, so it excuses nothing.
 */
export function startedByGlob({ app, folder, sources, files }) {
  let ts
  return sources.flatMap((source) => {
    const text = readFileSync(join(app, folder, source), 'utf8')
    if (!/\bimport\.meta\.glob/.test(text)) return []
    ts ??= loadTypeScript(app)
    return callsIn({ ts, source, text })
      .filter((call) => call.patterns && !call.computed && call.gives !== 'raw')
      .flatMap(({ patterns }) =>
        matchesOf({
          source,
          patterns: patterns.filter(
            (pattern) => !takesAll({ source, pattern }),
          ),
          files,
        }),
      )
  })
}
