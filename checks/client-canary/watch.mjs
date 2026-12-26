// Runs first in each Node program of the build that build.mjs starts, and stands between
// the program and process.env:
//
// - A variable that has a marker keeps it, whatever gives it another value: the build
//   script, the app or a tool.
// - A variable that the app's own code asks for, and that nobody gave a marker, gets one
//   there and then. So a name that no search of the source can find counts as well.
//
// A package may ask for a variable that is not set, and gets no marker then: a tool reads
// its own switches so. Code that is already built counts as a package, because it holds both.
import { appendFileSync, readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { covers, isPublic, markedValue } from './marks.mjs'

const folder = new URL(import.meta.url).searchParams.get('run')
const { app, run, names, keep } = JSON.parse(
  readFileSync(join(folder, 'run.json'), 'utf8'),
)
const marked = new Set(names)
const isKept = (name) => keep.some((pattern) => covers(pattern, name))
const real = process.env
// Set or deleted while the program runs, by a package or for a variable without a marker.
const own = new Set()

for (const name of marked) real[name] = markedValue(run, name)
// The program that runs the script is not a part of the build.
if (
  real.npm_lifecycle_event &&
  !/[\\/](pnpm|npm|corepack)([\\/.][^\\/]*)?$/.test(process.argv[1] ?? '')
)
  appendFileSync(join(folder, 'programs'), '.')

const PACKAGE = /[\\/]node_modules[\\/](?!\.)/
const BUILT = /^(\.output|\.nitro|\.tanstack|\.vinxi|dist)[\\/]/

/** Whether the code that asks is a file of the app. */
function appAsks() {
  const { prepareStackTrace, stackTraceLimit } = Error
  Error.stackTraceLimit = 20
  Error.prepareStackTrace = (_, frames) => frames
  const at = {}
  Error.captureStackTrace(at, appAsks)
  const frames = at.stack
  Error.prepareStackTrace = prepareStackTrace
  Error.stackTraceLimit = stackTraceLimit
  const file = frames
    .map((frame) => frame.getFileName() ?? '')
    .find(
      (name) =>
        name !== '' && name !== import.meta.url && !name.startsWith('node:'),
    )
  if (file === undefined) return false
  const path = file.startsWith('file:') ? fileURLToPath(file) : file
  if (!path.startsWith(app + sep) || PACKAGE.test(path)) return false
  return !BUILT.test(path.slice(app.length + 1))
}

function get(target, name) {
  const value = Reflect.get(target, name)
  if (typeof name !== 'string' || marked.has(name) || own.has(name))
    return value
  // What each object has: toString, constructor.
  if (value !== undefined && !Object.hasOwn(target, name)) return value
  if (name === 'toJSON' || name === 'then') return value
  if (isPublic(name) || !appAsks()) return value
  appendFileSync(join(folder, 'asked'), `${JSON.stringify(name)}\n`)
  if (isKept(name)) {
    own.add(name)
    return value
  }
  marked.add(name)
  target[name] = markedValue(run, name)
  return target[name]
}

function set(target, name, value) {
  if (marked.has(name)) return true
  own.add(name)
  target[name] = value
  return true
}

const watched = new Proxy(real, {
  get,
  set,
  defineProperty: (target, name, { value }) => set(target, name, value),
  deleteProperty(target, name) {
    marked.delete(name)
    own.add(name)
    return delete target[name]
  },
})
Object.defineProperty(process, 'env', {
  configurable: true,
  enumerable: true,
  get: () => watched,
  // `process.env = { ...process.env, A: 'b' }`
  set: (values) => void Object.assign(watched, values),
})
syncBuiltinESMExports()
