// Asks for a reason above each finding that the secret scan is told to ignore (§12.1).
// It reads `.gitleaksignore` at the root of the repository and in the app's folder, and
// prints the entry, which names a file, a rule and a line, and never the secret.
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

// gitleaks has no comment at the end of a line, so a reason stands above the entry.
const COMMENT = /^#+\s*(.*)$/
// An entry that is commented out gives no reason: [commit:]file:rule:line.
const ENTRY = /^\S+:[\w-]+:\d+$/
const REASON = /\p{L}{2}/u

export function ignoreReasons({ root, appFolder = '.' }) {
  const files = [
    ...new Set(
      ['.', appFolder].map((folder) => posix.join(folder, '.gitleaksignore')),
    ),
  ].filter((file) => existsSync(join(root, file)))
  return files.flatMap((file) =>
    entriesWithoutReason(readFileSync(join(root, file), 'utf8')).map(
      ({ entry, line }) => ({
        rule: 'standards/ci-ignore-reason',
        at: `${file}#${entry}`,
        file,
        line,
        message: `${entry} is ignored and nothing says why. Put a comment above it that says why it is no secret. A comment holds for the entries below it, up to the next empty line (§12.1)`,
      }),
    ),
  )
}

function entriesWithoutReason(text) {
  const found = []
  let reason = false
  let afterEntry = false
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    const comment = line.match(COMMENT)?.[1]
    if (line === '') {
      // An empty line between a comment and its first entry ends nothing.
      if (afterEntry) reason = false
      afterEntry = false
    } else if (comment !== undefined) {
      if (REASON.test(comment) && !ENTRY.test(comment)) reason = true
    } else {
      afterEntry = true
      if (!reason) found.push({ entry: line, line: i + 1 })
    }
  })
  return found
}
