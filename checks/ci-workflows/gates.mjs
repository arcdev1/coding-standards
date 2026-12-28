// What every workflow owes §12.1: a time limit on each job, the gate and a secret scan on
// each pull request, a smoke check after each deploy, and a ready mark that its author
// cannot give.
import { existsSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'

import { commandLines, packageScripts } from './commands.mjs'
import { gitIgnored } from './git-ignored.mjs'
import {
  actionFolder,
  asList,
  asMap,
  dotted,
  expressionsIn,
  isLocal,
  isMap,
  isSet,
  PULL_REQUEST,
  readYaml,
  scalars,
} from './read.mjs'

// ---- the steps ----

/** Each step of the workflow with its job, those of the local actions it runs included. */
export function stepsWithJob({ workflow, actions }) {
  const inside = ({ step, path, source, seen, ...rest }) => {
    const own = { step, path, source, ...rest }
    if (typeof step.uses !== 'string' || !isLocal(step.uses)) return [own]
    const folder = actionFolder(step.uses)
    const action = actions.get(folder)
    if (!action || seen.includes(folder)) return [own]
    return action.steps.flatMap((s) =>
      inside({
        ...rest,
        step: s.step,
        path: s.path,
        source: action,
        seen: [...seen, folder],
        // A step in an action runs only when the step that calls the action does.
        callers: [...rest.callers, step],
      }),
    )
  }
  return workflow.jobs.flatMap(({ id, job, path }) =>
    asList(job.steps ?? []).flatMap((step, i) =>
      inside({
        step: asMap(step),
        path: [...path, 'steps', i],
        source: workflow,
        seen: [],
        callers: [],
        id,
        job,
        workflow,
      }),
    ),
  )
}

/**
 * Whether a commit to a pull request starts the workflow. Without `types`, it runs when a
 * pull request opens and on each commit.
 */
export const startsOnCommit = ({ events }) =>
  PULL_REQUEST.filter((event) => event in events).some((event) => {
    const { types } = asMap(events[event])
    return !isSet(types) || asList(types).some((t) => /^synchronized?$/.test(t))
  })

const hasPathFilter = ({ events }) =>
  PULL_REQUEST.some((event) =>
    ['paths', 'paths-ignore'].some((key) => isSet(asMap(events[event])[key])),
  )

/** What every commit to a pull request runs: workflows, and the local ones these call. */
function pullRequestWorkflows(workflows) {
  const reached = new Set(
    workflows.filter((w) => startsOnCommit(w) && !hasPathFilter(w)),
  )
  for (const { jobs } of reached)
    for (const { job } of jobs) {
      if (typeof job.uses !== 'string' || !isLocal(job.uses)) continue
      const called = workflows.find(
        ({ file }) => file === actionFolder(job.uses),
      )
      if (called) reached.add(called)
    }
  return [...reached]
}

const folderOf = ({ step, job, workflow }) =>
  step['working-directory'] ??
  job.defaults?.run?.['working-directory'] ??
  workflow.content.defaults?.run?.['working-directory'] ??
  '.'

export function linesRunBy({ item, root, appFolder, scripts }) {
  const { step, job, workflow } = item
  if (typeof step.run !== 'string') return []
  const shell =
    step.shell ??
    job.defaults?.run?.shell ??
    workflow.content.defaults?.run?.shell
  return commandLines({
    text: step.run,
    root,
    folders: [String(folderOf(item)), '.', appFolder],
    scripts,
    // `shell: bash` runs with pipefail. A step that names no shell runs without it.
    pipefail: shell === 'bash',
  })
}

// ---- whether a step can fail the run ----

/** A condition that is false on every pull request that goes well. */
export function neverMet(condition) {
  if (!isSet(condition)) return false
  const text = dotted(String(condition).replace(/^\s*\$\{\{|\}\}\s*$/g, ''))
  if (text.includes('||')) return false
  return text
    .split('&&')
    .map((part) =>
      part
        .trim()
        .replace(/^\((.*)\)$/, '$1')
        .trim(),
    )
    .some((part) =>
      /^(false|failure\(\)|cancelled\(\)|github\.event_name\s*==\s*'(?!pull_request')[^']*'|github\.event_name\s*!=\s*'pull_request')$/.test(
        part,
      ),
    )
}

const isOn = (value) =>
  isSet(value) && !/^(\$\{\{\s*)?false(\s*\}\})?$/.test(String(value))

/** Why a failure of this step does not fail the run, or null. */
function excuseOf({ step, job, callers = [] }) {
  const steps = [step, ...callers]
  if (neverMet(job.if) || steps.some((s) => neverMet(s.if)))
    return 'its `if` is never true on a pull request'
  if (
    isOn(job['continue-on-error']) ||
    steps.some((s) => isOn(s['continue-on-error']))
  )
    return 'it has continue-on-error'
  return null
}

// ---- the gate ----

const TOOLS = {
  check: /\b(prettier|oxfmt|biome|dprint)\b.*(--check|\s-c\b|\bcheck\b|\bci\b)/,
  lint: /\b(eslint|oxlint|biome)\b/,
  typecheck: /\b(tsc|tsgo|vue-tsc)\b/,
  test: /\bvitest\b|\bjest\b|\bnode\s+--test\b/,
  'standards:check': /standards-sync\.mjs\s+--check\b/,
}

const SCANNER =
  /\b(gitleaks["']?\s+(\S+\s+)*?(git|dir|detect|protect)\b|trufflehog["']?\s+(\S+\s+)*?(git|github|filesystem)\b|ggshield\s+secret\s+scan|detect-secrets\s+scan|git\s+secrets\s+--scan)/
const SCANNER_ACTION = /(^|\/)(gitleaks-action|trufflehog)@/

const AUDIT = /\bnode\s+(?:\S*\/)?standards\/ci-workflows\/zizmor\.mjs\b/

/** Whether the line runs a tool of the gate, whose lost failure `gates` reports. */
export const runsGate = ({ line, names }) =>
  SCANNER.test(line) ||
  AUDIT.test(line) ||
  Object.keys(TOOLS).some(
    (name) => names.includes(name) || TOOLS[name].test(line),
  )

/**
 * The gate steps a pull request must run and does not, or runs without being stopped by
 * their failure. One good run of a gate is enough.
 */
export function gates({ workflows, actions, root, app, appFolder }) {
  const reached = pullRequestWorkflows(workflows)
  if (reached.length === 0)
    return [
      workflows[0].finding({
        rule: 'ci-gate-step',
        thing: 'pull_request',
        path: ['on'],
        message:
          'no workflow starts on every commit of a pull request, so a change can merge unchecked. Give the workflow that runs the gate on: pull_request, with no path filter.',
      }),
    ]
  const scripts = packageScripts(app)
  const runs = reached
    .flatMap((workflow) => stepsWithJob({ workflow, actions }))
    .map((item) => ({
      item,
      lines: linesRunBy({ item, root, appFolder, scripts }),
    }))

  const judge = ({ rule, name, finds, missing }) => {
    const found = runs.flatMap(({ item, lines }) =>
      finds({ item, lines }).map((forgiven) => ({
        item,
        excuse:
          excuseOf(item) ??
          (forgiven && `the shell hides its failure (${forgiven})`),
      })),
    )
    if (found.some(({ excuse }) => !excuse)) return []
    if (found.length === 0)
      return [
        reached[0].finding({
          rule,
          thing: name,
          path: ['jobs'],
          message: missing,
        }),
      ]
    const [{ item, excuse }] = found
    return [
      item.source.finding({
        rule,
        thing: `${name} cannot fail`,
        path: item.path,
        message: `this step runs ${name}, and a failure does not stop the pull request: ${excuse}. Let the step fail the job.`,
      }),
    ]
  }

  const gate = Object.keys(TOOLS)
    .filter((name) => Object.hasOwn(scripts, name))
    .flatMap((name) =>
      judge({
        rule: 'ci-gate-step',
        name,
        finds: ({ lines }) =>
          lines
            .filter(
              ({ line, names }) =>
                names.includes(name) || TOOLS[name].test(line),
            )
            .map(({ forgiven }) => forgiven),
        missing: `no step that a pull request starts runs \`${name}\` of package.json, so a change that breaks it can merge. Add a step for it.`,
      }),
    )
  const scan = judge({
    rule: 'ci-secret-scan',
    name: 'secret scan',
    finds: ({ item, lines }) => [
      ...(SCANNER_ACTION.test(item.step.uses ?? '') ? [null] : []),
      ...lines
        .filter(({ line }) => SCANNER.test(line))
        .map(({ line, forgiven }) =>
          /--exit-code[= ]0\b/.test(line) ? '--exit-code 0' : forgiven,
        ),
    ],
    missing:
      'no step that a pull request starts scans its commits for secrets. Add one that runs gitleaks: gitleaks git --redact --log-opts="$BASE_SHA..$HEAD_SHA", after a checkout with fetch-depth: 0.',
  })
  const audit = judge({
    rule: 'ci-workflow-audit',
    name: 'workflow audit',
    finds: ({ lines }) =>
      lines
        .filter(({ line }) => AUDIT.test(line))
        .map(({ forgiven }) => forgiven),
    missing:
      'no step that a pull request starts looks for the known attacks on a workflow. After the package install, add a step that runs `node standards/ci-workflows/zizmor.mjs`.',
  })
  return [...gate, ...scan, ...audit]
}

// ---- time limits ----

/** GitHub stops a job after six hours by itself, so a limit from there on limits nothing. */
const NO_LIMIT = 360

export const timeouts = ({ jobs, finding }) =>
  jobs
    // The called workflow sets the limits of its own jobs.
    .filter(({ job }) => !isSet(job.uses))
    .filter(({ job }) => {
      const minutes = job['timeout-minutes']
      return (
        !isSet(minutes) || Number(minutes) >= NO_LIMIT || Number(minutes) <= 0
      )
    })
    .map(({ id, path }) =>
      finding({
        rule: 'ci-timeout',
        thing: id,
        path: [...path, 'timeout-minutes'],
        message: `job ${id} has no time limit, so a step that hangs holds the runner for ${NO_LIMIT / 60} hours. Add timeout-minutes, at or below the budget of its lane.`,
      }),
    )

// ---- the smoke check ----

const DEPLOYS =
  /\baws\s+(s3\s+(sync|cp)|lambda\s+update-function-code|cloudformation\s+deploy|ecs\s+update-service)\b|\baz\s+webapp\s+(deploy|deployment)\b|\baz\s+containerapp\s+(up|update)\b|\bswa\s+deploy\b|\bwrangler\s+(deploy|publish|pages\s+deploy)\b|\bazd\s+(up|deploy)\b|\bkubectl\s+(apply|set\s+image|rollout\s+restart)\b|\bhelm\s+upgrade\b|\bfly(ctl)?\s+deploy\b|\bvercel\s+(deploy|--prod)\b|\bnetlify\s+deploy\b/
export const DEPLOY_ACTION =
  /^azure\/(webapps-deploy|static-web-apps-deploy|container-apps-deploy-action|functions-action|k8s-deploy)@|^cloudflare\/wrangler-action@/i
/** What a test run leaves behind goes to a storage too, and ships nothing. */
const SENDS_REPORT =
  /\baws\s+s3\s+(sync|cp)\b.*(report|results|coverage|trace|screenshot)/i

export const isDeploy = (line) =>
  DEPLOYS.test(line) && !/--dry-?run\b/i.test(line) && !SENDS_REPORT.test(line)

const SMOKE = /^smoke check\b/i

const smokeMessage = ({ id, last }) =>
  `job ${id} deploys, and ${last ? `its last step is "${last}"` : 'it has no last step that this check can read'}. End the job with a step named "Smoke check" that requests the app and one endpoint that reaches its backend, and fails on anything but success.`

export function smokeChecks({ workflow, actions, root, appFolder, app }) {
  const scripts = packageScripts(app)
  const steps = stepsWithJob({ workflow, actions })
  return workflow.jobs.flatMap(({ id, job, path }) => {
    const own = steps.filter((item) => item.id === id)
    const deploys =
      isSet(job.environment) ||
      own.some(
        (item) =>
          DEPLOY_ACTION.test(item.step.uses ?? '') ||
          linesRunBy({ item, root, appFolder, scripts }).some(({ line }) =>
            isDeploy(line),
          ),
      )
    if (!deploys) return []
    const last = asMap(asList(job.steps ?? []).at(-1))
    const report = (message) => [
      workflow.finding({
        rule: 'ci-smoke-check',
        thing: id,
        path,
        message,
      }),
    ]
    if (!SMOKE.test(last.name ?? ''))
      return report(
        smokeMessage({
          id,
          last: last.name ?? last.uses ?? last.run?.split('\n')[0],
        }),
      )
    // In a longer script, `curl … || true` can be one try of several.
    const hidden =
      String(last.run ?? '')
        .trim()
        .split('\n').length === 1 &&
      linesRunBy({ item: own.at(-1), root, appFolder, scripts })[0]?.forgiven
    const excuse = /^(\$\{\{\s*)?false/.test(String(last.if))
      ? 'its `if` is false'
      : isOn(last['continue-on-error']) || isOn(job['continue-on-error'])
        ? 'it has continue-on-error'
        : hidden && `the shell hides its failure (${hidden})`
    return excuse
      ? report(
          `the smoke check of job ${id} cannot fail: ${excuse}. Let it fail the job.`,
        )
      : []
  })
}

// ---- the deploy jobs of an Azure pipeline ----

/** The files named like an Azure pipeline, wherever the repository keeps them. */
export function azurePipelines(root) {
  const { ignores } = gitIgnored(root)
  const walk = (folder) =>
    readdirSync(join(root, folder), { withFileTypes: true }).flatMap(
      (entry) => {
        const path = posix.join(folder, entry.name)
        if (entry.name.startsWith('.') || entry.name === 'node_modules')
          return []
        if (entry.isDirectory())
          return existsSync(join(root, path, '.git')) || ignores(`${path}/`)
            ? []
            : walk(path)
        return /^azure-pipelines?\b.*\.ya?ml$/.test(entry.name) &&
          !ignores(path)
          ? [path]
          : []
      },
    )
  return walk('')
}

/** The step a list of Azure steps ends in. `- ${{ if … }}:` holds a list of its own. */
function lastAzureStep(steps) {
  const last = asList(steps ?? []).at(-1)
  if (!isMap(last)) return {}
  const [key, inner] = Object.entries(last)[0] ?? []
  return /^\$\{\{/.test(key) ? lastAzureStep(inner) : last
}

/** Each map below `value` that has the key `deployment`, with its path. */
function deployments(value, path = []) {
  if (Array.isArray(value))
    return value.flatMap((item, i) => deployments(item, [...path, i]))
  if (!isMap(value)) return []
  if (typeof value.deployment === 'string') return [{ job: value, path }]
  return Object.entries(value).flatMap(([key, item]) =>
    deployments(item, [...path, key]),
  )
}

/** A pipeline says itself which jobs deploy: `- deployment: name`. */
export const azureSmokeChecks = (root) =>
  azurePipelines(root).flatMap((file) => {
    const { content, finding } = readYaml({ root, file, uniqueKeys: false })
    return deployments(content).flatMap(({ job, path }) => {
      const [way] = Object.values(asMap(job.strategy))
      const phases = asMap(way)
      const steps =
        phases.postRouteTraffic?.steps ??
        phases.routeTraffic?.steps ??
        phases.deploy?.steps
      const last = lastAzureStep(steps)
      const name = last.displayName
      const report = (message) => [
        finding({
          rule: 'ci-smoke-check',
          thing: job.deployment,
          path: [...path, 'deployment'],
          message,
        }),
      ]
      if (!SMOKE.test(name ?? ''))
        return report(smokeMessage({ id: job.deployment, last: name }))
      if (
        isOn(last.continueOnError) ||
        last.enabled === false ||
        last.condition === false
      )
        return report(
          `the smoke check of job ${job.deployment} cannot fail. Take continueOnError, enabled and condition off it.`,
        )
      return []
    })
  })

// ---- the ready mark ----

const MARK_SCRIPT = /\bstandards\/ci-workflows\/ready-mark\.mjs\b/

/**
 * A label that starts the full run needs the step that runs ready-mark.mjs. Without the
 * step only one finding is made; with it, everything the step needs.
 */
export function readyMark({ workflow, actions, owner }) {
  const { events, finding } = workflow
  const event = PULL_REQUEST.find((name) =>
    asList(asMap(events[name]).types ?? []).includes('labeled'),
  )
  if (!event) return []
  const report = ({ thing, path, message }) =>
    finding({ rule: 'ci-ready-mark', thing, path, message })
  const item = stepsWithJob({ workflow, actions }).find(
    (candidate) =>
      MARK_SCRIPT.test(candidate.step.run ?? '') &&
      !excuseOf(candidate) &&
      !/\|\|/.test(candidate.step.run),
  )
  if (!item)
    return [
      report({
        thing: 'ready mark',
        path: ['on', event, 'types'],
        message:
          'a label starts this workflow, and no step checks who gave it or takes it off when a new commit arrives. In the first job, after the checkout, add a step with id: mark that runs `node standards/ci-workflows/ready-mark.mjs` with env GITHUB_TOKEN: ${{ github.token }}, give that job permissions: { contents: read, pull-requests: write }, and read steps.mark.outputs.ready where the workflow asks whether the pull request is ready.',
      }),
    ]
  const { job } = item
  const granted = job.permissions
  const found = []
  if (
    !['pull-requests', 'issues'].some(
      (scope) => asMap(granted)[scope] === 'write',
    )
  )
    found.push(
      report({
        thing: 'ready mark permission',
        path: item.workflow.jobs.find(({ id }) => id === item.id).path,
        message: `job ${item.id} takes the ready label off and its token may not. Give the job permissions: { contents: read, pull-requests: write }.`,
      }),
    )
  if (!asList(events[event].types).some((t) => /^synchronized?$/.test(t)))
    found.push(
      report({
        thing: 'ready mark synchronize',
        path: ['on', event, 'types'],
        message:
          'a new commit does not start this workflow, so the ready label stays on a commit that nobody marked. Add synchronize to the types.',
      }),
    )
  if (!isSet(owner))
    found.push(
      report({
        thing: 'ready mark owner',
        path: item.path,
        message:
          'the ready mark needs the number of the owner’s account on this host. Write it at the top level of .standards.json: "owner": 12345. `gh api users/NAME --jq .id` prints it, and on Gitea /api/v1/users/NAME.',
      }),
    )
  const stale = scalars(workflow.content.jobs, ['jobs']).find(
    ({ value, path }) =>
      typeof value === 'string' &&
      (path.at(-1) === 'if' && !value.includes('${{')
        ? [dotted(value)]
        : expressionsIn(value)
      ).some((code) => /\bevent\.pull_request\.labels\b/.test(code)),
  )
  if (stale)
    found.push(
      report({
        thing: 'ready mark labels',
        path: stale.path,
        message:
          'the ready label can be on without a mark for this run: its author can set it beside another label, and a new commit can arrive. Read steps.mark.outputs.ready.',
      }),
    )
  return [...found, ...markedName({ workflow, item })]
}

// ---- the name of the required check ----

export const CHECK = 'ci-ok'
const OUTPUT = /\b(steps|needs)\.([\w-]+)\.outputs\.([\w-]+)/g

const textIn = (value) =>
  dotted(
    scalars(value)
      .map((scalar) => String(scalar.value))
      .join('\n'),
  )

/**
 * A run that is not ready must not pass as the required check, and a skipped job counts as
 * passed. So the job that reports it takes its name from the output of the mark's step.
 */
function markedName({ workflow, item }) {
  const jobs = new Map(workflow.jobs.map(({ id, job }) => [id, job]))
  // A step in a local action hands its output on through the step that calls it.
  const markStep = (item.callers[0] ?? item.step).id

  /** Whether `text`, read in job `id`, holds an output that the mark decides. */
  const follows = ({ text, id, seen = [] }) =>
    [...text.matchAll(OUTPUT)].some(([whole, kind, from, output]) => {
      const key = `${id} ${whole}`
      if (seen.includes(key)) return false
      const next = { seen: [...seen, key] }
      if (kind === 'needs')
        return follows({
          ...next,
          text: textIn(asMap(jobs.get(from)?.outputs)[output]),
          id: from,
        })
      if (id === item.id && from === markStep) return true
      const step = asList(jobs.get(id)?.steps ?? []).find((s) => s?.id === from)
      return follows({ ...next, text: textIn(step), id })
    })

  const report = ({ path, message }) =>
    workflow.finding({
      rule: 'ci-ready-mark',
      thing: 'ready mark name',
      path,
      message,
    })
  const how = `Name the last job by an expression that follows from steps.${markStep ?? 'mark'}.outputs.ready, such as \${{ needs.first.outputs.full == 'true' && '${CHECK}' || 'push-ok' }}.`
  const named = workflow.jobs.map(({ id, job, path }) => ({
    id,
    job,
    path: isSet(job.name) ? [...path, 'name'] : path,
    name: dotted(String(job.name ?? id)),
  }))
  const wrong = named.flatMap(({ id, job, path, name }) => {
    if (name === CHECK)
      return report({
        path,
        message: `job ${id} is always called ${CHECK}, so a run that is not ready reports it too, even when the job is skipped: that counts as passed. ${how}`,
      })
    if (!name.includes(`'${CHECK}'`)) return []
    if (!follows({ text: name, id }))
      return report({
        path,
        message: `job ${id} can be called ${CHECK}, and its name does not follow from the ready mark, so a run that is not ready can report it. ${how}`,
      })
    // When the first job refuses the mark, its outputs are empty, and `!=` turns true.
    const results = [
      ...textIn(job).matchAll(/\bneeds\.([\w-]+|\*)\.result\b/g),
    ].map(([, from]) => from)
    const reads = [...name.matchAll(OUTPUT)].map(([, , from]) => from)
    const isSafe =
      /(always\(\)|!\s*cancelled\(\))/.test(job.if ?? '') &&
      (results.includes('*') ||
        reads.every((from) => results.includes(from)) ||
        /\btoJSON\(\s*needs\s*\)/i.test(textIn(job)))
    return isSafe
      ? []
      : report({
          path,
          message: `job ${id} can be called ${CHECK} when the job that reads the ready mark has failed, because its outputs are empty then. Give job ${id} if: always(), and let it fail when needs.<job>.result is not success.`,
        })
  })
  if (wrong.length > 0) return wrong
  return named.some(({ id, name }) => follows({ text: name, id }))
    ? []
    : [
        report({
          path: ['jobs'],
          message: `no job takes its name from the ready mark, so a run that is not ready reports the same checks as one that is. ${how}`,
        }),
      ]
}
