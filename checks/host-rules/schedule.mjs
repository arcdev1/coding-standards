// Whether a scheduled workflow really asks the host. There are more ways to write a step
// that does nothing than anybody can list, so this says what the step looks like, and
// everything else is a finding.
import { posix } from 'node:path'

import { asList, asMap } from './workflows.mjs'

const SCRIPT = 'standards/host-rules/host.mjs'
export const COMMAND = `node ${SCRIPT}`

const STEP_KEYS = [
  'name',
  'id',
  'run',
  'env',
  'working-directory',
  'timeout-minutes',
]
const JOB_KEYS = [
  'name',
  'runs-on',
  'needs',
  'permissions',
  'env',
  'defaults',
  'concurrency',
  'container',
  'services',
  'outputs',
  'timeout-minutes',
  'steps',
]
// Each of these can point the program elsewhere, or start another one.
const STEERING = /^(GITHUB_.*|NODE_OPTIONS|PATH|BASH_ENV|ENV)$/i

const CRON = [
  { from: 0, to: 59 },
  { from: 0, to: 23 },
  // A day of the month or a month can keep it from running for weeks, or for ever.
  { every: true },
  { every: true },
  { from: 0, to: 6, names: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] },
]

function isFieldRight({ from, to, every, names = [] }, field) {
  if (every) return field === '*'
  const number = (text) =>
    names.includes(text.toUpperCase())
      ? names.indexOf(text.toUpperCase())
      : /^\d+$/.test(text)
        ? Number(text)
        : NaN
  return field.split(',').every((part) => {
    const [, range, step] = part.match(/^([^/]+)(?:\/(\d+))?$/) ?? []
    if (range === undefined || Number(step ?? 1) < 1) return false
    if (range === '*') return true
    const ends = range.split('-').map(number)
    return (
      ends.length <= 2 &&
      ends[0] >= from &&
      ends.at(-1) <= to &&
      ends[0] <= ends.at(-1)
    )
  })
}

/** Whether the cron line is valid and runs at least once a week. */
function isWeekly(cron) {
  const fields = String(cron).trim().split(/\s+/)
  return (
    fields.length === CRON.length &&
    CRON.every((field, i) => isFieldRight(field, fields[i]))
  )
}

/** The first job with an `if` that job `id` waits for, directly or through another. */
function conditionalNeed({ jobs, id, seen = [] }) {
  const needed = asList(jobs.get(id)?.needs).filter((n) => !seen.includes(n))
  return needed
    .map((need) =>
      jobs.get(need)?.if !== undefined
        ? need
        : conditionalNeed({ jobs, id: need, seen: [...seen, need] }),
    )
    .find(Boolean)
}

/** What is wrong with a step before it, as far as its text shows. */
function harmBefore(step) {
  const { run, uses, with: inputs, 'working-directory': folder } = asMap(step)
  const text = `${folder ?? ''}/\n${run ?? ''}`.replace(
    /\bnode standards\/\S+/g,
    '',
  )
  if (/\bGITHUB_(ENV|PATH)\b|\bstandards\//.test(text))
    return 'a step before it writes to GITHUB_ENV, GITHUB_PATH or standards/, or may do so'
  if (
    /(^|\/)actions\/checkout@/.test(uses ?? '') &&
    ['repository', 'ref'].some((key) => asMap(inputs)[key] !== undefined)
  )
    return 'a step before it checks out another repository or ref'
  return null
}

/** Everything that keeps the step from being the one that is asked for. */
function faults({ workflow, id, job, step, index, appFolder }) {
  const { content, events } = workflow
  const levels = [content, job, step].map((level) => asMap(level.env))
  const steering = levels
    .flatMap(Object.keys)
    .find((name) => STEERING.test(name) && name !== 'GITHUB_TOKEN')
  const [byWorkflow, byJob] = [content, job].map((level) =>
    asMap(asMap(level.defaults).run),
  )
  const folder = posix.join(
    String(
      step['working-directory'] ??
        byJob['working-directory'] ??
        byWorkflow['working-directory'] ??
        '.',
    ),
    '.',
  )
  const extra = ({ part, keys }) =>
    Object.keys(part).filter((key) => !keys.includes(key))
  const need = conditionalNeed({
    jobs: new Map(workflow.jobs.map((entry) => [entry.id, entry.job])),
    id,
  })
  return [
    String(step.run).trim() !== COMMAND &&
      `it does not run exactly \`${COMMAND}\``,
    ...extra({ part: step, keys: STEP_KEYS }).map(
      (key) => `the step sets ${key}`,
    ),
    ...extra({ part: job, keys: JOB_KEYS }).map(
      (key) => `job ${id} sets ${key}`,
    ),
    need && `job ${id} needs job ${need}, which has an if`,
    [byWorkflow, byJob].some(({ shell }) => shell !== undefined) &&
      'the defaults name another shell',
    steering && `an env sets ${steering}`,
    asMap(step.env).GITHUB_TOKEN === undefined &&
      'the step has no GITHUB_TOKEN in its env',
    folder.replace(/\/$/, '') !== appFolder &&
      `it runs in the folder ${folder}, and needs working-directory: ${appFolder}`,
    ...asList(job.steps).slice(0, index).map(harmBefore),
    !asList(events.schedule).some((entry) => isWeekly(asMap(entry).cron)) &&
      'there is no schedule that runs at least weekly. Give it a cron with * for the day of the month and the month',
  ].filter(Boolean)
}

/**
 * Null when a scheduled workflow asks the host. Otherwise what is wrong with the step that
 * comes nearest, as { file, id, faults }, or { faults: [] } when there is none.
 */
export function scheduledStep({ workflows, appFolder }) {
  const steps = workflows
    .filter(({ events }) => 'schedule' in events)
    .flatMap((workflow) =>
      workflow.jobs.flatMap(({ id, job }) =>
        asList(job.steps).flatMap((step, index) =>
          String(asMap(step).run ?? '').includes(SCRIPT)
            ? {
                file: workflow.file,
                id,
                faults: faults({ workflow, id, job, step, index, appFolder }),
              }
            : [],
        ),
      ),
    )
    .sort((a, b) => a.faults.length - b.faults.length)
  const [nearest = { faults: [] }] = steps
  return steps.length > 0 && nearest.faults.length === 0 ? null : nearest
}
