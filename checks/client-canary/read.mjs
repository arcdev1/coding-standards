// Reads the workflow files, the local actions they run, and the expressions in them.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/read.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

import { LineCounter, parseDocument } from 'yaml'

export const PULL_REQUEST = ['pull_request', 'pull_request_target']

export const isMap = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
export const asMap = (value) => (isMap(value) ? value : {})
export const asList = (value) => (Array.isArray(value) ? value : [value])
export const isSet = (value) => value !== undefined && value !== null

/** Every scalar of the file, as { value, path }. */
export function scalars(value, path = []) {
  if (Array.isArray(value))
    return value.flatMap((item, i) => scalars(item, [...path, i]))
  if (isMap(value))
    return Object.entries(value).flatMap(([key, item]) =>
      scalars(item, [...path, key]),
    )
  return [{ value, path }]
}

/** The nearest folder at or above `app` that holds `.git`, a folder or a worktree's file. */
export function gitRoot(app) {
  for (let dir = app; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dir === dirname(dir))
      throw new Error(
        `${app} is not in a git repository, so its workflow files cannot be found`,
      )
  }
}

/** The services read the files of the folder itself, and none in a folder below it. */
export function yamlFiles({ root, folder }) {
  if (!existsSync(join(root, folder))) return []
  return readdirSync(join(root, folder))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => `${folder}/${name}`)
}

/** `uniqueKeys: false` is for Azure, where two `${{ if … }}` can be the same key. */
export function readYaml({ root, file, uniqueKeys = true }) {
  let text
  try {
    text = readFileSync(join(root, file), 'utf8')
  } catch (err) {
    throw new Error(`${file} cannot be read (${err.code})`)
  }
  const lines = new LineCounter()
  const doc = parseDocument(text, {
    lineCounter: lines,
    merge: true,
    uniqueKeys,
  })
  // The parser's own message quotes the line, which could hold a value to keep private.
  const [error] = doc.errors
  if (error)
    throw new Error(
      `${file}:${lines.linePos(error.pos[0]).line} is not valid YAML (${error.code})`,
    )
  const content = doc.toJS()
  if (!isMap(content)) throw new Error(`${file} is empty or holds no mapping`)
  /** The line of the value at `path`, or of the nearest parent that has one. */
  const lineOf = (path) => {
    for (let end = path.length; end > 0; end -= 1) {
      const start = doc.getIn(path.slice(0, end), true)?.range?.[0]
      if (start !== undefined) return lines.linePos(start).line
    }
    return 1
  }
  const finding = ({ rule, thing, path, message }) => ({
    rule: `standards/${rule}`,
    at: `${file}#${thing}`,
    file,
    line: lineOf(path),
    message,
  })
  return { file, content, finding }
}

export function readWorkflow({ root, file }) {
  const source = readYaml({ root, file })
  const { on, jobs, env } = source.content
  if (!isSet(on) || !isMap(jobs))
    throw new Error(`${file} is not a workflow: it has no "on" or no "jobs"`)
  const events = isMap(on)
    ? on
    : Object.fromEntries(asList(on).map((event) => [event, null]))
  const jobList = Object.entries(jobs).map(([id, job]) => {
    if (!isMap(job)) throw new Error(`${file}: job ${id} is not a mapping`)
    return { id, job, path: ['jobs', id] }
  })
  const steps = jobList.flatMap(({ job, path }) =>
    stepsOf({
      steps: job.steps,
      path: [...path, 'steps'],
      scope: { env: [job.env, env], matrix: job.strategy?.matrix },
    }),
  )
  return { ...source, events, jobs: jobList, steps, workflowEnv: env }
}

/** `scope` is what an expression in the step can name: env, matrix, and inputs. */
function stepsOf({ steps, path, scope }) {
  if (!isSet(steps)) return []
  return asList(steps).map((step, i) => ({
    step: asMap(step),
    path: [...path, i],
    scope: { ...scope, env: [asMap(step).env, ...scope.env] },
  }))
}

// GitHub also writes the root of the repository as `$/`.
export const isLocal = (uses) => /^[.$]\//.test(uses)
export const actionFolder = (uses) =>
  posix.normalize(uses.replace(/^\$/, '.')).replace(/\/$/, '')

/** Each local action a workflow runs, directly or through another: { folder: action | null }. */
export function localActions({ root, workflows }) {
  const actions = new Map()
  const visit = ({ step }) => {
    if (typeof step.uses !== 'string' || !isLocal(step.uses)) return
    const folder = actionFolder(step.uses)
    if (actions.has(folder)) return
    const file = ['action.yml', 'action.yaml']
      .map((name) => posix.join(folder, name))
      .find((path) => existsSync(join(root, path)))
    if (!file) {
      actions.set(folder, null)
      return
    }
    const source = readYaml({ root, file })
    const steps = stepsOf({
      steps: source.content.runs?.steps,
      path: ['runs', 'steps'],
      scope: { env: [], inputs: source.content.inputs },
    })
    actions.set(folder, { ...source, steps })
    steps.forEach(visit)
  }
  workflows.flatMap(({ steps }) => steps).forEach(visit)
  return actions
}

// ---- expressions ----

const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g
export const STRING = /'((?:[^']|'')*)'/g

/** `github['ref']` as `github.ref`, so one pattern finds both. */
export const dotted = (expression) =>
  expression.replace(/\[\s*'([\w-]+)'\s*\]/g, '.$1')

export const expressionsIn = (text) =>
  [...String(text).matchAll(EXPRESSION)].map(([, inner]) => dotted(inner))

/** What a name in an expression stands for, where the file itself says so. */
export function valuesOf({ context, keys, scope }) {
  const [key, ...rest] = keys
  if (context === 'env') {
    const holder = scope.env.find((env) => isSet(asMap(env)[key]))
    return holder ? [holder[key]] : []
  }
  if (context === 'inputs') return [asMap(scope.inputs)[key]?.default]
  const { matrix } = scope
  if (!isMap(matrix)) return [matrix]
  const { include } = matrix
  const found = isMap(asList(include)[0])
    ? asList(include).map((entry) => entry[key])
    : [include]
  return [...asList(matrix[key]), ...found].flatMap((value) =>
    rest.reduce((part, name) => part?.[name], value),
  )
}

/**
 * Every text `value` can become, as far as the file shows it. A string an expression only
 * compares with is left out: `github.event_name == 'schedule'` never yields 'schedule'.
 */
export function textsOf(value, scope, depth = 0) {
  if (!isSet(value) || typeof value === 'object' || depth > 5) return []
  const text = String(value)
  const parts = expressionsIn(text)
  if (parts.length === 0) return [text]
  const options = parts.map((part) => {
    const yields = part
      .replace(/[!=]=\s*'(?:[^']|'')*'/g, '')
      .replace(/'(?:[^']|'')*'\s*[!=]=/g, '')
    const literals = [...yields.matchAll(STRING)].map(([, literal]) => literal)
    const names = [
      ...yields
        .replace(STRING, '')
        .matchAll(/\b(env|inputs|matrix)\.([\w.-]+)/g),
    ]
    const named = names.flatMap(([, context, path]) =>
      valuesOf({ context, keys: path.split('.'), scope }).flatMap((found) =>
        textsOf(found, scope, depth + 1),
      ),
    )
    return [...literals, ...named]
  })
  if (text.trim().replace(EXPRESSION, '') === '') return options.flat()
  // Text around the expressions: every combination, with an unknown one left empty.
  const around = text.split(/\$\{\{[\s\S]*?\}\}/)
  return options.reduce(
    (heads, option, i) =>
      heads.flatMap((head) =>
        (option.length > 0 ? option : ['']).map(
          (o) => head + o + around[i + 1],
        ),
      ),
    [around[0]],
  )
}
