// Checks the workflow files of GitHub Actions and Gitea Actions against §12.1 of the
// coding standard. It reads files alone: no network, no git command, and it prints the
// name of a secret, never a value.
//
// The workflows are at the root of the git repository, which can be above the app. The
// check also reads each local action (`uses: ./…`) that a workflow runs.
//
// `at` is the file and the thing found, such as `.github/workflows/ci.yml#ubuntu-latest`.
// It holds no line number, so an edit elsewhere in the file leaves the baseline valid.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

import { LineCounter, parseDocument } from 'yaml'

const WORKFLOW_FOLDERS = ['.github/workflows', '.gitea/workflows']
const PULL_REQUEST = ['pull_request', 'pull_request_target']
const BUILT_IN_TOKENS = ['GITHUB_TOKEN', 'GITEA_TOKEN', 'FORGEJO_TOKEN']

const isMap = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const asMap = (value) => (isMap(value) ? value : {})
const asList = (value) => (Array.isArray(value) ? value : [value])
const isSet = (value) => value !== undefined && value !== null

export function run({ app }) {
  const root = gitRoot(app)
  const files = WORKFLOW_FOLDERS.flatMap((folder) =>
    yamlFiles({ root, folder }),
  )
  if (files.length === 0)
    throw new Error(
      `no workflow file in ${WORKFLOW_FOLDERS.join(' or ')} at ${root}. If CI runs on another service, such as Azure DevOps, switch this check off with that reason in .standards.json`,
    )
  const workflows = files.map((file) => readWorkflow({ root, file }))
  const actions = localActions({ root, workflows })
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
    ]),
    ...[...actions.values()]
      .filter(Boolean)
      .flatMap((action) => [
        ...actionPins({ source: action, actions }),
        ...toolVersions(action),
      ]),
  ]
  return { findings, explain }
}

const explain = (fresh) =>
  fresh.map(
    ({ rule, file, line, message }) => `${file}:${line} ${rule}: ${message}`,
  )

// ---- reading the files ----

/** The nearest folder at or above `app` that holds `.git`, a folder or a worktree's file. */
function gitRoot(app) {
  for (let dir = app; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dir === dirname(dir))
      throw new Error(
        `${app} is not in a git repository, so its workflow files cannot be found`,
      )
  }
}

/** The services read the files of the folder itself, and none in a folder below it. */
function yamlFiles({ root, folder }) {
  if (!existsSync(join(root, folder))) return []
  return readdirSync(join(root, folder))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => `${folder}/${name}`)
}

function readYaml({ root, file }) {
  let text
  try {
    text = readFileSync(join(root, file), 'utf8')
  } catch (err) {
    throw new Error(`${file} cannot be read (${err.code})`)
  }
  const lines = new LineCounter()
  const doc = parseDocument(text, { lineCounter: lines, merge: true })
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

function readWorkflow({ root, file }) {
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
const isLocal = (uses) => /^[.$]\//.test(uses)
const actionFolder = (uses) =>
  posix.normalize(uses.replace(/^\$/, '.')).replace(/\/$/, '')

/** Each local action a workflow runs, directly or through another: { folder: action | null }. */
function localActions({ root, workflows }) {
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
const STRING = /'((?:[^']|'')*)'/g

/** `github['ref']` as `github.ref`, so one pattern finds both. */
const dotted = (expression) =>
  expression.replace(/\[\s*'([\w-]+)'\s*\]/g, '.$1')

const expressionsIn = (text) =>
  [...String(text).matchAll(EXPRESSION)].map(([, inner]) => dotted(inner))

/** What a name in an expression stands for, where the file itself says so. */
function valuesOf({ context, keys, scope }) {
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
function textsOf(value, scope, depth = 0) {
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

// ---- what CI may read ----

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

/** Every scalar of the file, as { value, path }. */
function scalars(value, path = []) {
  if (Array.isArray(value))
    return value.flatMap((item, i) => scalars(item, [...path, i]))
  if (isMap(value))
    return Object.entries(value).flatMap(([key, item]) =>
      scalars(item, [...path, key]),
    )
  return [{ value, path }]
}

/** The secrets an expression names. `*` is all of them: toJSON(secrets), secrets[name]. */
function secretsIn(expression) {
  const code = expression.replace(STRING, "''")
  return [...code.matchAll(/(?<![\w.-])secrets\b(?:\s*\.\s*([\w-]+))?/gi)].map(
    ([, name]) => name?.toUpperCase() ?? '*',
  )
}

function secrets({ content, events, finding }) {
  const onPullRequest = [...PULL_REQUEST, 'merge_group'].some(
    (event) => event in events,
  )
  if (!onPullRequest) return []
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
          rule: 'ci-secret',
          thing: `secrets.${name}`,
          path,
          message: `a pull request's workflow reads ${name === '*' ? 'every secret' : `the secret ${name}`}, so any branch can read it, whatever condition the step has. Move the step to a workflow that no pull request starts, or use a fake value.`,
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
  // Without `types`, a pull request starts a run when it opens and on each commit.
  const onCommit = PULL_REQUEST.filter((event) => event in events).some(
    (event) => {
      const { types } = asMap(events[event])
      return (
        !isSet(types) || asList(types).some((t) => /^synchronized?$/.test(t))
      )
    },
  )
  if (!onCommit) return []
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
