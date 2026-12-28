// The copied-code check: with the real jscpd, on an app like those that vendor it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/copied-code/index.mjs'
import { compare } from '../checks/loosening/compare.mjs'
import {
  makeApp,
  makeSource,
  only,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

const RULE = 'standards/copied-code'
// This many lines of `lines` make 95 tokens, and one more makes 107.
const FEW = 7
const lines = (count, seed) =>
  Array.from(
    { length: count },
    (_, i) => `  total += rate(input.${seed}${i}, ${i}, 'part ${i}')`,
  )
const code = (name, body) =>
  `export function ${name}(input) {\n  let total = 0\n${body.join('\n')}\n  return total\n}\n`
const BODY = lines(20, 'a')
const ONE = code('one', BODY)
const TWO = code('two', BODY)
const PAIR = 'src/a.ts <-> src/b.ts'
// Two copies that stand closer than this count as one with an edit in the middle.
const BETWEEN = Array.from(
  { length: 12 },
  (_, i) => `export const between${i} = ${i}\n`,
).join('')

function appWith(files, settings = {}) {
  const app = makeApp({
    files: {
      '.standards.json': { checks: only({ 'copied-code': {}, ...settings }) },
      ...files,
    },
  })
  symlinkSync(join(ROOT, 'node_modules/jscpd'), join(app, 'node_modules/jscpd'))
  return app
}

const placesIn = async (app) =>
  (await run({ app })).findings.map(({ rule, at }) => {
    assert.equal(rule, RULE)
    return at
  })
const finds = async (files, ...expected) =>
  assert.deepEqual((await placesIn(appWith(files))).sort(), expected.sort())

// ---- what is a copy ----

test('the same code at two places is a copy, in one file or in two', async () => {
  await finds({ 'src/a.ts': ONE, 'src/b.ts': TWO }, PAIR)
  await finds({ 'src/a.ts': ONE + TWO }, 'src/a.ts <-> src/a.ts')
  await finds(
    {
      'src/a.ts': ONE + code('three', lines(20, 'b')),
      'src/b.ts': TWO + BETWEEN + code('four', lines(20, 'b')),
    },
    ...[PAIR, PAIR],
  )
})

test('a copy is found in each kind of source file', async () => {
  await finds({ 'src/a.ts': ONE, 'src/b.tsx': TWO }, 'src/a.ts <-> src/b.tsx')
  await finds({ 'src/a.mts': ONE, 'src/b.cts': TWO }, 'src/a.mts <-> src/b.cts')
  await finds({ 'src/a.js': ONE, 'src/b.jsx': TWO }, 'src/a.js <-> src/b.jsx')
})

test('less than 100 tokens, other names, and the same imports or comments are no copy', async () => {
  const few = BODY.slice(0, FEW)
  await finds(
    {
      'src/a.ts': code('one', BODY.slice(0, FEW + 1)),
      'src/b.ts': code('two', BODY.slice(0, FEW + 1)),
    },
    PAIR,
  )
  const imports = Array.from({ length: 30 }, (_, i) =>
    i % 5
      ? `import { x${i}, y${i} } from '#/lib/m${i}'\n`
      : `import {\n${Array.from({ length: 20 }, (__, n) => `  x${i}part${n},\n`).join('')}} from '#/lib/m${i}'\n`,
  ).join('')
  const note = `/*\n${' * Some words that say why it is so.\n'.repeat(40)} */\n`
  await finds({
    'src/few-a.ts': code('one', few),
    'src/few-b.ts': code('two', few),
    'src/a.ts': ONE,
    'src/b.ts': code('two', lines(20, 'b')).replaceAll('rate', 'price'),
    'src/x.ts': `${imports}export const x = 1\n`,
    'src/y.ts': `${imports}export const y = 1\n`,
    'src/note-x.ts': `${note}export const noteX = 1\n`,
    'src/note-y.ts': `${note}export const noteY = 1\n`,
  })
})

test('a copy on one line, and one in a very long file, are copies too', async () => {
  const table = Array.from({ length: 60 }, (_, i) => `a${i} + ${i}`).join(', ')
  await finds(
    {
      'src/a.ts': `export const one = [${table}]\n`,
      'src/b.ts': `export const two = 2\nexport const three = [${table}]\n`,
    },
    PAIR,
  )
  // jscpd leaves out a file of 1 MB, if nothing tells it not to.
  const long = `export const text = '${'x'.repeat(1.1 * 1024 ** 2)}'\n`
  await finds({ 'src/a.ts': long + ONE, 'src/b.ts': TWO }, PAIR)
})

test('tests, generated files, the schema and the design system may repeat', async () => {
  await finds(
    Object.fromEntries(
      [
        ...['a.test.ts', 'b.spec.tsx', '__fixtures__/a.ts', 'test/make.ts'],
        ...['test-support/reset.ts', 'routes/api/test/reset.ts'],
        ...['routeTree.gen.ts', 'client.gen.ts', 'env.d.ts'],
        ...['db/schema.ts', 'db/schema/order.ts'],
        ...['components/ui/menu.tsx', 'design-system/page.tsx'],
      ]
        .map((name) => [`src/${name}`, ONE])
        // Nothing outside src/ is judged, and nothing that git ignores.
        .concat([
          ['scripts/seed.ts', ONE],
          ['src/out/a.ts', ONE],
          ['.gitignore', 'node_modules\nsrc/out/\n'],
          ['src/order/order.ts', TWO],
          ['src/a-folder.ts/style.css', '.a {}'],
        ]),
    ),
  )
  // Names that only look like those.
  await finds(
    { 'src/latest.ts': ONE, 'src/order/test-data.ts': TWO },
    'src/latest.ts <-> src/order/test-data.ts',
  )
  await finds(
    { 'src/order/schema.ts': ONE, 'src/order/db/schema.ts': TWO },
    'src/order/db/schema.ts <-> src/order/schema.ts',
  )
})

test('in a workspace, each package is read, and a copy between two of them', async () => {
  const files = {
    'apps/web/src/a.ts': ONE,
    'apps/web/src/db/schema.ts': ONE,
    'packages/kit/src/b.ts': TWO,
    'packages/css/package.json': { name: 'css' },
    'tools/old/src/c.ts': ONE,
  }
  const app = appWith(files, {
    'import-loops': {
      packages: ['apps/web', 'packages/kit', 'packages/css'],
      leftOut: [{ folders: ['tools/old'], reason: 'on its own' }],
    },
  })
  assert.deepEqual(await placesIn(app), [
    'apps/web/src/a.ts <-> packages/kit/src/b.ts',
  ])
})

// ---- an old copy stays an old copy ----

test('an ordinary edit of an old copy gives no other place, and no more of them', async () => {
  const [half, rest] = [BODY.slice(0, 10), BODY.slice(10)]
  const fixed = [...half, '  total += 1', ...rest.slice(1)]
  const more = [...half, ...lines(8, 'new'), ...rest]
  const noted = BODY.flatMap((line, i) => [`  // Note ${i}.`, line])
  for (const [a, b] of [
    [`export const first = 1\n\n${ONE}`, TWO],
    [ONE, code('two', fixed)],
    [code('one', fixed), code('two', fixed)],
    [ONE, code('two', more)],
    [ONE, code('two', noted)],
    [ONE, code('two', BODY.slice(0, 18))],
    [ONE, code('renamed', BODY)],
    [`${ONE}\nexport const last = 1\n`, `${TWO}\nexport const last = 1\n`],
  ])
    await finds({ 'src/a.ts': a, 'src/b.ts': b }, PAIR)
  // But no part of a short copy is left with 100 tokens, so there the fix ends the copy.
  const short = [...BODY.slice(0, 7), '  total += 1', ...BODY.slice(8, 14)]
  await finds({
    'src/a.ts': code('one', BODY.slice(0, 14)),
    'src/b.ts': code('two', short),
  })
})

test('of three copies, each two are a pair, so one that goes makes no other new', async () => {
  const three = {
    'src/a.ts': ONE,
    'src/b.ts': TWO,
    'src/c.ts': code('three', BODY),
  }
  const [ab, ac, bc] = [PAIR, 'src/a.ts <-> src/c.ts', 'src/b.ts <-> src/c.ts']
  await finds(three, ab, ac, bc)
  await finds({ ...three, 'src/a.ts': 'export {}\n' }, bc)
  await finds({ ...three, 'src/c.ts': 'export {}\n' }, ab)
  // The parts of one file that two others repeat are not a copy of each other.
  await finds(
    {
      'src/a.ts': ONE + code('four', lines(20, 'b')),
      'src/b.ts': TWO,
      'src/c.ts': code('five', lines(20, 'b')),
    },
    ...[ab, ac],
  )
})

test('two files are a pair when they share code, whatever the other files hold', async () => {
  const [m, n, o] = ['m', 'n', 'o'].map((seed) => lines(20, seed))
  const files = {
    'src/big.ts': code('big', [...m, ...n, ...o]),
    'src/huge.ts': code('huge', [...m, ...n, ...o]),
    'src/m.ts': code('onlyM', m),
    'src/o.ts': code('onlyO', o),
  }
  const pairs = [
    'src/big.ts <-> src/huge.ts',
    'src/big.ts <-> src/m.ts',
    'src/big.ts <-> src/o.ts',
    'src/huge.ts <-> src/m.ts',
    'src/huge.ts <-> src/o.ts',
  ]
  await finds(files, ...pairs)
  // Another file, first or last, that repeats a part of them, or nothing.
  for (const [name, body] of [
    ['src/a.ts', n],
    ['src/a.ts', [...o, ...m]],
    ['src/z.ts', m],
    ['src/a.ts', lines(20, 'own')],
  ]) {
    const all = await placesIn(appWith({ ...files, [name]: code('new', body) }))
    assert.deepEqual(all.filter((at) => !at.includes(name)).sort(), pairs)
  }
  // Ten files before two others move them from places 9 and 10 to places 19 and 20.
  const twice = { 'src/x.ts': ONE, 'src/y.ts': TWO + BETWEEN + ONE }
  const [xy, yy] = ['src/x.ts <-> src/y.ts', 'src/y.ts <-> src/y.ts']
  await finds(twice, xy, xy, yy)
  const fill = (from, count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `src/${from}${i}.ts`,
        `export const ${from}${i} = ${i}\n`,
      ]),
    )
  for (const more of [{}, fill('a', 9), { ...fill('a', 9), ...fill('b', 10) }])
    assert.deepEqual(
      await placesIn(appWith({ ...twice, ...more })),
      await placesIn(appWith(twice)),
    )
})

// ---- no other way past the check ----

test('no comment and no setting of jscpd hides a copy', async () => {
  const hidden = `/* jscpd:ignore-start */\n${ONE}/* jscpd:ignore-end */\n`
  const all = { ignore: ['**'], minTokens: 9000 }
  await finds(
    {
      'src/a.ts': hidden,
      'src/b.ts': TWO,
      '.jscpd.json': all,
      'package.json': { name: 'app', type: 'module', jscpd: all },
    },
    PAIR,
  )
  const app = appWith({ 'src/a.ts': ONE, 'src/b.ts': TWO })
  const git = (...args) => execFileSync('git', ['-C', app, ...args])
  git('add', '-f', 'src')
  writeFileSync(join(app, '.gitignore'), 'node_modules\nsrc/b.ts\n')
  assert.deepEqual(await placesIn(app), [PAIR])
  // The check works in the folder for temporary files, wherever that is.
  write(app, { '.gitignore': 'tmp\n', 'tmp/.jscpd.json': all })
  const before = process.env.TMPDIR
  process.env.TMPDIR = join(app, 'tmp')
  try {
    assert.deepEqual(await placesIn(app), [PAIR])
    assert.deepEqual(readdirSync(join(app, 'tmp')), ['.jscpd.json'])
  } finally {
    if (before === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = before
  }
})

test('the check takes no setting, and says when jscpd did not run', async () => {
  await assert.rejects(
    run({ app: appWith({}), settings: { ignore: ['src/order'] } }),
    /"ignore" is no setting/,
  )
  // jscpd without its program for this computer.
  const app = appWith({ 'src/a.ts': ONE, 'src/b.ts': TWO })
  rmSync(join(app, 'node_modules/jscpd'))
  cpSync(join(ROOT, 'node_modules/jscpd'), join(app, 'node_modules/jscpd'), {
    recursive: true,
    dereference: true,
  })
  await assert.rejects(run({ app }), /jscpd: Platform package .* not installed/)
})

test('loosening asks the owner about each way past the rule', async () => {
  const manifest = readJson(ROOT, 'checks/copied-code/check.json')
  const treeOf = ({ exempt = [], seeded = {}, off, isTaken = true }) => {
    const checks = isTaken ? { 'copied-code': {} } : {}
    const files = {
      '.standards-version': { version: '1.0.0', sha: 'a', checks },
      '.standards.json': { checks: off ? { 'copied-code': { off } } : {} },
      'standards-baseline.json': isTaken
        ? { adopted: { [RULE]: 9 }, seeded: { [RULE]: seeded }, exempt }
        : { adopted: {}, seeded: {}, exempt: [] },
      ...(isTaken && { 'standards/copied-code/check.json': manifest }),
    }
    return {
      files: Object.keys(files),
      read: (file) => (files[file] ? JSON.stringify(files[file]) : null),
    }
  }
  const asks = async (
    before,
    after,
    expected,
    { renamed = [], edited } = {},
  ) => {
    const { blocked } = await compare({
      before: treeOf(before),
      after: treeOf(after),
      changes: {
        changed: new Set(['standards-baseline.json', ...(edited ?? [])]),
        renamed: new Map(renamed),
      },
    })
    assert.deepEqual(blocked, expected)
  }
  const exempt = (reason) => ({
    exempt: [{ rule: RULE, at: PAIR, count: 1, reason }],
  })
  await asks({}, exempt('accepted: Old.'), [
    `${RULE}: ${PAIR}, new exemption. Reason given: "accepted: Old."`,
  ])
  await asks(exempt('accepted: Old.'), exempt('accepted: New.'), [
    `${RULE}: ${PAIR}, exemption with another reason. Reason given: "accepted: New."`,
  ])
  await asks(exempt('accepted: Old.'), {}, [])
  await asks({}, { seeded: { [PAIR]: 1 } }, [`${RULE}: ${PAIR}, 1 more`])
  await asks({}, { off: 'slow' }, ['copied-code: off. Reason given: "slow"'])

  // A new name for a file is no new copy, whichever of the two comes first now.
  const old = { seeded: { [PAIR]: 1 } }
  const moved = { seeded: { 'src/b.ts <-> src/z.ts': 1 } }
  await asks(old, moved, [], { renamed: [['src/z.ts', 'src/a.ts']] })
  // A loop has a direction, and a new name does not turn it.
  await asks(
    { seeded: { 'src/c.ts -> src/a.ts': 1 } },
    { seeded: { 'src/d.ts -> src/a.ts': 1 } },
    [],
    { renamed: [['src/d.ts', 'src/c.ts']] },
  )
  // Where git does not see that it is the same file, the owner is asked.
  await asks(old, moved, [`${RULE}: src/b.ts <-> src/z.ts, 1 more`])

  // The change that takes the check in: only a copy in a file that it edits is asked about.
  await asks({ isTaken: false }, old, [])
  await asks(
    { isTaken: false },
    old,
    [`${RULE}: ${PAIR}, 1 more (a new rule, in a file that this change edits)`],
    { edited: ['src/b.ts'] },
  )
})

// ---- as an app runs it ----

test('an app records its old copies once, and a new one fails with what to do', () => {
  const app = appWith({ 'src/a.ts': ONE, 'src/b.ts': TWO })
  const source = makeSource()
  const passes = (...args) => {
    const { code, out } = runner(app, args)
    assert.equal(code, 0, out)
  }
  const fails = (...expected) => {
    const { code, out } = runner(app, ['--check'])
    assert.equal(code, 1, out)
    for (const text of expected)
      assert.ok(out.includes(text), `missing: ${text}\n${out}`)
  }
  passes('--source', source)
  fails('does not record')
  passes('--baseline')
  passes('--check')

  write(app, { 'src/c.ts': `\n${code('three', BODY)}` })
  fails(
    `${RULE} (§5): src/a.ts:1-24 and src/c.ts:2-25 hold the same code. Write it once, in a place that both may import. When a file with an old copy only has a new name, change that name in standards-baseline.json.`,
  )
  write(app, { 'src/c.ts': 'export {}\n', 'src/b.ts': 'export {}\n' })
  fails(`allows more of ${RULE} than there is, at ${PAIR}`)
  passes('--baseline')
  passes('--check')

  const file = join(app, 'standards/copied-code/index.mjs')
  writeFileSync(file, '// Edited by hand.\n', { flag: 'a' })
  fails('standards/copied-code/index.mjs')
})
