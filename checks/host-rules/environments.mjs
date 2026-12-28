// Asks GitHub which branches can open each environment that a deploy reads its login from
// (§12.1). An environment that any branch opens protects nothing: a branch can add a workflow
// that names it. Gitea has no environments.
import { asMap } from './workflows.mjs'

const EVERY_BRANCH = '*'
const HIDDEN = { without: [401, 403, 404] }

/** The token that the host makes for each run is no stored secret. */
const READS_SECRET = /\bsecrets\s*(\.\s*(?!GITHUB_TOKEN\b)|\[)/i

/** Every item on the pages of a list, or null when this token may not see it. */
async function allOf({ get, path, key }) {
  const items = []
  for (let page = 1; ; page += 1) {
    const sign = path.includes('?') ? '&' : '?'
    const found = await get(`${path}${sign}per_page=100&page=${page}`, HIDDEN)
    if (found === null) return null
    const list = key ? (found[key] ?? []) : found
    items.push(...list)
    if (list.length < 100) return items
  }
}

const mayGetToken = (permissions) =>
  permissions === 'write-all' || asMap(permissions)['id-token'] === 'write'

/** The first job that names the environment and reads a secret or signs in with it, or undefined. */
function readerOf({ name, workflows }) {
  const wanted = name.toLowerCase()
  return workflows
    .flatMap(({ file, content, jobs }) =>
      jobs.map((entry) => ({ file, content, ...entry })),
    )
    .find(({ content, job }) => {
      const { environment } = job
      const named = String(asMap(environment).name ?? environment ?? '')
      if (named === '') return false
      // A name that a run works out can be each text of the workflow.
      const isNamed = named.includes('${{')
        ? new RegExp(`["']${wanted.replace(/[^\w]/g, '\\$&')}\\\\?["']`).test(
            JSON.stringify(content).toLowerCase(),
          )
        : named.toLowerCase() === wanted
      return (
        isNamed &&
        (READS_SECRET.test(JSON.stringify(job)) ||
          mayGetToken(job.permissions ?? content.permissions))
      )
    })
}

/** Who can open it, as the end of "Any branch …", or null when one branch alone can. */
async function openTo({ get, repo, environment }) {
  const { name, deployment_branch_policy: policy } = environment
  if (!policy) return 'can open'
  if (policy.protected_branches) {
    const some = await allOf({
      get,
      path: `/repos/${repo}/branches?protected=true`,
    })
    return some?.length === 1 ? null : 'with a protection can open'
  }
  const policies = await allOf({
    get,
    path: `/repos/${repo}/environments/${encodeURIComponent(name)}/deployment-branch-policies`,
    key: 'branch_policies',
  })
  if (policies === null) return undefined
  const isOne =
    policies.length < 2 &&
    policies.every(
      ({ name: pattern, type }) => type !== 'tag' && !/[*?[]/.test(pattern),
    )
  return isOne
    ? null
    : `or tag named like ${policies.map((p) => p.name).join(' or ')} can open`
}

/**
 * The environments as { gaps, notes, unseen }. A gap is called `environment NAME`, so that an
 * app accepts one by its name and never the next.
 */
export async function askEnvironments({ get, repo, workflows, accepted }) {
  const path = `/repos/${repo}/environments`
  const environments = await allOf({ get, path, key: 'environments' })
  const gaps = []
  const notes = []
  const hidden = []
  const doubtful = []
  for (const environment of environments ?? []) {
    const { name } = environment
    const reader = readerOf({ name, workflows })
    const stored = await allOf({
      get,
      path: `${path}/${encodeURIComponent(name)}/secrets`,
      key: 'secrets',
    })
    // One that holds nothing, such as the preview of a pull request, may be open.
    if (!reader && stored?.length === 0) continue
    const who = await openTo({ get, repo, environment })
    if (who === null) continue
    if (who === undefined) hidden.push(name)
    else if (!reader && stored === null) doubtful.push(name)
    else
      gaps.push({
        branch: EVERY_BRANCH,
        rule: `environment ${name}`,
        say: `${who} the environment ${name}${reader ? `, which job ${reader.id} of ${reader.file} signs in with` : ', which holds secrets'}. Let it open for the one branch that deploys there: Settings, Environments, "Selected branches and tags"`,
      })
  }
  const note = (say) => notes.push({ branch: EVERY_BRANCH, say })
  if (environments === null)
    note(
      'this token cannot see the environments, so not which branches can open them. An administrator can run this program by hand',
    )
  if (hidden.length > 0)
    note(
      `this token cannot see which branches can open ${hidden.join(', ')}. An administrator can run this program by hand`,
    )
  if (doubtful.length > 0)
    note(
      `more than one branch can open ${doubtful.join(', ')}. No workflow here reads a secret from there, and this token cannot see whether one is stored`,
    )
  const unseen = accepted
    .map(({ rule }) => rule)
    .filter((rule) =>
      environments === null
        ? rule.startsWith('environment ')
        : [...hidden, ...doubtful].includes(rule.replace('environment ', '')),
    )
    .map((rule) => ({ branch: EVERY_BRANCH, rule }))
  return { gaps, notes, unseen }
}
