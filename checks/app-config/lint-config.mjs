// Compares the app's final ESLint config with the framework's own. This is the one place
// the check loads a config: ESLint works out which blocks reach which file.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, matchesGlob } from 'node:path'
import { pathToFileURL } from 'node:url'

import { commands } from './scripts.mjs'

const FRAMEWORK = '@tanstack/eslint-config'
// Style only, no fault found by them: off in the profile for every app.
const STYLE = new Set([
  'import/order',
  'sort-imports',
  '@typescript-eslint/array-type',
  '@typescript-eslint/require-await',
])
// Stands for every rule, in a file that ESLint does not read.
const NOT_LINTED = 'ignores'
const LEVELS = ['off', 'warn', 'error']

/** 0, 1 or 2 for any way to write a severity. */
function level(setting) {
  const value = Array.isArray(setting) ? setting[0] : setting
  if (value === true) return 1
  return typeof value === 'number' ? value : Math.max(0, LEVELS.indexOf(value))
}

export async function lintConfig({
  app,
  pkg,
  files,
  settings,
  off,
  tell,
  configFile,
}) {
  const allowed = readAllowed(settings)
  if (!off.has('lint-warnings')) lintScript({ pkg, tell })
  if (off.has('framework-rule') && off.has('lint-warnings')) return
  const file = configFile(app, 'eslint')
  if (!file) {
    tell(
      'framework-rule',
      'eslint.config.js',
      `eslint.config.js is missing. Add it, starting from ${FRAMEWORK} (§2)`,
    )
    return
  }
  const eslint = await load(app)
  if (!eslint) {
    tell(
      'framework-rule',
      `${file}#${FRAMEWORK}`,
      `${file}: package.json does not name ${FRAMEWORK}. Add it, and start the config from it (§2)`,
    )
    return
  }
  const { own, framework } = eslint
  const lowered = new Map()
  const compared = new Map()
  let reportsUnused = true
  const report = (found, path) => {
    const entry = allowed.find(
      ({ rule, files: globs }) =>
        rule === found.rule &&
        (!globs || globs.some((glob) => matchesGlob(path, glob))),
    )
    if (entry) {
      entry.used = true
      return
    }
    const all = lowered.get(found.rule) ?? { ...found, paths: [] }
    all.paths.push(path)
    lowered.set(found.rule, all)
  }
  try {
    for (const path of files) {
      if (!/\.[cm]?[jt]sx?$/.test(path)) continue
      const mine = await own.calculateConfigForFile(join(app, path))
      // Undefined for a file the config leaves out. A generated file may be.
      if (!mine) {
        if (/^src\/(?!.*\.(gen|d)\.[cm]?tsx?$)/.test(path))
          report({ rule: NOT_LINTED, is: 0, was: 2 }, path)
        continue
      }
      if (level(mine.linterOptions?.reportUnusedDisableDirectives) < 2)
        reportsUnused = false
      const theirs = await framework.calculateConfigForFile(join(app, path))
      if (!compared.has(mine)) compared.set(mine, new Map())
      const known = compared.get(mine)
      if (!known.has(theirs)) known.set(theirs, lower(mine, theirs))
      for (const found of known.get(theirs)) report(found, path)
    }
  } catch (err) {
    throw new Error(`${file} does not load: ${err.message}`)
  }
  for (const [rule, { is, was, paths }] of [...lowered].sort()) {
    const where =
      paths.length === 1
        ? `for ${paths[0]}`
        : `for ${paths.length} files, such as ${paths[0]}`
    const fault =
      rule === NOT_LINTED
        ? `ESLint is off ${where}. Take it out of "ignores"`
        : `${rule} is ${LEVELS[is]} ${where}, and ${FRAMEWORK} sets it to ${LEVELS[was]}. Delete the line that lowers it`
    tell(
      'framework-rule',
      `${file}#${rule}`,
      `${file}: ${fault}, or give the reason in .standards.json, under app-config: "frameworkRules": [{ "rule": "${rule}", "files": ["…"], "reason": "…" }] (§2)`,
    )
  }
  if (!reportsUnused && !flagged(pkg))
    tell(
      'lint-warnings',
      `${file}#linterOptions.reportUnusedDisableDirectives`,
      `${file}: a disable comment that disables nothing is not an error. Set linterOptions: { reportUnusedDisableDirectives: 'error' } (§2)`,
    )
  const idle = allowed.find((entry) => !entry.used)
  if (idle && !off.has('framework-rule'))
    throw new Error(
      `.standards.json: app-config "frameworkRules" lists ${idle.rule}${idle.files ? ` for ${idle.files.join(', ')}` : ''}, and nothing lowers it there. Delete the entry.`,
    )
}

function readAllowed({ frameworkRules = [] }) {
  for (const { rule, files, reason } of frameworkRules) {
    if (typeof rule !== 'string' || !String(reason ?? '').trim())
      throw new Error(
        `.standards.json: an entry of app-config "frameworkRules"${rule ? ` (${rule})` : ''} needs a "rule" and a "reason"`,
      )
    if (files !== undefined && (!Array.isArray(files) || files.length === 0))
      throw new Error(
        `.standards.json: "files" of app-config "frameworkRules" (${rule}) is a list of patterns`,
      )
  }
  return frameworkRules.map((entry) => ({ ...entry }))
}

/** The rules `theirs` turns on that `mine` has lower. */
function lower(mine, theirs) {
  return Object.entries(theirs?.rules ?? {}).flatMap(([rule, setting]) => {
    const was = level(setting)
    const is = level(mine.rules?.[rule])
    return is < was && !STYLE.has(rule) ? [{ rule, is, was }] : []
  })
}

/** ESLint with the app's config, and with the framework's alone; null without the latter. */
async function load(app) {
  const require = createRequire(join(app, 'package.json'))
  const { dependencies, devDependencies } = require(join(app, 'package.json'))
  if (!{ ...dependencies, ...devDependencies }[FRAMEWORK]) return null
  const path = (name) => {
    try {
      return require.resolve(name)
    } catch (err) {
      if (!existsSync(join(app, 'node_modules', name)))
        throw new Error(
          `the package ${name} is not installed here: run \`pnpm install\``,
        )
      throw err
    }
  }
  const eslintModule = await import(pathToFileURL(path('eslint')).href)
  const ESLint = eslintModule.ESLint ?? eslintModule.default.ESLint
  const shared = await import(pathToFileURL(path(FRAMEWORK)).href)
  const config = shared.tanstackConfig ?? shared.default
  if (!Array.isArray(config))
    throw new Error(`${FRAMEWORK} exports no config this check can read`)
  return {
    own: new ESLint({ cwd: app }),
    framework: new ESLint({
      cwd: app,
      overrideConfigFile: true,
      overrideConfig: config,
    }),
  }
}

const eslintRuns = (pkg) =>
  commands(pkg.scripts ?? {}, 'lint').filter((c) => c.program === 'eslint')

/** True when the lint script itself makes an unused disable comment an error. */
const flagged = (pkg) =>
  eslintRuns(pkg).some(({ args }) =>
    /(^| )--report-unused-disable-directives(-severity[ =](error|2))?( |$)/.test(
      args.join(' '),
    ),
  )

function lintScript({ pkg, tell }) {
  const runs = eslintRuns(pkg)
  // gate-script reports a script that runs no ESLint.
  if (runs.length === 0) return
  if (!runs.some(({ args }) => /--max-warnings[ =]0( |$)/.test(args.join(' '))))
    tell(
      'lint-warnings',
      'package.json#scripts.lint',
      'package.json: the script "lint" passes when a rule warns. Add --max-warnings 0 to eslint (§2)',
    )
}
