// §11: tests never send a message beyond the test run.

import { isolationCalls } from './vitest-setup.mjs'

export const RULE = 'standards/test-outside-host'

export function outsideHosts({ reader, suites }) {
  return suites
    .filter(
      ({ setups }) =>
        !setups.some((path) => isolationCalls({ reader, path }).length > 0),
    )
    .map(({ at, file, line }) => ({
      rule: RULE,
      at,
      file,
      line,
      message:
        'no file in "setupFiles" calls isolateTestRun() from standards/test-isolation/setup.mjs, so a test can send mail or call a service with what an environment file names. Call it after the environment is loaded (§11)',
    }))
}
