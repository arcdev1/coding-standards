// Which variables get a marker, and what it looks like. The wrapper (build.mjs) and the
// watch inside the build (watch.mjs) share this.
import { createHash } from 'node:crypto'

// What the machine and the tools need, and no secret. Vite puts each VITE_ variable in the
// client on purpose. Every other variable is taken for a server value.
const PUBLIC =
  /^(NODE|LC|XDG|COREPACK|PNPM)_|^(npm|pnpm)_|^(CI|TF_BUILD|VITEST|NITRO_PRESET|NODE|PATH|HOME|PWD|OLDPWD|INIT_CWD|SHELL|SHLVL|USER|LOGNAME|TMPDIR|TMP|TEMP|LANG|LANGUAGE|TZ|TERM|COLORTERM|COLUMNS|LINES|NO_COLOR|FORCE_COLOR|CLICOLOR|DEBUG|LD_LIBRARY_PATH|_)$/
const SECRET =
  /TOKEN|SECRET|PASS|KEY|CREDENTIAL|AUTH|PRIVATE|DSN|_UR[IL]$/i

export const isPublic = (name) =>
  name.startsWith('VITE_') || (PUBLIC.test(name) && !SECRET.test(name))

/** Whether a name of "keep" covers `name`. A `*` stands for any part of a name, as in APP_*_PARAM. */
export const covers = (pattern, name) =>
  new RegExp(
    `^${pattern
      .split('*')
      .map((part) => part.replace(/[^\w]/g, '\\$&'))
      .join('.+')}$`,
  ).test(name)

export const markerOf = (run, name) =>
  `canary${run}n${createHash('sha256').update(name).digest('hex').slice(0, 12)}z`

/** The marker as a value. A build that renders pages may refuse an address that is none. */
export function markedValue(run, name) {
  const marker = markerOf(run, name)
  if (/(DATABASE|POSTGRES|PG)\w*_UR[IL]/i.test(name))
    return `postgresql://${marker}:${marker}@127.0.0.1:1/${marker}`
  if (!/_(UR[IL]|ORIGIN|ENDPOINT)$/i.test(name)) return marker
  return `${/SMTP/i.test(name) ? 'smtp' : 'https'}://${marker}.invalid`
}
