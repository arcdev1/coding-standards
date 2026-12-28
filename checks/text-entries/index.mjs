// The app's own texts, and how the steps use them (§11.1).
//
// A step may find and assert by a text that the app keeps in one place. Two things then
// have to hold: no such text is empty, because an assertion on '' passes on every page,
// and legal text is quoted, because an assertion by its constant passes whatever the
// constant says. The app's own TypeScript parses the source. Nothing is run, so a value
// that only a run could tell is taken as unknown.
// A finding's `at` is `<file>#<name of the text>`, which no other line moves.

import { NOT_PRODUCTION, unlistedTexts } from './legal-net.mjs'
import { appTypeScript, exists, makeSource } from './source.mjs'
import { hasWord, isLocator, makeReader } from './values.mjs'

const QUOTED = 'standards/legal-text-quoted'
const UNLISTED = 'standards/legal-text-unlisted'
const EMPTY = 'standards/text-entry-empty'
const UNNAMED = 'standards/text-entry-unnamed'
const SETTINGS = ['legal', 'texts', 'notLegal', 'legalMark', 'steps']
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
const ASSERTIONS = new Set(['expect', 'assert'])

export function run({ app, settings }) {
  const own = readSettings(settings)
  const ts = appTypeScript(app)
  const source = makeSource({ ts, app })
  const files = textFiles({ source, texts: own.texts })
  const legal = lookUp({ source, app, listed: own.legal, key: 'legal' })
  const notLegal = lookUp({
    source,
    app,
    listed: own.notLegal.map(({ text }) => text),
    key: 'notLegal',
  })

  const stepFiles = own.steps.flatMap((dir) => source.filesUnder(dir))
  const isStep = stepSide({ source, folders: own.steps })
  const reader = makeReader({ source, isStep })
  const steps = readSteps({ source, reader, isStep, stepFiles })
  const isLegal = (part) => legal.some((entry) => entry.covers(part))
  const isSettled = (part) =>
    isLegal(part) || notLegal.some((entry) => entry.covers(part))

  const textPaths = [
    ...new Set([...files, ...legal.map(({ path }) => path)]),
  ].sort()
  const findings = [
    ...quotedFindings({ steps, isLegal }),
    ...unlistedTexts({
      source,
      isLegal,
      isSettled,
      mark: own.legalMark,
    }).map(({ path, name, node, why }) => ({
      rule: UNLISTED,
      at: name ? `${path}#${name}` : path,
      where: placeOf(node),
      why,
    })),
    ...emptyFindings({ source, reader, steps, paths: textPaths }),
    ...unnamedFindings({ steps, isNamed: (path) => textPaths.includes(path) }),
  ]
  return { findings, explain: (fresh) => fresh.map(explain) }
}

function explain({ rule, at, where, name, why }) {
  if (rule === QUOTED)
    return `${where} asserts or finds legal text by its constant ${name}, which passes whatever the text says (${rule}, §11.1). Quote the text word for word in the step or the scenario. Where it holds a name, write the sentence around the name.`
  if (rule === UNLISTED)
    return `${where} reads like legal text: it ${why} (${rule}, §11.1). Add "${at}" to "legal" in the settings of text-entries in .standards.json, or, if it is none, { "text": "${at}", "reason": "…" } to "notLegal".`
  if (rule === EMPTY)
    return `${where} ${name} ${why}, so a step that asserts by it can pass on any page (${rule}, §11.1). Give it words. If it has to be so, add { "rule": "${rule}", "at": "${at}", "reason": "accepted: …" } to "exempt" in standards-baseline.json.`
  return `${where} asserts by ${name}, a text of ${at}, and "texts" does not name that file (${rule}, §11.1). Add it to "texts" in the settings of text-entries in .standards.json, so that the check reads it.`
}

function placeOf(node) {
  const file = node.getSourceFile()
  const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
  return `${file.fileName}:${line + 1}`
}

// ---- settings ----

function readSettings(settings) {
  const unknown = Object.keys(settings).find((key) => !SETTINGS.includes(key))
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". Its settings are ${SETTINGS.join(', ')}`,
    )
  const {
    legal,
    texts = [],
    notLegal = [],
    legalMark,
    steps = ['features'],
  } = settings
  const isNames = (list) =>
    Array.isArray(list) && list.every((n) => n && typeof n === 'string')
  if (!isNames(texts)) throw new Error('its setting "texts" is a list of files')
  if (!isNames(steps) || steps.length === 0)
    throw new Error('its setting "steps" is a list of folders')
  if (legalMark !== undefined && !(legalMark && typeof legalMark === 'string'))
    throw new Error('its setting "legalMark" is the name of a property')
  if (
    !Array.isArray(notLegal) ||
    !notLegal.every((entry) => entry && typeof entry.text === 'string')
  )
    throw new Error(
      'its setting "notLegal" is a list of { "text": "src/a.ts#NAME", "reason": "…" }',
    )
  for (const { text, reason } of notLegal)
    if (!isReason(reason))
      throw new Error(
        `"notLegal" names ${text} without a real reason. Say in three words or more what it is`,
      )
  return { legal: readLegal(legal), texts, notLegal, legalMark, steps }
}

const isReason = (reason) =>
  typeof reason === 'string' &&
  !/^\W*(todo|tbd|fixme)\b/i.test(reason) &&
  (reason.match(/[\p{L}\p{N}]+/gu) ?? []).length >= 3

function readLegal(legal) {
  if (Array.isArray(legal)) {
    if (legal.length === 0)
      throw new Error(
        'its setting "legal" is empty. If the app has no legal text, write "legal": { "none": "why" }',
      )
    const wrong = legal.find((entry) => !entry || typeof entry !== 'string')
    if (wrong !== undefined)
      throw new Error('its setting "legal" is a list of files or file#export')
    return legal
  }
  if (legal === undefined || typeof legal !== 'object' || legal === null)
    throw new Error(
      'name the legal texts of the app in .standards.json, as "text-entries": { "legal": ["src/legal/agreement.ts"] }. If it has none, say why: { "legal": { "none": "the app has no terms and no privacy page" } }',
    )
  if (!isReason(legal.none) || Object.keys(legal).length !== 1)
    throw new Error(
      'its setting "legal" gives no real reason. Say in three words or more why the app has no legal text: { "none": "the app has no terms and no privacy page" }',
    )
  return []
}

/** The files that `texts` names, as `src/order-copy.ts` or `src/**\/*-copy.ts`. */
function textFiles({ source, texts }) {
  const listed = new Map()
  const under = (dir) => {
    if (!listed.has(dir)) listed.set(dir, source.filesUnder(dir))
    return listed.get(dir)
  }
  return texts.flatMap((pattern) => {
    const [folder] = pattern.split('/')
    const test = patternOf(pattern)
    const found =
      folder === pattern || /[*{]/.test(folder)
        ? []
        : under(folder).filter((path) => test.test(path) && !TEST.test(path))
    if (found.length === 0)
      throw new Error(`"texts" has ${pattern}, which matches no file`)
    return found
  })
}

function patternOf(pattern) {
  const parts = pattern.split(/(\*\*\/|\*|\{[^{}]*\})/)
  const text = parts.map((part) => {
    if (part === '**/') return '(?:[^/]+/)*'
    if (part === '*') return '[^/]*'
    const quoted = part.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')
    return part.startsWith('{')
      ? `(?:${quoted.slice(2, -2).split(',').join('|')})`
      : quoted
  })
  return new RegExp(`^${text.join('')}$`)
}

/**
 * Each entry of a list, `file`, `file#name` or `file#name.part`, as { path, covers }. A
 * name that is covered in part counts, because it holds that part.
 */
function lookUp({ source, app, listed, key }) {
  return listed.map((entry) => {
    const [path, named] = entry.split('#')
    if (/[*{]/.test(path))
      throw new Error(
        `"${key}" has the pattern ${entry}. Name each file, so that a new legal text shows in the settings`,
      )
    if (!exists(app, path) || !/\.([cm]?[jt]sx?|json)$/.test(path))
      throw new Error(`"${key}" names ${path}, and there is no such text file`)
    if (named === undefined)
      return { path, covers: (part) => part.path === path }
    const [name, ...inside] = named.split('.')
    const { own } = source.parse(path)
    const found =
      source.exported(path, name) ??
      (own.has(name) ? { path, node: own.get(name) } : undefined)
    if (!found || !hasPart({ source, node: found.node, inside }))
      throw new Error(`"${key}" names ${entry}, and ${path} has no ${named}`)
    const nodeOf = source.parse(found.path).own
    return {
      path: found.path,
      covers(part) {
        const [top, ...rest] = (part.name ?? '').split('.')
        return (
          part.path === found.path &&
          nodeOf.get(top) === found.node &&
          inside.slice(0, rest.length).every((step, i) => step === rest[i])
        )
      },
    }
  })
}

function hasPart({ source, node, inside }) {
  if (inside.length === 0) return true
  const reader = makeReader({ source, isStep: () => true })
  const value = source.ts.isVariableDeclaration(node) ? node.initializer : node
  return Boolean(value) && reader.valueOf(value, inside).length > 0
}

// ---- the steps ----

/** Whether a file is step code: in a steps folder, outside src/, or a page helper in it. */
function stepSide({ source, folders }) {
  const known = new Map()
  const judge = (path) =>
    folders.some((dir) => path.startsWith(`${dir}/`)) ||
    !path.startsWith('src/') ||
    (!path.endsWith('.json') &&
      /from ['"](@playwright\/test|playwright(-bdd)?)['"]/.test(
        source.read(path),
      ))
  return (path) => {
    if (!known.has(path)) known.set(path, judge(path))
    return known.get(path)
  }
}

/**
 * Every value that step code asserts by, or finds something by: [{ node, value }]. The
 * value may reach the assertion through the parameter of a helper; it then counts where
 * the helper is called.
 */
function readSteps({ source, reader, isStep, stepFiles }) {
  const { ts, parse, fileOf } = source
  const paths = new Set(stepFiles.filter((path) => !path.endsWith('.json')))
  // A Set also visits what is added to it during the walk.
  for (const path of paths)
    for (const { from } of importsOf(parse(path))) {
      const file = fileOf(from, path)
      if (file && !file.endsWith('.json') && isStep(file)) paths.add(file)
    }

  const calls = []
  const methods = new Map()
  const visit = (node) => {
    if (ts.isCallExpression(node)) calls.push(node)
    if (
      (ts.isMethodDeclaration(node) ||
        (ts.isPropertyAssignment(node) &&
          ts.isFunctionLike(node.initializer))) &&
      node.name.text
    ) {
      const fn = ts.isMethodDeclaration(node) ? node : node.initializer
      methods.set(node.name.text, [...(methods.get(node.name.text) ?? []), fn])
    }
    ts.forEachChild(node, visit)
  }
  for (const path of paths) visit(parse(path).file)

  const uses = []
  // Function → the parameters, and the parts of them, that it asserts by.
  const sinks = new Map()
  const use = ({ node, args }) => {
    for (const { arg, path } of args)
      for (const part of reader.valueOf(arg, path)) {
        uses.push({ node, part })
        for (const { declaration, path: inside } of part.params) {
          const fn = declaration.parent
          if (!sinks.has(fn)) sinks.set(fn, new Map())
          const index = fn.parameters.indexOf(declaration)
          sinks.get(fn).set([index, ...inside].join('\0'), {
            index,
            path: inside,
          })
        }
      }
  }
  const all = (node) => node.arguments.map((arg) => ({ arg, path: [] }))
  for (const node of calls)
    if (isLocator({ ts, node }) || isAssertion({ source, node }))
      use({ node, args: all(node) })

  // A helper that passes its parameter to another helper is found on the next round.
  const functionsOf = makeFunctionsOf({ source, isStep, methods })
  const done = new Set()
  for (let size = -1; size !== done.size;) {
    size = done.size
    for (const node of calls)
      for (const fn of functionsOf(node.expression))
        for (const [key, { index, path }] of sinks.get(fn) ?? []) {
          const id = `${node.getSourceFile().fileName}:${node.pos}:${node.end}:${fn.pos}:${key}`
          if (done.has(id)) continue
          done.add(id)
          const arg = node.arguments[index]
          if (arg) use({ node, args: [{ arg, path }] })
        }
  }
  return uses.map((entry) => ({ ...entry, whole: outermost({ ts, ...entry }) }))
}

const importsOf = ({ imports, exports, stars }) => [
  ...imports,
  ...[...exports.values()].filter(({ from }) => from),
  ...stars.map((from) => ({ from })),
]

/**
 * `expect(…).not.toHaveText(…)`, `expect.poll(…)` and `assert.equal(…)`, at any link, and
 * under another name that an import gives them.
 */
function isAssertion({ source: { ts, declarationsOf }, node }) {
  let at = node.expression
  while (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at))
    at = at.expression
  if (!ts.isIdentifier(at)) return false
  const [declaration] = declarationsOf(at)
  const imported =
    declaration && ts.isImportSpecifier(declaration)
      ? declaration.propertyName
      : undefined
  return ASSERTIONS.has((imported ?? at).text)
}

/** The whole statement-like expression, so a text named twice in it counts once. */
function outermost({ ts, node }) {
  let whole = node
  for (
    let at = node;
    at && !ts.isStatement(at) && !ts.isFunctionLike(at);
    at = at.parent
  )
    if (ts.isCallExpression(at)) whole = at
  return whole
}

/** The step functions that a call may lead to. */
function makeFunctionsOf({ source, isStep, methods }) {
  const { ts, declarationsOf, exported, fileOf } = source
  const asFunction = (node) => {
    const value = ts.isVariableDeclaration(node) ? node.initializer : node
    return value && ts.isFunctionLike(value) ? [value] : []
  }
  const known = new Map()
  const find = (callee) => {
    // The object of a method is not known here, so every method of that name counts.
    if (ts.isPropertyAccessExpression(callee)) {
      const name = callee.name.text
      const { expression: object } = callee
      const [space] = ts.isIdentifier(object) ? declarationsOf(object) : []
      if (space && ts.isNamespaceImport(space)) {
        const file = fileOf(
          space.parent.parent.moduleSpecifier.text,
          callee.getSourceFile().fileName,
        )
        const found = file && isStep(file) && exported(file, name)
        return found ? asFunction(found.node) : []
      }
      return methods.get(name) ?? []
    }
    if (!ts.isIdentifier(callee)) return []
    return declarationsOf(callee).flatMap((declaration) => {
      if (!ts.isImportSpecifier(declaration) && !ts.isImportClause(declaration))
        return asFunction(declaration)
      const { moduleSpecifier } = ts.findAncestor(
        declaration,
        ts.isImportDeclaration,
      )
      const file = fileOf(moduleSpecifier.text, callee.getSourceFile().fileName)
      const name = ts.isImportClause(declaration)
        ? 'default'
        : (declaration.propertyName ?? declaration.name).text
      const found = file && isStep(file) && exported(file, name)
      return found ? asFunction(found.node) : []
    })
  }
  return (callee) => {
    if (!known.has(callee)) known.set(callee, find(callee))
    return known.get(callee)
  }
}

// ---- the rules ----

const isSentence = ({ text }) => /\p{L}.*\s.*\p{L}/su.test(text)

function quotedFindings({ steps, isLegal }) {
  const found = new Map()
  for (const { node, part, whole } of steps)
    for (const entry of part.via) {
      // A version, a count or a single word is not the text itself.
      if (!isSentence(entry) && !entry.hole) continue
      if (!isLegal({ path: entry.file, name: entry.name })) continue
      const { fileName } = node.getSourceFile()
      const at = `${fileName}#${entry.seen}`
      const key = `${at}#${whole.pos}`
      if (!found.has(key))
        found.set(key, {
          rule: QUOTED,
          at,
          where: placeOf(node),
          name: entry.seen,
        })
    }
  return [...found.values()]
}

function unnamedFindings({ steps, isNamed }) {
  const found = new Map()
  for (const { node, part } of steps)
    for (const seen of new Set(part.via.map((entry) => entry.seen))) {
      const passed = part.via.filter((entry) => entry.seen === seen)
      if (passed.some(({ file }) => isNamed(file))) continue
      const text = passed.findLast(isSentence)
      if (!text || NOT_PRODUCTION.test(text.file) || found.has(text.file))
        continue
      found.set(text.file, {
        rule: UNNAMED,
        at: text.file,
        where: placeOf(node),
        name: seen,
      })
    }
  return [...found.values()]
}

/**
 * The texts that have no word, or may have none: each one the files hold, and each one
 * that a step asserts by and that the check cannot read.
 */
function emptyFindings({ source, reader, steps, paths }) {
  const { ts, parse } = source
  const findings = []
  const unread = new Map()
  for (const { part } of steps)
    for (const entry of part.via) {
      if (!paths.includes(entry.file)) continue
      if (part.nothing || part.neverEmpty) continue
      // The words may be its own, or what the step gave it.
      if (!entry.hole || hasSureWord(entry.text) || hasSureWord(part.text))
        continue
      const at = `${entry.file}#${entry.name}`
      if (!unread.has(at))
        unread.set(at, {
          rule: EMPTY,
          at,
          where: placeOf(entry.node),
          name: entry.name,
          why: whyEmpty(part),
        })
    }
  const unwrap = (node) =>
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
      ? unwrap(node.expression)
      : node

  const walk = ({ node: wrapped, names, root }) => {
    const node = unwrap(wrapped)
    const inside = (part, name) =>
      walk({
        node: part,
        names: name === undefined ? names : [...names, name],
        root,
      })
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) inside(property.expression)
        else if (ts.isPropertyAssignment(property))
          inside(property.initializer, property.name.text ?? '[…]')
        else if (ts.isShorthandPropertyAssignment(property))
          inside(property.name, property.name.text)
        else inside(property, property.name?.text)
      }
      return
    }
    if (ts.isArrayLiteralExpression(node))
      return node.elements.forEach((element, i) =>
        inside(ts.isSpreadElement(element) ? element.expression : element, i),
      )
    if (ts.isFunctionLike(node) && !givesText({ ts, node })) return
    if (ts.isIdentifier(node)) {
      const [declaration] = source.declarationsOf(node)
      const isLocal = declaration && ts.isVariableDeclaration(declaration)
      // A list or an object by its name is read there; one from elsewhere is not its own.
      if (isLocal && declaration.initializer)
        return inside(declaration.initializer)
      if (!declaration || !ts.isParameter(declaration)) return
    }
    if (ts.isNewExpression(node) || ts.isClassLike(node)) return
    // makeCopy({ … }): the texts are in what it is given.
    if (ts.isCallExpression(node)) {
      const shapes = node.arguments.filter(ts.isObjectLiteralExpression)
      if (shapes.length > 0) return shapes.forEach((shape) => inside(shape))
    }
    const bad = reader.valueOf(node).find(isEmptyPart)
    if (bad)
      findings.push({
        rule: EMPTY,
        at: `${root.path}#${names.join('.')}`,
        where: placeOf(node),
        name: names.join('.'),
        why: whyEmpty(bad),
      })
  }

  for (const path of paths) {
    const { json, own, exports } = parse(path)
    const root = { path }
    if (json) walk({ node: json, names: [], root })
    else
      for (const [name, { name: local, from }] of exports) {
        const declaration = !from && own.get(local)
        if (!declaration) continue
        const node = ts.isVariableDeclaration(declaration)
          ? declaration.initializer
          : declaration
        if (node && !ts.isEnumDeclaration(node))
          walk({ node, names: [name], root })
      }
  }
  const known = new Set(findings.map(({ at }) => at))
  return [
    ...findings,
    ...[...unread.values()].filter(({ at }) => !known.has(at)),
  ]
}

/** Whether a function can give a text, by the type it says it returns. */
function givesText({ ts, node: { type } }) {
  if (!type) return true
  const { SyntaxKind } = ts
  const isOther = (part) =>
    [
      SyntaxKind.BooleanKeyword,
      SyntaxKind.NumberKeyword,
      SyntaxKind.VoidKeyword,
      SyntaxKind.UndefinedKeyword,
      SyntaxKind.TypePredicate,
    ].includes(part.kind)
  return ts.isUnionTypeNode(type)
    ? !type.types.every((part) => isOther(part) || ts.isLiteralTypeNode(part))
    : !isOther(type)
}

const INVISIBLE = /[\s\u200b-\u200d\u2060\ufeff]/gu

function isEmptyPart(part) {
  if (part.nothing || part.neverEmpty) return false
  if (!part.hole && !SLOT.test(part.text))
    return part.text.replace(INVISIBLE, '') === ''
  // What the check cannot read counts only where a step asserts by it.
  return (part.built || !part.hole) && !hasSureWord(part.text)
}

function whyEmpty({ text, hole, why }) {
  if (!hole && !SLOT.test(text)) return 'is empty'
  if (hole && why && !/^\w+$/.test(why))
    return `is a text that the check cannot read (${why})`
  return 'has no fixed word, so an empty value makes it empty'
}

const SLOT = /\{[^{}]*\}/
const TAG = /<\/?\w+\/?>/g

/**
 * Whether a message has a word whatever is filled in, in the forms that i18n libraries
 * share: {name}, <b>…</b>, and {n, plural, one {…} other {…}}, where each branch needs one.
 */
function hasSureWord(message) {
  const { outside, slots } = slotsOf(message.replace(TAG, ''))
  if (hasWord(outside)) return true
  return slots.some((slot) => {
    const [, branches] =
      slot.match(/^\s*\w+\s*,\s*(?:plural|select|selectordinal)\s*,(.*)$/s) ??
      []
    return branches && slotsOf(branches).slots.every(hasSureWord)
  })
}

/** The outer {…} of a message, and the text that is in none. */
function slotsOf(message) {
  const slots = []
  let outside = ''
  let depth = 0
  for (const char of message) {
    if (char === '{' && depth++ === 0) slots.push('')
    else if (char === '}' && depth > 0 && --depth === 0) continue
    else if (depth === 0) outside += char
    else slots[slots.length - 1] += char
  }
  return { outside, slots }
}
