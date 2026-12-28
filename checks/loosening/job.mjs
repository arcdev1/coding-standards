// The approval job: it lists what a pull request loosens, and passes only when nothing is
// left that the owner has not approved. It runs from the default branch and reads the
// pull request as data. standards-approval.yml starts it.
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { parseProfile } from '../../scripts/standards-sync.mjs'
import { appFolders, compare } from './compare.mjs'
import { withStandard } from './release.mjs'
import { plain } from './text.mjs'
import {
  baseOf,
  changesBetween,
  commitOf,
  git,
  shortName,
  treeOf,
} from './tree.mjs'

export const LABEL = 'loosening-approved'

/**
 * A short name for what a yes covers. For a line of the list it holds the number of the pull
 * request, so that the yes cannot be used twice. For an exception at one place `number` is
 * 'any', because that yes stands. A release that changes this code asks the owner again.
 */
export const codeOf = ({ repository, number, line }) =>
  createHash('sha256')
    .update(`${repository}\n${number}\n${line}`)
    .digest('hex')
    .slice(0, 12)

/** How often a list holds each exception: Map(key -> count). */
function countsOf({ exceptions }) {
  const counts = new Map()
  for (const { keys } of exceptions.values())
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return counts
}

/**
 * The owner's review that counts: the last one that approves, asks for changes, or was
 * taken back. A comment decides nothing. Returns the commit it approves, or null.
 */
export function approvedCommit({ reviews, owner }) {
  const decisive = reviews
    .filter(({ user }) => user?.id === owner)
    .filter(({ state }) =>
      /^(APPROVED|CHANGES_REQUESTED|REQUEST_CHANGES|DISMISSED)$/.test(state),
    )
    .sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at))
  const last = decisive.at(-1)
  return last?.state === 'APPROVED' && last.dismissed !== true
    ? last.commit_id
    : null
}

/** The codes that the lines "Loosening approved <date> [<codes>]: "<words>"" name. */
export function codesOnTrust(description) {
  const lines = (description ?? '').matchAll(
    /^\s*Loosening approved \d{4}-\d{2}-\d{2} \[([0-9a-f ]+)\]: *["“].*\S.*["”]\s*$/gm,
  )
  return new Set([...lines].flatMap(([, codes]) => codes.trim().split(/ +/)))
}

/** The pull requests that the lines "Loosening approved in #<number>" name. */
export const earlierPulls = (description) => [
  ...new Set(
    [
      ...(description ?? '').matchAll(/^\s*Loosening approved in #(\d+)\s*$/gm),
    ].map(([, number]) => Number(number)),
  ),
]

/**
 * Decides on one pull request. `listOf(commit, base)` compares a commit with the default
 * branch, or with `base`, and throws for one the host no longer has. `earlier` holds
 * { reviews, base } of each pull request that the description names: after its merge, the
 * default branch holds what it brought. Returns { passes, text }.
 */
export async function decide(input) {
  const { pull, reviews, earlier = [], owner, repository, listOf } = input
  const { number, head, base, body, labels, user, html_url: url } = pull
  const list = await listOf(head.sha)
  const { blocked, notes, exceptions } = list
  const out = []
  const noted = () =>
    notes.length > 0
      ? ['', 'Changed, not blocked:', ...notes.map((note) => `- ${note}`)]
      : []
  if (blocked.length === 0) {
    const isPromotion = base.ref !== base.repo.default_branch
    out.push(
      isPromotion
        ? `OK: nothing here loosens more than ${base.repo.default_branch} does. What is on it was approved on its way in.`
        : 'OK: this pull request loosens nothing.',
    )
    return { passes: true, text: [...out, ...noted()].join('\n') }
  }

  const onTrust = user.id === owner
  const counts = countsOf(list)
  const keysOf = (line) => exceptions.get(line)?.keys ?? []
  const standing = (key, count = counts.get(key)) =>
    codeOf({ repository, number: 'any', line: `${key}\n${count}` })
  const codesFor = (line) => {
    const keys = [...new Set(keysOf(line))]
    return keys.length > 0
      ? keys.map((key) => standing(key))
      : [codeOf({ repository, number, line })]
  }
  const who = `The author is account ${user.id}, and the owner is account ${owner}.`
  let covered = () => false
  let basis
  if (onTrust) {
    const codes = labels.some(({ name }) => name === LABEL)
      ? codesOnTrust(body)
      : new Set()
    // A yes to more of the same covers those that are left.
    const stands = (key) =>
      Array.from({ length: 20 }, (_, more) => counts.get(key) + more).some(
        (count) => codes.has(standing(key, count)),
      )
    covered = (line) =>
      keysOf(line).length > 0
        ? keysOf(line).every(stands)
        : codes.has(...codesFor(line))
    basis =
      "Any approval here rests on trust: the author is the owner's account."
  } else {
    const commit = approvedCommit({ reviews, owner })
    basis = commit
      ? `The owner's review approves commit ${commit.slice(0, 7)}, and the last commit is ${head.sha.slice(0, 7)}.`
      : 'No review by the owner approves this now.'
    const seen = new Set()
    const approved = new Map()
    const before = earlier.map((of) => ({
      ...{ one: approvedCommit({ reviews: of.reviews, owner }), from: of.base },
    }))
    for (const { one, from } of [{ one: commit }, ...before].filter(
      (yes) => yes.one,
    ))
      try {
        const old = await listOf(one, from)
        // A yes to anything but an exception holds for its own pull request.
        if (!from) for (const line of old.blocked) seen.add(line)
        for (const [key, count] of countsOf(old))
          approved.set(key, Math.max(count, approved.get(key) ?? 0))
      } catch {
        basis += ` The list for ${one.slice(0, 7)} cannot be made again, because this host no longer gives that commit, or it cannot be compared. It needs a new review.`
      }
    const stands = (key) => (approved.get(key) ?? 0) >= counts.get(key)
    covered = (line) =>
      seen.has(line) || (keysOf(line).length > 0 && keysOf(line).every(stands))
  }
  const codesOf = (lines) => [...new Set(lines.flatMap(codesFor))]
  const show = (line) =>
    `${blocked.indexOf(line) + 1} [${codesFor(line).join(' ')}] ${line}`
  // One without its kind is not approved, also when the owner said yes.
  const isReady = (line) => exceptions.get(line)?.kind !== null
  const done = blocked.filter((line) => isReady(line) && covered(line))
  const open = blocked.filter((line) => !done.includes(line))

  if (open.length === 0)
    out.push(
      `OK: the owner approved each of these ${blocked.length}.`,
      who,
      basis,
      '',
      ...done.map(show),
    )
  else {
    out.push(
      `BLOCKED: this pull request loosens the coding standard's guards, and only the owner approves that. Not approved yet: ${open.length}.`,
      who,
      basis,
      '',
      ...open.map(show),
      ...(done.length > 0 ? ['', 'Approved already:', ...done.map(show)] : []),
      '',
      'To take a line off this list, undo what it names. To have it approved:',
    )
    if (onTrust)
      out.push(
        "1. The owner reads the list and answers. No agent writes the line below before that, and no agent ever submits a review with the owner's account.",
        `2. Add this line to the description, with the date and the owner's own words: Loosening approved YYYY-MM-DD [${codesOf(open.filter(isReady)).join(' ')}]: "…"`,
        `3. Then set the label ${LABEL}. If it is on already, take it off and set it again. That starts this job.`,
        'The code of one exception is the same in each pull request. If the owner said yes to it in an earlier one, copy that line.',
      )
    else
      out.push(
        `1. The owner opens ${url}/files and submits an approving review. It covers the lines above and no later one. No agent ever submits a review with the owner's account.`,
        '2. Whoever marks the pull request then sets ready-to-merge, and takes it off first if it is on already. That label starts this job again. A review alone starts nothing.',
        'If the owner approved an exception in an earlier pull request, add this line to the description before step 2: Loosening approved in #<number>. This job then reads the review there.',
      )
  }
  return { passes: open.length === 0, text: [...out, ...noted()].join('\n') }
}

// ---- the host ----

/** GETs from the host's API: GitHub's, or Gitea's, which has the same paths. */
function api({ url, token }) {
  const get = async (path) => {
    const response = await fetch(`${url}${path}`, {
      headers: {
        Accept: 'application/json',
        Authorization: `token ${token}`,
        'User-Agent': 'standards-approval',
      },
    })
    if (!response.ok)
      throw new Error(`the host answered ${response.status} for ${path}`)
    return response.json()
  }
  /** Every page of a list. Gitea can give shorter pages than asked for. */
  const all = async (path) => {
    const found = []
    for (let page = 1; ; page += 1) {
      const items = await get(`${path}?per_page=50&limit=50&page=${page}`)
      if (items.length === 0) return found
      found.push(...items)
    }
  }
  return { get, all }
}

/**
 * The commit that a pull request started from, or one of its branch from before the merge.
 * Gitea gives `merge_base`, and its `base.sha` moves on with the branch.
 */
const startOf = ({ merge_base: started, base }) => started || base.sha

/** The owner's account number, which every app of the repository gives alike. */
export function ownerOf(tree) {
  const owners = appFolders(tree).map((folder) => {
    const text = tree.read(`${folder}.standards.json`)
    return text === null ? undefined : JSON.parse(text).owner
  })
  const [owner] = owners
  if (!Number.isInteger(owner) || owner <= 0 || owners.some((o) => o !== owner))
    throw new Error(
      'the default branch names no owner. Add the number of the owner\'s account on this host to the top of .standards.json, as "owner": 12345. The host\'s API gives the number under /user or /users/<name>.',
    )
  return owner
}

/** The text for the summary, which is Markdown: in a block that no value in it can end. */
function block(text) {
  const runs = (text.match(/`+/g) ?? []).map(({ length }) => length)
  const fence = '`'.repeat(Math.max(2, ...runs) + 1)
  return `${fence}text\n${text}\n${fence}\n`
}

async function main() {
  const { env } = process
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
  const repository = env.GITHUB_REPOSITORY
  const { number, head } = event.pull_request
  const host = api({ url: env.GITHUB_API_URL, token: env.TOKEN })
  const pathOf = (of) => `/repos/${repository}/pulls/${of}`
  const reviewsOf = (of) => host.all(`${pathOf(of)}/reviews`)
  // The description, the labels and the reviews as they are now. The commit is the one
  // this run reports on: a later push has a run of its own.
  const pull = { ...(await host.get(pathOf(number))), head }
  const reviews = await reviewsOf(number)
  const earlier = await Promise.all(
    earlierPulls(pull.body).map(async (of) => ({
      reviews: await reviewsOf(of),
      base: startOf(await host.get(pathOf(of))),
    })),
  )

  const dir = process.cwd()
  // The name in full: a tag may be called origin/main, and git takes the tag first.
  const trunk = `refs/remotes/origin/${pull.base.repo.default_branch}`
  git(dir, ['fetch', '-q', 'origin', `refs/pull/${number}/head`])
  await withStandard(async (standard) => {
    // `from` is where an earlier pull request started. Without it, `commit` is one of this
    // pull request, and `decide` relies on that difference.
    const listOf = async (commit, from) => {
      if (commitOf(dir, commit) === null)
        git(dir, ['fetch', '-q', 'origin', commit])
      const base = baseOf({ dir, ref: trunk, commit, from })
      if (base === null)
        throw new Error(
          `${commit.slice(0, 7)} shares no commit with ${shortName(trunk)}`,
        )
      return compare({
        before: treeOf({ dir, commit: base }),
        after: treeOf({ dir, commit }),
        changes: changesBetween({ dir, before: base, after: commit }),
        standard,
        parseProfile,
      })
    }
    const owner = ownerOf(treeOf({ dir, commit: trunk }))
    const { passes, text } = await decide({
      ...{ pull, reviews, earlier, owner, repository, listOf },
    })
    console.log(text)
    if (env.GITHUB_STEP_SUMMARY)
      appendFileSync(env.GITHUB_STEP_SUMMARY, block(text))
    if (!passes) process.exitCode = 1
  })
}

const isMain = () =>
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain())
  main().catch((err) => {
    console.error(
      `standards-approval could not judge this: ${plain(err.message)}`,
    )
    process.exitCode = 1
  })
