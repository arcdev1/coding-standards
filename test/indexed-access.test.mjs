// indexed-access: which tsconfigs count, what holds in each one in the end, and which `!`
// hides a missing item.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/indexed-access/index.mjs'
import {
  commitAll,
  leftovers,
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  tempDir,
  write,
} from './support.mjs'

const OPTION = 'noUncheckedIndexedAccess'
const ON = { strict: true, [OPTION]: true }
const config = (compilerOptions, more = {}) => ({ compilerOptions, ...more })
const APP = {
  'package.json': { name: 'app', scripts: { typecheck: 'tsc --noEmit' } },
  'tsconfig.json': config(ON),
  'src/order/order.ts': 'export const order = 1\n',
  'src/order/order.test.ts': 'export const orderTest = 1\n',
}

/** An app with the option on; a file in `files` replaces its own, null removes it. */
function appWith(files = {}) {
  const app = tempDir('indexed-access')
  execFileSync('git', ['init', '-q', app])
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/typescript'),
    join(app, 'node_modules/typescript'),
  )
  const all = Object.entries({ ...APP, ...files })
  write(app, Object.fromEntries(all.filter(([, text]) => text !== null)))
  return app
}

/** What the check finds, as "rule at". */
async function found(files) {
  const { findings } = await run({ app: appWith(files) })
  return findings.map(
    ({ rule, at }) => `${rule.replace('standards/', '')} ${at}`,
  )
}
const accepts = async (files) => assert.deepEqual(await found(files), [])
const refuses = async (files, ...places) =>
  assert.deepEqual(
    await found(files),
    places.map((at) => `index-option ${at}`),
  )
const stops = (files, message) =>
  assert.rejects(run({ app: appWith(files) }), { message })
const optionIn = (file) => `${file}#${OPTION}`

// ---- index-option ----

test('the option is on, and neither missing nor off', async () => {
  await accepts()
  await refuses(
    { 'tsconfig.json': config({ strict: true }) },
    optionIn('tsconfig.json'),
  )
  await refuses(
    { 'tsconfig.json': config({ ...ON, [OPTION]: false }) },
    optionIn('tsconfig.json'),
  )
})

test('it holds through "extends", from a file, a list and a package', async () => {
  const base = config(ON)
  await accepts({
    'tsconfig.json': { extends: './config/tsconfig.app.json' },
    'config/tsconfig.app.json': {
      extends: './tsconfig.base.json',
      include: ['../src'],
    },
    'config/tsconfig.base.json': base,
  })
  await accepts({
    'tsconfig.json': {
      extends: ['./tsconfig.base.json', './tsconfig.b.json'],
    },
    'tsconfig.base.json': base,
    'tsconfig.b.json': config({ target: 'ES2022' }),
  })
  await accepts({
    'tsconfig.json': { extends: '@team/tsconfig' },
    'node_modules/@team/tsconfig/package.json': { name: '@team/tsconfig' },
    'node_modules/@team/tsconfig/tsconfig.json': base,
  })
})

test('a shared base is judged by what the configs that extend it have in the end', async () => {
  await accepts({
    'tsconfig.json': { extends: './tsconfig.base.json', ...config(ON) },
    'tsconfig.base.json': config({ strict: true }),
  })
  await refuses(
    {
      'tsconfig.json': { extends: './tsconfig.base.json' },
      'tsconfig.base.json': config({ strict: true }),
    },
    optionIn('tsconfig.json'),
  )
  // Here a script compiles with the base itself.
  await refuses(
    {
      'package.json': {
        scripts: { typecheck: 'tsc --noEmit -p tsconfig.base.json' },
      },
      'tsconfig.json': { extends: './tsconfig.base.json', ...config(ON) },
      'tsconfig.base.json': config({ strict: true }),
    },
    optionIn('tsconfig.base.json'),
  )
})

test('each project that a reference reaches counts, also one that turns it off again', async () => {
  const projects = (node) => ({
    'package.json': { scripts: { typecheck: 'tsc -b' } },
    'tsconfig.json': {
      files: [],
      references: [{ path: './tsconfig.app.json' }, { path: './tools' }],
    },
    'tsconfig.base.json': config(ON),
    'tsconfig.app.json': {
      extends: './tsconfig.base.json',
      include: ['src'],
    },
    'tools/tsconfig.json': { extends: '../tsconfig.base.json', ...node },
    'tools/build.ts': 'export const build = 1\n',
  })
  await accepts(projects({}))
  await refuses(
    projects(config({ [OPTION]: false })),
    optionIn('tools/tsconfig.json'),
  )
  // A name that no search for tsconfig files finds.
  await refuses(
    {
      'tsconfig.json': {
        files: [],
        references: [{ path: './config/app.json' }],
      },
      'config/app.json': config({ strict: true }, { include: ['../src'] }),
    },
    optionIn('config/app.json'),
  )
})

test('a tsconfig for the tests counts, also when nothing refers to it', async () => {
  const forTests = (options) => ({
    'tsconfig.json': config(ON, { include: ['src'] }),
    'tsconfig.test.json': config(options, { include: ['src/**/*.test.ts'] }),
    'e2e/tsconfig.json': config(options),
    'e2e/order.ts': 'export const e2e = 1\n',
  })
  await accepts(forTests(ON))
  await refuses(
    forTests({ strict: true }),
    optionIn('e2e/tsconfig.json'),
    optionIn('tsconfig.test.json'),
  )
})

test('a config that any package script gives to tsc counts', async () => {
  const other = { 'config/e2e.json': config({}, { include: ['../src'] }) }
  for (const script of [
    'tsc --noEmit && tsc --noEmit -p config/e2e.json',
    'pnpm exec tsc --project ./config/e2e.json',
    'tsc -b tsconfig.json config/e2e.json --force',
  ])
    await refuses(
      { ...other, 'package.json': { scripts: { types: script } } },
      optionIn('config/e2e.json'),
    )
  await accepts(other)
})

test('a config counts from the folder that the command runs in', async () => {
  const files = {
    'e2e/check.json': config({ strict: true }),
    'e2e/order.ts': 'export const e2e = 1\n',
  }
  for (const script of [
    'cd e2e && tsc --noEmit -p check.json',
    'pnpm -C e2e exec tsc --noEmit -p ./check.json',
  ])
    await refuses(
      { ...files, 'package.json': { scripts: { types: script } } },
      optionIn('e2e/check.json'),
    )
})

test('the value of another option of tsc -b is no project', () =>
  accepts({
    'package.json': {
      scripts: { typecheck: 'tsc -b --generateTrace trace' },
    },
    'trace/types.json': '[]\n',
  }))

test('other names of the compiler count as well', async () => {
  const other = {
    'config/e2e.json': config({ strict: true }, { include: ['../src'] }),
  }
  for (const tool of ['tsgo', 'vue-tsc']) {
    const typecheck = (rest) => ({
      ...other,
      'package.json': {
        scripts: { typecheck: `${tool} --noEmit ${rest}` },
      },
    })
    await refuses(typecheck('-p config/e2e.json'), optionIn('config/e2e.json'))
    await refuses(
      typecheck(`--${OPTION} false`),
      'package.json#scripts.typecheck',
    )
  }
})

test('a config in a folder that starts with a dot counts', () =>
  refuses(
    {
      '.storybook/tsconfig.json': config(
        { strict: true },
        { include: ['../src'] },
      ),
    },
    optionIn('.storybook/tsconfig.json'),
  ))

test('in a workspace, each package counts, and any may bring TypeScript', async () => {
  for (const root of [{ name: 'root', scripts: {} }, null]) {
    const app = tempDir('indexed-access-workspace')
    execFileSync('git', ['init', '-q', app])
    write(app, {
      ...(root && { 'package.json': root }),
      '.gitignore': 'node_modules\n',
      'apps/web/package.json': {
        scripts: { typecheck: 'tsc --noEmit -p config/app.json' },
      },
      'apps/web/config/app.json': config({}, { include: ['../src'] }),
      'apps/web/src/a.ts': 'export const a = [1][0]!\n',
      'apps/api/tsconfig.json': config(ON),
      'apps/api/src/b.ts': 'export const b = 1\n',
    })
    mkdirSync(join(app, 'apps/web/node_modules'))
    symlinkSync(
      join(ROOT, 'node_modules/typescript'),
      join(app, 'apps/web/node_modules/typescript'),
    )
    const { findings } = await run({ app })
    assert.deepEqual(
      findings.map(({ at }) => at),
      [optionIn('apps/web/config/app.json'), 'apps/web/src/a.ts#[1][0]!'],
    )
  }
})

test('a config that compiles no file of the app does not count', async () => {
  const off = config({ strict: true })
  await accepts({
    'tsconfig.empty.json': { ...off, files: [] },
    'tsconfig.vendored.json': { ...off, include: ['standards', 'dist'] },
    'standards/x/index.d.mts': 'export const x: number\n',
    'dist/index.d.ts': 'export const x: number\n',
    '.gitignore': 'generated/\n',
    'generated/tsconfig.json': off,
    'generated/a.ts': 'export const a = 1\n',
    'node_modules/lib/tsconfig.json': off,
    'node_modules/lib/a.ts': 'export const a = 1\n',
    ...leftovers({ 'tsconfig.json': off, 'a.ts': 'export const a = 1\n' }),
  })
})

test('without strictNullChecks the option does nothing', async () => {
  for (const options of [
    { [OPTION]: true, strict: false },
    { ...ON, strictNullChecks: false },
  ])
    await refuses(
      { 'tsconfig.json': config(options) },
      optionIn('tsconfig.json'),
    )
  await accepts({
    'tsconfig.json': config({
      [OPTION]: true,
      strict: false,
      strictNullChecks: true,
    }),
  })
  // TypeScript 6 has strict on by default.
  await accepts({ 'tsconfig.json': config({ [OPTION]: true }) })
})

test('an argument of tsc that turns it off is a finding', async () => {
  const typecheck = (script) => ({
    'package.json': { scripts: { typecheck: script } },
  })
  await accepts(typecheck(`tsc --noEmit --${OPTION} true`))
  await accepts(typecheck(`tsc --noEmit --${OPTION}`))
  for (const command of [
    `tsc --noEmit --${OPTION} false`,
    'tsc --noEmit --nouncheckedindexedaccess false',
    'tsc --noEmit --strictNullChecks false',
    `tsc --noEmit --${OPTION} null`,
    `npx tsc --noEmit --${OPTION} false`,
    `yarn run tsc --${OPTION} false`,
  ])
    await refuses(typecheck(command), 'package.json#scripts.typecheck')
})

test('an app it cannot judge stops the check', async () => {
  await stops({ 'package.json': '{' }, /package\.json is not JSON/)
  await stops({ 'tsconfig.json': null }, /no tsconfig/)
  await stops({ 'tsconfig.json': '{ "compilerOptions": ' }, /tsconfig\.json/)
  const lost = { extends: '@gone/tsconfig' }
  await stops({ 'tsconfig.json': lost }, /tsconfig\.json does not load/)
  // What the file says itself wins over what it extends.
  await accepts({ 'tsconfig.json': { ...lost, ...config(ON) } })
  await refuses(
    { 'tsconfig.json': { ...lost, ...config({ ...ON, strict: false }) } },
    optionIn('tsconfig.json'),
  )
  await stops({ 'tsconfig.json': lost }, /in tsconfig\.json itself/)
  const empty = tempDir('indexed-access-empty')
  await assert.rejects(run({ app: empty }), /git gives no answer/)
  execFileSync('git', ['init', '-q', empty])
  write(empty, { 'package.json': {} })
  await assert.rejects(run({ app: empty }), /typescript is not installed/)
})

test('a tsconfig that sets the option itself needs no file that git ignores', async () => {
  const made = { '.made/tsconfig.json': config({ strict: true }) }
  const ignored = { '.gitignore': '.made\n' }
  const extending = (more) => ({
    'tsconfig.json': { extends: './.made/tsconfig.json', ...more },
    ...ignored,
  })
  // A fresh checkout does not have the file, and another one says that the option is off.
  await stops(
    extending(),
    /set noUncheckedIndexedAccess to true in tsconfig\.json itself/,
  )
  await refuses({ ...extending(), ...made }, optionIn('tsconfig.json'))
  await accepts(extending(config(ON)))
  await accepts({ ...extending(config(ON)), ...made })
})

test('the message says what to do', async () => {
  const app = appWith({ 'tsconfig.json': config({ strict: true }) })
  const { findings, explain } = await run({ app })
  assert.match(explain(findings).join(), /tsconfig\.json: .*Set it to true/)
})

// ---- index-assertion ----

const FILE = 'src/order/order.ts'
const inCode = (code) =>
  found({ [FILE]: `declare const rows: string[]\n${code}\nexport {}\n` })

for (const code of [
  'rows[0]!',
  'rows[rows.length - 1]!.trim()',
  '(rows[0])!',
  'rows.at(-1)!',
  'const [row] = rows; row!',
  'const [row] = await load(); row!.id',
  'const [, second] = rows; second!',
  'let [row] = rows; row!',
  'const row = rows[0]; row!',
  'let row; [row] = await load(); row!',
  'let row: string | undefined; beforeEach(() => { row = rows[0] }); test(() => row!)',
  'declare const id: string; const { [id]: row } = byId; row!',
  'let row: string | undefined = undefined; row = rows[0]; row!',
  'let row = null; [row] = await load(); row!',
  'let row; [[row]] = await load(); row!',
  'declare const id: string; let row; ({ [id]: row } = byId); row!',
  'let row; ({ rows: [row] } = await load()); row!',
  'const { 0: first } = rows; first!',
  '(rows[0] ?? rows[1])!',
  'const row = rows[0] || rows[1]; row!',
  'const row = rows.length > 1 ? rows[1] : rows[0]; row!',
  '(rows[0] as string | undefined)!',
  'const [first] = await Promise.all([...rows.map(load)]); first!',
  'const [latest] = Route.useLoaderData(); latest!',
  'rows[0]?.name!',
  'rows.at(0)?.trim()!',
  'const [row] = rows; row?.name.first!',
  'const [latest] = useLiveQuery(() => db.projects.toArray(), [], []); latest!',
  'const [first] = await Promise.all(rows.map(load)); first!',
  'const { rows: [row] } = await load(); row!',
  'const [[row], [term]] = await Promise.all([a(), b()]); row!',
  'declare const byId: Record<string, string>; declare const id: string; byId[id]!',
])
  test(`index-assertion refuses ${code}`, async () =>
    assert.match(
      (await inCode(code)).join('\n'),
      /^index-assertion src\/order\/order\.ts#.*!$/,
    ))

for (const code of [
  'const [row] = rows; if (!row) throw new Error("gone"); row.trim()',
  'const [row = "none"] = rows; row!',
  'const [first, ...rest] = rows; rest!',
  'declare const name: string | undefined; name!',
  'const row = rows.find(Boolean); row!',
  'const [row] = rows; { const row = rows.find(Boolean); row! }',
  // The items of these are no list of rows: their type says what each one is.
  'const [file, setFile] = useState<File | null>(null); file!',
  'const [file] = React.useState<File | null>(null); file!',
  'const [user] = useAtom(userAtom); user!',
  'const row = rows[0] ?? "none"; row!',
  'let account; ({ account } = await load()); account!',
  'const [account, terms] = await Promise.all([a(), b()]); account!',
  'for (const [key, value] of new Map()) value!',
  'new Map().forEach(([key, value]) => value!)',
  'for (const [id, [file, error]] of results) error!',
  'export const width = ({ range: [start, end] }: Props) => end!',
  'let row; row = rows.find(Boolean); row!',
  'var row = row; row!',
  'let row; row = row; row!',
  'let account; [account] = await Promise.all([a(), b()]); account!',
  'const { ["name"]: name, name: other } = rows; name! + other!',
  'declare const order: { note?: string } | undefined; order?.note!',
  // A fixed name is a property.
  'declare const props: { "aria-label"?: string }; props["aria-label"]!',
])
  test(`index-assertion accepts ${code}`, async () =>
    assert.deepEqual(await inCode(code), []))

test('it names each one by its file and its code, in tests and components too', async () => {
  const code = 'declare const rows: string[]\nrows[0]!\nrows[1]!\nexport {}\n'
  assert.deepEqual(
    await found({
      'src/order/order.test.ts': code,
      'src/order/order-page.tsx': 'export const A = (p) => <b>{p.x[0]!}</b>\n',
    }),
    [
      'index-assertion src/order/order-page.tsx#p.x[0]!',
      'index-assertion src/order/order.test.ts#rows[0]!',
      'index-assertion src/order/order.test.ts#rows[1]!',
    ],
  )
})

test('it reads a file that a config compiles only through an import', async () =>
  assert.deepEqual(
    await found({
      'tsconfig.json': config(ON, { files: ['src/main.ts'] }),
      'src/main.ts': "import './order/order'\n",
      [FILE]: 'export const a = [1][0]!\n',
    }),
    [`index-assertion ${FILE}#[1][0]!`],
  ))

test('a script with no import has names of its own', async () =>
  assert.deepEqual(
    await found({
      'scripts/a.ts': 'const [row] = [1]\n',
      'scripts/b.ts': 'const row = [1].find(Boolean)\nrow!\n',
    }),
    [],
  ))

test('it leaves out what a generator wrote', () =>
  accepts({
    'src/components/ui/chart.tsx': 'export const a = [1][0]!\n',
    'src/routeTree.gen.ts': 'export const a = [1][0]!\n',
    'standards/x/count.ts': 'export const a = [1][0]!\n',
  }))

test('the message names the line', async () => {
  const app = appWith({ [FILE]: '\nexport const a = [1][0]!\n' })
  const { findings, explain } = await run({ app })
  assert.match(explain(findings).join(), /src\/order\/order\.ts:2 /)
})

test('the message is also true for an item whose type declares null', async () => {
  const code =
    'declare const byId: Record<"a", string | null>; declare const id: "a"; byId[id]!\n'
  const { findings, explain } = await run({ app: appWith({ [FILE]: code }) })
  const message = explain(findings).join()
  assert.match(message, /takes undefined and null out of the type/)
  assert.match(message, /Test the item, then use it/)
  assert.doesNotMatch(message, /missing/)
})

test('the place stays the same when only the layout changes', async () => {
  const at = [
    `index-assertion ${FILE}#(await rows.filter((r)=>r.open,1)).at(0)!`,
  ]
  assert.deepEqual(
    await inCode('(await rows.filter((r) => r.open, 1)).at(0)!'),
    at,
  )
  assert.deepEqual(
    await inCode(
      '(\n  await rows\n    .filter(\n      (r) => r.open,\n      1,\n    )\n)\n  .at(0)!',
    ),
    at,
  )
})

test('no comment hides one', async () => {
  for (const comment of [
    '// eslint-disable-next-line',
    '// @ts-expect-error the list is never empty',
    '// @ts-ignore',
    '/* standards/index-assertion: the list is never empty */',
  ])
    assert.deepEqual(
      await inCode(`${comment}\nrows[0]!`),
      [`index-assertion ${FILE}#rows[0]!`],
      comment,
    )
})

// ---- in an app ----

const NAME = 'standards/index-option'
const AT = optionIn('tsconfig.json')
const CHECKS = only({ 'indexed-access': {} })
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args])
const files = (options, checks = CHECKS) => ({
  'tsconfig.json': config(options),
  '.standards.json': { checks },
})

const source = makeSource()
const sync = (app) => {
  const { code, out } = runner(app, ['--source', source])
  assert.equal(code, 0, out)
}

/** An app that took the standard in before it had the option, on its main branch. */
function adopted() {
  const app = makeApp({
    files: { ...files({ strict: true }), '.gitignore': 'node_modules\n' },
  })
  sync(app)
  return app
}
const baseline = (app) => {
  const { code, out } = runner(app, ['--baseline'])
  assert.equal(code, 0, out)
  return readJson(app, 'standards-baseline.json')
}

test('--baseline records the missing option once, and the entry only shrinks', () => {
  const app = adopted()
  assert.match(runner(app, ['--check']).out, /does not record/)
  const first = baseline(app)
  assert.equal(first.adopted[NAME], 1)
  assert.deepEqual(first.seeded[NAME], { [AT]: 1 })
  assert.equal(runner(app, ['--check']).code, 0)

  write(app, files(ON))
  assert.match(runner(app, ['--check']).out, /allows more of/)
  assert.equal(baseline(app).seeded[NAME], undefined)
  assert.equal(runner(app, ['--check']).code, 0)

  write(app, files({ strict: true }))
  assert.equal(baseline(app).seeded[NAME], undefined)
  const { code, out } = runner(app, ['--check'])
  assert.equal(code, 1, out)
  assert.match(out, /noUncheckedIndexedAccess is not on/)
})

test('each way to switch it off again is on the list for the owner', () => {
  const app = adopted()
  baseline(app)
  write(app, files(ON))
  const clean = baseline(app)
  commitAll(app)
  git(app, 'update-ref', 'refs/remotes/origin/main', 'HEAD')

  const off = files({ strict: true })
  for (const [change, line] of [
    [
      {
        ...off,
        'standards-baseline.json': {
          ...clean,
          seeded: { [NAME]: { [AT]: 1 } },
        },
      },
      `${NAME}: ${AT}, 1 more`,
    ],
    [
      {
        ...off,
        'standards-baseline.json': {
          ...clean,
          exempt: [{ rule: NAME, at: AT, reason: 'accepted: too many errors' }],
        },
      },
      `${NAME}: ${AT}, new exemption. Reason given: "accepted: too many errors"`,
    ],
  ]) {
    write(app, change)
    const { code, out } = runner(app, ['--check'])
    // standards:check passes, so the owner's yes is all that stands in the way.
    assert.equal(code, 0, out)
    assert.ok(out.includes(`  - ${line}\n`), `${line} is not in:\n${out}`)
  }

  write(app, {
    ...files(
      { strict: true },
      { ...CHECKS, 'indexed-access': { off: 'too many errors' } },
    ),
    'standards-baseline.json': clean,
  })
  sync(app)
  const { out } = runner(app, ['--check'])
  assert.match(out, / - indexed-access: off\. Reason given: "too many errors"/)
})

test('the owner sees the code and the reason of each `!` that an exemption lets through', () => {
  const RULE = 'standards/index-assertion'
  const app = makeApp({
    files: { ...files(ON), '.gitignore': 'node_modules\n' },
  })
  const using = (text) => ({
    [FILE]: `declare const rows: string[]\nexport const a = ${text}\n`,
  })
  const accept = () => {
    commitAll(app)
    git(app, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  }
  write(app, using('1'))
  sync(app)
  const clean = baseline(app)
  accept()
  const exempting = (reason, text = 'rows[0]!') => ({
    'standards-baseline.json': {
      ...clean,
      exempt: [{ rule: RULE, at: `${FILE}#${text}`, reason }],
    },
  })
  const check = () => runner(app, ['--check'])

  write(app, { ...using('rows[0]!'), ...exempting('false alarm: never empty') })
  const added = check()
  assert.equal(added.code, 0, added.out)
  assert.ok(
    added.out.includes(
      `  - ${RULE}: ${FILE}#rows[0]!, new exemption. Reason given: "false alarm: never empty"\n`,
    ),
    added.out,
  )
  accept()
  assert.doesNotMatch(check().out, /needs? the owner|exemption/)

  write(app, exempting('false alarm: filled at the start'))
  assert.match(
    check().out,
    /#rows\[0\]!, exemption with another reason\. Reason given: "false alarm: filled at the start"/,
  )

  // The approval is for that code, and for no other in the file.
  write(app, { ...using('rows[1]!'), ...exempting('false alarm: never empty') })
  const swapped = check()
  assert.equal(swapped.code, 1, swapped.out)
  assert.match(swapped.out, /order\.ts:2 `rows\[1\]!`/)

  write(app, { ...using('1'), 'standards-baseline.json': clean })
  const removed = check()
  assert.equal(removed.code, 0, removed.out)
  assert.doesNotMatch(removed.out, /exemption/)
})
