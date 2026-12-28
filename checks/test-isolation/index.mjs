// A test run stays by itself: it sends nothing outside, runs on a test's database, and
// drops no database that somebody uses (§11, §11.1).
//
// The app calls isolateTestRun() from setup.mjs in its Vitest setup. This reads that it
// does, as text, and runs no test.
//
// What it cannot see:
// - Whether the call comes after the environment is loaded. The refusal of outside hosts
//   holds in either order.
// - Whether a function that holds the call is itself called.

import { databaseGuard } from './database-guard.mjs'
import { dropLive } from './drop-live.mjs'
import { outsideHosts } from './outside-hosts.mjs'
import { sourceReader } from './source-files.mjs'
import { suites as readSuites } from './vitest-setup.mjs'

export function run({ app }) {
  const reader = sourceReader(app)
  const suites = readSuites(reader)
  const findings = [
    ...outsideHosts({ reader, suites }),
    ...databaseGuard({ app, reader, suites }),
    ...dropLive({ reader }),
  ]
  return {
    findings,
    explain: (fresh) =>
      fresh.map(
        ({ rule, file, line, message }) =>
          `${file}:${line}: ${message} (${rule})`,
      ),
  }
}
