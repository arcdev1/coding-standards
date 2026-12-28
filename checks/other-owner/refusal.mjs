// Shows that an entry refuses what belongs to somebody else, for a test of the app (§11 of
// the Arcnovus coding standard).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a hand
// edit. For tests only.
//
// The same call runs twice, first as the other person and then as the owner. The other has
// to be refused and the owner has to get an answer. So an id that nobody has, a database
// that is a mock and always empty, and a refused delete that deleted all the same fail.

const REFUSALS = ['FORBIDDEN', 'NOT_FOUND']
const SENDS = { record: 'the record', account: 'the account' }

export async function assertOthersRefused({
  entry,
  sends = 'record',
  owner,
  other,
  run,
}) {
  const problem = whyUnusable({ entry, sends, owner, other, run })
  if (problem) throw new Error(`assertOthersRefused: ${problem}`)

  const refusal = await outcomeOf(() => run(other))
  if (refusal.kind === 'answer')
    throw new Error(
      `${entry} answered a person who sent ${SENDS[sends]} of another, with ${show(refusal.answer)}. Take the scope from the session, and put it in the query (§8). An answer that is empty in its own way, such as a page without rows, does not count: return the rows from "run".`,
    )
  if (refusal.kind === 'failure')
    throw new Error(
      `${entry} failed for the other person with ${show(refusal.answer)}, which is no refusal. A refusal is FORBIDDEN or NOT_FOUND, status 403 or 404, or nothing found. Sign the other person in, with the same role in an account of their own.`,
      { cause: refusal.answer },
    )

  const { kind, answer } = await outcomeOf(() => run(owner))
  if (kind === 'failure')
    throw new Error(
      `${entry} failed for the owner with ${show(answer)}, so the refusal of the other person proves nothing.`,
      { cause: answer },
    )
  // A write that is allowed may return nothing. A read that finds nothing may not.
  const isDone =
    kind === 'nothing' && answer === undefined && refusal.kind === 'refusal'
  if (kind !== 'answer' && !isDone)
    throw new Error(
      `${entry} gave the owner ${show(answer)}, so the refusal of the other person proves nothing. Make the record as the owner in the test database, and send its id. A write that returns nothing has to refuse with an error.`,
    )
  return answer
}

function whyUnusable({ entry, sends, owner, other, run }) {
  if (!entry || typeof entry !== 'string')
    return '"entry" is the name of the entry, as src/order/order-fns.ts#getOrderFn'
  if (!Object.hasOwn(SENDS, sends))
    return `"sends" is 'record' or 'account': what of the owner the other person asks for`
  if (typeof run !== 'function')
    return '"run" is a function that calls the entry as the person it gets'
  for (const [name, person] of Object.entries({ owner, other }))
    if (person === undefined || person === null)
      return `"${name}" is what "run" needs to call the entry as that person`
  if (owner === other) return '"owner" and "other" are the same person'
}

/** { kind, answer }: 'refusal', 'nothing' for an empty result, 'answer' or 'failure'. */
async function outcomeOf(call) {
  try {
    const answer = await call()
    if (isRefusal(answer)) return { kind: 'refusal', answer }
    if (isFailure(answer)) return { kind: 'failure', answer }
    const isEmpty = Array.isArray(answer) && answer.length === 0
    const isNothing = answer === undefined || answer === null || isEmpty
    return { kind: isNothing ? 'nothing' : 'answer', answer }
  } catch (thrown) {
    return { kind: isRefusal(thrown) ? 'refusal' : 'failure', answer: thrown }
  }
}

/** An error, a response, TanStack's notFound(), or a Result that holds an error. */
function isRefusal(answer) {
  if (answer?.ok === false && answer.error) return isRefusal(answer.error)
  if (answer?.isNotFound === true) return true
  if (REFUSALS.includes(answer?.code)) return true
  // It has the status of a refusal, and asks the same person to sign in again.
  if (answer?.code === 'REAUTH_REQUIRED') return false
  const isError = answer instanceof Error || answer instanceof Response
  return (
    isError &&
    [answer.status, answer.statusCode].some((n) => n === 403 || n === 404)
  )
}

function isFailure(answer) {
  if (answer instanceof Response) return !answer.ok
  return answer?.ok === false && Boolean(answer.error)
}

function show(answer) {
  if (answer instanceof Response) return `a response of status ${answer.status}`
  if (answer instanceof Error)
    return answer.code ? `${answer.code} (${answer.message})` : String(answer)
  const text = JSON.stringify(answer) ?? String(answer)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}
