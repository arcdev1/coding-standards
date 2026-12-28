// The app's own names that patterns.mjs looks for, from .standards.json.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. A name that is nowhere in the code makes a rule silent, so it stops the lint.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

/** Each setting with what holds when the app says nothing. */
const DEFAULTS = {
  requestMiddleware: ['requestErrorMiddleware'],
  errorMiddleware: 'errorMiddleware',
  ownerFields: ['ownerId', 'organizationId', 'tenantId'],
  roles: [],
  duplicateModule: 'src/db/duplicate.ts',
  transports: {
    context: ['mail', 'storage', 'http'],
    functions: [],
    modules: [],
  },
  transportModules: [],
  stateColumns: ['status'],
  randomModule: 'src/context/random.ts',
  pooler: false,
}
const FILES = ['duplicateModule', 'randomModule', 'transportModules']
const TEST =
  /\.(test|spec|test-d)\.tsx?$|(^|\/)(__tests__|test|test-support|testsupport|devsupport|node_modules)\//

const stop = (text) => {
  throw new Error(`.standards.json: ${text}`)
}

/** The app's own source files outside tests, one at a time. */
export function* sourceFiles(app, dir = 'src') {
  if (!existsSync(join(app, dir))) return
  for (const entry of readdirSync(join(app, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name)
    if (TEST.test(entry.isDirectory() ? `${path}/` : path)) continue
    if (entry.isDirectory()) yield* sourceFiles(app, path)
    else if (/\.tsx?$/.test(path)) yield path
  }
}

/** True when the code has the name as a word or a string of its own. A comment does not count. */
function isInCode({ app, parser, name, isModule }) {
  const isIt = ({ type, value }) => {
    const text = type === 'String' ? value.slice(1, -1) : value
    return text === name || (isModule && text.startsWith(`${name}/`))
  }
  for (const file of sourceFiles(app)) {
    const text = readFileSync(join(app, file), 'utf8')
    if (!text.includes(name)) continue
    const { ast } = parser.parseForESLint(text, {
      filePath: join(app, file),
      ecmaFeatures: { jsx: file.endsWith('x') },
      range: true,
      tokens: true,
    })
    if (ast.tokens.some(isIt)) return true
  }
  return false
}

/** The names for the patterns: what `settings` says, and the defaults for the rest. */
export function readNames({ app, settings, parser }) {
  const isList = (value) =>
    Array.isArray(value) &&
    value.every((v) => typeof v === 'string' && /^[\w$@./-]+$/.test(v))
  const check = ({ key, value, fallback, isModule }) => {
    if (typeof fallback === 'boolean') {
      if (typeof value !== 'boolean') stop(`${key} is true or false`)
      return
    }
    if (Array.isArray(fallback) ? !isList(value) : !isList([value]))
      stop(
        `${key} is ${Array.isArray(fallback) ? 'a list of names' : 'one name'}`,
      )
    for (const name of [value].flat()) {
      if (FILES.includes(key)) {
        if (!existsSync(join(app, name)))
          stop(`${key} names "${name}", which is not a file here`)
      } else if (!isInCode({ app, parser, name, isModule }))
        stop(
          `${key} names "${name}", which is nowhere in the code of src/, so its rule finds nothing. Correct the name, or remove it`,
        )
    }
  }
  const names = structuredClone(DEFAULTS)
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const value = settings[key]
    if (value === undefined) continue
    if (key !== 'transports') {
      check({ key, value, fallback })
      names[key] = value
      continue
    }
    for (const [part, list] of Object.entries(value)) {
      if (!(part in fallback))
        stop(
          `transports has ${Object.keys(fallback).join(', ')}, and no "${part}"`,
        )
      check({
        key: `transports.${part}`,
        value: list,
        fallback: [],
        isModule: part === 'modules',
      })
      names.transports[part] = list
    }
  }
  return names
}
