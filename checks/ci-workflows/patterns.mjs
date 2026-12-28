// Patterns that a workflow must not hold (§12.1, §7.4). Each reads the parsed file, and
// leaves out what the file itself, or the repository, shows to be right.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  azurePipelines,
  CHECK,
  DEPLOY_ACTION,
  DEPLOYS,
  linesRunBy,
  neverMet,
  runsGate,
  stepsWithJob,
} from './gates.mjs'
import { packageScripts } from './commands.mjs'
import {
  asList,
  asMap,
  dotted,
  isSet,
  PULL_REQUEST,
  readYaml,
  scalars,
} from './read.mjs'

/** A stored secret. The token that the host makes for each run is none. */
const STORED = /\bsecrets\s*(\.(?!(GITHUB|GITEA|FORGEJO)_TOKEN\b)|\[)/i
const LONG_LIVED =
  /^(aws[-_]secret[-_]access[-_]key|creds|credentials_json|client[-_]secret|azure_client_secret)$/i

const labelOf = (step) =>
  String(step.name ?? step.id ?? step.uses ?? step.run ?? 'step')
    .trim()
    .split('\n')[0]

export function patterns({ workflow, actions, root, app, appFolder }) {
  const { content, events, jobs, finding } = workflow
  const scripts = packageScripts(app)
  const items = stepsWithJob({ workflow, actions })
  const report = ({ rule, thing, path, message, source = workflow }) =>
    source.finding({ rule, thing, path, message })
  const onPullRequest = 'pull_request' in events
  const skipsPullRequest = ({ step, job, callers }) =>
    [job, step, ...callers].some((part) => neverOnPullRequest(part.if))
  const deploys = (item) =>
    DEPLOY_ACTION.test(item.step.uses ?? '') ||
    linesRunBy({ item, root, appFolder, scripts }).some(
      ({ line }) => DEPLOYS.test(line) && !/--dry-?run\b/i.test(line),
    )

  const deployOnPullRequest =
    onPullRequest && !('push' in events)
      ? items
          .filter((item) => deploys(item) && !skipsPullRequest(item))
          .map((item) =>
            report({
              rule: 'ci-deploy-on-pull-request',
              thing: `${item.id} ${labelOf(item.step)}`,
              path: item.path,
              source: item.source,
              message: `job ${item.id} deploys in a run that a pull request starts, so code that nobody has merged is shipped. Deploy from a push to the branch that ships.`,
            }),
          )
      : []

  const setupWithoutVersion = items.flatMap((item) => {
    const [, tool] =
      String(item.step.uses ?? '').match(
        /(?:^|\/)setup-(node|python|java|go|terraform|bun|deno|uv)@/,
      ) ?? []
    if (!tool) return []
    if (Object.keys(asMap(item.step.with)).some((key) => /version/.test(key)))
      return []
    if (readsItself({ tool, root })) return []
    return [
      report({
        rule: 'ci-setup-version',
        thing: `${item.id} ${tool}`,
        path: item.path,
        source: item.source,
        message: `setup-${tool} gets no version, so each run can get another one. Give it the file that holds the version, which a developer machine also reads.`,
      }),
    ]
  })

  const texts = scalars(content).filter(
    ({ value }) => typeof value === 'string',
  )
  const longLived = texts
    .filter(
      ({ value, path }) => LONG_LIVED.test(path.at(-1)) && STORED.test(value),
    )
    .map(({ path }) =>
      report({
        rule: 'ci-long-lived-credential',
        thing: `${path[0] === 'jobs' ? `${path[1]} ` : ''}${path.at(-1)}`,
        path,
        message: `${path.at(-1)} is a stored key, which works until somebody takes it back. Sign in with a short-lived credential: OpenID Connect, with id-token: write in the job.`,
      }),
    )

  const wideSecrets = texts.flatMap(({ value, path }) => {
    const [top, id, key] = path
    const where =
      top === 'env'
        ? 'the whole workflow'
        : top === 'jobs' && key === 'env'
          ? `every step of job ${id}`
          : top === 'jobs' && key === 'secrets' && value === 'inherit'
            ? `the workflow that job ${id} calls, with every other secret`
            : null
    if (!where || !(key === 'secrets' || STORED.test(value))) return []
    return [
      report({
        rule: 'ci-secret-outside-step',
        thing: path.filter((part) => part !== 'jobs').join('.'),
        path,
        message: `${path.at(-1)} hands a secret to ${where}. Map it into the one step that uses it, by its name.`,
      }),
    ]
  })

  return [
    ...deployOnPullRequest,
    ...setupWithoutVersion,
    ...longLived,
    ...wideSecrets,
    ...lastJob({ events, jobs, report }),
    ...(onPullRequest
      ? reportOnly({
          items: items.filter(
            (item) =>
              !linesRunBy({ item, root, appFolder, scripts }).some(runsGate),
          ),
          report,
          texts,
          skipsPullRequest,
        })
      : []),
    ...deployWithoutPaths({ events, items, deploys, report }),
    ...otherLabels({ workflow, texts, report }),
    ...bareDrizzleKit({ items, report }),
    ...(onPullRequest
      ? [
          ...stoppedChecks({ items, report }),
          ...coverage({ events, items, report, skipsPullRequest }),
        ]
      : []),
  ]
}

/** Whether every way to meet the condition needs another event than a pull request. */
const neverOnPullRequest = (condition) =>
  isSet(condition) &&
  String(condition)
    .replace(/^\s*\$\{\{|\}\}\s*$/g, '')
    .split('||')
    .every(neverMet)

/** Whether the setup action finds the version in the repository without an input. */
function readsItself({ tool, root }) {
  const holds = (file, pattern) =>
    existsSync(join(root, file)) &&
    pattern.test(readFileSync(join(root, file), 'utf8'))
  if (tool === 'python') return holds('.python-version', /\d/)
  if (tool === 'bun') return holds('package.json', /"packageManager":\s*"bun@/)
  if (tool === 'uv')
    return ['uv.toml', 'pyproject.toml'].some((file) =>
      holds(file, /^\s*required-version\s*=/m),
    )
  return false
}

/**
 * A job that waits for others is skipped with them, and a skipped check counts as passed. The
 * name is what the host sees. A workflow with the ready mark has its own rule for the name.
 */
const lastJob = ({ events, jobs, report }) =>
  jobs
    .filter(() => !hasMark(events))
    .filter(({ id, job }) => String(job.name ?? id) === CHECK)
    .filter(({ job }) => isSet(job.needs) || isSet(job.if))
    .filter(({ job }) => !/\balways\(\)|!\s*cancelled\(\)/.test(String(job.if)))
    .map(({ id, path }) =>
      report({
        rule: 'ci-last-job',
        thing: id,
        path,
        message: `job ${id} reports the required check and is skipped when a job before it fails. The host counts a skipped check as passed. Give it if: always(), and let it fail when a result it needs is not success.`,
      }),
    )

const hasMark = (events) =>
  PULL_REQUEST.some((event) =>
    asList(asMap(events[event]).types ?? []).includes('labeled'),
  )

/** A step whose outcome a later step or job reads does more than report. */
const reportOnly = ({ items, report, texts, skipsPullRequest }) =>
  items
    .filter(({ step }) => step['continue-on-error'] === true)
    .filter(({ step }) => typeof step.run === 'string')
    .filter((item) => !skipsPullRequest(item))
    .filter(
      ({ step, source }) =>
        !isSet(step.id) ||
        // A step of a local action is read in the file of that action.
        ![...texts, ...scalars(source?.content)].some(({ value }) =>
          new RegExp(
            `\\bsteps\\.${step.id}\\.(outcome|conclusion|outputs)\\b`,
          ).test(value),
        ),
    )
    .map((item) =>
      report({
        rule: 'ci-report-only',
        thing: `${item.id} ${labelOf(item.step)}`,
        path: item.path,
        source: item.source,
        message:
          'this step cannot fail the pull request, so it only reports. Run it on the schedule, or let it fail the job.',
      }),
    )

function deployWithoutPaths({ events, items, deploys, report }) {
  if (!('push' in events)) return []
  const push = asMap(events.push)
  if (isSet(push.paths) || isSet(push['paths-ignore'])) return []
  // The host reads no path filter for a tag.
  if (isSet(push.tags) && !isSet(push.branches)) return []
  const deploying = items.filter(
    (item) =>
      deploys(item) &&
      // A job that compares the change itself, or that another event starts.
      ![item.job, item.step, ...item.callers].some((part) =>
        /\b(needs|steps)\.[\w-]+\.outputs\.|event_name\s*==\s*'(?!push')|refs\/tags\/|ref_type\s*==\s*'tag'/.test(
          String(part.if ?? ''),
        ),
      ),
  )
  if (deploying.length === 0) return []
  return [
    report({
      rule: 'ci-deploy-paths',
      thing: 'push',
      path: ['on', 'push'],
      message: `each push deploys (job ${deploying[0].id}), also one that changes only documentation. Give push a paths-ignore with the Markdown files, the docs folder and the configuration of the pull request's checks.`,
    }),
  ]
}

const LABEL = 'ready-to-merge'

/** The host starts a run for each label, so the workflow has to compare its name. */
function otherLabels({ workflow, texts, report }) {
  const event = PULL_REQUEST.find((name) =>
    asList(asMap(workflow.events[name]).types ?? []).includes('labeled'),
  )
  // A shell line of the first job can compare it too.
  const compares = /\bevent\.label\.name\b/
  if (!event || texts.some(({ value }) => compares.test(dotted(value))))
    return []
  return [
    report({
      rule: 'ci-other-label',
      thing: 'labeled',
      path: ['on', event, 'types'],
      message: `any label starts this workflow and cancels the run in progress. Skip the first job unless github.event.action != 'labeled' || github.event.label.name == '${LABEL}', and give such a run a concurrency group of its own.`,
    }),
  ]
}

const commandsOf = (step) =>
  String(step.run ?? '')
    .split('\n')
    .filter((line) => !/^\s*(#|echo\b)/.test(line))

const DRIZZLE_KIT =
  /\bdrizzle-kit\s+(generate|migrate|push|pull|check|up|drop|export|studio)\b/

const bareDrizzleKit = ({ items, report }) =>
  items
    .filter(({ step }) =>
      commandsOf(step).some((line) => DRIZZLE_KIT.test(line)),
    )
    .map((item) =>
      report({
        rule: 'ci-drizzle-kit',
        thing: `${item.id} ${labelOf(item.step)}`,
        path: item.path,
        source: item.source,
        message:
          'this step calls drizzle-kit itself. Call the package script, such as pnpm db:migrate, so that CI and a developer machine run the same command.',
      }),
    )

const CHECK_STEP = /^pnpm (run )?(check|lint|typecheck|test)( --run)?$/

/** A check that an earlier check of the same job can stop. The first one has none before it. */
function stoppedChecks({ items, report }) {
  const seen = new Set()
  return items.flatMap((item) => {
    const { step, id } = item
    if (!CHECK_STEP.test(String(step.run ?? '').trim())) return []
    const isFirst = !seen.has(id)
    seen.add(id)
    if (isFirst || /\b(cancelled|always)\(\)/.test(String(step.if ?? '')))
      return []
    return [
      report({
        rule: 'ci-stopped-check',
        thing: `${id} ${labelOf(step)}`,
        path: item.path,
        source: item.source,
        message:
          'a check that fails before this step hides what this one would find. Give it if: ${{ !cancelled() }}.',
      }),
    ]
  })
}

/** Coverage needs the whole suite, which a push to a pull request into the trunk does not run. */
function coverage({ events, items, report, skipsPullRequest }) {
  const { branches } = asMap(events.pull_request)
  const isPromotion =
    isSet(branches) &&
    !asList(branches).some((name) => /^(main|master|trunk)$|[*!]/.test(name))
  if (isPromotion) return []
  const isFullRun = ({ job, step, callers }) =>
    [job, step, ...callers].some((part) =>
      /schedule|base_ref|\bfull\b|\bready\b/i.test(String(part.if ?? '')),
    )
  return items
    .filter(({ step }) =>
      commandsOf(step).some((line) => /\s--coverage\b/.test(line)),
    )
    .filter((item) => !isFullRun(item) && !skipsPullRequest(item))
    .map((item) =>
      report({
        rule: 'ci-coverage',
        thing: `${item.id} ${labelOf(item.step)}`,
        path: item.path,
        source: item.source,
        message:
          'coverage needs the output of the whole suite. Measure it in the promotion pull request and in the scheduled run, not on every push.',
      }),
    )
}

/** Something must run on a schedule: the full suite, when the trunk has new commits. */
export function schedule({ workflows, root }) {
  if (workflows.some(({ events }) => 'schedule' in events)) return []
  const inAzure = azurePipelines(root).some((file) =>
    isSet(readYaml({ root, file, uniqueKeys: false }).content.schedules),
  )
  return inAzure
    ? []
    : [
        workflows[0].finding({
          rule: 'ci-schedule',
          thing: 'schedule',
          path: ['on'],
          message:
            'no workflow has a schedule, so the full suite never runs by itself. Add on: schedule to the workflow that runs it.',
        }),
      ]
}
