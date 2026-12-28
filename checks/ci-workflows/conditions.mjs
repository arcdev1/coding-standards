// Whether the `if` of a job or a step can be true in the run of a pull request. What the file
// does not show, such as a variable of the host, is UNKNOWN, and then it can. SET is a text
// that nobody knows either, but it is there.
import { asList, asMap, dotted, isSet, scalars } from './read.mjs'

const UNKNOWN = Symbol('unknown')
const SET = Symbol('set')
const isKnown = (value) => value !== UNKNOWN && value !== SET
/** Whether a value counts as true, or UNKNOWN. */
const truth = (value) =>
  isKnown(value) ? Boolean(value) : value === SET || value

const TOKEN =
  /\s*(?:'((?:[^']|'')*)'|(-?\d+(?:\.\d+)?)|([A-Za-z_][\w-]*(?:\.(?:[\w-]+|\*))*)|(&&|\|\||[=!<>]=|[!()<>,]))/y

/** What the payload of a pull request's event holds. Any other name in it is null. */
const PAYLOAD =
  /^(action|number|pull_request|repository|sender|organization|enterprise|installation|label|changes|assignee|milestone|requested_reviewer|requested_team|before|after)\b/

/** Always there in such a run. */
const ALWAYS_SET =
  /^github\.(head_ref|base_ref|event\.number|event\.pull_request\.(number|(head|base)\.(ref|sha)))$/

/** The ref of such a run, in full and in short. No branch and no tag has this name. */
const REFS = ['refs/pull/1/merge', '1/merge']

/**
 * The value of a name, such as `github.ref`, in the run of a pull request nobody has merged.
 * `own` gives those that the workflow sets, or undefined.
 */
function valueOf(name, own) {
  const set = own(name)
  if (set !== undefined) return set
  const path = name.replace(/^(gitea|forgejo)\./, 'github.')
  const literal = { true: true, false: false, null: null }
  if (Object.hasOwn(literal, path)) return literal[path]
  const known = {
    'github.event_name': 'pull_request',
    'github.ref': REFS[0],
    'github.ref_name': REFS[1],
    'github.ref_type': 'branch',
    'github.event.pull_request': {},
    'github.event.pull_request.merged': false,
    'github.event.pull_request.merged_at': null,
  }
  if (Object.hasOwn(known, path)) return known[path]
  if (ALWAYS_SET.test(path)) return SET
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
  contains: (all, one) => {
    if (!Array.isArray(all)) return text(all).includes(text(one))
    if (all.some((item) => isKnown(item) && isEqual(item, one))) return true
    return all.includes(UNKNOWN) ? UNKNOWN : false
  },
  startswith: (all, one) => text(all).startsWith(text(one)),
  endswith: (all, one) => text(all).endsWith(text(one)),
  fromjson: (json) => JSON.parse(json),
  format: (pattern, ...given) =>
    String(pattern).replace(/\{\{|\}\}|\{(\d+)\}/g, (all, index) =>
      index === undefined ? all[0] : String(given[index] ?? ''),
    ),
}

const not = (value) => (truth(value) === UNKNOWN ? UNKNOWN : !truth(value))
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

/**
 * `a == b`, `a < b` and so on. A value that nobody knows is still not the ref of this run,
 * and one that is there is not empty.
 */
function compare({ sign, left, right }) {
  if (isKnown(left) && isKnown(right)) return COMPARE[sign](left, right)
  const [one, other] = isKnown(left) ? [left, right] : [right, left]
  const differs = REFS.includes(one) || (other === SET && isKnown(one) && !one)
  return differs && /^[=!]=$/.test(sign) ? sign === '!=' : UNKNOWN
}

/** The value of an expression, or UNKNOWN. Throws where it is none that this can read. */
function evaluate(expression, own) {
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
    if (!takes('(')) return valueOf(token.name, own)
    const given = []
    while (!takes(')')) {
      given.push(either())
      if (tokens[at]?.sign !== ')') expects(',')
    }
    const name = token.name.toLowerCase()
    return !given.every(isKnown) || !Object.hasOwn(FUNCTIONS, name)
      ? UNKNOWN
      : FUNCTIONS[name](...given)
  }
  const compared = () => {
    const left = one()
    const sign = tokens[at]?.sign
    if (!Object.hasOwn(COMPARE, sign ?? '')) return left
    at += 1
    return compare({ sign, left, right: one() })
  }
  const both = () => {
    let left = compared()
    while (takes('&&')) {
      const right = compared()
      if (truth(left) === UNKNOWN)
        left = truth(right) === false ? right : UNKNOWN
      else if (truth(left)) left = right
    }
    return left
  }
  const either = () => {
    let left = both()
    while (takes('||')) {
      const right = both()
      if (truth(left) === UNKNOWN) left = truth(right) === true ? SET : UNKNOWN
      else if (!truth(left)) left = right
    }
    return left
  }
  const value = either()
  return at === tokens.length ? value : UNKNOWN
}

/** What `env` gives a name: a text, also where an expression makes it. */
function envValue(raw, own) {
  const parts = String(raw ?? '').split(/\$\{\{((?:(?!\}\})[^])*)\}\}/)
  const values = parts.map((part, i) => (i % 2 ? evaluate(part, own) : part))
  if (values.every(isKnown)) return values.map((v) => String(v ?? '')).join('')
  return values.some((v) => v === SET || (isKnown(v) && v)) ? SET : UNKNOWN
}

/** Whether a condition can be true. One with text around its braces is a text, and so true. */
function canBeTrue(condition, own) {
  if (!isSet(condition)) return true
  const [, inner] = String(condition).match(
    /^\s*(?:\$\{\{((?:(?!\}\})[^])*)\}\}|(?:(?!\$\{\{)[^])*)\s*$/,
  ) ?? [null, null]
  if (inner === null) return true
  try {
    return truth(evaluate(inner ?? String(condition), own)) !== false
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
 * An output, or a variable from `$GITHUB_ENV`, decides that too when what sets it asks what
 * started the run: then the file does not say, and the answer is no. `env` is that of the
 * whole workflow.
 */
export function pullRequestReach({ jobs, items, linesOf, env }) {
  const byId = new Map(jobs.map(({ id, job }) => [id, job]))
  const asks = (some) =>
    some.some(({ step }) =>
      scalars(step).some(({ value }) => ASKS.test(dotted(String(value)))),
    ) || some.some((item) => linesOf(item).some(({ line }) => ASKS.test(line)))
  const partsOf = ({ step, callers }) => [...callers, step]
  const ofJob = (id) => items.filter((item) => item.id === id)

  const setsVariable = (item, name) =>
    /\bGITHUB_ENV\b/.test(String(item.step.run ?? ''))
      ? new RegExp(`\\b${name}\\b`).test(item.step.run)
      : linesOf(item).some(({ line }) => /\bGITHUB_ENV\b/.test(line))
  const isDecided = ({ condition, id }) => {
    const given = dotted(String(condition ?? ''))
    return (
      [...given.matchAll(OUTPUT)].some(([, kind, from]) =>
        asks(
          kind === 'needs'
            ? ofJob(from)
            : ofJob(id).filter((item) =>
                partsOf(item).some((part) => part.id === from),
              ),
        ),
      ) ||
      [...given.matchAll(/\benv\.(\w+)/g)].some(([, name]) =>
        asks(ofJob(id).filter((item) => setsVariable(item, name))),
      )
    )
  }

  /**
   * What a job or a step finds under `needs`, `steps` and `env`. What did not run is
   * skipped. `envs` are the maps of variables, the nearest one first.
   */
  const namesOf = ({ id, envs, seen }) => {
    const needs = asList(byId.get(id)?.needs ?? [])
    const isSkipped = (need) => !isJobReached(need, seen)
    const isStepSkipped = (name) => {
      const found = ofJob(id).flatMap((item) => {
        const depth = partsOf(item).findIndex((part) => part.id === name)
        return depth === -1 ? [] : [{ item, depth }]
      })
      return (
        found.length > 0 &&
        found.every(({ item, depth }) => !isPartReached({ item, depth, seen }))
      )
    }
    return (name) => {
      const [, kind, from, what] =
        name.match(
          /^(needs|steps)\.([\w-]+|\*)\.(result|outcome|conclusion|outputs)\b/,
        ) ?? []
      if (from === '*' && what === 'result')
        return needs.map((need) => (isSkipped(need) ? 'skipped' : UNKNOWN))
      if (
        kind === 'needs'
          ? needs.includes(from) && isSkipped(from)
          : kind && isStepSkipped(from)
      )
        return what === 'outputs' ? null : 'skipped'
      const [, key] = name.match(/^env\.([\w-]+)$/) ?? []
      const at = envs.findIndex((map) => key && Object.hasOwn(asMap(map), key))
      // A variable is made from those around it, never from its neighbours.
      const outer = envs.slice(at + 1)
      return at === -1
        ? undefined
        : envValue(envs[at][key], namesOf({ id, envs: outer, seen }))
    }
  }
  const passes = ({ condition, id, envs, seen }) =>
    canBeTrue(condition, namesOf({ id, envs, seen })) &&
    !isDecided({ condition, id })
  const isPartReached = ({ item, depth, seen }) => {
    const parts = partsOf(item)
      .slice(0, depth + 1)
      .reverse()
    const [part] = parts
    // A step that asks for its own result ends here.
    if (seen.includes(part)) return true
    const envs = [...parts, byId.get(item.id), { env }].map((one) => one?.env)
    return passes({
      ...{ condition: part.if, id: item.id, envs, seen: [...seen, part] },
    })
  }
  const isJobReached = (id, seen = []) => {
    const job = byId.get(id)
    if (!job || seen.includes(id)) return true
    const within = [...seen, id]
    if (!passes({ condition: job.if, id, envs: [job.env, env], seen: within }))
      return false
    return (
      RUNS_ANYWAY.test(String(job.if ?? '')) ||
      asList(job.needs ?? []).every((need) => isJobReached(need, within))
    )
  }
  return (item) =>
    isJobReached(item.id) &&
    partsOf(item).every((_, depth) => isPartReached({ item, depth, seen: [] }))
}

/** Where a command starts in a line of the shell. */
const START = String.raw`(?:^|[;&|(){]|\b(?:then|else|do)\b)\s*`
const TESTS = new RegExp(
  String.raw`\[\[?\s[^]*?\s\]\]?|(?:${START}|\b(?:if|elif)\s+)(?:!\s*)?(?:test|case)\s[^;&|]*|${START}(?:if|elif)\s[^;]*`,
  'g',
)
const OPENS = new RegExp(`${START}(?:if|case)\\b`, 'g')
const CLOSES = /(?:^|[;\s])(?:fi|esac)(?=\s*(?:$|[;)&|}]))/g
const SETS = /(?:^|[\s;(])([A-Za-z_]\w*)=(?=\S)/g
const OF_PULL_REQUEST = /\b(GITHUB_|github\.)(HEAD|BASE|head|base)_(REF|ref)\b/

/**
 * The lines of a step, as linesRunBy gives them, that no test of what started the run
 * guards: one around the line, or one before it that ends the script. A line that only
 * names the branch, such as `ship --branch "$GITHUB_REF_NAME"`, is no test. `envs` are the
 * maps of variables that the step sees.
 */
export function unguardedLines({ lines, envs }) {
  const names = new Set(
    envs.flatMap((env) =>
      Object.entries(asMap(env))
        .filter(([, value]) => ASKS.test(dotted(String(value))))
        .map(([name]) => name),
    ),
  )
  const isAsked = (text) =>
    ASKS.test(dotted(text)) ||
    OF_PULL_REQUEST.test(text) ||
    [...text.matchAll(/\$\{?(\w+)/g)].some(([, name]) => names.has(name))
  const decides = (line) =>
    (line.match(TESTS) ?? []).some((test) => isAsked(test))
  const blocks = []
  const ended = []
  return lines.filter(({ line, from }) => {
    const isTest = decides(line)
    const isGuarded =
      isTest ||
      blocks.includes(true) ||
      from.some(decides) ||
      ended.some((script) => script.every((caller, i) => from[i] === caller))
    const opened = line.match(OPENS)?.length ?? 0
    const closed = line.match(CLOSES)?.length ?? 0
    const isInside = isTest || blocks.includes(true)
    for (let i = closed; i < opened; i++) blocks.push(isTest)
    for (let i = opened; i < closed; i++) blocks.pop()
    // `exit 0` ends the script that holds it, and its caller goes on.
    const [, code] = line.match(/\b(?:exit|return)\b\s*(\d*)/) ?? []
    if (isInside && code !== undefined) ended.push(Number(code) ? [] : from)
    for (const [, name] of line.matchAll(SETS))
      if (isInside || isAsked(line)) names.add(name)
    return !isGuarded
  })
}
