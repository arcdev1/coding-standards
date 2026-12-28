// Keeps a test run to itself: no message leaves the machine, and no query reaches a
// database that is not a test's (§11).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The app's Vitest setup file calls isolateTestRun() after it loads the
// environment, and so does a global setup that opens a database.
//
// Mail, HTTP and database drivers all connect through Node's Socket, so one refusal there
// holds whatever an environment file names. Vitest has no setting for this, and Node's
// permission model allows the whole network or none of it.
//
// What it cannot see:
// - A process that a test starts, and UDP.
// - A proxy on this machine that passes messages on.

import net from 'node:net'

// One for the whole process: Vitest can load this module again for each test file.
const STATE = Symbol.for('standards.test-isolation')

const LOOPBACK =
  /^(localhost|.+\.localhost|127(\.\d+){3}|::1|::ffff:127(\.\d+){3}|0\.0\.0\.0|::)$/i

const plain = (host) => host.replace(/^\[|\]$/g, '').toLowerCase()

/** Where a call of `socket.connect` goes, as { host, port }. No host is a local socket. */
function target(args) {
  // Node's own callers pass one array with the options in front.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  if (typeof first === 'object' && first !== null)
    return first.path
      ? {}
      : { host: first.host ?? 'localhost', port: first.port }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return {}
  return {
    host: typeof second === 'string' ? second : 'localhost',
    port: first,
  }
}

function refuseOutsideHosts(allowed) {
  if (globalThis[STATE]) {
    for (const host of allowed) globalThis[STATE].add(host)
    return
  }
  const hosts = new Set(allowed)
  globalThis[STATE] = hosts
  const { connect } = net.Socket.prototype
  net.Socket.prototype.connect = function (...args) {
    const { host, port } = target(args)
    if (!host || LOOPBACK.test(plain(host)) || hosts.has(plain(host)))
      return connect.apply(this, args)
    const refusal = new Error(
      `A test tried to reach ${host}:${port}, outside the test run. Replace that transport with one that records, in the test setup (CODING_STANDARDS.md §11).`,
    )
    refusal.code = 'ERR_OUTSIDE_TEST_RUN'
    process.nextTick(() => this.destroy(refusal))
    return this
  }
}

/** Throws unless `url` names a database of the test family. Never quotes the URL. */
function assertTestDatabase({ url, family }) {
  if (!/(^|_)test(_|$)/.test(family ?? ''))
    throw new Error(
      `isolateTestRun: "family" is the name that every test database starts with, and "test" is one of its words, as in "app_test". It is ${JSON.stringify(family)} (§11).`,
    )
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(
      'isolateTestRun: "databaseUrl" is not set, or it is not a URL. Load the environment of the tests first (§11).',
    )
  }
  const name = decodeURIComponent(parsed.pathname.slice(1))
  if (name !== family && !name.startsWith(`${family}_`))
    throw new Error(
      `The tests would run on the database "${name}", which is outside the test family "${family}". Nothing was sent to it (§11).`,
    )
  return plain(parsed.hostname)
}

export function isolateTestRun(options = {}) {
  const { hosts = [] } = options
  for (const { host, reason } of hosts)
    if (!host || !reason?.trim())
      throw new Error(
        'isolateTestRun: each entry of "hosts" needs a `host` and a `reason`.',
      )
  const allowed = hosts.map(({ host }) => plain(host))
  // Named and undefined is a variable that nobody set, so it is refused as well.
  if ('databaseUrl' in options || 'family' in options)
    allowed.push(
      assertTestDatabase({ url: options.databaseUrl, family: options.family }),
    )
  refuseOutsideHosts(allowed.filter(Boolean))
}
