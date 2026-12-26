// Compares what CI enforces: which gate commands run, on what condition, and with which
// permissions. A new action version, a renamed step or an added one changes none of that.
import { posix } from 'node:path'

import { parse } from 'yaml'

import {
  checksLess,
  commandText,
  gateCommands,
  isExplained,
  reachedText,
  sameCommand,
  toolText,
} from './gate-commands.mjs'
import { contentOf } from './text.mjs'

const WORKFLOW = /^\.(github|gitea)\/workflows\/[^/]+\.ya?ml$/
const PULL_REQUEST = ['pull_request', 'pull_request_target']
const SCANNER = /(gitleaks|trufflehog|codeql|semgrep|trivy|zizmor|actionlint)/i

// The shells, by their exact words, that stop at the first command that fails. The first
// ones lose a failure in front of a pipe.
const STOPPING_SHELLS = ['', 'sh', 'bash -e {0}']
const PIPEFAIL_SHELLS = [
  'bash',
  'bash -eo pipefail {0}',
  'bash --noprofile --norc -eo pipefail {0}',
]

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

/** A value as text that does not depend on the order of its keys. */
const stable = (value) =>
  value === undefined || value === null
    ? ''
    : JSON.stringify(value, (_, inner) =>
        isMap(inner)
          ? Object.fromEntries(
              Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
            )
          : inner,
      )

const isOn = (value) => value !== undefined && value !== false
const runsAnyway = (job) =>
  /always\(\)|cancelled\(\)|failure\(\)/.test(String(job.if ?? ''))

/** The shell and the folder that a step, or the defaults of a job, sets. */
const placeOf = (step, { shell = '', dir = '.' } = {}) => ({
  shell: step.shell === undefined ? shell : String(step.shell).trim(),
  dir:
    step['working-directory'] === undefined
      ? dir
      : posix.join(String(step['working-directory']), '.'),
})

/** The shell to compare: '' for one that loses no failure of this text. */
function shellFor({ shell, around }) {
  if (PIPEFAIL_SHELLS.includes(shell)) return ''
  if (!STOPPING_SHELLS.includes(shell)) return shell
  return / \| /.test(around) ? 'one without pipefail' : ''
}

/** What stands around a gate, as { name: { key, content } }. Two equal keys are no change. */
function aroundOf({ command, context }) {
  const { job, workflow, envs, inputs, dir } = context
  const same = (value) => ({ key: stable(value), content: stable(value) })
  const list = (values) => same(values.length > 0 ? values : undefined)
  const env = (values) => {
    const variables = Object.assign({}, ...values.map(asMap))
    return {
      ...list(Object.keys(variables).length > 0 ? [variables] : []),
      variables,
    }
  }
  const parts = {
    'env of the workflow': env([workflow.content.env]),
    'env of the job': env([job.env]),
    'container of the job': same(job.container),
    'env of the step': env(envs),
    inputs: list(inputs),
    'shell of the step': same(shellFor({ ...context, ...command })),
    'folder of the step': same(dir),
    'text of the step': { key: command.around, content: command.whole },
  }
  const text = JSON.stringify([parts, command.args])
  if (/\bmatrix\./.test(text)) parts.matrix = same(asMap(job.strategy).matrix)
  return parts
}

/** The conditions of the jobs that a job waits for: when one is skipped, so is the job. */
function conditionsOfNeeds({ job, jobs, seen = [] }) {
  if (runsAnyway(job)) return []
  return asList(job.needs)
    .filter((need) => !seen.includes(need))
    .flatMap((need) => {
      const needed = asMap(jobs.get(need))
      return [
        ...conditions(needed.if),
        ...conditionsOfNeeds({ job: needed, jobs, seen: [...seen, need] }),
      ]
    })
}

/** The text of every step in the workflows, the actions and the shell files of CI. */
export function runTexts(tree) {
  const texts = []
  const walk = (value) => {
    if (typeof value !== 'object' || value === null) return
    if (typeof value.run === 'string') texts.push(value.run)
    Object.values(value).forEach(walk)
  }
  for (const file of tree.files)
    if (/^\.(github|gitea)\/.*\.ya?ml$/.test(file))
      try {
        walk(parse(tree.read(file), { merge: true }))
      } catch {
        // `readCi` says so for a workflow. Nothing else here runs.
      }
    else if (/^\.(github|gitea)\/.*\.sh$/.test(file))
      texts.push(tree.read(file))
  return texts
}

/**
 * The workflows that a host starts. GitHub reads its own folder. Gitea reads its own when it
 * is there, and that of GitHub only when it is not.
 */
export const startedBy = (host, { files }) => {
  const own = '.gitea/workflows/'
  const isForge = host === 'Gitea' && files.some((f) => f.startsWith(own))
  return (file) => file.startsWith(isForge ? own : '.github/workflows/')
}

/** Every workflow that `host` starts in the tree, and what each of its jobs runs. */
export function readCi({ tree, scripts, skip, host }) {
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
  // A step says a path from its own folder, or through a variable.
  const shellReader = (dir) => (path) => {
    const tail = posix.normalize(path.replace(/\$\{?\w+\}?/g, '.'))
    const name = tail.replace(/^(\.\.\/)+/, '')
    const found = tree.files.filter((f) => f === name || f.endsWith(`/${name}`))
    if (found.length === 0) return null
    const [file] = [posix.join(dir, tail), name, ...found].filter((f) =>
      found.includes(f),
    )
    // With several of that name, a change of any may be a change of the one that runs.
    const twins =
      found.length > 1 ? contentOf(found.map(tree.read).join('\n')) : ''
    return { text: tree.read(file), twins }
  }

  const commands = []
  // The steps in front of a gate, in the same job.
  const early = []
  const runSteps = ({ steps, context, seen }) => {
    for (const step of asList(steps).map(asMap)) {
      const inner = {
        ...context,
        when: [...context.when, ...conditions(step.if)],
        soft: context.soft || isOn(step['continue-on-error']),
        envs: [...context.envs, ...asList(step.env)],
        ...placeOf(step, context),
      }
      const readShell = shellReader(inner.dir)
      const uses = String(step.uses ?? '')
      if (/^[.$]\//.test(uses) && !seen.includes(uses)) {
        const folder = posix.normalize(uses.replace(/^\$/, '.'))
        const file = ['action.yml', 'action.yaml']
          .map((name) => posix.join(folder, name))
          .find((path) => tree.files.includes(path))
        const action = file ? asMap(parse(tree.read(file))) : {}
        runSteps({
          steps: asMap(action.runs).steps,
          context: {
            ...inner,
            inputs: [...inner.inputs, ...asList(step.with)],
          },
          seen: [...seen, uses],
        })
        continue
      }
      const run = typeof step.run === 'string' ? step.run : ''
      const found = SCANNER.test(uses)
        ? [
            {
              tool: uses.replace(/@.*$/, ''),
              args: [],
              ignored: false,
              around: stable(step.with),
              whole: stable(step.with),
            },
          ]
        : gateCommands({
            text: run,
            scripts,
            readShell,
            stops: [...STOPPING_SHELLS, ...PIPEFAIL_SHELLS].includes(
              inner.shell,
            ),
          })
      for (const command of found)
        commands.push({
          ...command,
          ...inner,
          parts: aroundOf({ command, context: inner }),
        })
      const { name, id, ...rest } = step
      context.steps.push({
        place: context.place,
        holdsGate: found.length > 0,
        name: String(name ?? id ?? (run.trim().split('\n')[0] || uses)),
        key: [
          stable({ ...rest, uses: uses.replace(/@.*$/, '') }),
          reachedText({ text: run, scripts, readShell }),
        ].join('\n'),
      })
    }
  }
  const runJobs = ({ workflow, events, when, soft, seen, inputs }) => {
    const jobs = new Map(workflow.jobs)
    for (const [id, value] of workflow.jobs) {
      const job = asMap(value)
      const context = {
        workflow,
        job,
        place: `${workflow.file}, job ${id}`,
        events,
        when: [
          ...new Set([
            ...when,
            ...conditions(job.if),
            ...conditionsOfNeeds({ job, jobs }),
          ]),
        ],
        soft: soft || isOn(job['continue-on-error']),
        envs: [],
        inputs,
        steps: [],
        ...placeOf(
          asMap(asMap(job.defaults).run),
          placeOf(asMap(asMap(workflow.content.defaults).run)),
        ),
      }
      runSteps({ steps: job.steps, context, seen: [] })
      const last = context.steps.findLastIndex(({ holdsGate }) => holdsGate)
      early.push(...context.steps.slice(0, Math.max(last, 0)))
      const called = workflows.find(
        ({ file }) => `./${file}` === String(job.uses ?? ''),
      )
      if (called && !seen.includes(called.file))
        runJobs({
          workflow: called,
          events,
          when: context.when,
          soft: context.soft,
          inputs: [...inputs, ...asList(job.with)],
          seen: [...seen, called.file],
        })
    }
  }
  // One in the other folder runs only when it is called.
  const isStarted = startedBy(host, tree)
  const started = workflows.filter(({ file }) => isStarted(file))
  for (const workflow of started)
    runJobs({
      workflow,
      events: Object.keys(workflow.on),
      when: [],
      soft: false,
      inputs: [],
      seen: [workflow.file],
    })
  return { workflows: started, commands, early }
}

const onPullRequest = ({ events, when }) =>
  events.some((event) => PULL_REQUEST.includes(event)) &&
  !when.some((part) => NOT_ON_PULL_REQUEST.test(part))

/** The names of the variables that differ, as ': A, B', or '' for another part. */
function variablesThatDiffer(was, is) {
  const [old, now] = [was?.variables ?? {}, is?.variables ?? {}]
  const names = Object.keys({ ...old, ...now }).filter(
    (name) => stable(old[name]) !== stable(now[name]),
  )
  return names.length > 0 ? `: ${names.join(', ')}` : ''
}

/** The parts around a gate that differ. A shell that loses nothing is never a loss. */
const partsThatDiffer = (was, is) =>
  [...new Set([...Object.keys(was.parts), ...Object.keys(is.parts)])].filter(
    (name) => {
      const [old, now] = [was, is].map(({ parts }) => parts[name]?.key ?? '')
      if (name === 'shell of the step')
        return old !== now && now !== '' && was.shell !== is.shell
      return old !== now
    },
  )

function commandChanges({ before, after }) {
  const lines = []
  const notes = []
  // One line for the commands that share a cause, in the order found.
  const causes = new Map()
  const add = (command, sentence) => {
    const key = sentence('')
    if (!causes.has(key)) causes.set(key, { sentence, names: new Set() })
    causes.get(key).names.add(toolText(command))
  }
  for (const was of before) {
    const name = commandText(was)
    let pool = after.filter(({ tool }) => tool === was.tool)
    if (pool.length === 0) {
      lines.push(`no job runs \`${name}\` any more`)
      continue
    }
    // Goes on with those that pass, or says the loss and goes on with all of them: a yes
    // to one loss is none to the next.
    const narrow = (passes, tell) => {
      const left = pool.filter(passes)
      if (left.length > 0) pool = left
      else tell(pool[0])
    }
    const whyLess = (is) => checksLess({ before: was, after: is })
    narrow(
      (is) => whyLess(is) === null,
      (is) =>
        lines.push(`\`${name}\` is now \`${commandText(is)}\`: ${whyLess(is)}`),
    )
    // Nothing around it matters when its failure is ignored, and that is told.
    if (pool[0].ignored && !was.ignored) continue
    if (whyLess(pool[0]) === null) {
      narrow(
        (is) => isExplained({ before: was, after: is }),
        (is) => lines.push(`\`${name}\` is now \`${commandText(is)}\``),
      )
      if (
        isExplained({ before: was, after: pool[0] }) &&
        !pool.some((is) => sameCommand(was, is))
      )
        notes.push(`\`${name}\` is now \`${commandText(pool[0])}\``)
    }
    if (onPullRequest(was))
      narrow(onPullRequest, () =>
        add(was, (names) => `${names} no longer runs on a pull request`),
      )
    if (!was.soft)
      narrow(
        ({ soft }) => !soft,
        () =>
          add(
            was,
            (names) => `${names} may now fail, by \`continue-on-error\``,
          ),
      )
    const [{ is, extra, differ }] = pool
      .map((is) => ({
        is,
        extra: onPullRequest(is)
          ? is.when.filter((part) => !was.when.includes(part))
          : [],
        differ: partsThatDiffer(was, is),
      }))
      .sort(
        (a, b) =>
          a.extra.length + a.differ.length - b.extra.length - b.differ.length ||
          Number(b.is.place === was.place) - Number(a.is.place === was.place),
      )
    if (extra.length > 0)
      add(was, (names) => `${names} now runs only if ${extra.join(' && ')}`)
    for (const part of differ) {
      const content = contentOf(is.parts[part]?.content ?? '')
      const names = variablesThatDiffer(was.parts[part], is.parts[part])
      add(
        was,
        (gates) =>
          `${is.place}: around ${gates}, the ${part} changed${names} (${content})`,
      )
    }
  }
  for (const { sentence, names } of causes.values())
    lines.push(sentence(`\`${[...names].join('`, `')}\``))
  return { lines: [...new Set(lines)], notes }
}

/** New or changed steps in front of a gate. What they do to the machine, the gate meets. */
function earlySteps({ before, after }) {
  const lines = []
  const notes = []
  const known = new Set(before.map(({ key }) => key))
  for (const { key, name, place } of after) {
    if (known.has(key)) continue
    if (/GITHUB_(PATH|ENV)/.test(key))
      lines.push(
        `${place}: a step before a gate can change its env or PATH: ${name} (${contentOf(key)})`,
      )
    else notes.push(`${place}: a step before a gate is new or changed: ${name}`)
  }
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

export function ciChanges({ before, after, name }) {
  const { lines, notes } = commandChanges({
    before: before.commands,
    after: after.commands,
  })
  const steps = earlySteps({ before: before.early, after: after.early })
  lines.push(...steps.lines)
  notes.push(...steps.notes)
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
  return { lines: lines.map((line) => `${name}: ${line}`), notes }
}
