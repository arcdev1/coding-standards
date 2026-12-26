// Compares the settings of Vitest and Playwright that decide whether a failure counts. The
// config is read as text and never run, so a value it computes is a note, not a loosening.

const CONFIG =
  /(^|\/)(vitest|playwright|vite)[\w.-]*\.(config|workspace|projects)\.[cm]?[jt]s$|(^|\/)vitest\.workspace\.[cm]?[jt]s$/

// The way each one loosens.
const LOOSER = {
  branches: 'lower',
  functions: 'lower',
  lines: 'lower',
  statements: 'lower',
  hookTimeout: 'higher',
  retries: 'higher',
  retry: 'higher',
  testTimeout: 'higher',
  timeout: 'higher',
  allowOnly: 'true',
  passWithNoTests: 'true',
  forbidOnly: 'false',
  requireAssertions: 'false',
  exclude: 'more',
  grepInvert: 'more',
  testIgnore: 'more',
}
const LIMITS = ['branches', 'functions', 'lines', 'statements']

export const isTestConfig = (file) =>
  CONFIG.test(file) && !/(^|\/)(node_modules|standards)\//.test(file)

/** Code without its comments. A string that holds `//` keeps it. */
const bare = (text) =>
  text.replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\/.*|\/\*[\s\S]*?\*\//g,
    (_, string) => string ?? ' ',
  )

/** The value that starts at `from`, up to the comma or bracket that ends it. */
function valueAt(text, from) {
  let depth = 0
  let value = ''
  for (const [piece] of text
    .slice(from)
    .matchAll(
      /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|[\s\S]/g,
    )) {
    if (/^[)\]}]$/.test(piece) && depth === 0) break
    if (piece === ',' && depth === 0) break
    if (/^[([{]$/.test(piece)) depth += 1
    if (/^[)\]}]$/.test(piece)) depth -= 1
    value += piece
  }
  return value
}

/** `10 * 60_000` as a number, a choice as its loosest side, anything else as null. */
function numberOf(text, way) {
  const choice = text.match(/^[^?]*\?\s*([^:]+):\s*(.+)$/)
  if (choice) {
    const sides = choice.slice(1).map((side) => numberOf(side.trim(), way))
    if (sides.includes(null)) return null
    return way === 'lower' ? Math.min(...sides) : Math.max(...sides)
  }
  const factors = text.split('*').map((part) => part.trim().replace(/_/g, ''))
  if (!factors.every((part) => /^\d+(\.\d+)?$/.test(part))) return null
  return factors.reduce((product, part) => product * Number(part), 1)
}

/** { key: [value] }: every value the file gives each key of LOOSER. */
function settings(text) {
  const all = bare(text ?? '')
  // How long the server may take to start says nothing about a test.
  const code = [...all.matchAll(/\bwebServer\s*:/g)].reduce(
    (rest, { 0: key, index }) =>
      rest.replace(key + valueAt(all, index + key.length), ''),
    all,
  )
  const found = {}
  for (const key of Object.keys(LOOSER))
    for (const match of code.matchAll(new RegExp(`\\b${key}\\s*:`, 'g')))
      (found[key] ??= []).push(
        valueAt(code, match.index + match[0].length)
          .trim()
          .replace(/\s+/g, ' '),
      )
  return found
}

function compareKey({ key, was = [], is = [] }) {
  if (was.join('\n') === is.join('\n')) return {}
  const way = LOOSER[key]
  const change = `${key} was ${was.join(' and ') || 'not set'} and is ${is.join(' and ') || 'not set'}`
  if (way === 'more') {
    const items = (values) =>
      values.flatMap(
        (value) =>
          value.match(/'[^']*'|"[^"]*"|\/(?:\\.|[^/])+\/|\.\.\.[\w.]+/g) ?? [
            value,
          ],
      )
    const added = items(is).filter((item) => !items(was).includes(item))
    // Naming the tool's own defaults changes nothing.
    const real = added.filter(
      (item) => !/^\.\.\.|node_modules|\bdist\b/.test(item),
    )
    if (real.length > 0) return { line: `${key} is new for ${real.join(', ')}` }
    // What a spread holds is elsewhere. The tool's own defaults are known.
    const spreads = added.filter((item) =>
      /^\.\.\.(?!configDefaults)/.test(item),
    )
    return spreads.length > 0 ? { note: change } : {}
  }
  if (way === 'true' || way === 'false') {
    const loose = (values) => values.includes(way)
    if (loose(is) && !loose(was)) return { line: change }
    if (way === 'false' && was.length > 0 && is.length === 0)
      return { line: change }
    return is.every((value) => /^(true|false)$/.test(value))
      ? {}
      : { note: change }
  }
  if (is.length === 0) return LIMITS.includes(key) ? { line: change } : {}
  const numbers = (values) => values.map((value) => numberOf(value, way))
  const [old, now] = [numbers(was), numbers(is)]
  if (now.includes(null) || old.includes(null)) return { note: change }
  const loosest = (values) =>
    way === 'lower' ? Math.min(...values) : Math.max(...values)
  if (was.length === 0) return LIMITS.includes(key) ? {} : { line: change }
  const looser =
    way === 'lower' ? loosest(now) < loosest(old) : loosest(now) > loosest(old)
  return looser ? { line: change } : {}
}

export function testSettingChanges({ file, before, after }) {
  const [was, is] = [settings(before), settings(after)]
  const results = Object.keys(LOOSER).map((key) =>
    compareKey({ key, was: was[key], is: is[key] }),
  )
  return {
    lines: results.flatMap(({ line }) => (line ? [`${file}: ${line}`] : [])),
    notes: results.flatMap(({ note }) => (note ? [`${file}: ${note}`] : [])),
  }
}
