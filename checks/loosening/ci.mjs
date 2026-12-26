// Compares what CI enforces: which gate commands run, on what condition, and with which
// permissions. A new action version, a renamed step or an added one changes none of that.
import { posix } from 'node:path'

import { parse } from 'yaml'

import {
  checksLess,
  commandText,
  gateCommands,
  sameCommand,
  toolText,
} from './gate-commands.mjs'
import { contentOf } from './text.mjs'

const WORKFLOW = /^\.(github|gitea)\/workflows\/[^/]+\.ya?ml$/
const PULL_REQUEST = ['pull_request', 'pull_request_target']
const SCANNER = /(gitleaks|trufflehog|codeql|semgrep|trivy|zizmor|actionlint)/i

// A shell that stops at the first command that fails.
const STRICT_SHELL = /^(bash|sh|bash (?=.*-\w*e)[\w -]+ \{0\})$/

const isMap = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const asMap = (value) => (isMap(value) ? value : {})
const asList = (value) =>
  value === undefined || value === null ? [] : [].concat(value)

/** `text` cut at `operator`, outside brackets and quotes. */
function cut(text, operator) {
  const parts = ['']
  let depth = 0
  for (const piece of text.match(/'[^']*'|&&|\|\||[\s\S]/g) ?? []) {
    if (piece === '(') depth += 1
    if (piece === ')') depth -= 1
    if (piece === operator && depth === 0) parts.push('')
    else parts[parts.length - 1] += piece
  }
  return parts.map((part) => part.trim())
}

/** True for `(a || b)`, and false for `(a) == (b)`. */
function isWrapped(text) {
  let depth = 0
  const pieces = text.match(/'[^']*'|[\s\S]/g) ?? []
  const end = pieces.findIndex((piece) => {
    if (piece === '(') depth += 1
    if (piece === ')') depth -= 1
    return depth === 0
  })
  return pieces.length > 1 && pieces[0] === '(' && end === pieces.length - 1
}

// What every healthy run meets, and what is so whenever a pull request starts the run.
const ALWAYS =
  /^(true|always\(\)|success\(\)|!\s?cancelled\(\)|(steps|needs)\.[\w-]+\.(outcome|conclusion|result) (== '(success|skipped)'|!= '(failure|cancelled|skipped)'))$/
const ON_PULL_REQUEST =
  /^github\.event_name (== 'pull_request(_target)?'|!= '(?!pull_request)\w+')$/
const NOT_ON_PULL_REQUEST =
  /^github\.event_name (!= 'pull_request(_target)?'|== '(?!pull_request)\w+')$/

/** The parts of a condition that all have to hold on a pull request. */
function conditions(value) {
  if (value === undefined || value === null) return []
  const text = String(value)
    .replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const any = cut(text, '||')
  if (any.length > 1) {
    const holds = any.some((part) => conditions(part).length === 0)
    return holds ? [] : [text]
  }
  const all = cut(text, '&&')
  if (all.length > 1) return all.flatMap(conditions)
  if (isWrapped(text)) return conditions(text.slice(1, -1))
  return ALWAYS.test(text) || ON_PULL_REQUEST.test(text) ? [] : [text]
}

const isOn = (value) => value !== undefined && value !== false
const runsAnyway = (job) =>
  /always\(\)|cancelled\(\)|failure\(\)/.test(String(job.if ?? ''))

/** The shell and the folder that a step, or the defaults of a job, sets. */
const placeOf = (step, { shell = '', dir = '.' } = {}) => ({
  shell:
    step.shell === undefined
      ? shell
      : STRICT_SHELL.test(step.shell)
        ? ''
        : String(step.shell),
  dir:
    step['working-directory'] === undefined
      ? dir
      : posix.join(String(step['working-directory']), '.'),
})

/** Every workflow of the tree, and what each of its jobs runs. */
export function readCi({ tree, scripts, skip }) {
  const files = tree.files.filter((file) => WORKFLOW.test(file) && !skip(file))
  const workflows = files.map((file) => {
    let content
    try {
      content = asMap(parse(tree.read(file), { merge: true }))
    } catch {
      throw new Error(
        `${file} is not valid YAML, so nobody can say what it runs`,
      )
    }
    const on = isMap(content.on)
      ? content.on
      : Object.fromEntries(asList(content.on).map((event) => [event, null]))
    const text = tree.read(file)
    return {
      file,
      text,
      content,
      on,
      jobs: Object.entries(asMap(content.jobs)),
    }
  })
  const readShell = (path) => {
    const tail = posix.normalize(path.replace(/\$\{?\w+\}?/g, '.'))
    const name = tail.replace(/^(\.\.\/)+/, '')
    const file = tree.files.find((f) => f === name || f.endsWith(`/${name}`))
    return file ? tree.read(file) : null
  }

  const commands = []
  const runSteps = ({ steps, context, seen }) => {
    for (const step of asList(steps).map(asMap)) {
      const inner = {
        ...context,
        when: [...context.when, ...conditions(step.if)],
        soft: context.soft || isOn(step['continue-on-error']),
        ...placeOf(step, context),
      }
      const uses = String(step.uses ?? '')
      if (/^[.$]\//.test(uses) && !seen.includes(uses)) {
        const folder = posix.normalize(uses.replace(/^\$/, '.'))
        const file = ['action.yml', 'action.yaml']
          .map((name) => posix.join(folder, name))
          .find((path) => tree.files.includes(path))
        const action = file ? asMap(parse(tree.read(file))) : {}
        runSteps({
          steps: asMap(action.runs).steps,
          context: inner,
          seen: [...seen, uses],
        })
      } else if (SCANNER.test(uses))
        commands.push({
          tool: uses.replace(/@.*$/, ''),
          args: [],
          ignored: false,
          ...inner,
        })
      if (typeof step.run === 'string')
        for (const command of gateCommands({
          text: step.run,
          scripts,
          readShell,
        }))
          commands.push({ ...command, ...inner })
    }
  }
  const runJobs = ({ workflow, events, when, soft, seen }) => {
    for (const [, value] of workflow.jobs) {
      const job = asMap(value)
      const context = {
        events,
        when: [...when, ...conditions(job.if)],
        soft: soft || isOn(job['continue-on-error']),
        ...placeOf(
          asMap(asMap(job.defaults).run),
          placeOf(asMap(asMap(workflow.content.defaults).run)),
        ),
      }
      runSteps({ steps: job.steps, context, seen: [] })
      const called = workflows.find(
        ({ file }) => `./${file}` === String(job.uses ?? ''),
      )
      if (called && !seen.includes(called.file))
        runJobs({
          workflow: called,
          ...context,
          seen: [...seen, called.file],
        })
    }
  }
  for (const workflow of workflows)
    runJobs({
      workflow,
      events: Object.keys(workflow.on),
      when: [],
      soft: false,
      seen: [workflow.file],
    })
  return { workflows, commands }
}

const onPullRequest = ({ events, when }) =>
  events.some((event) => PULL_REQUEST.includes(event)) &&
  !when.some((part) => NOT_ON_PULL_REQUEST.test(part))

function commandChanges({ before, after }) {
  const lines = []
  const told = new Set()
  // One line for the commands that share a cause, in the order found.
  const causes = new Map()
  const add = (cause, command) => {
    const names = causes.get(cause) ?? new Set()
    causes.set(cause, names.add(toolText(command)))
  }
  const notes = []
  for (const was of before) {
    const same = after.filter(({ tool }) => tool === was.tool)
    const name = commandText(was)
    if (same.length === 0) {
      if (!told.has(name)) lines.push(`no job runs \`${name}\` any more`)
      told.add(name)
      continue
    }
    const full = same.filter(
      (is) => checksLess({ before: was, after: is }) === null,
    )
    if (full.length === 0) {
      const [is] = same
      const why = checksLess({ before: was, after: is })
      if (!told.has(name))
        lines.push(`\`${name}\` is now \`${commandText(is)}\`: ${why}`)
      told.add(name)
      continue
    }
    if (!full.some((is) => sameCommand(was, is)))
      notes.push(`\`${name}\` is now \`${commandText(full[0])}\``)
    const onTime = onPullRequest(was) ? full.filter(onPullRequest) : full
    if (onTime.length === 0) {
      add('no longer runs on a pull request', was)
      continue
    }
    const firm = was.soft ? onTime : onTime.filter(({ soft }) => !soft)
    if (firm.length === 0) {
      add('may now fail, by `continue-on-error`', was)
      continue
    }
    const inShell = firm.filter(({ shell }) => shell === was.shell)
    if (inShell.length === 0) {
      add(`now runs in the shell \`${firm[0].shell || 'bash'}\``, was)
      continue
    }
    const inPlace = inShell.filter(({ dir }) => dir === was.dir)
    if (inPlace.length === 0) {
      add(`now runs in the folder \`${inShell[0].dir}\``, was)
      continue
    }
    const extra = inPlace
      .map((is) => is.when.filter((part) => !was.when.includes(part)))
      .sort((a, b) => a.length - b.length)[0]
    if (extra.length > 0) add(`now runs only if ${extra.join(' && ')}`, was)
  }
  for (const [cause, names] of causes)
    lines.push(`\`${[...names].join('`, `')}\` ${cause}`)
  return { lines, notes }
}

/** Triggers on pull requests that are gone or start for fewer of them. */
function triggerChanges({ was, is }) {
  const event = PULL_REQUEST.find((name) => name in was.on)
  if (!event) return []
  if (!is || !(event in is.on))
    return is ? [`${was.file} no longer starts on ${event}`] : []
  const [old, now] = [asMap(was.on[event]), asMap(is.on[event])]
  const fewer = (key) => {
    const list = asList(now[key])
    if (list.length === 0) return []
    if (old[key] === undefined) return list
    return asList(old[key]).filter((entry) => !list.includes(entry))
  }
  const more = (key) =>
    asList(now[key]).filter((entry) => !asList(old[key]).includes(entry))
  const usual = ['opened', 'synchronize', 'reopened']
  const types = (on) => (on.types === undefined ? usual : asList(on.types))
  const lost = types(old).filter(
    (type) => usual.includes(type) && !types(now).includes(type),
  )
  return [
    ...['branches', 'paths'].flatMap((key) =>
      fewer(key).length > 0
        ? [
            `${was.file}: ${event} starts for fewer ${key}, now ${JSON.stringify(now[key])}`,
          ]
        : [],
    ),
    ...['branches-ignore', 'paths-ignore'].flatMap((key) =>
      more(key).length > 0
        ? [`${was.file}: ${event} has a new ${key}: ${more(key).join(', ')}`]
        : [],
    ),
    ...(lost.length > 0
      ? [`${was.file}: ${event} no longer starts on ${lost.join(', ')}`]
      : []),
  ]
}

/**
 * Each write permission of a workflow and its jobs. With no block at all, the host's
 * setting decides, and on Gitea that lets a pull request's run write a commit status.
 */
function writes({ content, jobs }) {
  const of = (permissions) => {
    if (permissions === 'write-all') return ['write-all']
    return Object.entries(asMap(permissions))
      .filter(([, level]) => level === 'write')
      .map(([scope]) => `${scope}: write`)
  }
  const top =
    content.permissions === undefined &&
    jobs.some(([, job]) => asMap(job).permissions === undefined)
      ? ['every right, because it has no `permissions`']
      : of(content.permissions)
  return new Set([
    ...top,
    ...jobs.flatMap(([, job]) => of(asMap(job).permissions)),
  ])
}

const APPROVAL_NAME = 'standards-approval'

/** True for the approval job's name, and for a computed name that holds a part of it. */
const canBeApproval = (name) => {
  const text = String(name).trim().toLowerCase()
  return (
    text === APPROVAL_NAME ||
    (text.includes('${{') && /standards|approval/.test(text))
  )
}

/** Workflows and jobs that a branch rule could take for the approval job. */
const lookalikes = ({ content, jobs }) => [
  ...(canBeApproval(content.name ?? '') ? [`workflow ${content.name}`] : []),
  ...jobs.flatMap(([id, job]) =>
    canBeApproval(asMap(job).name ?? id)
      ? [`job ${id}${asMap(job).name ? `, named ${asMap(job).name}` : ''}`]
      : [],
  ),
]

/** A final job that waits for fewer of the jobs that still exist. */
function needChanges({ was, is }) {
  const now = new Map(is.jobs)
  return was.jobs.flatMap(([id, value]) => {
    const [old, next] = [asMap(value), asMap(now.get(id))]
    if (!now.has(id) || !runsAnyway(old)) return []
    const lost = asList(old.needs).filter(
      (need) => now.has(need) && !asList(next.needs).includes(need),
    )
    return lost.length > 0
      ? [`${was.file}: job ${id} no longer waits for ${lost.join(', ')}`]
      : []
  })
}

export function ciChanges({ before, after }) {
  const { lines, notes } = commandChanges({
    before: before.commands,
    after: after.commands,
  })
  for (const was of before.workflows) {
    const is = after.workflows.find(({ file }) => file === was.file)
    lines.push(...triggerChanges({ was, is }))
    if (is) lines.push(...needChanges({ was, is }))
  }
  for (const is of after.workflows) {
    const was = before.workflows.find(({ file }) => file === is.file)
    const had = was ? writes(was) : new Set()
    const fresh = [...writes(is)].filter((write) => !had.has(write))
    if (fresh.length > 0)
      lines.push(
        `${is.file} has a new permission: ${fresh.join(', ')} (${contentOf(is.text)})`,
      )
    const known = was ? lookalikes(was) : []
    for (const name of lookalikes(is))
      if (!known.includes(name))
        lines.push(
          `${is.file}: ${name} can stand under the name of the approval job, ${APPROVAL_NAME} (${contentOf(is.text)})`,
        )
  }
  return { lines: lines.map((line) => `CI: ${line}`), notes }
}
