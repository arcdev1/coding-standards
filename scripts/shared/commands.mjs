// What a step runs: its own lines, and those of each package script and shell script of
// the repository that they name.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. The original is scripts/shared/commands.mjs there, and `pnpm build` copies it
// into the folder of each check that lists it in its check.json.
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const PACKAGE_SCRIPT =
  /\b(?:pnpm|npm|yarn|bun)\s+(?:(?:-C|--dir|--filter|-F|--prefix)[ =]\S+\s+|--?[\w-]+(?:=\S+)?\s+)*(?:run\s+)?([\w:.-]+)|\bnode\s+--run\s+([\w:.-]+)/g
const SHELL_SCRIPT = /(?<![\w$}/.-])(?:\.{1,2}\/)*[\w-][\w./-]*\.(?:ba)?sh\b/g

/** The scripts of the app's package.json, or none when it has no such file. */
export function packageScripts(app) {
  const file = join(app, 'package.json')
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8')).scripts ?? {}
  } catch {
    throw new Error('package.json is not valid JSON')
  }
}

/** One entry for each command line, without its comments and what it only prints. */
const linesOf = (script) =>
  script
    .replace(/^\s*#.*$/gm, '')
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((line) =>
      line.replace(/\becho\s+("(?:[^"\\]|\\.)*"|'[^']*'|[^;&|"'])*/g, 'echo '),
    )
    .filter((line) => line.trim() !== '')

/** The shell scripts of the repository that `line` names, as their text. */
function shellScripts({ line, root, folders }) {
  return [...line.matchAll(SHELL_SCRIPT)].flatMap(([name]) => {
    const file = folders
      .map((folder) => posix.normalize(posix.join(folder, name)))
      .find((path) => !path.startsWith('..') && existsSync(join(root, path)))
    return file
      ? [{ name: file, text: readFileSync(join(root, file), 'utf8') }]
      : []
  })
}

/** Why the shell goes on when the command in `line` fails, or null. */
function forgiven({ line, pipefail }) {
  const or = line.match(/\|\|\s*(true|:|exit 0|echo)(?![\w-])/)
  if (or) return `|| ${or[1]}`
  if (/;\s*(true|:|exit 0)\s*$/.test(line)) return 'its line ends in a success'
  if (!pipefail && /[^|]\|(?![|&])/.test(line)) return 'a pipe without pipefail'
  return null
}

/**
 * Every command line `text` leads to, as { line, names, via, from, forgiven }. `names` are
 * the package scripts it runs, and `via` those that led to it, each as { name, line } with
 * the line that calls it. `from` are the lines that led to it, also through a shell script. `forgiven` says why a failure of the line does not fail the step, or is
 * null.
 */
export function commandLines({ text, root, folders, scripts, pipefail }) {
  const seen = new Set()
  const visit = ({ body, excuse, piped, via, from }) => {
    const safe = piped || /\bpipefail\b/.test(body)
    return linesOf(body).flatMap((line) => {
      const why = excuse ?? forgiven({ line, pipefail: safe })
      const names = [...line.matchAll(PACKAGE_SCRIPT)]
        .map(([, a, b]) => a ?? b)
        .filter((name) => Object.hasOwn(scripts, name))
      const inside = [
        ...names.map((name) => ({
          name: `script ${name}`,
          text: scripts[name],
          via: [...via, { name, line }],
        })),
        ...shellScripts({ line, root, folders }).map((s) => ({ ...s, via })),
      ]
        // A script that calls itself ends here. The excuse is part of the key, so a
        // plain run of a script counts beside an excused one.
        .filter(({ name }) => !seen.has(`${name} ${why}`))
        .flatMap(({ name, text: script, via: by }) => {
          seen.add(`${name} ${why}`)
          return visit({
            ...{ body: script, excuse: why, piped: false, via: by },
            from: [...from, line],
          })
        })
      return [{ line, names, via, from, forgiven: why }, ...inside]
    })
  }
  return visit({
    ...{ body: text, excuse: null, piped: pipefail, via: [], from: [] },
  })
}
