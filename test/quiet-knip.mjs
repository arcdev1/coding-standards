// Stands in for knip in the apps of the other checks' tests: it finds nothing unused. The
// real one takes a second. It reports the planted exports, so the dead-code check sees that
// it looked. test/dead-code.test.mjs uses the real knip.
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PLANTED = { name: 'plantedByTheDeadCodeCheck', line: 1 }
const NO_SOURCE = /^(\..*|node_modules|standards)$/

const filesIn = (folder) =>
  readdirSync(join('.', folder), { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (NO_SOURCE.test(entry.name)) return []
    return entry.isDirectory() ? filesIn(path) : [path]
  })

const file = process.argv.find((arg) => arg.startsWith('json=')).slice(5)
const issues = filesIn('').map((path) => ({ file: path, exports: [PLANTED] }))
writeFileSync(file, JSON.stringify({ issues }))
