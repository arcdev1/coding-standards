// Asks the Git host for the rules of the default branch and of each production branch, and
// for the secrets it stores for CI. It fails when a rule is missing or a secret is there
// (§12, §12.1). A scheduled workflow runs it:
//
//   - run: node standards/host-rules/host.mjs
//     env: { GITHUB_TOKEN: '${{ github.token }}' }
//
// By hand, from the app's folder:
//
//   GITHUB_REPOSITORY=owner/name GITHUB_TOKEN=$(gh auth token) node standards/host-rules/host.mjs
//
// It only reads. GitHub shows the rules of a branch to every token of the repository, and
// who may pass them by, and which secrets are stored, only to an administrator. Gitea shows
// less still. What the token cannot see is printed as a note, and never counts as good.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readSettings } from './index.mjs'
import { askEnvironments } from './environments.mjs'
import { askSecrets } from './secrets.mjs'
import {
  canReport,
  GITEA,
  GITHUB,
  gitRoot,
  readWorkflows,
} from './workflows.mjs'

// The number of GitHub Actions among the apps that can report a check.
const GITHUB_ACTIONS = 15368

function client({ api, token }) {
  /** The answer, or null for one of the statuses in `without`. */
  return async (path, { without = [] } = {}) => {
    const response = await fetch(`${api}${path}`, {
      headers: {
        authorization: `token ${token}`,
        accept: 'application/json',
        'user-agent': 'host-rules',
      },
    })
    if (without.includes(response.status)) return null
    const body = await response.json().catch(() => null)
    if (!response.ok)
      throw new Error(
        `the host answered ${response.status} to ${path}${body?.message ? `: ${body.message}` : ''}`,
      )
    return body
  }
}

const FIX = {
  'pull-request': 'takes a push without a pull request. Require a pull request',
  'required-check':
    'takes a merge without a passed check. Require the one check that CI reports',
  'force-push': 'takes a force-push. Block it',
  delete: 'can be deleted. Block it',
  'host-version':
    'is on a Gitea older than 29.0.0, where a pull request can pass the approval job without the owner. Update the host',
  outdated:
    'takes a merge of a pull request that is behind it, so a result of the approval job can be out of date. Require branches to be up to date',
  reserved:
    'deploys production, and any account that can merge can merge into it. Reserve it for the owner',
}

/** What GitHub says of a branch: { gaps, notes, contexts, unseen }. `unseen` names the rules
    that this token cannot judge. */
async function askGitHub({ get, repo, branch, isProduction, owner }) {
  const rules = []
  // Rules of several rulesets add up, and one page holds a hundred.
  for (let page = 1; ; page += 1) {
    const found = await get(
      `/repos/${repo}/rules/branches/${encodeURIComponent(branch)}?per_page=100&page=${page}`,
    )
    rules.push(...found)
    if (found.length < 100) break
  }
  const has = (type) => rules.some((rule) => rule.type === type)
  const required = rules
    .filter(({ type }) => type === 'required_status_checks')
    .flatMap(({ parameters }) => parameters?.required_status_checks ?? [])
  const gaps = [
    !has('pull_request') && 'pull-request',
    required.length === 0 && 'required-check',
    !has('non_fast_forward') && 'force-push',
    !has('deletion') && 'delete',
    isProduction && !has('update') && 'reserved',
  ]
    .filter(Boolean)
    .map((rule) => ({ rule, say: FIX[rule] }))
  const notes = []
  const unseen = []
  if (rules.length === 0)
    notes.push(
      'has no ruleset. This program does not read the older branch protection, so move it to a ruleset',
    )

  const ids = [...new Set(rules.map(({ ruleset_id: id }) => id))]
  for (const id of ids) {
    const ruleset = await get(`/repos/${repo}/rulesets/${id}`, {
      without: [403, 404],
    })
    if (!Array.isArray(ruleset?.bypass_actors)) {
      unseen.push('bypass')
      notes.push(
        `ruleset ${id}: this token cannot see who may pass it by. An administrator can run this program by hand`,
      )
      continue
    }
    const actors = ruleset.bypass_actors
    const reserves = ruleset.rules.some(({ type }) => type === 'update')
    const isOwnerAlone =
      actors.length === 1 &&
      actors[0].actor_type === 'User' &&
      actors[0].bypass_mode === 'pull_request' &&
      (owner === undefined || actors[0].actor_id === owner)
    if (reserves ? !isOwnerAlone : actors.length > 0)
      gaps.push({
        rule: 'bypass',
        say: reserves
          ? `is reserved by "${ruleset.name}", which must let the owner's account by and no other, through a pull request alone. It lets by: ${actors.map((a) => `${a.actor_type} ${a.actor_id} (${a.bypass_mode})`).join(', ') || 'nobody'}`
          : `has the ruleset "${ruleset.name}", which lets ${actors.length} by. Empty its bypass list`,
      })
  }
  const contexts = []
  for (const { context, integration_id: app } of required)
    if (app && app !== GITHUB_ACTIONS) {
      unseen.push('check-never-runs')
      notes.push(
        `the check ${context} comes from another service, so this cannot tell whether it runs`,
      )
    } else contexts.push(context)
  // A merge queue does not count: it starts no run of the approval job.
  const isOutdatedTaken =
    required.length > 0 &&
    !rules.some(
      ({ parameters }) => parameters?.strict_required_status_checks_policy,
    )
  return { gaps, notes, contexts, unseen, isOutdatedTaken }
}

/** What Gitea says of a branch, in the same form. */
async function askGitea({ get, repo, branch, isProduction, owner, about }) {
  if (!about.protected) {
    const missing = ['pull-request', 'required-check', 'force-push', 'delete']
    return {
      gaps: [...missing, ...(isProduction ? ['reserved'] : [])].map((rule) => ({
        rule,
        say: FIX[rule],
      })),
      notes: ['has no branch protection at all'],
      contexts: [],
      unseen: [],
    }
  }
  // An administrator sees the whole rule. A protected branch cannot be deleted.
  const name = encodeURIComponent(about.effective_branch_protection_name ?? '')
  const rule = name
    ? await get(`/repos/${repo}/branch_protections/${name}`, {
        without: [401, 403, 404],
      })
    : null
  const [allowed, ...others] = rule?.merge_whitelist_usernames ?? []
  const isOwnerAlone =
    rule?.enable_merge_whitelist &&
    allowed !== undefined &&
    others.length === 0 &&
    !rule.merge_whitelist_teams?.length &&
    (owner === undefined ||
      (await get(`/users/${encodeURIComponent(allowed)}`)).id === owner)
  const contexts = about.enable_status_check
    ? (about.status_check_contexts ?? [])
    : []
  const gaps = [
    (rule ? rule.enable_push : about.user_can_push) && 'pull-request',
    contexts.length === 0 && 'required-check',
    rule?.enable_force_push && 'force-push',
    isProduction && (rule ? !isOwnerAlone : about.user_can_merge) && 'reserved',
  ]
    .filter(Boolean)
    .map((id) => ({ rule: id, say: FIX[id] }))
  return {
    gaps,
    notes: rule
      ? []
      : [
          'this token sees no force-push setting, no list of who may push or merge, and not whether a pull request must be up to date. An administrator can run this program by hand',
        ],
    contexts,
    isOutdatedTaken:
      contexts.length > 0 && rule && !rule.block_on_outdated_branch,
    // Without the rule itself, all that shows is what this token may do.
    unseen: rule
      ? []
      : [
          'pull-request',
          'force-push',
          'outdated',
          ...(isProduction ? ['reserved'] : []),
        ],
  }
}

const gapOf = (rule) => ({
  gaps: [{ rule, say: FIX[rule] }],
  notes: [],
  unseen: [],
})

// A rule about the host that no pull request of the app can close starts as a note with a day,
// from which on it fails the check. Otherwise each app is red until its owner has time.
const DUE = new Date('2027-02-01T00:00:00Z')

/** The gap of such a rule: a note before DUE. */
const ownersGap = ({ rule, now }) =>
  now >= DUE
    ? gapOf(rule)
    : {
        gaps: [],
        notes: [
          `${FIX[rule]}. Only the owner can, and from ${DUE.toISOString().slice(0, 10)} on this fails the check`,
        ],
        unseen: [rule],
      }
const NOTHING = { gaps: [], notes: [], unseen: [] }

/** Gitea's own answer is `1.26.1`, and Forgejo's `13.0.2+gitea-1.22.0`. */
async function giteaVersion({ get, now }) {
  const answer = await get('/version', { without: [401, 403, 404] })
  const version = String(answer?.version ?? '')
  const major = Number(version.match(/^v?(\d+)\./)?.[1] ?? NaN)
  if (Number.isNaN(major) || /gitea-/.test(version))
    return {
      gaps: [],
      notes: [
        `runs on a host whose version is ${version || 'not shown'}, so this cannot tell whether a pull request can pass the approval job. Gitea needs 29.0.0 or later`,
      ],
      unseen: ['host-version'],
    }
  return major < 29 ? ownersGap({ rule: 'host-version', now }) : NOTHING
}

/** Every gap and note of the repository's branches. */
export async function judge(input) {
  const { app, api, repo, token, settings, owner, now = new Date() } = input
  const { production, accepted } = readSettings(settings)
  if (production === null)
    throw new Error(
      '.standards.json does not name the production branches: "host-rules": { "production": ["prod"] }',
    )
  if (owner !== undefined && !(Number.isInteger(owner) && owner > 0))
    throw new Error(
      '"owner" at the top level of .standards.json is the number of an account, such as 12345',
    )
  const get = client({ api, token })
  const gitea = /\/api\/v1$/.test(api)
  const root = gitRoot(app)
  // Gitea reads the first of the two folders that has a workflow, and GitHub its own.
  const own = readWorkflows({ root, folder: gitea ? GITEA : GITHUB })
  const workflows =
    gitea && own.length === 0 ? readWorkflows({ root, folder: GITHUB }) : own

  const { default_branch: trunk } = await get(`/repos/${repo}`)
  const branches = [...new Set([trunk, ...production])]
  const gaps = []
  const notes = []
  const unseen = []
  for (const branch of branches) {
    const about = await get(
      `/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      { without: [404] },
    )
    if (!about)
      throw new Error(
        `the host has no branch ${branch}. Correct "production" in .standards.json`,
      )
    const isProduction = production.includes(branch)
    const found = await (gitea ? askGitea : askGitHub)({
      get,
      repo,
      branch,
      isProduction,
      owner,
      about,
    })
    if (branch === trunk)
      for (const host of [
        gitea ? await giteaVersion({ get, now }) : NOTHING,
        found.isOutdatedTaken ? ownersGap({ rule: 'outdated', now }) : NOTHING,
      ]) {
        found.gaps.push(...host.gaps)
        found.notes.push(...host.notes)
        found.unseen.push(...host.unseen)
      }
    if (isProduction && owner === undefined) {
      found.unseen.push(gitea ? 'reserved' : 'bypass')
      found.notes.push(
        'may let another account by than the owner, and this cannot tell. Write "owner": 12345, the number of that account, at the top level of .standards.json',
      )
    }
    for (const context of found.contexts) {
      const answer = canReport({ workflows, branch, context, gitea })
      if (answer === false)
        found.gaps.push({
          rule: 'check-never-runs',
          say: `requires the check ${context}, and no workflow reports it for a pull request into ${branch}, so nothing can merge. Add ${branch} to on.pull_request.branches of the workflow that reports it`,
        })
      if (answer === null) {
        found.unseen.push('check-never-runs')
        found.notes.push(
          `the name of the check ${context} is worked out in a run, so this cannot tell whether it is reported`,
        )
      }
    }
    gaps.push(...found.gaps.map((gap) => ({ branch, ...gap })))
    notes.push(...found.notes.map((say) => ({ branch, say })))
    unseen.push(...found.unseen.map((rule) => ({ branch, rule })))
  }
  for (const found of [
    await askSecrets({ get, repo, gitea, accepted }),
    ...(gitea
      ? []
      : [await askEnvironments({ get, repo, workflows, accepted })]),
  ]) {
    gaps.push(...found.gaps)
    notes.push(...found.notes)
    unseen.push(...found.unseen)
  }
  const covers = (entry) => (gap) =>
    gap.branch === entry.branch && gap.rule === entry.rule
  // An accepted gap that is not there. One left in the list would hide the next of its name.
  const absent = accepted.filter((entry) => !gaps.some(covers(entry)))
  for (const entry of absent.filter((e) => unseen.some(covers(e))))
    notes.push({
      branch: entry.branch,
      say: `.standards.json accepts ${entry.rule}, and this token cannot see whether that gap is still there`,
    })
  return {
    branches,
    notes,
    gaps: gaps.filter((gap) => !accepted.some((entry) => covers(entry)(gap))),
    stale: absent.filter((entry) => !unseen.some(covers(entry))),
  }
}

async function main() {
  const { env } = process
  const app = join(fileURLToPath(import.meta.url), '../../..')
  const file = join(app, '.standards.json')
  const missing = ['GITHUB_REPOSITORY', 'GITHUB_TOKEN'].find(
    (name) => !env[name],
  )
  if (missing)
    throw new Error(
      `${missing} is not set. In a workflow, give the step env GITHUB_TOKEN: \${{ github.token }}`,
    )
  const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const { branches, gaps, notes, stale } = await judge({
    app,
    api: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
    repo: env.GITHUB_REPOSITORY,
    token: env.GITHUB_TOKEN,
    settings: config.checks?.['host-rules'] ?? {},
    owner: config.owner,
  })
  for (const { branch, say } of notes) console.log(`Note, ${branch}: ${say}.`)
  for (const { branch, rule, say } of gaps)
    console.log(
      `::error::${branch}: ${rule}. ${branch === '*' ? 'Any branch' : 'The branch'} ${say}.`,
    )
  for (const { branch, rule } of stale)
    console.log(
      `::error::${branch}: "accepted" in .standards.json lists ${rule}, and the host has no such gap. Delete the entry.`,
    )
  if (gaps.length + stale.length > 0) process.exitCode = 1
  else
    console.log(
      `The host holds the rules of ${branches.join(', ')}${notes.length > 0 ? ', as far as the notes above allow' : ''}.`,
    )
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  try {
    await main()
  } catch (err) {
    console.log(`::error::Cannot judge the branch rules: ${err.message}.`)
    process.exitCode = 1
  }
