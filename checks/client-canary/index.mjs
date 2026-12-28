// Checks that CI looks for server values in the client build (§6 of the coding standard),
// and that the build it looks at is never deployed. The search itself needs a build, so
// build.mjs does it, in the CI step that builds the app. This half runs in
// `standards:check`, builds nothing, and says so.
//
// It reads the files of GitHub Actions, Gitea Actions and Azure Pipelines. A step counts
// when it runs build.mjs itself, or through a package script, a shell script or a local
// action.
import { readdirSync } from 'node:fs'
import { relative } from 'node:path'

import { commandLines, packageScripts } from './commands.mjs'
import { deployStep, namedDeploys, runsCommand } from './deploy-step.mjs'
import {
  actionFolder,
  asList,
  asMap,
  gitRoot,
  isLocal,
  isMap,
  isSet,
  localActions,
  PULL_REQUEST,
  readWorkflow,
  readYaml,
  yamlFiles,
} from './read.mjs'
import { testBuilds } from './test-build.mjs'

const WRAPPER = 'node standards/client-canary/build.mjs'
const RUNS_WRAPPER =
  /\bnode\s+(?:\S*\/)?standards\/client-canary\/build\.mjs\s+\S/
// Its own words end at the next command or redirect.
const RUNS_BUILD_SCRIPT =
  /\bnode\s+(?:\S*\/)?standards\/client-canary\/build\.mjs\s+pnpm\s+(run\s+)?build\s*($|[;&|)]|\d?>)/
const RUNS_BUILD = /\bvite\s+build\b/
const DEPLOYS =
  /\baws\s+(s3\s+(sync|cp)|lambda\s+update-function-code|cloudformation\s+deploy|ecs\s+update-service)\b|\baz\s+(webapp\s+(deploy|deployment)|containerapp\s+(up|update)|acr\s+build)\b|\bdocker\s+(push|buildx\s+build\b.*--push)|\b(swa|fly|flyctl|vercel|netlify|wrangler|firebase|gcloud\s.*)\s+(deploy|publish|--prod)\b|\bwrangler\s+pages\s+deploy\b|\bazd\s+(up|deploy)\b|\bkubectl\s+(apply|set\s+image|rollout\s+restart)\b|\bhelm\s+upgrade\b|\b(rsync|scp)\s/
const DEPLOY_ACTION =
  /^azure\/(webapps-deploy|static-web-apps-deploy|container-apps-deploy-action|functions-action|k8s-deploy)@|^cloudflare\/wrangler-action@|^docker\/build-push-action@|^actions\/deploy-pages@|^AzureWebApp|^AzureRmWebAppDeployment|^AzureContainerApps|^AzureStaticWebApp|^AzureFunctionApp|^Docker@/i
const HANDS_ON =
  /^actions\/(upload-artifact|upload-pages-artifact|cache|cache\/save)@|^Publish(Pipeline|Build)Artifacts?@/i
const TAKES =
  /^actions\/(download-artifact|cache|cache\/restore)@|download-artifact@|^Download(Pipeline|Build)Artifacts?@/i

export function run({ app, settings }) {
  const named = namedDeploys(settings)
  const jobs = ciJobs({ app, named: named ?? [] })
  const steps = jobs.flatMap((job) => job.steps.map((s) => ({ ...s, job })))
  const wrapped = steps.filter(({ lines }) =>
    lines.some(({ line }) => RUNS_WRAPPER.test(line)),
  )
  const guard = wrapped.find(
    ({ job, lines, canFail }) =>
      job.onPush &&
      canFail &&
      lines.some(
        ({ line, forgiven }) => RUNS_BUILD_SCRIPT.test(line) && !forgiven,
      ),
  )
  console.log(
    `client-canary: not run here, because it needs a build. ${guard ? `CI runs it in ${guard.job.file}` : 'No CI step runs it either'}.`,
  )
  const findings = guard
    ? []
    : [{ rule: 'client-canary', at: 'ci', message: advice({ wrapped, steps }) }]
  const deploying = new Map(
    wrapped.flatMap(({ job }) =>
      jobs
        .filter((other) => other.deploys && canTake({ from: job, to: other }))
        .map((other) => [other, job]),
    ),
  )
  for (const [to, from] of deploying) {
    const { file, id } = to
    findings.push({
      rule: 'client-canary-deploy',
      at: `${file}#${id}`,
      message: `${file}: job ${id} deploys, and it can take the build that client-canary made in ${from === to ? 'the same job' : `job ${from.id}`}. That build has markers in place of settings. Build what is deployed without client-canary, in a job that takes nothing from this one (§6)`,
    })
  }
  const ships = (step) =>
    deploysItself(step) ||
    (named ?? []).some((command) => runsCommand({ step, command }))
  findings.push(
    ...deployStep({ jobs, marked: wrapped.length > 0, named }),
    ...testBuilds({ jobs, canTake, ships }),
  )
  return {
    findings: findings.map((f) => ({ ...f, rule: `standards/${f.rule}` })),
    explain: (fresh) => fresh.map(({ rule, message }) => `${rule}: ${message}`),
  }
}

function advice({ wrapped, steps }) {
  const other = wrapped.find(
    ({ lines }) => !lines.some(({ line }) => RUNS_BUILD_SCRIPT.test(line)),
  )
  if (other)
    return `${other.job.file} runs client-canary with something else than the app's build script, so it is not known what was built, and with which values. Write \`${WRAPPER} pnpm build\`, with nothing between or after. A variable that needs its real value goes under "keep" in .standards.json, under client-canary (§6)`
  if (wrapped.length > 0)
    return `${wrapped[0].job.file} runs client-canary in a step that cannot fail the run, or that no push and no pull request starts. Remove \`continue-on-error\` or \`|| true\`, or move the step to a workflow that a pull request starts (§6)`
  const build = steps.find(
    ({ job, lines }) =>
      job.onPush &&
      !job.deploys &&
      lines.some(({ line }) => RUNS_BUILD.test(line)),
  )
  if (build)
    return `${build.job.file}, job ${build.job.id}, builds the app, and nothing looks for server values in the client files. Put \`${WRAPPER}\` in front of the build command, as in \`${WRAPPER} pnpm build\`. Leave a build that is deployed as it is (§6)`
  return `no CI step outside a deploy builds the app, so nothing looks for server values in the client files. Add a step that runs \`${WRAPPER} pnpm build\` (§6)`
}

/** Whether what one job built can reach another: they are one job, or an artifact or a cache goes between them. */
function canTake({ from, to }) {
  if (from === to) return true
  // Another run's artifact is taken by the run's number.
  const reaches = ({ name, otherRun }) =>
    from.handsOn.some(
      (own) =>
        (from.file === to.file || otherRun) &&
        // Without a name, or with a computed one, it can be any.
        (!own.name || !name || /\$/.test(own.name + name) || own.name === name),
    )
  return to.takes.some(reaches)
}

// ---- reading CI ----

function ciJobs({ app, named: commands }) {
  const root = gitRoot(app)
  const scripts = packageScripts(app)
  const appFolder = relative(root, app) || '.'
  const workflows = ['.github/workflows', '.gitea/workflows']
    .flatMap((folder) => yamlFiles({ root, folder }))
    .map((file) => readWorkflow({ root, file }))
  const actions = localActions({ root, workflows })

  const inside = (step, seen = []) => {
    const folder =
      typeof step.uses === 'string' && isLocal(step.uses)
        ? actionFolder(step.uses)
        : undefined
    const action = actions.get(folder)
    if (!action || seen.includes(folder)) return [step]
    return action.steps.flatMap((s) => inside(s.step, [...seen, folder]))
  }
  const described = ({ file, id, job, onPush }) => {
    const all = asList(job.steps ?? []).flatMap((step) =>
      inside(asMap(step)).map((own) => ({ own, caller: asMap(step) })),
    )
    const steps = all.map(({ own, caller }) => ({
      uses: String(own.uses ?? own.task ?? ''),
      inputs: asMap(own.with ?? own.inputs),
      own,
      canFail: ![job, own, caller].some(cannotFail),
      lines: commandLines({
        text: String(
          own.run ?? own.script ?? own.bash ?? own.pwsh ?? own.powershell ?? '',
        ),
        root,
        folders: [
          String(own['working-directory'] ?? own.workingDirectory ?? '.'),
          '.',
          appFolder,
        ],
        scripts,
        pipefail: own.shell === 'bash',
      }),
    }))
    const named = (pattern, key) =>
      steps
        .filter(({ uses, own }) => pattern.test(uses) || isSet(own[key]))
        .map(({ uses, inputs, own }) => ({
          cache: /^actions\/cache/i.test(uses),
          path: String(
            own.publish ??
              inputs.path ??
              inputs.targetPath ??
              inputs.pathToPublish ??
              '',
          ),
          name: String(
            own.artifact ??
              inputs.name ??
              inputs.artifact ??
              inputs.artifactName ??
              inputs.key ??
              '',
          ),
          otherRun:
            isSet(inputs['run-id']) || !/^(actions\/|Download|$)/i.test(uses),
        }))
    return {
      file,
      id,
      onPush,
      steps,
      environment: String(asMap(job.environment).name ?? job.environment ?? ''),
      handsOn: named(HANDS_ON, 'publish'),
      takes: named(TAKES, 'download'),
      deploys:
        isSet(job.environment) ||
        isSet(job.deployment) ||
        steps.some(
          (step) =>
            deploysItself(step) ||
            commands.some((command) => runsCommand({ step, command })),
        ),
    }
  }

  return [
    ...workflows.flatMap(({ file, events, jobs }) =>
      jobs.map(({ id, job }) =>
        described({
          file,
          id,
          job,
          // A workflow that others call starts with them.
          onPush: ['push', 'workflow_call', ...PULL_REQUEST].some(
            (event) => event in events,
          ),
        }),
      ),
    ),
    ...azureFiles(root).flatMap((file) =>
      azureJobs(readYaml({ root, file, uniqueKeys: false }).content).map(
        ({ id, job }) => described({ file, id, job, onPush: true }),
      ),
    ),
  ]
}

const deploysItself = ({ uses, lines }) =>
  DEPLOY_ACTION.test(uses) ||
  lines.some(({ line }) => DEPLOYS.test(line) && !/--dry-?run\b/i.test(line))

const cannotFail = (part) =>
  /^(true|always)$/.test(
    String(part['continue-on-error'] ?? part.continueOnError ?? ''),
  ) || /^(\$\{\{\s*)?false/.test(String(part.if ?? part.condition ?? ''))

const azureFiles = (root) =>
  readdirSync(root).filter((name) => /^azure-pipelines.*\.ya?ml$/.test(name))

/** Each mapping that holds steps: a job, or the whole of a short pipeline. */
function azureJobs(node, name = 'pipeline') {
  if (Array.isArray(node)) return node.flatMap((item) => azureJobs(item, name))
  if (!isMap(node)) return []
  const id = String(node.job ?? node.deployment ?? node.stage ?? name)
  if (isSet(node.deployment))
    return [{ id, job: { ...node, steps: stepsUnder(node.strategy) } }]
  return [
    ...(Array.isArray(node.steps) ? [{ id, job: node }] : []),
    ...Object.entries(node)
      .filter(([key]) => key !== 'steps')
      .flatMap(([, value]) => azureJobs(value, id)),
  ]
}

function stepsUnder(node) {
  if (Array.isArray(node)) return node.flatMap(stepsUnder)
  if (!isMap(node)) return []
  return Object.entries(node).flatMap(([key, value]) =>
    key === 'steps' ? asList(value) : stepsUnder(value),
  )
}
