// Finds a step or a job of an Azure pipeline that reads a store such as a service
// connection, and that only a runtime `condition` keeps to a branch (§12.1). Azure asks
// the store's branch check before the stage starts, for each reference in the stage, so
// the check then fails every run of another branch.
//
// The condition of a stage is no fault: Azure reads it before it asks the checks.
//
// Not judged: a template that another pipeline calls, as the call can stand in an
// `${{ if … }}`; and a variable group of the whole pipeline, as no file says which step
// reads it.
import { posix } from 'node:path'

import { azurePipelines } from './gates.mjs'
import { asList, asMap, isMap, readYaml, scalars } from './read.mjs'

const BRANCH = /\bBuild\.SourceBranch(Name)?\b/i
// Each part that lets a run through because it is not of a branch.
const OTHER_BRANCHES =
  /\bne\([^()]*\)|\bnot\(\s*(startsWith|eq|in|contains)\([^()]*\)\s*\)/gi
const COMPILE_TIME = /^\$\{\{\s*(if|elseif|else)\b/
const CONNECTION =
  /^(azureSubscription|azureResourceManagerConnection|connectedServiceName\w*|\w*serviceConnection\w*|containerRegistry|dockerRegistryEndpoint|kubernetesServiceEndpoint|sshEndpoint|awsCredentials|backendServiceArm|gitHubConnection)$/i
// `containerRegistry` can also hold the address of a registry.
const ADDRESS = /\.(io|com|net|dev|org)\b/

export function protectedStores({ root }) {
  const sources = azurePipelines(root).map((file) =>
    readYaml({ root, file, uniqueKeys: false }),
  )
  const called = new Set(
    sources.flatMap(({ content }) =>
      scalars(content)
        .filter(({ path }) => path.at(-1) === 'template')
        .map(({ value }) => posix.basename(String(value).split('@')[0])),
    ),
  )
  return sources
    .filter(({ file }) => !called.has(posix.basename(file)))
    .flatMap(judge)
}

function judge({ content, finding }) {
  const uses = storesIn({ node: content, isBranch: branchTest(content) })
  // A store that a run of any branch reads too has no branch check to fail.
  const open = new Set(
    uses.filter(({ kept }) => kept === null).map(({ store }) => store),
  )
  const late = uses.filter(
    ({ kept, store }) => kept === 'late' && !open.has(store),
  )
  return [...new Map(late.map((use) => [use.store, use])).values()].map(
    ({ store, path }) =>
      finding({
        rule: 'ci-protected-store',
        thing: store,
        path,
        message: `only a runtime condition keeps ${store} to a branch. The reference stays in every run, so the branch check of the store fails each run of another branch. Put the step or the job under \`\${{ if eq(variables['Build.SourceBranch'], 'refs/heads/…') }}:\`, and take the branch out of its condition (§12.1).`,
      }),
  )
}

/** Tells whether a condition asks for a branch, itself or through a variable. */
function branchTest(content) {
  const asks = (text) => BRANCH.test(String(text).replace(OTHER_BRANCHES, ''))
  const named = variablesIn(content)
    .filter(({ value }) => /\w\(/.test(String(value)) && asks(value))
    .map(({ name }) => name)
  return (condition) => {
    const text = String(condition ?? '').replace(OTHER_BRANCHES, '')
    return (
      asks(text) ||
      named.some(
        (name) =>
          text.includes(`variables.${name}`) ||
          text.includes(`variables['${name}']`),
      )
    )
  }
}

function variablesIn(node) {
  if (Array.isArray(node)) return node.flatMap(variablesIn)
  if (!isMap(node)) return []
  const { variables } = node
  const own = Array.isArray(variables)
    ? variables.map(asMap).filter(({ name }) => typeof name === 'string')
    : Object.entries(asMap(variables)).map(([name, value]) => ({ name, value }))
  return [...own, ...Object.values(node).flatMap(variablesIn)]
}

/**
 * Each store that a step or a job reads. `kept` says what keeps it to a branch: 'early'
 * for the compiler or the stage's condition, 'late' for a condition of the job or the
 * step, and null for nothing.
 */
function storesIn({ node, isBranch, path = [], kept = null }) {
  if (Array.isArray(node))
    return node.flatMap((item, i) =>
      storesIn({ node: item, isBranch, path: [...path, i], kept }),
    )
  if (!isMap(node)) return []
  let own = kept
  if (kept !== 'early' && isBranch(node.condition))
    own = 'stage' in node ? 'early' : 'late'
  const stores = storesOf(node).map(({ store, at }) => ({
    store,
    path: [...path, ...at],
    kept: own,
  }))
  const below = Object.entries(node).flatMap(([key, value]) =>
    storesIn({
      node: value,
      isBranch,
      path: [...path, key],
      kept: COMPILE_TIME.test(key) ? 'early' : own,
    }),
  )
  return [...stores, ...below]
}

function storesOf(node) {
  const found = []
  if (typeof node.task === 'string') {
    for (const [key, value] of Object.entries(asMap(node.inputs))) {
      if (typeof value !== 'string' || value === '') continue
      const at = ['inputs', key]
      if (/^secureFile$/i.test(key))
        found.push({ store: `secure file ${value}`, at })
      else if (CONNECTION.test(key) && !ADDRESS.test(value))
        found.push({ store: `service connection ${value}`, at })
    }
  }
  if ('deployment' in node) {
    const { environment } = node
    const name = isMap(environment) ? environment.name : environment
    if (typeof name === 'string')
      found.push({
        store: `environment ${name.split('.')[0]}`,
        at: ['environment'],
      })
  }
  if ('job' in node || 'deployment' in node)
    asList(node.variables ?? []).forEach((entry, i) => {
      const { group } = asMap(entry)
      if (typeof group === 'string')
        found.push({ store: `variable group ${group}`, at: ['variables', i] })
    })
  return found
}
