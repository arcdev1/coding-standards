// Whether the `if` of a job or a step can be true in the run of a pull request. What the file
// does not show, such as a variable of the host, is UNKNOWN, and then it can.
import { asList, asMap, dotted, isSet, scalars } from './read.mjs'

const UNKNOWN = Symbol('unknown')

const TOKEN =
  /\s*(?:'((?:[^']|'')*)'|(-?\d+(?:\.\d+)?)|([A-Za-z_][\w-]*(?:\.(?:[\w-]+|\*))*)|(&&|\|\||[=!<>]=|[!()<>,]))/y

/** What the payload of a pull request's event holds. Any other name in it is null. */
const PAYLOAD =
  /^(action|number|pull_request|repository|sender|organization|enterprise|installation|label|changes|assignee|milestone|requested_reviewer|requested_team|before|after)\b/

/** The value of a name, such as `github.ref`, in the run of a pull request nobody has merged. */
function valueOf(name) {
  const path = name.replace(/^(gitea|forgejo)\./, 'github.')
  const literal = { true: true, false: false, null: null }
  if (Object.hasOwn(literal, path)) return literal[path]
  const known = {
    'github.event_name': 'pull_request',
    'github.ref': 'refs/pull/1/merge',
    'github.ref_name': '1/merge',
    'github.ref_type': 'branch',
    'github.event.pull_request': {},
    'github.event.pull_request.merged': false,
    'github.event.pull_request.merged_at': null,
  }
  if (Object.hasOwn(known, path)) return known[path]
  // Only a run by hand, or a workflow that calls this one, gives inputs.
  if (/^inputs\./.test(path)) return null
  const [, field] = path.match(/^github\.event\.(.+)$/) ?? []
  return field && !PAYLOAD.test(field) ? null : UNKNOWN
}

const text = (value) => String(value ?? '').toLowerCase()
const isEqual = (a, b) =>
  typeof a === 'string' && typeof b === 'string'
    ? text(a) === text(b)
    : a === b || Number(a) === Number(b)

const FUNCTIONS = {
  success: () => true,
  always: () => true,
  failure: () => false,
  cancelled: () => false,
  contains: (all, one) =>
    Array.isArray(all)
      ? all.some((item) => isEqual(item, one))
      : text(all).includes(text(one)),
  startswith: (all, one) => text(all).startsWith(text(one)),
  endswith: (all, one) => text(all).endsWith(text(one)),
  fromjson: (json) => JSON.parse(json),
}

const not = (value) => (value === UNKNOWN ? UNKNOWN : !value)
const COMPARE = {
  '==': isEqual,
  '!=': (a, b) => !isEqual(a, b),
  '<': (a, b) => Number(a) < Number(b),
  '<=': (a, b) => Number(a) <= Number(b),
  '>': (a, b) => Number(a) > Number(b),
  '>=': (a, b) => Number(a) >= Number(b),
}

function tokensOf(expression) {
  const tokens = []
  const source = expression.trim()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < source.length) {
    const found = TOKEN.exec(source)
    if (!found) return null
    const [, string, number, name, sign] = found
    if (string !== undefined) tokens.push({ value: string.replace(/''/g, "'") })
    else if (number !== undefined) tokens.push({ value: Number(number) })
    else tokens.push(name ? { name } : { sign })
  }
  return tokens
}

/** The value of an expression, or UNKNOWN. Throws where it is none that this can read. */
function evaluate(expression) {
  const tokens = tokensOf(dotted(expression))
  if (!tokens) return UNKNOWN
  let at = 0
  const takes = (sign) => tokens[at]?.sign === sign && ++at > 0
  const expects = (sign) => {
    if (!takes(sign)) throw new Error(`no ${sign}`)
  }
  const one = () => {
    if (takes('!')) return not(one())
    if (takes('(')) {
      const value = either()
      expects(')')
      return value
    }
    const token = tokens[at++]
    if (!token || token.sign) throw new Error('no value')
    if ('value' in token) return token.value
    if (!takes('(')) return valueOf(token.name)
    const given = []
    while (!takes(')')) {
      given.push(either())
      if (tokens[at]?.sign !== ')') expects(',')
    }
    const name = token.name.toLowerCase()
    return given.includes(UNKNOWN) || !Object.hasOwn(FUNCTIONS, name)
      ? UNKNOWN
      : FUNCTIONS[name](...given)
  }
  const compared = () => {
    const left = one()
    const sign = tokens[at]?.sign
    if (!Object.hasOwn(COMPARE, sign ?? '')) return left
    at += 1
    const right = one()
    return left === UNKNOWN || right === UNKNOWN
      ? UNKNOWN
      : COMPARE[sign](left, right)
  }
  const both = () => {
    let left = compared()
    while (takes('&&')) {
      const right = compared()
      if (left === UNKNOWN) left = right === UNKNOWN || right ? UNKNOWN : right
      else if (left) left = right
    }
    return left
  }
  const either = () => {
    let left = both()
    while (takes('||')) {
      const right = both()
      if (left === UNKNOWN) left = right !== UNKNOWN && right ? right : UNKNOWN
      else if (!left) left = right
    }
    return left
  }
  const value = either()
  return at === tokens.length ? value : UNKNOWN
}

/** Whether a condition can be true. One with text around its braces is a text, and so true. */
export function canBeTrue(condition) {
  if (!isSet(condition)) return true
  const [, inner] = String(condition).match(
    /^\s*(?:\$\{\{((?:(?!\}\})[^])*)\}\}|(?:(?!\$\{\{)[^])*)\s*$/,
  ) ?? [null, null]
  if (inner === null) return true
  try {
    const value = evaluate(inner ?? String(condition))
    return value === UNKNOWN || Boolean(value)
  } catch {
    return true
  }
}

/** Something that asks what started the run. */
const ASKS =
  /\b(github|gitea|forgejo)\.(event_name|ref|ref_name|ref_type|event)\b|\b(GITHUB|GITEA|FORGEJO)_(EVENT_NAME|EVENT_PATH|REF|REF_NAME|REF_TYPE)\b/
const OUTPUT = /\b(steps|needs)\.([\w-]+)\.outputs\b/g
/** A job with one of these runs although a job that it needs did not. */
const RUNS_ANYWAY = /\b(always|cancelled|failure)\(\)/

/**
 * Tells of a step, as stepsWithJob gives it, whether the run of a pull request can reach it.
 * An output decides that too when the step or job which sets it asks what started the run:
 * then the file does not say, and the answer is no.
 */
export function pullRequestReach({ jobs, items, linesOf }) {
  const byId = new Map(jobs.map(({ id, job }) => [id, job]))
  const asks = (some) =>
    some.some(({ step }) =>
      scalars(step).some(({ value }) => ASKS.test(dotted(String(value)))),
    ) || some.some((item) => linesOf(item).some(({ line }) => ASKS.test(line)))
  const isDecided = ({ condition, id }) =>
    [...dotted(String(condition ?? '')).matchAll(OUTPUT)].some(
      ([, kind, from]) =>
        asks(
          kind === 'needs'
            ? items.filter((item) => item.id === from)
            : items.filter(
                (item) =>
                  item.id === id &&
                  [item.step, ...item.callers].some((s) => s.id === from),
              ),
        ),
    )
  const passes = ({ condition, id }) =>
    canBeTrue(condition) && !isDecided({ condition, id })
  const isJobReached = (id, seen = []) => {
    const job = byId.get(id)
    if (!job || seen.includes(id)) return true
    if (!passes({ condition: job.if, id })) return false
    return (
      RUNS_ANYWAY.test(String(job.if ?? '')) ||
      asList(job.needs ?? []).every((need) => isJobReached(need, [...seen, id]))
    )
  }
  return ({ id, step, callers }) =>
    isJobReached(id) &&
    [step, ...callers].every((part) =>
      passes({ condition: asMap(part).if, id }),
    )
}
