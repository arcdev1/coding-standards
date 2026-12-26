import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'

import { examples } from './lint-examples.mjs'
import {
  ESLINTS,
  leftovers,
  lint,
  makeApp,
  makeSource,
  readJson,
  ROOT,
  runner,
  write,
} from './support.mjs'

const source = makeSource()
const manifest = readJson(join(ROOT, 'checks/tanstack-lint'), 'check.json')

function synced(options) {
  const app = makeApp(options)
  const { code, out } = runner(app, ['--source', source])
  assert.equal(code, 0, out)
  return app
}

test('every shipped rule has an example it accepts and one it refuses', async () => {
  const { default: config } = await import('../checks/tanstack-lint/index.mjs')
  const { rules } = config.find((block) => block.plugins).plugins.standards
  const names = Object.keys(rules).map((name) => `standards/${name}`)
  assert.deepEqual(
    manifest.rules.map((r) => r.id),
    names,
  )
  for (const name of Object.keys(rules)) {
    assert.ok(examples[name]?.pass.length, `${name} accepts nothing`)
    assert.ok(examples[name]?.fail.length, `${name} refuses nothing`)
  }
})

for (const eslint of ESLINTS) {
  test(`${eslint}: each rule reports its refused examples and nothing else`, () => {
    const all = Object.entries(examples).flatMap(([name, { pass, fail }]) => [
      ...pass.map(([file, code]) => ({ name, file, code, count: 0 })),
      ...fail.map(([file, code]) => ({ name, file, code, count: 1 })),
    ])
    const files = all.map((e) => e.file)
    assert.equal(new Set(files).size, files.length, 'two examples share a file')
    const app = synced({
      eslint,
      files: {
        ...Object.fromEntries(all.map((e) => [e.file, e.code])),
        '.standards.json': {
          checks: {
            'tanstack-lint': {
              submitHelpers: ['submitForm'],
              clockModules: ['src/context/clock.ts', 'src/lib/clock.ts'],
              configModules: ['src/lib/config.ts'],
            },
            'postgres-schema': {},
          },
        },
      },
    })
    const found = lint(app)
    for (const { name, file, code, count } of all) {
      const hits = (found[`standards/${name}`] ?? []).filter((at) =>
        at.startsWith(`${file}:`),
      )
      assert.equal(hits.length, count, `${name} on ${file}:\n${code}`)
    }
  })

  test(`${eslint}: what a test run or a build leaves behind is not read`, () => {
    const code = '// TODO later\n/* eslint-disable */\n'
    const app = synced({
      eslint,
      files: {
        ...leftovers({ 'bundle.js': code }),
        'dist/bundle.js': code,
        '.output/server/bundle.mjs': code,
        'src/test-results/a.ts': code,
      },
    })
    const files = Object.entries(lint(app)).flatMap(([rule, at]) =>
      rule.startsWith('standards/') ? at : [],
    )
    assert.ok(files.length > 0)
    assert.deepEqual(
      files.filter((at) => !at.startsWith('src/test-results/a.ts:')),
      [],
    )
  })

  test(`${eslint}: a baseline entry allows its count, and no more or fewer`, () => {
    const app = synced({
      eslint,
      files: {
        'src/order/order.ts':
          'export const a = (n) => n.toFixed(1)\nexport const b = (n) => n.toFixed(2)\n',
      },
    })
    const rule = 'standards/display-format'
    const baseline = (count) =>
      write(app, {
        'standards-baseline.json': {
          adopted: { [rule]: count },
          seeded: { [rule]: { 'src/order/order.ts': count } },
        },
      })
    baseline(2)
    assert.equal(lint(app)[rule], undefined)
    baseline(1)
    assert.deepEqual(lint(app)[rule], [
      'src/order/order.ts:1',
      'src/order/order.ts:2',
    ])
    baseline(3)
    assert.deepEqual(lint(app)[rule], ['src/order/order.ts:1'], 'a stale entry')
  })

  test(`${eslint}: an app's own no-restricted-syntax block switches nothing off`, () => {
    const app = synced({
      eslint,
      files: { 'src/order/order.ts': 'export const a = (n) => n.toFixed(1)\n' },
    })
    assert.ok(lint(app)['standards/display-format'])
  })

  test(`${eslint}: src/context/clock.ts is the clock module until the setting names others`, () => {
    const clock = 'export const now = () => Date.now()\n'
    const app = synced({
      eslint,
      files: { 'src/context/clock.ts': clock, 'src/lib/clock.ts': clock },
    })
    const rule = 'standards/service-clock'
    assert.deepEqual(lint(app)[rule], ['src/lib/clock.ts:1'])
    write(app, {
      '.standards.json': {
        checks: { 'tanstack-lint': { clockModules: ['src/lib/clock.ts'] } },
      },
    })
    assert.deepEqual(lint(app)[rule], ['src/context/clock.ts:1'])
  })

  test(`${eslint}: a setting that names a missing file stops the lint`, () => {
    const app = synced({ eslint })
    for (const clockModules of [['src/lib/moved.ts'], 'src/lib/clock.ts']) {
      write(app, {
        '.standards.json': { checks: { 'tanstack-lint': { clockModules } } },
      })
      assert.throws(() => lint(app), /clockModules/)
    }
  })

  test(`${eslint}: the vendored folder is not linted`, () => {
    const app = synced({ eslint })
    assert.deepEqual(lint(app), {})
  })
}
