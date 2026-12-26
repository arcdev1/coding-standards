// Reads the workflow files for the two halves of this check: which steps run on a
// schedule, and which checks a pull request into a branch can report.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { parseDocument } from 'yaml'

export const GITHUB = '.github/workflows'
export const GITEA = '.gitea/workflows'

const isMap = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const asMap = (value) => (isMap(value) ? value : {})
const asList = (value) =>
  value === undefined || value === null ? [] : [value].flat()

export function gitRoot(app) {
  for (let dir = app; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dir === dirname(dir))
      throw new Error(`${app} is not in a git repository`)
  }
}

/** The workflows of `folder`, as { file, name, events, jobs, content }. */
export function readWorkflows({ root, folder }) {
  if (!existsSync(join(root, folder))) return []
  return readdirSync(join(root, folder))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => {
      const file = `${folder}/${name}`
      const doc = parseDocument(readFileSync(join(root, file), 'utf8'), {
        merge: true,
      })
      // The parser's own message quotes the line, which could hold a private value.
      if (doc.errors.length > 0)
        throw new Error(`${file} is not valid YAML (${doc.errors[0].code})`)
      const content = asMap(doc.toJS())
      const { on } = content
      return {
        file,
        name: content.name ?? file,
        events: isMap(on)
          ? on
          : Object.fromEntries(asList(on).map((event) => [event, null])),
        jobs: Object.entries(asMap(content.jobs)).map(([id, job]) => ({
          id,
          job: asMap(job),
        })),
        content,
      }
    })
}

// ---- the scheduled step ----

const isOff = (value) => /^(\$\{\{\s*)?false\b/.test(String(value))

/** The script's path, and each package script that runs it. */
function waysToRun({ app, script }) {
  const file = join(app, 'package.json')
  const { scripts = {} } = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : {}
  const names = Object.keys(scripts).filter((n) => scripts[n].includes(script))
  return (run) =>
    run.includes(script) || run.split(/[\s;&|]+/).some((w) => names.includes(w))
}

/** Whether a scheduled workflow has a step that runs `script` and can fail the run. */
export function runsOnSchedule({ app, workflows, script }) {
  const runs = waysToRun({ app, script })
  return workflows.some(
    ({ events, jobs }) =>
      'schedule' in events &&
      jobs.some(
        ({ job }) =>
          !isOff(job.if) &&
          asList(job.steps).some(
            (step) =>
              runs(String(step?.run ?? '')) &&
              !/\|\|/.test(step.run) &&
              !isOff(step.if) &&
              [step, job].every((part) =>
                [undefined, null, false].includes(part['continue-on-error']),
              ),
          ),
      ),
  )
}

// ---- which checks a pull request into a branch reports ----

const globToRegExp = (glob) =>
  new RegExp(
    `^${glob
      .split(/(\*\*|\*)/)
      .map((part) =>
        part === '**'
          ? '.*'
          : part === '*'
            ? '[^/]*'
            : part.replace(/[.+^${}()|\\]/g, '\\$&'),
      )
      .join('')}$`,
  )

/** The last pattern that matches decides, and `!` takes a branch out again. */
const matches = ({ branch, patterns }) =>
  patterns.reduce((matched, pattern) => {
    const out = String(pattern).startsWith('!')
    const glob = out ? pattern.slice(1) : String(pattern)
    return globToRegExp(glob).test(branch) ? !out : matched
  }, false)

/** The events by which a pull request into `branch` starts the workflow. */
function startedBy({ events, branch }) {
  const byPull = ['pull_request', 'pull_request_target'].filter((event) => {
    if (!(event in events)) return false
    const { branches, 'branches-ignore': ignored } = asMap(events[event])
    if (ignored) return !matches({ branch, patterns: asList(ignored) })
    return !branches || matches({ branch, patterns: asList(branches) })
  })
  // A push to any branch reports on the commit that the pull request ends in.
  const push = asMap(events.push)
  const onAnyPush =
    'push' in events && !['branches', 'tags'].some((key) => key in push)
  return onAnyPush ? [...byPull, 'push'] : byPull
}

const strings = (value) =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : []

/** `text` cut at `operator`, where that stands outside brackets and strings. */
function splitAt(text, operator) {
  const parts = ['']
  let depth = 0
  for (const token of text.match(/'(?:[^']|'')*'|\|\||&&|[^]/g) ?? []) {
    if (token === '(') depth += 1
    if (token === ')') depth -= 1
    if (token === operator && depth === 0) parts.push('')
    else parts[parts.length - 1] += token
  }
  return parts.map((part) => part.trim())
}

/** Each name `a && 'x' || 'y'` can give. Null stands for one that only a run knows. */
function outcomes(expression) {
  const options = splitAt(expression, '||')
  if (options.length > 1) return options.flatMap(outcomes)
  const last = splitAt(expression, '&&').at(-1)
  const [, literal] = last.match(/^'((?:[^']|'')*)'$/) ?? []
  if (literal !== undefined) return [literal]
  const [, inner] = last.match(/^\(([^]*)\)$/) ?? []
  return inner === undefined ? [null] : outcomes(inner)
}

/** Whether the job can report under `name`. Null when only a run could tell. */
function reports({ id, job, name }) {
  const own = String(job.name ?? id)
  // `caller / called` for a called workflow, `name (value)` for a matrix.
  if (!own.includes('${{'))
    return (
      own === name ||
      (job.uses !== undefined && name.startsWith(`${own} / `)) ||
      (job.strategy?.matrix !== undefined && name.startsWith(`${own} (`))
    )
  const [, whole] = own.trim().match(/^\$\{\{((?:(?!\}\})[^])*)\}\}$/) ?? []
  const names = whole === undefined ? [null] : outcomes(whole)
  if (names.includes(name)) return true
  const [before] = own.split('${{')
  return names.includes(null) && name.startsWith(before) ? null : false
}

/** Whether a job posts `name` as a commit status through the API. */
const postsStatus = ({ content, jobs, name }) =>
  [content, ...jobs.map(({ job }) => job)].some(
    ({ permissions }) =>
      permissions === 'write-all' || asMap(permissions).statuses === 'write',
  ) && strings(content).some((text) => text.includes(name))

/**
 * Whether a pull request into `branch` can get the check `context`: true, false, or null
 * when a job's name comes from a run. Gitea writes a check as `workflow / job (event)`.
 */
export function canReport({ workflows, branch, context, gitea }) {
  const answers = workflows.flatMap((workflow) => {
    const events = startedBy({ events: workflow.events, branch })
    if (events.length === 0) return []
    let name = context
    if (gitea) {
      const [, inner, event] = context.match(/^(.*) \(([\w-]+)\)$/) ?? []
      const start = `${workflow.name} / `
      if (events.includes(event) && inner.startsWith(start))
        name = inner.slice(start.length)
    }
    return [
      postsStatus({ ...workflow, name: context }),
      ...(gitea && name === context
        ? []
        : workflow.jobs.map((job) => reports({ ...job, name }))),
    ]
  })
  if (answers.includes(true)) return true
  return answers.includes(null) ? null : false
}
