// What a caller may reach and what it may send: each query of an owned table has the
// owner's scope (§7.2), and somebody checks the input of each entry (§8).
//
// The source is read as text by the app's own TypeScript, with no types resolved. What
// cannot be followed is left alone here, and the reviewer reads it.

import { findEdges, readApp } from './edges.mjs'
import { missingScopes } from './missing-scope.mjs'
import { unvalidatedInputs } from './unvalidated-input.mjs'

export function run({ app, settings }) {
  const { owned, dirs } = readSettings(settings)
  const { ts, files, fileOf, parse } = readApp({ app, dirs })
  const { edges, reader } = findEdges({
    ts,
    files,
    names: { guards: [], signedIn: [], testGuards: [] },
    parse,
    fileOf,
  })
  const findings = [
    ...missingScopes({ ts, files, parse, reader, owned }),
    ...unvalidatedInputs({ ts, edges, reader }),
  ]
  return { findings, explain: (fresh) => fresh.map(explain) }
}

const explain = ({ rule, at, path, line, problem, fix }) =>
  `${path}:${line} ${problem} (${rule}). ${fix}, add { "rule": "${rule}", "at": "${at}", "reason": "accepted: …" } to "exempt" in standards-baseline.json, which the owner approves.`

function readSettings(settings) {
  const known = ['owned', 'dirs']
  const unknown = Object.keys(settings).find((key) => !known.includes(key))
  if (unknown)
    throw new Error(
      `it has no setting "${unknown}". Its settings are ${known.join(' and ')}`,
    )
  const { owned = [], dirs = ['src'] } = settings
  for (const [key, list] of Object.entries({ owned, dirs }))
    if (!Array.isArray(list) || !list.every((n) => n && typeof n === 'string'))
      throw new Error(`its setting "${key}" is a list of names`)
  if (dirs.length === 0) throw new Error('its setting "dirs" is empty')
  return { owned, dirs }
}
