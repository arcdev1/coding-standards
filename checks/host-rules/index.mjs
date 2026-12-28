// The half of the host-rules check that needs no network: the app names its production
// branches, and a scheduled workflow runs host.mjs, which asks the Git host for the
// rules of each branch. That half needs a token, so `standards:check` never runs it.
import { relative } from 'node:path'

import { agentRules } from './agent-rules.mjs'
import { COMMAND, scheduledStep } from './schedule.mjs'
import { GITEA, GITHUB, gitRoot, readWorkflows } from './workflows.mjs'

const RULE = 'standards/host-rules-run'

const isText = (value) => typeof value === 'string' && value.trim() !== ''

/** The settings, checked: { production, accepted }. `production` is null when unset. */
export function readSettings(settings) {
  const stop = (message) => {
    throw new Error(`.standards.json, host-rules: ${message}`)
  }
  const unknown = Object.keys(settings).find(
    (key) => !['production', 'accepted'].includes(key),
  )
  if (unknown !== undefined)
    stop(`"${unknown}" is not a setting. They are production and accepted`)
  const { production, accepted = [] } = settings
  const none = !Array.isArray(production) && isText(production?.none)
  if (
    production !== undefined &&
    !none &&
    !(
      Array.isArray(production) &&
      production.length > 0 &&
      production.every(isText)
    )
  )
    stop('"production" is a list of branches, or { "none": "why" }')
  if (
    !Array.isArray(accepted) ||
    !accepted.every((entry) =>
      ['branch', 'rule', 'reason'].every((key) => isText(entry?.[key])),
    )
  )
    stop('each entry of "accepted" has a branch, a rule and a reason')
  return { production: none ? [] : (production ?? null), accepted }
}

export function run({ app, settings = {} }) {
  const { production } = readSettings(settings)
  const root = gitRoot(app)
  const workflows = [GITHUB, GITEA].flatMap((folder) =>
    readWorkflows({ root, folder }),
  )
  if (workflows.length === 0)
    throw new Error(
      `no workflow file in ${GITHUB} or ${GITEA} at ${root}. If the repository is on another host, switch this check off with that reason in .standards.json`,
    )
  const findings = agentRules({ app, root })
  if (production === null)
    findings.push({
      rule: RULE,
      at: '.standards.json#production',
      message:
        'the app does not name the branches that deploy production, so nothing checks that they are reserved for the owner. Add "host-rules": { "production": ["prod"] }, or { "production": { "none": "why" } }.',
    })
  const wrong = scheduledStep({
    workflows,
    appFolder: relative(root, app) || '.',
  })
  if (wrong) {
    const { file, id, faults } = wrong
    const what = file
      ? `the step in job ${id} of ${file} may not ask the host for its branch rules: ${faults.join('; ')}.`
      : 'no scheduled workflow asks the host for its branch rules, so a rule that is switched off there goes unseen.'
    findings.push({
      rule: RULE,
      at: `${workflows[0].file.split('/')[0]}#scheduled step`,
      message: `${what} Give it a workflow of its own: a cron that runs at least weekly, and one job with no if that checks out, installs the packages and runs exactly \`${COMMAND}\` with env GITHUB_TOKEN: \${{ github.token }}. It needs no secret and no further permission.`,
    })
  }
  return {
    findings,
    explain: (fresh) =>
      fresh.map(({ rule, at, message }) => `${at} ${rule}: ${message}`),
  }
}
