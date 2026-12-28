// Runs zizmor, which looks for the known attacks on a workflow, over each workflow file
// (§12.1). A step that a pull request starts runs it, after the checkout and the packages:
//
//   - run: node standards/ci-workflows/zizmor.mjs
//
// zizmor has no npm package, so this fetches the pinned release and compares its hash. That
// needs the network, so `standards:check` runs only the other half: gates.mjs asks for the step.
// No comment and no zizmor.yml of the app silences a finding: --no-ignores, and our zizmor.yml.
// One that has to stay goes with its reason under "accepted" in .standards.json, where
// `loosening` shows each new entry to the owner. zizmor's own ways hold no reason that a
// program can ask for, and name a line, which moves.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { packageScripts } from './commands.mjs'
import { linesRunBy, stepsWithJob } from './gates.mjs'
import { readSettings, workflowFiles } from './index.mjs'
import { labelOf } from './patterns.mjs'
import { localActions, readWorkflow, valuesOf } from './read.mjs'

const RELEASE =
  'https://github.com/zizmorcore/zizmor/releases/download/v1.33.1/zizmor-'
const BUILDS = {
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    '3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43',
  ],
  'linux-arm64': [
    'aarch64-unknown-linux-gnu',
    'aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    '8b609d38243c6dd6ddd29bf93d02d886eb507383fe4735b1cde73e66e4de4f29',
  ],
  'darwin-arm64': [
    'aarch64-apple-darwin',
    '68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011',
  ],
}

/** The program in `dir`, fetched and compared with its hash. */
async function fetchZizmor(dir) {
  const machine = `${process.platform}-${process.arch}`
  if (!Object.hasOwn(BUILDS, machine))
    throw new Error(`zizmor has no build for ${machine}`)
  const [target, sha256] = BUILDS[machine]
  const response = await fetch(`${RELEASE}${target}.tar.gz`)
  if (!response.ok)
    throw new Error(`the download of zizmor answered ${response.status}`)
  const archive = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(archive).digest('hex') !== sha256)
    throw new Error('the download of zizmor does not have the pinned hash')
  const file = join(dir, 'zizmor.tar.gz')
  writeFileSync(file, archive)
  execFileSync('tar', ['-xzf', file, '-C', dir, 'zizmor'])
  return join(dir, 'zizmor')
}

/** A git command that needs the login which the checkout left behind. */
const USES_LOGIN = /\bgit\s+(-\S+\s+\S+\s+)*(push|fetch|pull|ls-remote)\b/

/**
 * The place of a finding, without a line number: the file, the audit, the job, the step and
 * the expression. A step without a name goes by its action, without the version, so that
 * an update of the action leaves the entry valid.
 */
function placeOf({ workflow, ident, symbolic }) {
  const keys = symbolic.route.route.map((part) => Object.values(part)[0])
  const step = workflow.steps.find(
    ({ path }) =>
      keys[0] === 'jobs' && path[1] === keys[1] && path[3] === keys[3],
  )?.step
  const where = step
    ? [keys[1], labelOf({ ...step, uses: step.uses?.split('@')[0] })]
    : keys.slice(keys[0] === 'jobs' ? 1 : 0)
  const expression = symbolic.feature_kind?.Subfeature?.fragment?.Raw ?? ''
  return [`${workflow.file}#${ident}`, ...where, expression]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * What zizmor found, without what the workflow shows to be right and what the owner
 * accepted. Returns { found: [{ file, line, audit, at, say }], stale }, where `stale` holds
 * the accepted entries that cover nothing.
 */
export function judge({ report, workflows, root, app, isGitea, accepted }) {
  const actions = localActions({ root, workflows })
  const scripts = packageScripts(app)
  const isRight = ({ ident, locations }) => {
    const primary = locations.find(
      ({ symbolic }) => symbolic.kind === 'Primary',
    )
    const { key, route, feature_kind: feature } = primary.symbolic
    const [, id, , index] = route.route.map((part) => Object.values(part)[0])
    const workflow = workflows.find(({ file }) =>
      key.Local.verbatim_path.endsWith(file),
    )
    // Gitea has no environments.
    if (ident === 'secrets-outside-env')
      return isGitea || workflow.file.startsWith('.gitea/')
    if (ident === 'artipacked')
      return stepsWithJob({ workflow, actions })
        .filter((item) => item.id === id)
        .some((item) =>
          linesRunBy({ item, root, appFolder: '.', scripts }).some(({ line }) =>
            USES_LOGIN.test(line),
          ),
        )
    if (ident === 'template-injection') {
      const expression = String(feature?.Subfeature?.fragment?.Raw ?? '')
      if (/^strategy\.job-(total|index)$/.test(expression)) return true
      const [, path] = expression.match(/^matrix\.([\w.-]+)$/) ?? []
      const step = workflow.steps.find(
        ({ path: at }) => at[1] === id && at[3] === index,
      )
      if (!path || !step) return false
      const values = valuesOf({
        context: 'matrix',
        keys: path.split('.'),
        scope: step.scope,
      }).filter((value) => value !== undefined)
      return (
        values.length > 0 &&
        values.every(
          (value) =>
            ['string', 'number', 'boolean'].includes(typeof value) &&
            !/\$\{\{/.test(String(value)),
        )
      )
    }
    return false
  }
  const stale = [...accepted]
  const times = new Map()
  // `loosening` tells the owner of an entry by its text, so a second finding at the same
  // place gets a number: the entry of the first, written twice, does not cover it.
  const numbered = (place) => {
    times.set(place, (times.get(place) ?? 0) + 1)
    return times.get(place) === 1 ? place : `${place} (${times.get(place)})`
  }
  const found = report
    .filter((one) => !isRight(one))
    .map(({ ident, desc, locations }) => {
      const { symbolic, concrete } = locations.find(
        (at) => at.symbolic.kind === 'Primary',
      )
      const workflow = workflows.find(({ file }) =>
        symbolic.key.Local.verbatim_path.endsWith(file),
      )
      return {
        file: workflow.file,
        line: concrete.location.start_point.row + 1,
        audit: ident,
        at: numbered(placeOf({ workflow, ident, symbolic })),
        say: `${desc}: ${symbolic.annotation}. See https://docs.zizmor.sh/audits/#${ident}`,
      }
    })
    .filter(({ at }) => {
      const index = stale.findIndex((entry) => entry.at === at)
      if (index !== -1) stale.splice(index, 1)
      return index === -1
    })
  return { found, stale }
}

async function main() {
  const app = join(fileURLToPath(import.meta.url), '../../..')
  const { root, files } = workflowFiles(app)
  const workflows = files.map((file) => readWorkflow({ root, file }))
  const config = join(app, '.standards.json')
  const { checks } = existsSync(config)
    ? JSON.parse(readFileSync(config, 'utf8'))
    : {}
  const { accepted } = readSettings(checks?.['ci-workflows'] ?? {})
  const dir = mkdtempSync(join(tmpdir(), 'zizmor-'))
  try {
    const program = await fetchZizmor(dir)
    // Each file by its name: given the folder, zizmor passes over .gitea/workflows.
    const out = execFileSync(
      program,
      [
        ...['--offline', '--no-ignores', '--persona=auditor', '--quiet'],
        ...['--strict-collection', '--no-exit-codes', '--format=json'],
        `--config=${join(import.meta.dirname, 'zizmor.yml')}`,
        ...files.map((file) => join(root, file)),
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    const { found, stale } = judge({
      report: JSON.parse(out),
      workflows,
      root,
      app,
      isGitea: process.env.GITEA_ACTIONS === 'true',
      accepted,
    })
    for (const { file, line, audit, at, say } of found)
      console.log(
        `::error file=${file},line=${line}::${audit}: ${say} (at: ${JSON.stringify(at)})`,
      )
    for (const { at } of stale)
      console.log(
        `::error::"accepted" in .standards.json lists ${at}, and zizmor has no such finding. Delete the entry.`,
      )
    if (found.length + stale.length > 0) process.exitCode = 1
    else
      console.log(
        `zizmor found nothing${accepted.length > 0 ? ` but the ${accepted.length} accepted` : ''} in ${files.join(', ')}.`,
      )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  try {
    await main()
  } catch (err) {
    console.log(`::error::Cannot judge the workflows: ${err.message}.`)
    process.exitCode = 1
  }
