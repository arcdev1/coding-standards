// The client canary: the build wrapper that looks for server values in the client files, and
// the check that CI runs it and deploys nothing it built.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/client-canary/index.mjs'
import { ROOT, tempDir, write } from './support.mjs'

// ---- the wrapper ----

// Stands for the app's build: it writes what `leak` makes of the environment.
const buildScript = (
  body,
) => `import { mkdirSync, writeFileSync } from 'node:fs'
const put = (path, text) => {
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  writeFileSync(path, text)
}
const { env } = process
${body}
`
const CLEAN = `put('.output/public/assets/index.js', 'hello')
put('.output/server/index.mjs', 'process.env.API_SECRET')`

function build({ files = {}, body = CLEAN, settings, env = {}, args } = {}) {
  const app = tempDir('canary')
  cpSync(
    join(ROOT, 'checks/client-canary'),
    join(app, 'standards/client-canary'),
    { recursive: true },
  )
  write(app, {
    '.standards.json': { checks: { 'client-canary': settings } },
    'package.json': { type: 'module', scripts: { build: 'node build.mjs' } },
    'src/config/server-config.ts':
      'export const secret = process.env.API_SECRET\nexport const url = process.env.DATABASE_URL\n',
    'build.mjs': buildScript(body),
    ...files,
  })
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      join(app, 'standards/client-canary/build.mjs'),
      ...(args ?? ['pnpm', 'build']),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, CI: '1', TF_BUILD: '', ...env },
    },
  )
  return { status, output: stdout + stderr }
}
function passes(options) {
  const { status, output } = build(options)
  assert.equal(status, 0, output)
  assert.match(output, /client-canary OK/)
  return output
}
function fails(options, message) {
  const { status, output } = build(options)
  assert.notEqual(status, 0, output)
  assert.match(output, message)
  assert.doesNotMatch(output, /client-canary OK/)
  return output
}
const leak = (text, path = '.output/public/assets/index.js') =>
  `${CLEAN}\nput('${path}', ${text})`

test('a clean build passes, and the real value never reaches it', () => {
  passes()
  passes({
    env: { API_SECRET: 'real-value' },
    body: `if (env.API_SECRET === 'real-value') process.exit(3)\n${CLEAN}`,
  })
})

test('a server value in a file of the client fails, with its name', () => {
  fails({ body: leak('env.API_SECRET') }, /API_SECRET is in \.output\/public/)
  // A page that was rendered at build time, and a source map.
  fails(
    { body: leak('`<p>${env.DATABASE_URL}</p>`', '.output/public/index.html') },
    /DATABASE_URL is in \.output\/public\/index\.html/,
  )
  fails(
    { body: leak('env.API_SECRET', '.output/public/index.js.map') },
    /index\.js\.map/,
  )
  // The marker is random, and the message shows none.
  const output = fails({ body: leak('env.API_SECRET') }, /API_SECRET/)
  assert.doesNotMatch(output, /canary[0-9a-f]{16}/)
})

test('each place that names a variable counts', () => {
  const name = (files) => ({ files, body: leak('env.MAIL_KEY') })
  for (const files of [
    { '.env.example': '# MAIL_KEY=\n' },
    {
      'vite.config.ts': 'define: { key: JSON.stringify(process.env.MAIL_KEY) }',
    },
    {
      'src/mail.ts':
        'const schema = z.object({ MAIL_KEY: z.string() })\nschema.parse(process.env)\n',
    },
    { 'src/mail.ts': 'export type MailEnv = { MAIL_KEY?: string }\n' },
  ])
    fails(name(files), /MAIL_KEY is in/)
  fails(
    { files: { 'src/a.ts': 'process.env.PEPPER\n' }, body: leak('env.PEPPER') },
    /PEPPER is in/,
  )
  // Vite's own prefix is for the browser.
  passes({
    files: { 'src/a.ts': 'import.meta.env.VITE_KEY\n' },
    body: leak('String(env.VITE_KEY)'),
  })
  fails(
    {
      files: { 'src/config/server-config.ts': 'export {}\n' },
      body: "put('.output/public/a.js', 'hello')",
    },
    /no source file or env file names a server variable/,
  )
  fails({ settings: { keep: { '*_*': 'x' } } }, /"keep" covers every variable/)
})

test('a variable that the build needs is kept, with a reason', () => {
  const needs = {
    env: { API_SECRET: 'one' },
    body: `if (env.API_SECRET !== 'one') process.exit(4)\n${CLEAN}`,
    files: { 'vite.config.ts': 'process.env.API_SECRET' },
  }
  fails(needs, /the build failed.*"keep".*The Vite config reads API_SECRET/s)
  passes({ ...needs, settings: { keep: { API_SECRET: 'picks the pages' } } })
  passes({ ...needs, settings: { keep: { 'API_*': 'picks the pages' } } })
  // The pattern covers its own names and no other.
  fails(
    { body: leak('env.DATABASE_URL'), settings: { keep: { 'API_*': 'x' } } },
    /DATABASE_URL is in/,
  )
  fails({ settings: { keep: { GONE_KEY: 'x' } } }, /GONE_KEY, which no source/)
  fails({ settings: { keep: { 'GONE_*': 'x' } } }, /GONE_\*, which no source/)
  fails({ settings: { keep: { API_SECRET: '' } } }, /no reason for API_SECRET/)
})

test('a build that left nothing new to read does not pass', () => {
  fails(
    { body: '' },
    /left no client files in \.output\/public or dist\/client/,
  )
  fails({ body: 'process.exit(7)' }, /the build failed/)
  fails({ files: { '.standards.json': '{' } }, /cannot be read/)
  // The files of an earlier build.
  fails(
    {
      body: `${CLEAN}
import { utimesSync } from 'node:fs'
utimesSync('.output/public/assets/index.js', 1, 1)`,
    },
    /are from an earlier build/,
  )
  // Pages, and no script.
  fails(
    { body: "put('.output/public/index.html', 'hello')" },
    /wrote no script/,
  )
})

test('a name counts wherever the code asks for it', () => {
  const asks = (files, name = 'PAY_KEY') => ({
    files,
    body: `await import('./tools/secret.mjs')\n${leak(`String(env['${name}'])`)}`,
    env: { [name]: 'real-secret-value' },
  })
  const secret = (text) => ({ 'tools/secret.mjs': text })
  // A file outside src/, a name in small letters, and each way to ask.
  for (const [text, name] of [
    ['export const a = process.env.PAY_KEY'],
    ['export const a = process.env.pay_key', 'pay_key'],
    ["export const a = process.env['pay-key']", 'pay-key'],
    ['export const { PAY_KEY } = process.env'],
  ]) {
    const found = fails(asks(secret(text), name), /is in \.output\/public/)
    assert.match(found, new RegExp(`- ${name ?? 'PAY_KEY'} is in`))
    assert.doesNotMatch(found, /real-secret-value/)
    // The same when CI does not set it.
    fails({ ...asks(secret(text), name), env: {} }, /is in \.output\/public/)
  }
  fails(
    { files: { '.env': 'pay_key=1\n' }, body: leak('env.pay_key') },
    /pay_key is in/,
  )
})

test('a name that only the run can tell counts too', () => {
  const computed = "env[['PAY', 'KEY'].join('_')]"
  fails({ body: leak(computed), env: { PAY_KEY: 'real' } }, /PAY_KEY is in/)
  fails({ body: leak(computed) }, /PAY_KEY is in/)
  passes({
    body: leak(`String(${computed})`),
    settings: { keep: { PAY_KEY: 'the browser may have it' } },
  })
  fails(
    { body: leak('JSON.stringify(env)'), env: { PAY_KEY: 'real' } },
    /PAY_KEY is in/,
  )
  fails(
    {
      body: `import { env as own } from 'node:process'\n${leak('own[`PAY_${1 + 1}`]')}`,
    },
    /PAY_2 is in/,
  )
  // In a program that the build starts, and in a worker.
  const put =
    "require('fs').writeFileSync('.output/public/b.js', String(process.env[['PAY', 'KEY'].join('_')]))"
  for (const start of [
    `execFileSync('node', ['-e', ${JSON.stringify(put)}])`,
    `await new Promise((done) => new Worker(${JSON.stringify(put)}, { eval: true }).on('exit', done))`,
  ])
    fails(
      {
        body: `${CLEAN}
import { execFileSync } from 'node:child_process'
import { Worker } from 'node:worker_threads'
${start}`,
        env: { PAY_KEY: 'real' },
      },
      /PAY_KEY is in \.output\/public\/b\.js/,
    )
})

test('the build tools get what they ask for', () => {
  const lib = (text) => ({ 'node_modules/tool/index.js': text })
  // A package asks for a variable that nobody set, and sets one of its own.
  passes({
    files: lib(`export const asked = String(process.env.TOOL_MODE)
process.env.TOOL_DIR = 'made-here'
export const own = process.env.TOOL_DIR
`),
    body: `import { asked, own } from './node_modules/tool/index.js'
if (asked !== 'undefined' || own !== 'made-here') process.exit(5)
import { execFileSync } from 'node:child_process'
const child = execFileSync('node', ['-p', "process.env[['TOOL', 'DIR'].join('_')]"], { encoding: 'utf8' })
if (child.trim() !== 'made-here') process.exit(6)
if (!env.PATH || env.NODE_ENV !== 'production') process.exit(7)
${CLEAN}`,
    env: { NODE_ENV: 'production' },
  })
  // One that the app sets for a tool, and that no list of names has.
  passes({
    files: lib('export const mode = () => process.env.TOOL_MODE\n'),
    body: `import { mode } from './node_modules/tool/index.js'
env[['TOOL', 'MODE'].join('_')] = 'fast'
if (mode() !== 'fast') process.exit(5)
${CLEAN}`,
  })
  // A token is no public variable, whatever its name starts with.
  fails(
    { body: leak('env.GITHUB_TOKEN'), env: { GITHUB_TOKEN: 'real' } },
    /GITHUB_TOKEN is in/,
  )
})

test('nothing gives a marked variable its real value', () => {
  const script = (build) => ({
    'package.json': { type: 'module', scripts: { build } },
  })
  const real = { body: leak('env.DATABASE_URL') }
  fails(
    { ...real, files: script('DATABASE_URL=postgresql://real node build.mjs') },
    /DATABASE_URL is in/,
  )
  fails(
    {
      body: `env.DATABASE_URL = 'postgresql://real'\n${leak('env.DATABASE_URL')}`,
    },
    /DATABASE_URL is in/,
  )
  fails(
    {
      body: `process.env = { ...env, DATABASE_URL: 'real' }\n${leak('process.env.DATABASE_URL')}`,
    },
    /DATABASE_URL is in/,
  )
  // Without the watch on process.env, nothing is known.
  fails(
    { files: script('NODE_OPTIONS=--no-warnings node build.mjs') },
    /sets NODE_OPTIONS/,
  )
  passes({
    files: script('NODE_OPTIONS="$NODE_OPTIONS --no-warnings" node build.mjs'),
  })
  fails(
    { files: script('touch a.js') },
    /ran no Node program that this check could watch/,
  )
})

test('the wrapper runs the build script of the app, and nothing else', () => {
  passes({ args: ['pnpm', 'run', 'build'] })
  for (const args of [
    [],
    ['node', 'build.mjs'],
    ['env', 'DATABASE_URL=postgresql://real', 'pnpm', 'build'],
    ['sh', '-c', 'touch .output/public/assets/index.js'],
    ['pnpm', 'build', '--mode', 'x'],
    ['pnpm', 'build:other'],
    ['pnpm', 'exec', 'build'],
  ])
    fails(
      { args },
      /runs the app's build script, as `pnpm build`, and nothing else/,
    )
})

test('the folder of the client files', () => {
  const body = "put('dist/client/index.js', String(env.API_SECRET))"
  fails({ body }, /API_SECRET is in dist\/client/)
  const web = "put('web/files/index.js', String(env.API_SECRET))"
  fails({ body: web }, /left no client files/)
  fails({ body: web, settings: { dir: 'web/files' } }, /is in web\/files/)
})

test('no marker is left in what could be deployed', () => {
  fails(
    { body: leak('env.API_SECRET', '.output/server/chunks/config.mjs') },
    /into the server's files:\n {2}- API_SECRET is in \.output\/server\/chunks\/config\.mjs/,
  )
  // A machine that is not CI may deploy what lies in its folder.
  const { status, output } = build({ env: { CI: '' }, body: 'process.exit(9)' })
  assert.equal(status, 1)
  assert.match(output, /this build is for CI/)
  passes({ env: { CI: '', TF_BUILD: 'True' } })
})

// ---- the check of CI ----

const BUILD = 'node standards/client-canary/build.mjs pnpm build'
const job = (steps, extra = '') => `
    runs-on: ubuntu-24.04
${extra}    steps:
${steps.map((s) => `      - ${s.replaceAll('\n', '\n        ')}`).join('\n')}`
const workflow = (jobs, on = 'pull_request') =>
  `on: ${on}\njobs:\n${Object.entries(jobs)
    .map(([id, text]) => `  ${id}:${text}`)
    .join('\n')}\n`
const step = (command, more = '') => `run: ${command}${more}`
const CI = '.github/workflows/ci.yml'

function judge(files, app = '', settings = { deploy: [] }) {
  const root = tempDir('canary-ci')
  mkdirSync(join(root, '.git'))
  write(root, {
    [join(app, 'package.json')]: {
      scripts: { build: 'vite build', 'build:ci': BUILD },
    },
    ...files,
  })
  const { log } = console
  const printed = []
  console.log = (line) => printed.push(line)
  try {
    const { findings, explain } = run({ app: join(root, app), settings })
    return {
      at: findings.map((f) => `${f.rule.replace('standards/', '')} ${f.at}`),
      text: explain(findings).join('\n'),
      printed: printed.join('\n'),
    }
  } finally {
    console.log = log
  }
}
const accepts = (files, app) => assert.deepEqual(judge(files, app).at, [])
function refuses(files, message, at = ['client-canary ci']) {
  const result = judge(files)
  assert.deepEqual(result.at, at)
  assert.match(result.text, message)
}

test('CI builds through the wrapper', () => {
  const ci = (...steps) => ({ [CI]: workflow({ gate: job(steps) }) })
  accepts(ci(step(BUILD)))
  accepts(ci(step('pnpm build:ci')))
  accepts({ '.gitea/workflows/ci.yaml': ci(step(BUILD))[CI] })
  accepts({ [CI]: workflow({ gate: job([step(BUILD)]) }, 'push') })
  accepts({ ...ci(step(BUILD)), 'web/src/a.ts': '' }, 'web')
  accepts({
    ...ci(step('bash scripts/ci.sh')),
    'scripts/ci.sh': `set -e\n${BUILD}\n`,
  })
  accepts({
    ...ci('uses: ./.github/actions/build'),
    '.github/actions/build/action.yml': `runs:\n  using: composite\n  steps:\n    - run: ${BUILD}\n      shell: bash\n`,
  })
  accepts({
    'azure-pipelines.yml': `stages:
  - stage: Check
    jobs:
      - job: gate
        steps:
          - bash: ${BUILD}
`,
  })

  refuses(ci(step('pnpm build')), /ci\.yml, job gate, builds the app/)
  refuses(ci(step('pnpm test')), /no CI step outside a deploy builds the app/)
  refuses({}, /no CI step outside a deploy builds the app/)
  accepts(ci(step(`NODE_ENV=production ${BUILD} && pnpm test`)))
  accepts(ci(step(`${BUILD} 2>&1`)))
  // Something stands between the wrapper and the build script, or in its place.
  const wrapper = 'node standards/client-canary/build.mjs'
  for (const command of [
    `${wrapper} env DATABASE_URL=postgresql://x pnpm build`,
    `${wrapper} sh -c 'touch .output/public/a.js'`,
    `${wrapper} pnpm build --mode x`,
    `${wrapper} pnpm build:other`,
    `${wrapper} true`,
  ])
    refuses(
      ci(step(command)),
      /with something else than the app's build script/,
    )
  // The comment and the text name it, and nothing runs it.
  refuses(ci(`run: |\n  # ${BUILD}\n  echo "${BUILD}"`), /no CI step/)
  refuses(ci('run: node standards/client-canary/build.mjs'), /no CI step/)
})

test('a step that cannot fail, or that no push starts, is none', () => {
  const cannot = /in a step that cannot fail the run/
  const ci = (steps, extra) => ({ [CI]: workflow({ gate: job(steps, extra) }) })
  refuses(ci([step(`${BUILD} || true`)]), cannot)
  refuses(ci([step(BUILD, '\ncontinue-on-error: true')]), cannot)
  refuses(ci([step(BUILD, '\nif: false')]), cannot)
  refuses(ci([step(BUILD)], '    continue-on-error: true\n'), cannot)
  refuses(
    { [CI]: workflow({ gate: job([step(BUILD)]) }, 'workflow_dispatch') },
    cannot,
  )
})

test('standards:check says that it judged no build', () => {
  const guarded = judge({ [CI]: workflow({ gate: job([step(BUILD)]) }) })
  assert.match(
    guarded.printed,
    /not run here, because it needs a build\. CI runs it in \.github\/workflows\/ci\.yml/,
  )
  assert.match(judge({}).printed, /not run here.*No CI step runs it either/)
})

test('a deploy job cannot take the build with markers', () => {
  const at = (id, file = CI) => [`client-canary-deploy ${file}#${id}`]
  const upload = (name) =>
    `uses: actions/upload-artifact@v7\nwith:\n  name: ${name}\n  path: .output`
  const download = (name, more = '') =>
    `uses: actions/download-artifact@v7\nwith:\n  name: ${name}${more}`
  const deploy = step('az webapp deploy --src-path .output')

  // In the job itself.
  for (const own of [
    deploy,
    step('docker push registry/app'),
    'uses: azure/webapps-deploy@v3',
    'uses: docker/build-push-action@v7',
  ])
    refuses(
      { [CI]: workflow({ ship: job([step(BUILD), own]) }) },
      /job ship deploys.*in the same job.*markers in place of settings/,
      at('ship'),
    )
  refuses(
    {
      [CI]: workflow({ ship: job([step(BUILD)], '    environment: beta\n') }),
    },
    /job ship deploys/,
    at('ship'),
  )

  // Through an artifact.
  const jobs = (given, taken) => ({
    gate: job([step(BUILD), ...given]),
    ship: job([...taken, deploy], '    needs: gate\n'),
  })
  refuses(
    { [CI]: workflow(jobs([upload('site')], [download('site')])) },
    /job ship deploys, and it can take the build that client-canary made in job gate/,
    at('ship'),
  )
  // A name that only a run can tell can be any name.
  refuses(
    { [CI]: workflow(jobs([upload('site')], [download('${{ env.X }}')])) },
    /job ship/,
    at('ship'),
  )
  // From another workflow, by the run's number.
  const DEPLOY = '.github/workflows/deploy.yml'
  const other = (taken) => ({
    [CI]: workflow({ gate: job([step(BUILD), upload('site')]) }),
    [DEPLOY]: workflow({ ship: job([taken, deploy]) }, 'workflow_dispatch'),
  })
  refuses(
    other(download('site', '\n  run-id: ${{ inputs.run }}')),
    /job ship/,
    at('ship', DEPLOY),
  )
  accepts(other(download('site')))

  // Through a cache.
  const cache = 'uses: actions/cache@v5\nwith:\n  key: site\n  path: .output'
  refuses({ [CI]: workflow(jobs([cache], [cache])) }, /job ship/, at('ship'))

  // In Azure Pipelines.
  refuses(
    {
      'azure-pipelines.yml': `stages:
  - stage: Check
    jobs:
      - job: gate
        steps:
          - bash: ${BUILD}
          - publish: .output
            artifact: site
  - stage: Ship
    jobs:
      - deployment: beta
        environment: beta
        strategy:
          runOnce:
            deploy:
              steps:
                - download: current
                  artifact: site
`,
    },
    /job beta deploys/,
    at('beta', 'azure-pipelines.yml'),
  )
})

test('a deploy that takes nothing from the marked build is fine', () => {
  const upload = (name) =>
    `uses: actions/upload-artifact@v7\nwith:\n  name: ${name}\n  path: .`
  const download = (name) =>
    `uses: actions/download-artifact@v7\nwith:\n  name: ${name}`
  const deploy = step('az webapp deploy --src-path .output')
  // It waits for the gate and builds its own.
  accepts({
    [CI]: workflow({
      gate: job([step(BUILD)]),
      ship: job([step('pnpm build'), deploy], '    needs: gate\n'),
    }),
  })
  // The browser suite takes the marked build. The deploy takes another one.
  accepts({
    [CI]: workflow({
      gate: job([step(BUILD), upload('checked')]),
      e2e: job([download('checked'), step('pnpm test:e2e')]),
      build: job([step('pnpm build'), upload('site')]),
      ship: job([download('site'), deploy]),
    }),
  })
  // A dry run deploys nothing.
  accepts({
    [CI]: workflow({
      gate: job([step(BUILD), step('aws s3 sync --dryrun .output s3://x')]),
    }),
  })
})

test('the app names a deploy step that the check does not know', () => {
  const at = (files, settings) => judge(files, '', settings).at
  const ci = (...steps) => ({ [CI]: workflow({ gate: job(steps) }) })
  const ask = ['client-canary-deploy-step ci']
  assert.deepEqual(at(ci(step(BUILD), step('pnpm ship')), {}), ask)
  assert.deepEqual(at(ci(step(BUILD)), undefined), [])
  // Named, it is a deploy like any other.
  const named = { deploy: ['pnpm ship'] }
  assert.deepEqual(at(ci(step(BUILD), step('pnpm ship')), named), [
    `client-canary-deploy ${CI}#gate`,
  ])
  const apart = {
    [CI]: workflow({
      gate: job([step(BUILD)]),
      ship: job([step('pnpm ship')]),
    }),
  }
  assert.deepEqual(at(apart, named), [])
  assert.deepEqual(at(apart, { deploy: 'pnpm ship' }), [])
  // A name that no step runs.
  assert.deepEqual(at(ci(step(BUILD), step('pnpm ship:dry')), named), [
    'client-canary-deploy-step pnpm ship',
  ])
  // A deploy that the check knows needs no name.
  assert.deepEqual(
    at(
      {
        [CI]: workflow({
          gate: job([step(BUILD)]),
          ship: job([step('fly deploy')]),
        }),
      },
      {},
    ),
    [],
  )
  assert.throws(() => at(ci(step(BUILD)), { deploy: [1] }), /list of commands/)
})
