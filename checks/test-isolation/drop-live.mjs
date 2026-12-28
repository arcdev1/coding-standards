// §11.1 and the test-harness reference: never drop a database with live connections.
//
// PostgreSQL refuses that by itself, so this looks for the three ways around the refusal.

import ts from 'typescript'

import { nodesIn } from './source-files.mjs'

export const RULE = 'standards/drop-live-database'

const FORCED = /\bDROP\s+DATABASE\b[^;]*\bWITH\s*\(\s*FORCE\s*\)/i
const DROPDB = /\bdropdb\b[^\n;&|]*\s(--force\b|-[a-z]*f[a-z]*\b)/
const FLAG = /^(--force|-[a-z]*f[a-z]*)$/
const DROPS = /\bDROP\s+DATABASE\b|\bdropdb\b/i
const TERMINATES = /\bpg_terminate_backend\s*\(/i

const lineOf = (text, index) => text.slice(0, index).split('\n').length

/** The texts of a script, as [{ text, line }]. A comment is none. */
function textsOf(source) {
  return nodesIn(
    source,
    (node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node),
  ).map((node) => ({
    text: ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(
          '…',
        )
      : node.text,
    line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
  }))
}

/** `execFile('dropdb', ['--force', name])`. */
const forcedCalls = (source) =>
  nodesIn(source, (node) => {
    if (!ts.isCallExpression(node)) return false
    const [program, args] = node.arguments
    return (
      program &&
      ts.isStringLiteralLike(program) &&
      /(^|\/)dropdb$/.test(program.text) &&
      args &&
      nodesIn(args, ts.isStringLiteralLike).some(({ text }) => FLAG.test(text))
    )
  }).map((node) => ({
    line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
  }))

export function dropLive({ reader }) {
  const found = ({ path, line, how }) => ({
    rule: RULE,
    at: path,
    file: path,
    line,
    message: `${how}, which ends the work of whoever uses the database. Drop it without that: PostgreSQL then refuses a database in use, and the prune passes it over (§11.1)`,
  })
  const judge = (path, texts) => {
    const drops = texts.some(({ text }) => DROPS.test(text))
    return texts.flatMap(({ text, line }) => {
      if (FORCED.test(text))
        return [found({ path, line, how: 'DROP DATABASE … WITH (FORCE)' })]
      if (DROPDB.test(text))
        return [found({ path, line, how: 'dropdb --force' })]
      // On its own it can stand for a lost connection in a test.
      return drops && TERMINATES.test(text)
        ? [found({ path, line, how: 'pg_terminate_backend before a drop' })]
        : []
    })
  }
  const code = reader.files(/(?<!\.d)\.[cm]?[jt]sx?$/).flatMap((path) => {
    if (!/dropdb|DROP\s+DATABASE/i.test(reader.text(path))) return []
    const source = reader.open(path)
    return [
      ...judge(path, textsOf(source)),
      ...forcedCalls(source).map(({ line }) =>
        found({ path, line, how: 'dropdb --force' }),
      ),
    ]
  })
  const scripts = reader.files(/\.(sh|bash|zsh|sql)$/).flatMap((path) => {
    // The comments go and their lines stay.
    const text = reader
      .text(path)
      .replace(path.endsWith('.sql') ? /--.*$/gm : /(^|[^\S\n])#.*$/gm, '')
    if (!DROPS.test(text)) return []
    return [FORCED, DROPDB, TERMINATES].flatMap((pattern) => {
      const match = text.match(pattern)
      return match
        ? [
            found({
              path,
              line: lineOf(text, match.index),
              how: match[0].split(/\s+/).join(' '),
            }),
          ]
        : []
    })
  })
  const { scripts: named = {} } = JSON.parse(reader.text('package.json'))
  const inPackage = Object.entries(named)
    .filter(([, text]) => FORCED.test(text) || DROPDB.test(text))
    .map(([name]) => ({
      ...found({ path: 'package.json', line: 1, how: `the script "${name}"` }),
      at: `package.json#scripts.${name}`,
    }))
  return [...code, ...scripts, ...inPackage]
}
