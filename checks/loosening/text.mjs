// How a line of the list names what it stands for, and shows a value it does not trust.
import { createHash } from 'node:crypto'

/**
 * Names a content in a line that says no more of it. A yes covers a line by its text, so a
 * line has to change whenever what it stands for does.
 */
export const contentOf = (text) =>
  `content ${createHash('sha256').update(text).digest('hex').slice(0, 16)}`

/**
 * A value of the change on one line: nothing in it can start a line, move the cursor, turn
 * the text round, or be read as a command by the host's log (`::`, `##[`).
 */
export const plain = (text) =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => {
      const name = { '\n': 'n', '\r': 'r', '\t': 't' }[char]
      return `\\${name ?? `u{${char.codePointAt(0).toString(16)}}`}`
    })
    .replace(/##\[/g, '## [')
