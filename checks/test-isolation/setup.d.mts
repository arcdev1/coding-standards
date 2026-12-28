/**
 * Refuses every connection to another machine from this process, and throws before any
 * query when the database is not a test's. Call it in Vitest's setup file, after the
 * environment is loaded, and in a global setup that opens a database.
 */
export function isolateTestRun(options?: {
  /** The database the tests use. Its own host is allowed. */
  databaseUrl?: string | undefined
  /** What the name of every test database starts with, as `app_test`. */
  family?: string
  /** Another machine that a test has to reach, each with its reason. */
  hosts?: Array<{ host: string; reason: string }>
}): void
