// The signed-in person: a service always knows who is acting, every role has one shell,
// and each entry of its navigation names a permission (§8, §8.1).
//
// What it cannot see:
// - A shell whose guard names no sign-in address, as `/login`, in a text.
// - An entry whose address is not written out, and a route made without createFileRoute().
// - Whether the permission of an entry is the one that its page asks for.

import { navPermission } from './nav-permission.mjs'
import { optionalActor } from './optional-actor.mjs'
import { routeReader } from './routes.mjs'
import { secondShell } from './second-shell.mjs'
import { sourceReader } from './source-files.mjs'

export function run({ app }) {
  const reader = sourceReader(app)
  const { shells, signedInPages } = routeReader(reader)
  const findings = [
    ...optionalActor({ app, reader }),
    ...secondShell({ reader, shells }),
    ...navPermission({ reader, shells, signedInPages }),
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
