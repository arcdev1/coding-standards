// The ready mark (§12.1): the step that a workflow runs when a pull request is labelled
// or gets a commit. It fails when the author of the pull request gave the mark, and it
// takes the mark off when a commit arrives, because nobody has marked that commit.
//
//   permissions: { contents: read, pull-requests: write }
//   steps:
//     - uses: actions/checkout@…
//     - id: mark
//       run: node standards/ci-workflows/ready-mark.mjs
//       env: { GITHUB_TOKEN: '${{ github.token }}' }
//
// Its output `ready` is true when the mark holds for the commit that this run tests. Read
// that, and not the labels of the event: they are from before the mark was taken off.
//
// Who did what comes from the event the host wrote, never from text in the pull request.
// GitHub and Gitea both work. It needs Node alone.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const LABEL = 'ready-to-merge'
// Gitea reports a label event as label_updated, and lists what it added.
const LABELLED = ['labeled', 'label_updated']
// Commits can arrive while a pull request is closed, and no event tells of them.
const NEW_COMMITS = ['synchronize', 'synchronized', 'reopened']

const { env } = process

function ownerNumber() {
  const file = new URL('../../.standards.json', import.meta.url)
  if (!existsSync(file)) return undefined
  return JSON.parse(readFileSync(file, 'utf8')).checks?.['ci-workflows']?.owner
}

/** Takes the label off. One that is gone already is fine. */
async function removeMark({ number, labels }) {
  const { GITHUB_API_URL: api, GITHUB_REPOSITORY: repo, GITHUB_TOKEN } = env
  if (!GITHUB_TOKEN)
    throw new Error(
      'the step has no token. Add env GITHUB_TOKEN: ${{ github.token }}',
    )
  // Gitea's address ends in /api/v1, and it knows a label by its number.
  const { id } = labels.find(({ name }) => name === LABEL)
  const label = /\/api\/v1\/?$/.test(api) ? id : LABEL
  const response = await fetch(
    `${api.replace(/\/$/, '')}/repos/${repo}/issues/${number}/labels/${label}`,
    {
      method: 'DELETE',
      headers: {
        authorization: `token ${GITHUB_TOKEN}`,
        accept: 'application/json',
        'user-agent': 'ready-mark',
      },
    },
  )
  if (!response.ok && response.status !== 404)
    throw new Error(
      `the host refused to take the label ${LABEL} off (${response.status}). The job needs permissions: { contents: read, pull-requests: write }`,
    )
}

/** What this event makes of the mark: { ready, say, fail }. */
async function judge(event) {
  const pull = event.pull_request
  if (!pull) return { ready: false, say: 'No pull request, so no ready mark.' }
  const { action, sender } = event
  const labels = pull.labels ?? []
  if (!labels.some(({ name }) => name === LABEL))
    return { ready: false, say: `The pull request has no label ${LABEL}.` }

  if (NEW_COMMITS.includes(action)) {
    await removeMark({ number: pull.number, labels })
    return {
      ready: false,
      say: `The label ${LABEL} was for an older commit and is off. Whoever reviews the new one adds it again.`,
    }
  }

  const added = [event.label, ...(event.changes?.added_labels ?? [])]
    .filter(Boolean)
    .map(({ name }) => name)
  const marks =
    action === 'opened' ||
    (LABELLED.includes(action) && (added.length === 0 || added.includes(LABEL)))
  if (!marks) return { ready: true, say: 'The ready mark is on.' }

  const author = pull.user?.id
  if (!author || !sender?.id)
    throw new Error('the event does not say who wrote or marked this')
  if (author !== sender.id)
    return {
      ready: true,
      say: 'The ready mark is from an account other than the author’s.',
    }
  if (author === ownerNumber())
    return {
      ready: true,
      say: 'Cannot tell who gave the ready mark: the author and the one who marked are both the owner’s account. This mark rests on trust.',
    }
  await removeMark({ number: pull.number, labels })
  return {
    ready: false,
    fail: `The author of this pull request gave it the label ${LABEL}, and the label is off again. Whoever reviews it marks it. If this account (${author}) is the owner's, write "owner": ${author} under "ci-workflows" in .standards.json.`,
  }
}

let result
try {
  result = await judge(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')))
} catch (err) {
  result = {
    ready: false,
    fail: `Cannot judge the ready mark: ${err.message}.`,
  }
}
if (env.GITHUB_OUTPUT)
  appendFileSync(env.GITHUB_OUTPUT, `ready=${result.ready}\n`)
console.log(result.fail ? `::error::${result.fail}` : result.say)
process.exitCode = result.fail ? 1 : 0
