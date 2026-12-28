// The committed route tree is what the router's generator writes (§0): nobody edited it, and
// no route came or went without it.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// The app's own @tanstack/router-generator writes the tree again, into memory: no file of
// the app changes. Start's plugin adds a block with types behind the tree, which only a
// build can write, so the two are compared up to there. Quotes, semicolons and white space
// do not count, because a formatter may have changed them.
//
// It does not see other generated code, such as components of shadcn/ui or an API client:
// their generators need the network, or an app may change what they wrote.

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { gitIgnored } from './git-ignored.mjs'
import { routerOptions } from './router-options.mjs'

const RULE = 'standards/route-tree-current'
// More than any app has routes.
const MOST_WRITES = 10_000
// The first line of the block that Start's plugin writes.
const START_BLOCK =
  /^import type \{ (getRouter|createRouter|startInstance|createStart) \}/m
/** What depends on the generator, from the package that has it to those that lead there. */
const LEADS = [
  [],
  ['@tanstack/router-plugin'],
  ['@tanstack/react-start', '@tanstack/start-plugin-core'],
  ['@tanstack/solid-start', '@tanstack/start-plugin-core'],
  ['@tanstack/router-cli'],
]

export async function run({ app }) {
  const nothing = { findings: [] }
  const ts = createRequire(join(app, 'package.json'))('typescript')
  const { options, isStart, unread } = routerOptions({ ts, app })
  const folder = LEADS.map((lead) =>
    [...lead, '@tanstack/router-generator'].reduce(packageFolder, app),
  ).find(Boolean)
  if (!folder) return nothing
  const { Generator, getConfig } = await import(
    pathToFileURL(join(folder, 'dist/esm/index.js')).href
  )

  const config = getConfig(
    {
      ...options,
      disableLogging: true,
      ...(isStart
        ? { target: isSolid(app) ? 'solid' : 'react', routeTreeFileFooter: [] }
        : {}),
    },
    app,
  )
  const file = config.generatedRouteTree
  const at = relative(app, file).split(sep).join('/')
  if (!existsSync(file) || !existsSync(config.routesDirectory)) return nothing
  // An app that commits no tree has none that can be old.
  if (gitIgnored(app).ignores(at)) return nothing
  if (unread !== undefined) {
    console.log(
      `generated-code: ${at} is not compared, because the Vite config does not write out ${unread || 'the options of the router'}.`,
    )
    return nothing
  }

  const committed = upToStart(readFileSync(file, 'utf8'))
  const written = upToStart(
    await generate({ Generator, config, root: app, file }),
  )
  if (plain(committed) === plain(written)) return nothing
  const { line, wanted } = firstDifference(committed, written)
  return {
    findings: [{ rule: RULE, at }],
    explain: (fresh) =>
      fresh.map(
        () =>
          `${at}:${line} is not what the router's generator writes for the routes of now (${RULE}, §0). It would write \`${wanted}\` there. Never edit this file. Start the dev server or run the build, which writes it again, and commit it.`,
      ),
  }
}

/** The real folder of a package as `from` sees it, or undefined. */
function packageFolder(from, name) {
  if (!from) return undefined
  const found = createRequire(join(from, 'package.json'))
    .resolve.paths(name)
    .map((folder) => join(folder, name))
    .find((folder) => existsSync(join(folder, 'package.json')))
  return found && realpathSync(found)
}

const isSolid = (app) => packageFolder(app, '@tanstack/solid-start')

const upToStart = (text) => text.replaceAll('\r', '').split(START_BLOCK)[0]
// Prettier puts a bar in front of a union that it breaks over lines.
const plain = (text) =>
  text.replace(/[\s'"`;,()]/g, '').replace(/([:=])\|/g, '$1')

/** What the generator writes for the tree. Every other file it writes is forgotten. */
async function generate({ Generator, config, root, file }) {
  const memory = new Map()
  let writes = 0
  const { stat, readFile } = await import('node:fs/promises')
  const statOf = async (path) => {
    if (memory.has(path)) return { mtimeMs: 1n, mode: 0o644, uid: 0, gid: 0 }
    const { mtimeMs, mode, uid, gid } = await stat(path, { bigint: true })
    return { mtimeMs, mode: Number(mode), uid: Number(uid), gid: Number(gid) }
  }
  const fs = {
    stat: statOf,
    async readFile(path) {
      if (!memory.has(path) && !existsSync(path)) return 'file-not-existing'
      // An empty tree, so that the generator writes one also where nothing changed.
      const fileContent =
        memory.get(path) ?? (path === file ? '' : await readFile(path, 'utf8'))
      return { stat: await statOf(path), fileContent }
    },
    async writeFile(path, content) {
      // It starts again, without end, when a file is not as it left it.
      if (++writes > MOST_WRITES)
        throw new Error("the router's generator does not come to an end")
      memory.set(path, content)
    },
    async rename(from, to) {
      memory.set(to, memory.get(from))
      memory.delete(from)
    },
    async chmod() {},
    async chown() {},
  }
  // The generator makes this folder, and writes in it through `fs`.
  const tmpDir = mkdtempSync(join(tmpdir(), 'generated-code-'))
  try {
    await new Generator({ config: { ...config, tmpDir }, root, fs }).run()
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
  const tree = memory.get(resolve(dirname(file), file))
  if (tree === undefined)
    throw new Error("the router's generator wrote no route tree")
  return tree
}

function firstDifference(committed, written) {
  const lines = (text) => text.split('\n')
  const has = lines(committed)
  const rest = lines(written).filter((line) => plain(line))
  let next = 0
  for (const [i, line] of has.entries()) {
    if (!plain(line)) continue
    if (plain(line) !== plain(rest[next] ?? ''))
      return { line: i + 1, wanted: rest[next]?.trim() ?? 'nothing' }
    next++
  }
  return { line: has.length, wanted: rest[next]?.trim() ?? 'nothing' }
}
