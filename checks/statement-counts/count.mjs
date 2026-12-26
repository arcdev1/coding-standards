// Counts the SQL statements that one request sends, for a test of its budget (§7.5 of
// the Arcnovus coding standard).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. For tests only: it replaces two methods of the `pg` package in this process.
//
// It counts at the `pg` client, where every statement passes, so it does not matter how
// the app builds its connection, or whether Drizzle sends the statement. It counts what
// the request itself starts, until the request has answered.

import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'

import pg from 'pg'

const current = new AsyncLocalStorage()
let watching = false

function watch() {
  if (watching) return
  watching = true
  const { query } = pg.Client.prototype
  pg.Client.prototype.query = function (...args) {
    const count = current.getStore()
    if (count?.open) count.sent.push(args[0]?.text ?? String(args[0]))
    return query.apply(this, args)
  }
  // A full pool calls back when another request returns its connection, and the
  // statement would count for that one.
  const { connect } = pg.Pool.prototype
  pg.Pool.prototype.connect = function (callback) {
    return connect.call(this, callback && AsyncResource.bind(callback))
  }
}

export async function assertStatementCount({ request, statements, run }) {
  if (!request || typeof request !== 'string')
    throw new Error(
      'assertStatementCount: "request" is the request\'s name, as .standards.json lists it',
    )
  if (!Number.isInteger(statements) || statements < 1)
    throw new Error(
      `assertStatementCount: "statements" is a whole number from 1, the budget of ${request}`,
    )
  watch()
  const count = { open: true, sent: [] }
  let answer
  try {
    // A Drizzle query starts when it is awaited, so that has to happen in here too.
    answer = await current.run(count, async () => await run())
  } finally {
    count.open = false
  }
  const { length } = count.sent
  if (length === statements) return answer
  if (length === 0)
    throw new Error(
      `${request} sent no statement that this test can see. Either it answered from a cache, or the app has a second copy of \`pg\` (\`pnpm why pg\`), or it uses another driver, which this counter does not read.`,
    )
  throw new Error(
    `${request} sent ${length} statement${length === 1 ? '' : 's'}, and its budget is ${statements}:\n${summary(count.sent)}\n${
      length < statements
        ? `Lower the budget to ${length}, so that it cannot grow back.`
        : 'A statement with a higher count than 1 may run in a loop: load the rows in one statement (§7.5). Raise the budget only when the request does more than before.'
    }`,
  )
}

/** Each statement once, in the order they were first sent, with how often it was sent. */
function summary(sent) {
  const times = new Map()
  for (const text of sent) {
    const line = text.replace(/\s+/g, ' ').trim()
    times.set(line, (times.get(line) ?? 0) + 1)
  }
  return [...times]
    .map(
      ([line, n]) =>
        `  ${n} × ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`,
    )
    .join('\n')
}
