// Asks the Git host for the names of the secrets that it stores for the whole repository
// (§12.1). Any branch can add a workflow that reads such a secret, so CI holds none. The
// host gives names alone, never a value.

/** The place of a gap that belongs to no one branch. */
const EVERY_BRANCH = '*'

/** The names on every page of a list, or null when this token may not see it. */
async function namesAt({ get, path }) {
  const names = new Set()
  for (let page = 1; ; page += 1) {
    const found = await get(`${path}?per_page=100&limit=100&page=${page}`, {
      without: [401, 403, 404],
    })
    if (found === null) return null
    // GitHub wraps the list, and Gitea gives the list itself, fewer to a page than asked.
    const list = Array.isArray(found) ? found : (found.secrets ?? [])
    const fresh = list.filter(({ name }) => !names.has(name))
    if (fresh.length === 0) return [...names]
    for (const { name } of fresh) names.add(name)
  }
}

/**
 * The stored secrets as { gaps, notes, unseen }. A gap is called `secret NAME`, so that an
 * app accepts one by its name and never the next.
 */
export async function askSecrets({ get, repo, gitea, accepted }) {
  const lists = [
    { path: `/repos/${repo}/actions/secrets`, holder: 'the repository' },
    ...(gitea
      ? []
      : [
          {
            path: `/repos/${repo}/actions/organization-secrets`,
            holder: 'the organization',
          },
        ]),
  ]
  const asked = await Promise.all(
    lists.map(async (list) => ({
      ...list,
      names: await namesAt({ get, path: list.path }),
    })),
  )
  const fix = gitea
    ? 'Gitea has no store that opens for one branch alone, so let the runner that deploys hold the credential'
    : 'Move it to an environment that only the production branch may use, and delete it here'
  const gaps = asked.flatMap(({ names, holder }) =>
    (names ?? []).map((name) => ({
      branch: EVERY_BRANCH,
      rule: `secret ${name}`,
      say: `can read the secret ${name}, which ${holder} stores for every workflow. ${fix}`,
    })),
  )
  const hidden = asked.filter(({ names }) => names === null)
  const notes = [
    ...hidden.map(
      ({ holder }) =>
        `this token cannot see which secrets ${holder} stores for CI. An administrator can run this program by hand`,
    ),
    ...(gitea
      ? [
          'the secrets of the account or organization that owns the repository are not asked for',
        ]
      : []),
  ].map((say) => ({ branch: EVERY_BRANCH, say }))
  // An accepted secret that this token cannot see may well be there still.
  const unseen =
    hidden.length === 0
      ? []
      : accepted
          .filter(({ rule }) => rule.startsWith('secret '))
          .map(({ rule }) => ({ branch: EVERY_BRANCH, rule }))
  return { gaps, notes, unseen }
}
