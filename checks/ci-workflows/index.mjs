// Checks the workflow files of GitHub Actions and Gitea Actions against §12.1 of the
// coding standard. It reads files alone and uses no network, and it prints the name of a
// secret, never a value.
//
// The workflows are at the root of the git repository, which can be above the app. The
// check also reads each local action (`uses: ./…`) that a workflow runs, the shell and
// package scripts its steps name, and the deploy jobs of an Azure pipeline.
//
// A rule that finds more than an older one has an ID of its own, such as ci-tool-range
// beside ci-tool-version, so an app can record the new findings and keep its old counts.
//
// `at` is the file and the thing found, such as `.github/workflows/ci.yml#ubuntu-latest`.
// It holds no line number, so an edit elsewhere in the file leaves the baseline valid.
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'

import {
  azureSmokeChecks,
  gates,
  readyMark,
  smokeChecks,
  startsOnCommit,
  timeouts,
} from './gates.mjs'
import { ignoreReasons } from './ignore-reasons.mjs'
import { protectedStores } from './protected-stores.mjs'
import { patterns, schedule } from './patterns.mjs'
import {
  actionFolder,
  asList,
  asMap,
  dotted,
  expressionsIn,
  gitRoot,
  isLocal,
  isMap,
  isSet,
  localActions,
  PULL_REQUEST,
  readWorkflow,
  scalars,
  STRING,
  textsOf,
  valuesOf,
  yamlFiles,
} from './read.mjs'

const GITEA = '.gitea/workflows'
const WORKFLOW_FOLDERS = ['.github/workflows', GITEA]
const BUILT_IN_TOKENS = ['GITHUB_TOKEN', 'GITEA_TOKEN', 'FORGEJO_TOKEN']

/** The workflow files of the repository, without the approval job that the standard ships. */
export function workflowFiles(app) {
  const root = gitRoot(app)
  const files = WORKFLOW_FOLDERS.flatMap((folder) =>
    yamlFiles({ root, folder }),
  )
  if (files.length === 0)
    throw new Error(
      `no workflow file in ${WORKFLOW_FOLDERS.join(' or ')} at ${root}. If CI runs on another service, such as Azure DevOps, switch this check off with that reason in .standards.json`,
    )
  const own = files.filter((file) => !isApprovalJob({ root, app, file }))
  if (own.length === 0)
    throw new Error(`${files[0]} is the only workflow, and it runs no gate`)
  return { root, files: own }
}

const isText = (value) => typeof value === 'string' && value.trim() !== ''

const SETTINGS = ['accepted', 'closedForge']

/**
 * The settings, checked: the findings of zizmor that have to stay, as [{ at, reason }],
 * and why no cloud can reach the Gitea that runs the workflows, or undefined.
 */
export function readSettings(settings) {
  const stop = (message) => {
    throw new Error(`.standards.json, ci-workflows: ${message}`)
  }
  const unknown = Object.keys(settings).find((key) => !SETTINGS.includes(key))
  if (unknown !== undefined)
    stop(`"${unknown}" is not a setting. There are ${SETTINGS.join(' and ')}`)
  const { accepted = [], closedForge } = settings
  if (
    !Array.isArray(accepted) ||
    !accepted.every(
      (entry) =>
        isText(entry?.reason) &&
        /^[^#]+#[a-z-]+( .+)?$/.test(entry.at) &&
        Object.keys(entry).length === 2,
    )
  )
    stop(
      'each entry of "accepted" has only "at", as zizmor.mjs prints it, and a reason',
    )
  if (closedForge !== undefined && !isText(closedForge))
    stop('"closedForge" is the reason why no cloud can reach this Gitea')
  return { accepted, closedForge }
}

export function run({ app, owner, settings = {} }) {
  const { closedForge } = readSettings(settings)
  const { root, files } = workflowFiles(app)
  if (closedForge && !files.some((file) => file.startsWith(GITEA)))
    throw new Error(
      `.standards.json, ci-workflows: "closedForge" is for a Gitea, and no workflow is in ${GITEA}. Delete it`,
    )
  const workflows = files.map((file) => readWorkflow({ root, file }))
  const actions = localActions({ root, workflows })
  const appFolder = relative(root, app) || '.'
  const findings = [
    ...workflows.flatMap((workflow) => [
      ...actionPins({ source: workflow, actions }),
      ...runnerVersions(workflow),
      ...toolVersions(workflow),
      ...permissions(workflow),
      ...pullRequestTarget(workflow),
      ...secrets(workflow),
      ...pathFilters(workflow),
      ...concurrency(workflow),
      ...versionRanges(workflow),
      ...images(workflow),
      ...jobPermissions(workflow),
      ...secretsAfterPullRequest({ workflow, workflows }),
      ...timeouts(workflow),
      ...smokeChecks({ workflow, actions, root, app, appFolder }),
      ...readyMark({ workflow, actions, owner }),
      ...patterns({
        workflow,
        actions,
        root,
        app,
        appFolder,
        canSignIn: !(closedForge && workflow.file.startsWith(GITEA)),
      }),
    ]),
    ...[...actions.values()]
      .filter(Boolean)
      .flatMap((action) => [
        ...actionPins({ source: action, actions }),
        ...toolVersions(action),
        ...versionRanges(action),
      ]),
    ...gates({ workflows, actions, root, app, appFolder }),
    ...azureSmokeChecks(root),
    ...ignoreReasons({ root, appFolder }),
    ...protectedStores({ root }),
    ...schedule({ workflows, root }),
  ]
  return { findings, explain }
}

const explain = (fresh) =>
  fresh.map(
    ({ rule, file, line, message }) => `${file}:${line} ${rule}: ${message}`,
  )

const APPROVAL_JOB = 'standards-approval.yml'

/**
 * The approval job of the `loosening` check needs pull_request_target. Its file is left
 * out only while it equals the one the standard ships, byte for byte.
 */
function isApprovalJob({ root, app, file }) {
  if (basename(file) !== APPROVAL_JOB) return false
  const shipped = join(app, 'standards/loosening', APPROVAL_JOB)
  return (
    existsSync(shipped) &&
    readFileSync(shipped).equals(readFileSync(join(root, file)))
  )
}

// ---- what CI runs is pinned ----

function actionPins({ source, actions }) {
  const used = [
    ...source.steps.map(({ step, path }) => ({ uses: step.uses, path })),
    ...(source.jobs ?? []).map(({ job, path }) => ({ uses: job.uses, path })),
  ]
  return used
    .filter(({ uses }) => typeof uses === 'string')
    .flatMap(({ uses, path }) => {
      // An action's address on a private host can carry a login.
      const name = uses.replace(/:\/\/[^/@]*@/, '://')
      const report = (message) => [
        source.finding({
          rule: 'ci-action-pin',
          thing: name,
          path: [...path, 'uses'],
          message,
        }),
      ]
      if (isLocal(uses)) {
        if (actions.get(actionFolder(uses)) !== null) return []
        return report(
          `${name} has no action.yml in this repository, so nothing shows what it runs. Name the action by its repository and full commit SHA.`,
        )
      }
      if (uses.startsWith('docker://')) {
        if (/@sha256:[0-9a-f]{64}$/.test(uses)) return []
        return report(
          `${name} is not pinned. Add the image's digest: docker://name@sha256:…`,
        )
      }
      if (/@([0-9a-f]{40}|[0-9a-f]{64})$/i.test(uses)) return []
      return report(
        `${name} is not pinned, because its owner can move a tag or a branch. Use the full commit SHA, with the version in a comment after it.`,
      )
    })
}

function runnerVersions({ jobs, workflowEnv, finding }) {
  return jobs.flatMap(({ id, job, path }) => {
    const runsOn = job['runs-on']
    if (!isSet(runsOn)) return []
    const labels = isMap(runsOn) ? runsOn.labels : runsOn
    const scope = { env: [job.env, workflowEnv], matrix: job.strategy?.matrix }
    const report = ({ thing, message }) =>
      finding({
        rule: 'ci-runner-version',
        thing,
        path: [...path, 'runs-on'],
        message,
      })
    // `runs-on: ${{ matrix.labels }}` can be a list, which asList spreads.
    return asList(labels)
      .filter(isSet)
      .flatMap((label) => {
        const texts = textsOf(label, scope)
        if (texts.length === 0)
          return [
            report({
              thing: `runs-on ${String(label).replace(/\s+/g, ' ')}`,
              message: `job ${id} takes its runner from outside this file. Add a versioned runner as the fallback, such as \${{ vars.CI_RUNNER || 'ubuntu-24.04' }}.`,
            }),
          ]
        const moving = texts.flatMap(
          (text) => text.match(/[\w.-]+-latest\b[\w.-]*/g) ?? [],
        )
        return [...new Set(moving)].map((name) =>
          report({
            thing: name,
            message: `job ${id} runs on ${name}, and nothing here shows which version that is. Name one, such as ubuntu-24.04. On Gitea, or for a runner of your own, first give the runner a label with the version in its configuration (act_runner's config.yaml). This check trusts that label and cannot prove the image behind it.`,
          }),
        )
      })
  })
}

const VERSION = /^\s*(v?\d|lts\b|latest\b|node\b|current\b|next\b)/i

function toolVersions({ steps, finding }) {
  return steps.flatMap(({ step, path, scope }) => {
    const uses = typeof step.uses === 'string' ? step.uses : ''
    const inputs = asMap(step.with)
    const report = ({ tool, version, key, fix }) => [
      finding({
        rule: 'ci-tool-version',
        thing: `${tool} ${version}`,
        path: [...path, ...key],
        message: `the ${tool} version ${version} is not read from a file that a developer machine also uses. ${fix}`,
      }),
    ]
    const fromInput = ({ tool, input, fix }) => {
      const value = inputs[input]
      const setting = expressionsIn(value)
        .join(' ')
        .match(/\bvars\.[\w-]+/)
      const versions = textsOf(value, scope).filter((v) => VERSION.test(v))
      return [...new Set([...versions, ...(setting ?? [])])].flatMap(
        (version) => report({ tool, version, key: ['with', input], fix }),
      )
    }
    if (/(^|\/)setup-node@/.test(uses))
      return fromInput({
        tool: 'Node',
        input: 'node-version',
        fix: 'Write it in .nvmrc, and use node-version-file: .nvmrc here.',
      })
    if (/(^|\/)pnpm\/action-setup@/.test(uses))
      return fromInput({
        tool: 'pnpm',
        input: 'version',
        fix: 'Delete the input: the action reads packageManager in package.json (package_json_file names one in a subfolder).',
      })
    if (typeof step.run !== 'string') return []
    return [...withEnv(step.run, scope).matchAll(PNPM_VERSION)].flatMap(
      ([, version]) =>
        report({
          tool: 'pnpm',
          version,
          key: ['run'],
          fix: 'Let pnpm/action-setup or `corepack enable` read packageManager in package.json.',
        }),
    )
  })
}

const PNPM_VERSION = /(?<![\w@/.-])pnpm@(v?\d[\w.-]*|latest\b|next\b)/g

/** The script without its comment lines, with each variable the file sets filled in. */
function withEnv(script, scope) {
  const fill = (whole, a, b) =>
    textsOf(valuesOf({ context: 'env', keys: [a ?? b], scope })[0], scope)[0] ??
    whole
  return script
    .replace(/^\s*#.*$/gm, '')
    .replace(/\$\{\{\s*env\.([\w-]+)\s*\}\}|\$\{?([A-Za-z_]\w*)\}?/g, fill)
}

const RANGE = /^\s*(?:[<>=^~*]|x\b)/i
const PNPM_UNPINNED =
  /(?<![\w@/.-])pnpm@["']?(?=[<>=^~*])([^\s"']+)|\b(?:npm|yarn|bun)\s+(?:i|install|add)\s+(?:-g|--global)\s+(?:\S+\s+)*?["']?(pnpm)["']?(?=\s|$)|(get\.pnpm\.io\/install)/g

/** A version that is a range or missing, so each run can get another one. */
function versionRanges({ steps, finding }) {
  return steps.flatMap(({ step, path, scope }) => {
    const report = ({ tool, version, key }) =>
      finding({
        rule: 'ci-tool-range',
        thing: `${tool} ${version}`,
        path: [...path, ...key],
        message: `${tool} ${version} can be another version on each run. Read the version from the file that a developer machine also uses: .nvmrc for Node, packageManager in package.json for pnpm.`,
      })
    const [, tool] =
      String(step.uses ?? '').match(
        /(?:^|\/)(setup-node|pnpm\/action-setup)@/,
      ) ?? []
    if (tool) {
      const node = tool === 'setup-node'
      const input = node ? 'node-version' : 'version'
      return [...new Set(textsOf(asMap(step.with)[input], scope))]
        .filter((version) => RANGE.test(version))
        .map((version) =>
          report({
            tool: node ? 'Node' : 'pnpm',
            version,
            key: ['with', input],
          }),
        )
    }
    if (typeof step.run !== 'string') return []
    return [...withEnv(step.run, scope).matchAll(PNPM_UNPINNED)].map(
      ([, range]) =>
        report({ tool: 'pnpm', version: range ?? 'latest', key: ['run'] }),
    )
  })
}

const MOVING_TAG = /^(latest|edge|main|master|nightly|dev|stable|rolling)$/i

/** Why this container image can change by itself, or null. */
function movingImage(image) {
  if (image.trim() === '' || image.includes('@sha256:')) return null
  const [, tag] = image.split('/').at(-1).split(':')
  if (!tag) return 'has no version'
  return MOVING_TAG.test(tag) ? `is on the tag ${tag}, which moves` : null
}

function images({ jobs, steps, workflowEnv, finding }) {
  const report = ({ image, why, path }) =>
    finding({
      rule: 'ci-image-version',
      thing: image,
      path,
      message: `the image ${image} ${why}, so each run can test on another one. Name at least its major version, the one production runs, such as postgres:18.`,
    })
  const ofJobs = jobs.flatMap(({ job, path }) => {
    const scope = { env: [job.env, workflowEnv], matrix: job.strategy?.matrix }
    const { container } = job
    return [
      {
        image: isMap(container) ? container.image : container,
        path: [...path, 'container'],
      },
      ...Object.entries(asMap(job.services)).map(([name, service]) => ({
        image: asMap(service).image,
        path: [...path, 'services', name],
      })),
    ].flatMap(({ image, path: at }) =>
      textsOf(image, scope).map((text) => ({ image: text, path: at })),
    )
  })
  // An image that `docker build` names is the workflow's own.
  const ofScripts = steps.flatMap(({ step, path }) =>
    typeof step.run === 'string'
      ? [
          ...step.run
            .replace(/^\s*#.*$/gm, '')
            .matchAll(
              /\bdocker\s+(?:run|pull)\b[^\n;&|]*?\s([\w./-]+:[\w.-]+)/g,
            ),
        ].map(([, image]) => ({ image, path: [...path, 'run'] }))
      : [],
  )
  return [...ofJobs, ...ofScripts].flatMap(({ image, path }) => {
    const why = movingImage(image)
    return why ? [report({ image, why, path })] : []
  })
}

// ---- what CI may read ----

const jobPermissions = ({ jobs, finding }) =>
  jobs
    .filter(({ job }) => job.permissions === 'write-all')
    .map(({ id, path }) =>
      finding({
        rule: 'ci-job-permissions',
        thing: id,
        path: [...path, 'permissions'],
        message: `job ${id} asks for every write permission. Name the one it needs, such as permissions: { contents: read, pull-requests: write }.`,
      }),
    )

function permissions({ content, events, jobs, finding }) {
  const { permissions: granted } = content
  const report = ({ thing, message }) =>
    finding({ rule: 'ci-permissions', thing, path: ['permissions'], message })
  // A job's own setting replaces the workflow's.
  if (jobs.every(({ job }) => isSet(job.permissions))) return []
  if (!isSet(granted)) {
    // A workflow others call gets at most the token of its caller, which is checked there.
    if (Object.keys(events).every((event) => event === 'workflow_call'))
      return []
    return [
      report({
        thing: 'permissions',
        message:
          'the workflow does not limit its token. Add permissions: { contents: read } at the top.',
      }),
    ]
  }
  const written = isMap(granted)
    ? Object.keys(granted).filter((scope) => granted[scope] === 'write')
    : [granted].filter((all) => all === 'write-all')
  return written.map((scope) =>
    report({
      thing: `permissions ${scope}`,
      message: `every job without permissions of its own gets write access (${scope}). Keep the workflow's token read-only, and ask for it in the job that needs it.`,
    }),
  )
}

const pullRequestTarget = ({ events, finding }) =>
  'pull_request_target' in events
    ? [
        finding({
          rule: 'ci-pull-request-target',
          thing: 'pull_request_target',
          path: ['on', 'pull_request_target'],
          message:
            'pull_request_target gives a pull request the secrets and the write token of the base branch. Use pull_request.',
        }),
      ]
    : []

/** The secrets an expression names. `*` is all of them: toJSON(secrets), secrets[name]. */
function secretsIn(expression) {
  const code = expression.replace(STRING, "''")
  return [...code.matchAll(/(?<![\w.-])secrets\b(?:\s*\.\s*([\w-]+))?/gi)].map(
    ([, name]) => name?.toUpperCase() ?? '*',
  )
}

const readsOnPullRequest = ({ events }) =>
  [...PULL_REQUEST, 'merge_group'].some((event) => event in events)

const secrets = (workflow) =>
  readsOnPullRequest(workflow)
    ? secretsRead({
        workflow,
        rule: 'ci-secret',
        because: 'so any branch can read it, whatever condition the step has',
      })
    : []

const REVIEW = ['pull_request_review', 'pull_request_review_comment']

/** The secrets of a workflow that a pull request starts by a detour. */
function secretsAfterPullRequest({ workflow, workflows }) {
  const { events } = workflow
  if (readsOnPullRequest(workflow)) return []
  const review = REVIEW.find((event) => event in events)
  if (review)
    return secretsRead({
      workflow,
      rule: 'ci-secret-detour',
      because: `and ${review} runs the workflow file of the pull request`,
    })
  if (!('workflow_run' in events)) return []
  const after = asList(asMap(events.workflow_run).workflows ?? [])
  // One that no file here has the name of can be started by a pull request too.
  const waits = after.some((name) => {
    const found = workflows.find(
      ({ content, file }) => (content.name ?? file) === name,
    )
    return !found || readsOnPullRequest(found)
  })
  if (!waits) return []
  return secretsRead({
    workflow,
    rule: 'ci-secret-detour',
    because:
      'and workflow_run starts it after a workflow that a pull request starts, so what that one leaves behind can reach the secret',
  })
}

function secretsRead({ workflow, rule, because }) {
  const { content, finding } = workflow
  return scalars(content).flatMap(({ value, path }) => {
    if (typeof value !== 'string') return []
    const inherits =
      value === 'inherit' && path.length === 3 && path[2] === 'secrets'
    // An `if:` is an expression with or without its braces.
    const bare = path.at(-1) === 'if' && !value.includes('${{')
    const code = bare ? [dotted(value)] : expressionsIn(value)
    const names = inherits ? ['*'] : code.flatMap(secretsIn)
    return names
      .filter((name) => !BUILT_IN_TOKENS.includes(name))
      .map((name) =>
        finding({
          rule,
          thing: `secrets.${name}`,
          path,
          message: `a pull request's workflow reads ${name === '*' ? 'every secret' : `the secret ${name}`}, ${because}. Move the step to a workflow that no pull request starts, or use a fake value.`,
        }),
      )
  })
}

// ---- how a pull request starts it ----

function pathFilters({ events, finding }) {
  return PULL_REQUEST.flatMap((event) =>
    ['paths', 'paths-ignore']
      .filter((filter) => isSet(asMap(events[event])[filter]))
      .map((filter) =>
        finding({
          rule: 'ci-path-filter',
          thing: `${event}.${filter}`,
          path: ['on', event, filter],
          message: `${event} has a ${filter} filter. A required check of a workflow that never starts waits forever, and a check that is not required blocks no merge. Compare the changed files in a first job, and let later jobs skip by condition. A filter on push is allowed.`,
        }),
      ),
  )
}

/** Names one pull request: its number, or its branch. */
const PER_PULL_REQUEST =
  /\b(?:github|gitea|forgejo)\.(?:ref\b|ref_name\b|head_ref\b|event\.number\b|event\.pull_request\.(?:number|id|node_id|url|html_url|head\.ref|head\.label)\b)/

/** Why this setting does not cancel the run a new commit replaces, or null. */
function concurrencyFault(setting) {
  if (!isSet(setting)) return 'it has no concurrency setting'
  const { group, 'cancel-in-progress': cancel } = isMap(setting)
    ? setting
    : { group: setting }
  if (!isSet(cancel) || /^(\$\{\{\s*)?false(\s*\}\})?$/.test(String(cancel)))
    return 'its concurrency setting does not have cancel-in-progress: true'
  if (!expressionsIn(group).some((part) => PER_PULL_REQUEST.test(part)))
    return 'its concurrency group does not name the pull request, so one pull request cancels another or none is cancelled'
  return null
}

function concurrency({ content, events, jobs, finding }) {
  if (!startsOnCommit({ events })) return []
  const fault = concurrencyFault(content.concurrency)
  if (!fault) return []
  if (jobs.every(({ job }) => !concurrencyFault(job.concurrency))) return []
  return [
    finding({
      rule: 'ci-concurrency',
      thing: 'concurrency',
      path: ['concurrency'],
      message: `a new commit does not cancel the run before it: ${fault}. Set group: ci-\${{ github.event.pull_request.number || github.ref }} and cancel-in-progress: true.`,
    }),
  ]
}
