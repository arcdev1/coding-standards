// Which tests a config of Vitest or Playwright chooses to run. The file is read as text. A
// value that cannot be read is compared by its text and by all that it names, so that a
// change of it is still seen.
import { cut, inside, statementsOf, textOf, tokensOf } from './code.mjs'
import { contentOf } from './text.mjs'

// From the option lists of Vitest 4.1 and Playwright 1.64. `more` holds what adds tests
// when it grows, and `fewer` what takes them away.
const OPTIONS = {
  vitest: {
    more: ['include', 'includeSource', 'forceRerunTriggers'],
    fewer: ['exclude', 'cliExclude'],
    other: [
      ...['dir', 'root', 'testNamePattern', 'related', 'changed', 'shard'],
      ...['project', 'tagsFilter', 'listTags', 'standalone', 'mergeReports'],
      ...['runner', 'extends', 'workspace', 'browser', 'tags'],
    ],
  },
  playwright: {
    more: ['testMatch', 'grep', 'dependencies'],
    fewer: ['testIgnore', 'grepInvert'],
    other: [
      'testDir',
      'shard',
      'respectGitIgnore',
      'repeatEach',
      'default',
      'teardown',
    ],
  },
}
// Folders that hold no tests of the app. The tool leaves them out by itself.
const NO_TESTS = /^'(\*\*\/)?(node_modules|dist|\.git)(\/\*\*)?'$/
const TYPECHECK = ['enabled', 'only', 'include', 'exclude']
const HELPERS = /^(defineConfig|defineProject|defineWorkspace|mergeConfig)$/
const TOOLS = /^(vite|vitest\/config|@?playwright\/test)$/
const PART = 'a part of the config'

const isName = (text) => /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(text)

/** Each name a statement declares: { name: { statement, value, from } }. */
function declarationsOf(statements) {
  const found = new Map()
  for (const statement of statements) {
    const words =
      statement[0].text === 'export' ? statement.slice(1) : statement
    const [{ text: kind }] = words
    if (!/^(const|let|var|function|async|class|enum|import)$/.test(kind))
      continue
    const isOuter = ({ depth }) => depth === words[0].depth
    const isPattern = /^[[{]$/.test(words[1]?.text)
    const isValue = /^(const|let|var)$/.test(kind)
    const end = words.findIndex((token) =>
      kind === 'import'
        ? token.text === 'from'
        : isOuter(token) && token.text === '=',
    )
    const names =
      kind === 'import' || isPattern
        ? words.slice(1, end === -1 ? undefined : end)
        : [
            words
              .slice(1)
              .find(({ text }) => !/^(function|enum|\*)$/.test(text)),
          ]
    const value =
      isValue && !isPattern && end !== -1 ? words.slice(end + 1) : null
    const from = kind === 'import' ? words.at(-1).text.slice(1, -1) : null
    for (const { text } of names.filter(Boolean))
      if (isName(text)) found.set(text, { statement, value, from })
    // `const a = 1, b = 2`: what each one holds is not read.
    if (isValue)
      words.forEach((token, i) => {
        const next = words[i + 1]?.text
        if (isOuter(token) && token.text === ',' && isName(next ?? ''))
          found.set(next, { statement, value: null, from })
      })
  }
  return found
}

function readerOf({ statements, readImport }) {
  const declared = declarationsOf(statements)
  const used = new Set()
  // The statements of a function that returns the config, without the return.
  const inner = []

  /** The text of a value, with that of everything it names in the file. */
  const full = (tokens, seen = new Set()) => {
    const texts = [textOf(tokens)]
    tokens.forEach(({ text }, i) => {
      const found = declared.get(text)
      if (!found || seen.has(text) || tokens[i - 1]?.text === '.') return
      seen.add(text)
      used.add(text)
      texts.push(
        found.from === null
          ? full(found.statement, seen)
          : `${textOf(found.statement)} ${readImport(found.from)}`,
      )
    })
    return texts.join('\n')
  }

  /** A value without its type and its outer brackets, and a name as what it stands for. */
  const plain = (tokens, seen = []) => {
    const [first] = tokens
    const type = tokens.findIndex(
      ({ text, depth }, i) =>
        i > 0 && depth === first.depth && /^(as|satisfies)$/.test(text),
    )
    const value = type === -1 ? tokens : tokens.slice(0, type)
    const inner = inside(value, '(')
    if (inner?.length > 0) return plain(inner, seen)
    const name = value[0]?.text
    const found = value.length === 1 && declared.get(name)
    if (!found || !found.value?.length || seen.includes(name)) return value
    used.add(name)
    return plain(found.value, [...seen, name])
  }

  /** The strings, patterns and plain values of a list or of one value, or null. */
  const literals = (tokens) => {
    const value = plain(tokens)
    const list = inside(value, '[')
    if (list) {
      const items = cut(list, ',').map((item) =>
        inside(plain(item), '[') ? null : literals(item),
      )
      return items.includes(null) ? null : items.flat()
    }
    const [{ text }] = value
    if (value.length > 1) return null
    if (/^['"`]/.test(text)) return [`'${text.slice(1, -1)}'`]
    return /^\/.+\/|^(\d[\w]*|true|false|null)$/s.test(text) ? [text] : null
  }

  /** The object and list literals a config is made of, and the rest as { rest }. */
  const parts = (tokens) => {
    const value = plain(tokens)
    const object = inside(value, '{')
    if (object) return [{ object }]
    const list = inside(value, '[')
    if (list) return [{ list }]
    const at = value.findIndex(({ text }) => text === '(')
    const args = at > 0 && inside(value.slice(at), '(')
    const from = declared.get(value[0].text)
    const isTool = !from || TOOLS.test(from.from ?? '')
    if (args && isTool && HELPERS.test(value[0].text))
      return cut(args, ',').flatMap((arg) => parts(arg))
    const arrow = value.findIndex(
      ({ text, depth }) => text === '=>' && depth === value[0].depth,
    )
    if (arrow === -1) return [{ rest: tokens }]
    const body = value.slice(arrow + 1)
    const block = inside(body, '{')
    if (!block) return parts(body)
    // What the function declares is known in what it returns.
    const own = statementsOf(block)
    const last = own.pop() ?? []
    if (last[0]?.text !== 'return' || last.length === 1)
      return [{ rest: tokens }]
    for (const [name, found] of declarationsOf(own)) declared.set(name, found)
    inner.push(...own)
    const isEarly = own.flat().some(({ text }) => text === 'return')
    return [...parts(last.slice(1)), ...(isEarly ? [{ rest: own.flat() }] : [])]
  }

  /** The objects a value can be, whatever its conditions say, or null. */
  const choices = (tokens) => {
    const value = plain(tokens)
    const object = inside(value, '{')
    if (object) return [object]
    const at = (text) =>
      value.findIndex(
        (token) => token.depth === value[0].depth && token.text === text,
      )
    const [then, or, and] = [at('?'), at(':'), at('&&')]
    const both =
      then > 0 && or > then
        ? [value.slice(then + 1, or), value.slice(or + 1)]
        : and > 0
          ? [value.slice(and + 1)]
          : []
    const all = both.map((side) => (side.length > 0 ? choices(side) : null))
    return all.length === 0 || all.includes(null) ? null : all.flat()
  }
  return { choices, declared, full, inner, literals, parts, used }
}

/** { name: { items, full } } for each setting that chooses tests. */
function selectionOf({ text, gate, isData, readImport }) {
  const found = new Map()
  const tokens = tokensOf(text)
  const statements = tokens?.length ? statementsOf(tokens) : []
  const isExport = ([first, second]) =>
    first.text === 'export' && second?.text === 'default'
  const exported = isData ? tokens : statements.find(isExport)?.slice(2)
  if (!exported?.length)
    return new Map([['the config', { items: null, full: text }]])

  const reader = readerOf({ statements, readImport })
  const { more, fewer, other } = OPTIONS[gate]
  const names = [...more, ...fewer, ...other, 'projects', 'test', 'typecheck']
  const add = (name, value) => {
    const old = found.get(name)
    const full = reader.full(value)
    // Given twice, by two parts: what the two make together is not known.
    found.set(name, {
      items: old ? null : reader.literals(value),
      full: old ? `${old.full}\n${full}` : full,
    })
  }

  /** The key of an entry, or null when it is computed, escaped or a getter. */
  const keyOf = ([{ text }, second]) => {
    const isPlain = !second || second.text === ':'
    if (/^\[$|\\|^['"]?__proto__/.test(text)) return null
    return isPlain || !/^(get|set|async|\*)$/.test(text)
      ? text.replace(/^(['"])(.*)\1$/, '$2')
      : null
  }
  /** Whether a spread can set one of the settings read here. */
  const isAbout = (value) => {
    const objects = reader.choices(value)
    if (!objects) return true
    return objects
      .flatMap((object) => cut(object, ','))
      .some((entry) => {
        if (entry[0].text === '...') return isAbout(entry.slice(1))
        const key = keyOf(entry)
        return key === null || names.includes(key)
      })
  }
  /** Calls `use(key, value)` for each entry of an object, spread ones included. */
  const eachEntry = (object, prefix, use) => {
    for (const entry of cut(object, ',')) {
      if (entry[0].text === '...') {
        const spread = reader.parts(entry.slice(1))
        if (spread.every((part) => part.object))
          for (const part of spread) eachEntry(part.object, prefix, use)
        else if (isAbout(entry.slice(1))) add(prefix + PART, entry)
        continue
      }
      const key = keyOf(entry)
      if (key === null) add(prefix + PART, entry)
      else use(key, entry[1]?.text === ':' ? entry.slice(2) : entry)
    }
  }

  const readProjects = (value, prefix) => {
    const all = reader.parts(value)
    const list = all.length === 1 && all[0].list
    if (!list) return add(`${prefix}projects`, value)
    const items = []
    cut(list, ',').forEach((element, i) => {
      const strings = reader.literals(element)
      if (strings) return items.push(...strings)
      const objects = reader.parts(element)
      if (!objects.every((part) => part.object))
        return add(`${prefix}projects, a part of it`, element)
      let name = `number ${i + 1}`
      const findName = (key, own) => {
        if (key === 'name') name = reader.literals(own)?.[0] ?? textOf(own)
        if (key === 'test')
          for (const part of reader.parts(own))
            if (part.object) eachEntry(part.object, '', findName)
      }
      const known = new Map(found)
      for (const part of objects) eachEntry(part.object, '', findName)
      found.clear()
      for (const [key, was] of known) found.set(key, was)
      items.push(name)
      readParts(objects, `${prefix}project ${name}: `)
    })
    found.set(`${prefix}projects`, { items, full: items.join('\n') })
  }

  const readOptions = (key, value, prefix) => {
    if (key === 'projects') readProjects(value, prefix)
    else if (key === 'typecheck' && gate === 'vitest')
      for (const part of reader.parts(value))
        if (part.object)
          eachEntry(part.object, prefix, (inner, own) => {
            if (TYPECHECK.includes(inner))
              add(`${prefix}typecheck.${inner}`, own)
          })
        else add(`${prefix}typecheck`, value)
    else if ([...more, ...fewer, ...other].includes(key))
      add(prefix + key, value)
  }
  const readParts = (all, prefix) => {
    for (const { object, list, rest } of all)
      if (rest) add(prefix + PART, rest)
      else if (list)
        readProjects(
          [{ text: '[', depth: 0 }, ...list, { text: ']', depth: 0 }],
          prefix,
        )
      else
        eachEntry(object, prefix, (key, value) => {
          if (gate !== 'vitest') return readOptions(key, value, prefix)
          if (key === 'root' || key === 'extends') add(prefix + key, value)
          if (key !== 'test') return
          for (const part of reader.parts(value))
            if (part.object)
              eachEntry(part.object, prefix, (inner, own) =>
                readOptions(inner, own, prefix),
              )
            else add(prefix + PART, value)
        })
  }
  readParts(reader.parts(exported), '')

  // A statement elsewhere can change an object that the config is made of, also by a
  // function that is only called there.
  const { used, declared } = reader
  const others = [
    ...statements.filter((statement) => !isExport(statement)),
    ...reader.inner,
  ]
  // A constant that holds a literal or the answer of a comparison stays what it is.
  const isFixed = (name) => {
    const { statement, value } = declared.get(name) ?? {}
    if (!value || !statement.slice(0, 2).some(({ text }) => text === 'const'))
      return false
    const text = textOf(value)
    return value.length === 1
      ? /^['"\d]|^(true|false|null)$/.test(text)
      : /[=!] = = \S+$/.test(text) && !/[?&|,]/.test(text)
  }
  const fixed = new Set([...used].filter(isFixed))
  const isKnown = new Set(
    [...used].map((name) => declared.get(name)?.statement),
  )
  const around = new Set()
  for (let size = -1; size < around.size;) {
    size = around.size
    for (const statement of others)
      if (
        !isKnown.has(statement) &&
        !around.has(statement) &&
        statement.some(({ text }) => used.has(text) && !fixed.has(text))
      ) {
        around.add(statement)
        for (const name of declarationsOf([statement]).keys()) used.add(name)
      }
  }
  if (!isData && around.size > 0)
    found.set('code that uses its values', {
      items: null,
      full: [...around].map(textOf).join('\n'),
    })
  return found
}

const same = (a, b) =>
  a.items && b.items
    ? JSON.stringify([...a.items].sort()) ===
      JSON.stringify([...b.items].sort())
    : a.full === b.full

/**
 * How a config that was there chooses other tests than before. `before` and `after` are
 * { text, readImport }: the file, and what a file it imports holds.
 */
export function selectionChanges({ file, gate, before, after }) {
  const isData = file.endsWith('.json')
  const [was, is] = [before, after].map((side) =>
    selectionOf({ ...side, gate, isData }),
  )
  const lines = []
  const notes = []
  const hasProject = (selection, name) => {
    const [, projects, project] = name.match(/^(.*)project (.+?): /) ?? []
    return (
      project === undefined ||
      selection.get(`${projects}projects`)?.items?.includes(project)
    )
  }
  const show = (value) =>
    value?.items?.join(', ') || (value ? 'empty' : 'not set')
  for (const name of new Set([...was.keys(), ...is.keys()])) {
    // A project that came or went is told by the list of them.
    if (!hasProject(was, name) || !hasProject(is, name)) continue
    const [old, now] = [was.get(name), is.get(name)]
    if (old && now && same(old, now)) continue
    const key = name.replace(/^.*(: |\.)/, '')
    const isIn = (kind) => OPTIONS[gate][kind].includes(key)
    if ((old && !old.items) || (now && !now.items)) {
      lines.push(
        `${file}: ${name} changed, and this program cannot read it (${contentOf(now?.full ?? '')})`,
      )
      continue
    }
    const added = (now?.items ?? []).filter(
      (item) => !old?.items.includes(item),
    )
    const gone = (old?.items ?? []).filter((item) => !now?.items.includes(item))
    if (isIn('fewer')) {
      const real = added.filter((item) => !NO_TESTS.test(item))
      if (real.length > 0)
        lines.push(`${file}: ${key} is new for ${real.join(', ')}`)
    } else if (
      old?.items.length > 0 &&
      gone.length === 0 &&
      (isIn('more') || key === 'projects') &&
      !added.some((item) => /^'!/.test(item))
    )
      notes.push(`${file}: ${name} has more: ${added.join(', ')}`)
    else lines.push(`${file}: ${name} was ${show(old)} and is ${show(now)}`)
  }
  return { lines, notes }
}
