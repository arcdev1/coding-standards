// What a change loosens, and who approved it. Each test makes a small repository with a
// state before and a state after, and reads both as the approval job does.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { parse } from 'yaml'

import { compare } from '../checks/loosening/compare.mjs'
import { run } from '../checks/loosening/index.mjs'
import {
  approvedCommit,
  codeOf,
  codesOnTrust,
  decide,
  earlierPulls,
} from '../checks/loosening/job.mjs'
import { readRelease } from '../checks/loosening/release.mjs'
import { changesBetween, treeOf } from '../checks/loosening/tree.mjs'
import { parseProfile } from '../scripts/standards-sync.mjs'
import {
  brokenGit,
  commitAll,
  describe,
  FAULTS,
  HEADER_EDITS,
  makeApp,
  makeSource,
  meetTwice,
  mergeIn,
  NAMED,
  profileChecks,
  ROOT,
  runner,
  tempDir,
  write,
} from './support.mjs'

// A CI runner has no name of its own, and git asks for one to commit, merge or rebase.
const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...NAMED, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const SHA = 'a'.repeat(40)
const APPROVAL = '.github/workflows/standards-approval.yml'
const CI = '.github/workflows/ci.yml'
const shipped = readFileSync(
  join(ROOT, 'checks/loosening/standards-approval.yml'),
  'utf8',
)

const manifest = (name, rules, more = {}) => ({
  name,
  rules: rules.map((id) => ({ id, section: '1' })),
  settings: ['guards: names of functions', 'known: other names'],
  ...more,
})
const baseline = (seeded = {}, exempt = []) => ({
  adopted: { 'standards/old': 3 },
  seeded: { 'standards/old': seeded },
  exempt,
})
const ci = (steps, more = {}) => ({
  name: 'ci',
  on: { pull_request: null },
  permissions: { contents: 'read' },
  jobs: { check: { 'runs-on': 'ubuntu-24.04', steps } },
  ...more,
})

const BASE = {
  '.standards-version': {
    version: '5.1.0',
    sha: SHA,
    checks: { census: {}, loops: {} },
  },
  '.standards.json': {
    owner: 100,
    checks: { census: { guards: ['requireUser'], known: ['a'] } },
  },
  'standards-baseline.json': baseline({ 'src/a.ts': 2, 'src/b.ts': 1 }),
  'standards/census/check.json': manifest('census', ['standards/old'], {
    tightens: { guards: 'removed' },
  }),
  'standards/loops/check.json': manifest('loops', ['import-loops']),
  'package.json': {
    scripts: {
      check: 'pnpm typecheck && pnpm lint && pnpm test',
      typecheck: 'tsc --noEmit',
      lint: 'eslint . --max-warnings 0',
      test: 'vitest run',
      build: 'vite build',
      'test:e2e': 'playwright test',
    },
  },
  'vitest.config.ts':
    "export default { test: { testTimeout: 5_000, exclude: ['node_modules'], coverage: { thresholds: { lines: 80 } } } }\n",
  'src/a.ts': 'export const a = 1\n// one\n// two\n// three\n',
  'src/b.ts': 'export const b = 2\n',
  [CI]: ci([{ run: 'pnpm check' }, { run: 'pnpm test:e2e' }]),
}

/** A repository whose `main` is `before`, and whose `change` is `after`. */
function repository({ before = {}, after = {}, remove = [], move = [] }) {
  const dir = tempDir('loosening')
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, { ...BASE, ...before })
  commitAll(dir)
  git(dir, 'checkout', '-q', '-b', 'change')
  for (const [from, to] of move) {
    write(dir, { [to]: readFileSync(join(dir, from), 'utf8') })
    rmSync(join(dir, from))
  }
  write(dir, after)
  for (const file of remove) rmSync(join(dir, file))
  write(dir, { 'CHANGED.md': 'something else\n' })
  commitAll(dir)
  return dir
}

const between = (dir, from, to, standard) => {
  const base = git(dir, 'merge-base', from, to)
  return compare({
    before: treeOf({ dir, commit: base }),
    after: treeOf({ dir, commit: to }),
    changes: changesBetween({ dir, before: base, after: to }),
    standard,
    parseProfile,
  })
}
const listOf = ({ standard, ...change }) =>
  between(repository(change), 'main', 'change', standard)

/** Asserts that the change is blocked by exactly these lines, in any order. */
async function blocks(change, ...lines) {
  const { blocked } = await listOf(change)
  assert.equal(blocked.length, lines.length, blocked.join('\n'))
  for (const line of lines)
    assert.ok(
      blocked.some((found) =>
        line instanceof RegExp ? line.test(found) : found === line,
      ),
      `${line} is not in:\n${blocked.join('\n')}`,
    )
}
const passes = (change) => blocks(change)
const scripts = (changed) => ({
  'package.json': { scripts: { ...BASE['package.json'].scripts, ...changed } },
})
const standards = (checks, more = {}) => ({
  '.standards.json': { owner: 100, checks, ...more },
})
const CENSUS = BASE['.standards.json'].checks.census

describe('a hook for tests', () => {
  const RULE = 'standards/test-only-export'
  const adopted = {
    '.standards-version': {
      ...BASE['.standards-version'],
      checks: { census: {}, loops: {}, dead: {} },
    },
    'standards/dead/check.json': {
      ...manifest('dead', []),
      rules: [{ id: RULE, section: '11', takesHooks: true }],
    },
    // Without a test that imports it, a hook is dead code, and `dead-code` reports it.
    'src/uses.test.ts': `import { drain, hold } from './queue'
import { drain as a } from './other'
import { drain as b } from './late/queue'
import { drain as c } from './q'
`,
  }
  const hook = (reason, name = 'drain') =>
    `/** @internal ${reason} */\nexport const ${name} = 1\n`
  const change = (before, after, more) => ({
    before: { ...adopted, 'src/queue.ts': before },
    after: { 'src/queue.ts': after },
    ...more,
  })
  const line = (reason, name = 'drain', file = 'src/queue.ts') =>
    `${RULE}: ${file}, \`${name}\` is a hook for tests. Reason given: "${reason}"`

  test('a new one gives a line with the file, the name and the reason', () =>
    blocks(change('', hook('Tests wait for it.')), line('Tests wait for it.')))

  test('another reason gives a new line, also where it changes further down', () =>
    Promise.all([
      blocks(change(hook('Old.'), hook('New.')), line('New.')),
      blocks(
        change(hook('Tests\n * wait.'), hook('Tests\n * run.')),
        line('Tests run.'),
      ),
    ]))

  test('the same reason for another export, or in another file, gives a line', () =>
    Promise.all([
      blocks(change(hook('Why.'), hook('Why.', 'hold')), line('Why.', 'hold')),
      blocks(
        change(hook('Why.'), '', {
          after: { 'src/queue.ts': '', 'src/other.ts': hook('Why.') },
        }),
        line('Why.', 'drain', 'src/other.ts'),
      ),
    ]))

  test('one that goes, stays, or moves with its file gives none', () =>
    Promise.all([
      passes(change(hook('Why.'), '')),
      passes(change(hook('Why.'), `${hook('Why.')}export const more = 1\n`)),
      passes({
        before: { ...adopted, 'src/queue.ts': hook('Why.') },
        move: [['src/queue.ts', 'src/late/queue.ts']],
      }),
      passes({
        before: { ...adopted, 'src/queue.ts': hook('Why.') },
        move: [['src/queue.ts', 'src/late/queue.ts']],
        after: { 'src/late/queue.ts': `${hook('Why.')}1\n` },
      }),
    ]))

  test('one that comes in from where the check reads none gives a line', () =>
    Promise.all(
      ['scripts/q.ts', 'src/test/q.ts', 'src/q.test.ts'].flatMap((from) =>
        ['', 'export const more = 1\n'].map((extra) =>
          blocks(
            {
              before: { ...adopted, [from]: hook('Why.') },
              move: [[from, 'src/q.ts']],
              after: extra ? { 'src/q.ts': hook('Why.') + extra } : {},
            },
            line('Why.', 'drain', 'src/q.ts'),
          ),
        ),
      ),
    ))

  const user = (from, what = '{ drain }') =>
    `import ${what} from '${from}'\n1\n`

  test('one that production imports lets nothing through, so it gives none', () =>
    Promise.all(
      [
        ['src/late/run.ts', user('#/queue')],
        ['src/late/run.ts', user('../queue.ts')],
        [
          'src/run.tsx',
          user('./queue', 'Kind, {\n  hold as h,\n  drain as d,\n}'),
        ],
        ['scripts/run.mjs', user('../src/queue.ts')],
        ['src/routes/api/test/run.ts', user('#/queue')],
      ].map(([file, text]) =>
        passes(
          change('', hook('Why.'), {
            after: { 'src/queue.ts': hook('Why.'), [file]: text },
          }),
        ),
      ),
    ))

  test('what only looks like a use in production changes nothing', () =>
    Promise.all(
      [
        ['src/run.test.ts', user('./queue')],
        ['src/test/run.ts', user('#/queue')],
        ['e2e/run.ts', user('../src/queue')],
        ['src/run.ts', user('./other')],
        ['src/run.ts', user('./queue', '{ hold }')],
        ['src/run.ts', user('./queue', 'type { drain }')],
        ['src/run.ts', user('./queue', '{ type drain }')],
        ['src/run.ts', `// ${user('./queue')}`],
        ['src/run.ts', `/*\n${user('./queue')}*/\n`],
        ['src/run.ts', `const text = \`\n${user('./queue')}\`\n`],
      ].map(([file, text]) =>
        blocks(
          {
            before: adopted,
            after: { 'src/queue.ts': hook('Why.'), [file]: text },
          },
          line('Why.'),
        ),
      ),
    ))

  test('an alias of tsconfig.json leads production and a test to the hook', () => {
    const aliased = {
      'tsconfig.base.json': `{
  // The compiler takes a comment, and a last comma.
  "compilerOptions": { "paths": { "@/*": ["./src/*"], "~queue": ["./src/queue.ts"], }, },
}`,
      'tsconfig.json': { extends: './tsconfig.base.json' },
      'src/uses.test.ts': `import { drain } from '@/queue'\n`,
    }
    const using = (text) => ({
      before: { ...adopted, ...aliased },
      after: { 'src/queue.ts': hook('Why.'), 'src/routes/run.ts': text },
    })
    return Promise.all([
      passes(using(user('@/queue'))),
      passes(using(user('~queue'))),
      passes(using(`import * as queue from '@/queue'\nqueue.drain\n`)),
      blocks(using(user('@/other')), line('Why.')),
      blocks(using(`// ${user('@/queue')}const drain = 1\n`), line('Why.')),
      blocks(
        using(`import * as queue from '@/queue'\nqueue.hold\n`),
        line('Why.'),
      ),
    ])
  })

  test('only one that a test imports is a hook, and gives a line', () => {
    const tested = (text) => ({
      before: { ...adopted, 'src/uses.test.ts': text },
      after: { 'src/queue.ts': hook('Why.') },
    })
    return Promise.all([
      ...[
        user('./queue'),
        `import * as queue from './queue'\nvi.spyOn(queue, 'drain')\n`,
        `const { drain } = await import('./queue')\n`,
        `const queue = await vi.importActual<typeof import('./queue')>('./queue')\nqueue.drain\n`,
      ].map((text) => blocks(tested(text), line('Why.'))),
      ...[
        '1\n',
        `// ${user('./queue')}`,
        `const text = 'drain'\n`,
        user('./other'),
        `import * as queue from './queue'\nvi.spyOn(queue, 'hold')\n`,
      ].map((text) => passes(tested(text))),
    ])
  })

  test('one that production no longer imports gives a line', () => {
    const before = {
      ...adopted,
      'src/queue.ts': hook('Why.'),
      'src/run.ts': user('./queue'),
    }
    return Promise.all([
      blocks({ before, after: { 'src/run.ts': '1\n' } }, line('Why.')),
      blocks({ before, remove: ['src/run.ts'] }, line('Why.')),
      blocks(
        { before, move: [['src/run.ts', 'src/test/run.ts']] },
        line('Why.'),
      ),
      passes({ before, move: [['src/run.ts', 'src/walk.ts']] }),
      passes({
        before: { ...before, 'src/walk.ts': user('./queue') },
        remove: ['src/run.ts'],
      }),
    ])
  })

  test('without the check, a tag gives none', () =>
    passes({ after: { 'src/queue.ts': hook('Why.') } }))

  test('what the check does not take as a hook gives none', () =>
    passes({
      before: adopted,
      after: {
        'src/a.ts': '/** @internal */\nexport const a = 1\n',
        'src/a.test.ts': hook('Why.'),
        'src/test/a.ts': hook('Why.'),
        'scripts/a.ts': hook('Why.'),
      },
    }))

  test('a change that takes the check in gives a line for each one there', async () => {
    const { blocked } = await listOf({
      before: { 'src/queue.ts': hook('Why.') },
      after: adopted,
    })
    assert.ok(blocked.includes(line('Why.')), blocked.join('\n'))
  })
})

describe('what the check for unused code lets through', () => {
  const [FILE, DEPENDENCY] = [
    'standards/unused-file',
    'standards/unused-dependency',
  ]
  const adopted = {
    '.standards-version': {
      ...BASE['.standards-version'],
      checks: { census: {}, loops: {}, dead: {} },
    },
    'standards/dead/check.json': {
      ...manifest('dead', []),
      rules: [
        { id: FILE, section: '2' },
        { id: DEPENDENCY, section: '2' },
        { id: 'standards/test-only-export', section: '11', takesHooks: true },
      ],
    },
  }
  const packageWith = (more) => ({
    'package.json': { ...BASE['package.json'], ...more },
  })
  const byName = (file) =>
    `${FILE}: ${file} is new, and the check counts it as used for its name`

  test('a new file that counts as used for its name gives a line', () =>
    blocks(
      {
        before: adopted,
        after: {
          'acme.config.js': 'export default 1\n',
          'src/index.ts': '1\n',
          'src/cli.mts': '1\n',
          'src/main.tsx': '1\n',
          'main.js': '1\n',
          // The check judges these.
          'src/acme.config.js': '1\n',
          'src/order/index.ts': '1\n',
          'acme.config.json': '{}\n',
        },
      },
      ...['acme.config.js', 'src/index.ts', 'src/cli.mts', 'src/main.tsx'].map(
        byName,
      ),
      byName('main.js'),
    ))

  test('one that was there, or that had such a name, gives none', () =>
    passes({
      before: { ...adopted, 'acme.config.js': '1\n', 'src/main.ts': '1\n' },
      move: [['src/main.ts', 'src/main.tsx']],
      after: { 'acme.config.js': '2\n' },
    }))

  test('a changed main, module or bin gives a line, and one that goes gives none', () =>
    Promise.all([
      blocks(
        {
          before: {
            ...adopted,
            ...packageWith({ main: 'src/a.ts', bin: { a: 'src/a.ts' } }),
          },
          after: packageWith({
            main: 'src/b.ts',
            module: 'src/c.ts',
            bin: { a: 'src/a.ts', b: 'src/d.ts' },
          }),
        },
        ...[
          ['main', 'src/b.ts'],
          ['module', 'src/c.ts'],
          ['bin', 'src/d.ts'],
        ].map(
          ([key, file]) =>
            `${FILE}: "${key}" in package.json now names ${file}, and the check counts it as used`,
        ),
      ),
      blocks(
        { before: adopted, after: packageWith({ bin: 'src/a.ts' }) },
        `${FILE}: "bin" in package.json now names src/a.ts, and the check counts it as used`,
      ),
      passes({
        before: { ...adopted, ...packageWith({ main: 'src/a.ts' }) },
        after: packageWith({}),
      }),
    ]))

  test('a new package in a list that the check does not judge gives a line', () =>
    blocks(
      {
        before: {
          ...adopted,
          ...packageWith({ peerDependencies: { old: '1' } }),
        },
        after: packageWith({
          dependencies: { judged: '1' },
          optionalDependencies: { fast: '1' },
          peerDependencies: { old: '2', kit: '1' },
        }),
      },
      `${DEPENDENCY}: package.json lists fast under optionalDependencies, and the check does not ask whether anything uses it`,
      `${DEPENDENCY}: package.json lists kit under peerDependencies, and the check does not ask whether anything uses it`,
    ))

  test('in a workspace, each package that the settings name is read', () => {
    const packages = standards({
      ...BASE['.standards.json'].checks,
      'import-loops': { packages: ['apps/web'] },
    })
    return blocks(
      {
        before: { ...adopted, ...packages, 'apps/web/package.json': {} },
        after: {
          'apps/web/src/main.ts': '1\n',
          'apps/web/package.json': { main: 'src/a.ts' },
        },
      },
      byName('apps/web/src/main.ts'),
      `${FILE}: "main" in apps/web/package.json now names src/a.ts, and the check counts it as used`,
    )
  })

  test('without the check, and where a change takes it in, what is there gives none', async () => {
    const files = {
      'acme.config.js': '1\n',
      ...packageWith({ main: 'src/a.ts' }),
    }
    await passes({ after: files })
    const { blocked } = await listOf({ before: files, after: adopted })
    assert.ok(!blocked.some((line) => line.includes(FILE)), blocked.join('\n'))
  })
})

describe('the baseline', () => {
  test('a count that rises, and a new place, are loosenings', () =>
    blocks(
      {
        after: {
          'standards-baseline.json': baseline({
            'src/a.ts': 3,
            'src/b.ts': 1,
            'src/c.ts#name': 1,
          }),
        },
      },
      'standards/old: src/a.ts, 1 more',
      'standards/old: src/c.ts#name, 1 more',
    ))

  test('a total that rises is one, also with no new place', () =>
    blocks(
      {
        after: {
          'standards-baseline.json': {
            ...BASE['standards-baseline.json'],
            adopted: { 'standards/old': 9 },
          },
        },
      },
      'standards/old: its total in standards-baseline.json went from 3 to 9',
    ))

  test('a count that falls is none', () =>
    passes({
      after: { 'standards-baseline.json': baseline({ 'src/a.ts': 1 }) },
    }))

  test('a renamed file keeps its entry, and gets no second one', async () => {
    const move = [['src/a.ts', 'src/moved.ts']]
    await passes({
      move,
      after: {
        'standards-baseline.json': baseline({
          'src/moved.ts': 2,
          'src/b.ts': 1,
        }),
      },
    })
    await blocks(
      {
        move,
        after: {
          'standards-baseline.json': baseline({
            'src/moved.ts': 3,
            'src/b.ts': 1,
          }),
        },
      },
      'standards/old: src/moved.ts, 1 more',
    )
  })

  // agent-files counts the files of a folder together, at the folder.
  test('a folder that moves whole keeps its entry, and no other one brings it', async () => {
    const lines = (word) => `${word} one\n${word} two\n${word} three\n`
    /** `move` takes the 2 of src/ui/ to `count` of src/views/. */
    const moved = ({ files, move, count = 2, more = {}, held = {} }) => ({
      before: {
        ...Object.fromEntries(files.map((file) => [file, lines(file)])),
        'standards-baseline.json': baseline({ 'src/ui/': 2, ...held }),
      },
      move,
      after: {
        ...more,
        'standards-baseline.json': baseline({ 'src/views/': count }),
      },
    })
    const agents = ['src/ui/AGENTS.md', 'src/views/AGENTS.md']
    const rule = ['src/ui/.claude/rules/a.md', 'src/views/.claude/rules/a.md']
    const [file, ruleFile] = [agents[0], rule[0]]
    const both = { files: [file, ruleFile], move: [agents, rule] }

    await passes(moved(both))
    await passes(moved({ files: [ruleFile], move: [rule] }))
    await passes(
      moved({ files: [file], move: [[file, 'src/views/CLAUDE.md']] }),
    )
    // A folder keeps its own entry when a file of another folder comes in.
    const own = 'src/views/CLAUDE.md'
    const held = { 'src/views/': 2 }
    await passes(moved({ files: [file, own], move: [agents], held }))
    await blocks(
      moved({ ...both, count: 3 }),
      'standards/old: src/views/, 1 more',
    )

    const text = lines('new')
    for (const change of [
      // A new file beside the ones that came, or a new link.
      { ...both, more: { 'src/views/CLAUDE.md': text } },
      { ...both, more: { 'src/views/CLAUDE.local.md': text } },
      { files: [file], move: [agents], more: { 'src/views/.claude': text } },
      // A file that stays behind, or goes.
      { files: [file, ruleFile], move: [rule] },
      { ...both, move: [rule], more: { [file]: 'x\n', [agents[1]]: text } },
      // Files of two folders, and files that are no agent file of the folder.
      {
        files: [file, 'src/db/CLAUDE.md'],
        move: [agents, ['src/db/CLAUDE.md', 'src/views/CLAUDE.md']],
      },
      { files: ['src/ui/b.ts'], move: [['src/ui/b.ts', 'src/views/b.ts']] },
      { files: [file], move: [[file, 'src/views/more/AGENTS.md']] },
    ])
      await blocks(moved(change), 'standards/old: src/views/, 2 more')
  })

  test('a rule taken out of the file is a loosening, since it is seeded anew', () =>
    blocks(
      {
        after: {
          'standards-baseline.json': { adopted: {}, seeded: {}, exempt: [] },
        },
      },
      /^standards\/old: gone from standards-baseline\.json/,
    ))

  test('a new exemption, one for more, and another reason are loosenings', async () => {
    const entry = {
      rule: 'standards/old',
      at: 'src/a.ts',
      reason: 'accepted: slow',
    }
    const withEntry = (more) => ({
      'standards-baseline.json': baseline({ 'src/a.ts': 2, 'src/b.ts': 1 }, [
        { ...entry, ...more },
      ]),
    })
    const withKinds = (...reasons) => ({
      'standards-baseline.json': baseline(
        { 'src/b.ts': 1 },
        reasons.map((reason) => ({ ...entry, reason })),
      ),
    })
    await blocks(
      { after: withEntry() },
      'standards/old: src/a.ts, new exemption. Reason given: "accepted: slow"',
    )
    const before = withEntry()
    await blocks(
      { before, after: withEntry({ count: 2 }) },
      /src\/a\.ts, exemption for 1 more/,
    )
    for (const reasons of [
      ['accepted: slow', 'slow'],
      ['slow', 'accepted: slow'],
    ])
      await blocks(
        { after: withKinds(...reasons) },
        /Reason given: ".*slow; .*slow"\. Nobody can approve it until/,
      )
    await blocks(
      { before, after: withEntry({ reason: 'other' }) },
      /exemption with another reason\. Reason given: "other"\. Nobody can approve it until/,
    )
    await passes({
      before,
      after: { 'standards-baseline.json': BASE['standards-baseline.json'] },
    })
  })
})

describe('comments that silence a tool', () => {
  const RULE = 'no-console'
  const NO_KIND =
    ' Nobody can approve it until the reason starts with "false alarm: " or "accepted: "'
  const ORDER = 'src/order/order.ts'
  const SALE = 'src/sale/sale.ts'
  const next = (reason, rule = RULE) =>
    `// eslint-disable-next-line ${rule} -- accepted: ${reason}`
  const list = ({ name = 'listFor', comment, code = 'ownerId: input.id,' }) =>
    `export async function ${name}({ context, input }) {
  await mayPick(context)
  return listOrders({
    ${comment ?? '// The scope.'}
    ${code}
  })
}
`
  const CHECKED = list({ comment: next('mayPick above') })
  const line = ({
    rule = RULE,
    file = ORDER,
    where = 'listFor > return listOrders({',
    code = 'ownerId: input.id,',
    what = `on \`${code}\``,
    reason = 'accepted: mayPick above',
  }) =>
    `${rule}: ${file}, a comment${where ? ` in \`${where}\`` : ''} silences it ${what}. ${reason ? `Reason given: "${reason}"` : 'It gives no reason'}${/^(accepted|false alarm): /.test(reason) ? '' : `.${NO_KIND}`}`
  const LINE = line({})
  const change = (before, after, more) => ({ before, after, ...more })

  test('a new one gives its file, its place, its code and its reason', async () => {
    await blocks(change({}, { [ORDER]: CHECKED }), LINE)
    await blocks(change({ [ORDER]: list({}) }, { [ORDER]: CHECKED }), LINE)
    // Each form that ESLint reads.
    for (const text of [
      `f(\n  ownerId: input.id, // eslint-disable-line ${RULE} -- accepted: mayPick above\n  1,\n)\n`,
      `f({\n  /* eslint-disable-next-line ${RULE} --- accepted: mayPick above */\n  ownerId: input.id,\n})\n`,
      `f({\n  /*\n   eslint-disable-next-line\n   ${RULE} -- accepted: mayPick above */\n  ownerId: input.id,\n})\n`,
      `f({//eslint-disable-next-line ${RULE} -- accepted: mayPick above\r\n  ownerId: input.id,\r\n})\r\n`,
      `f({// eslint-disable-next-line ${RULE} -- accepted: mayPick above\u2028  ownerId: input.id,\n})\n`,
    ]) {
      const { blocked } = await listOf(change({}, { [ORDER]: text }))
      assert.equal(blocked.length, 1, text)
      assert.match(blocked[0], /^no-console: src\/order\/order\.ts, /, text)
      assert.match(
        blocked[0],
        /ownerId: input\.id,.*"accepted: mayPick above"$/,
        text,
      )
    }
  })

  test('each tool of the stack has its own words', async () => {
    const f = 'f()'
    for (const [text, expected, file = ORDER] of [
      [
        `/* eslint-disable */\n${f}\n`,
        {
          rule: 'every lint rule',
          what: 'for the rest of the file',
          reason: '',
        },
      ],
      [
        `/* eslint-disable no-var, no-console -- old\n * code */\n${f}\n/* eslint-enable */\n`,
        {
          rule: 'no-var, no-console',
          what: 'for the 1 lines down to its end',
          reason: 'old code',
        },
      ],
      [
        `/* eslint no-var: "off" -- old code */\n${f}\n`,
        {
          rule: 'no-var: "off"',
          what: 'for the whole file',
          reason: 'old code',
        },
      ],
      [
        `// eslint-disable-next-line\n${f}\n`,
        { rule: 'every lint rule', code: f, reason: '' },
      ],
      [
        `// oxlint-disable-next-line no-var -- old code\n${f}\n`,
        { rule: 'no-var', code: f, reason: 'old code' },
      ],
      [
        `// @ts-expect-error -- the types lag\n${f}\n`,
        { rule: '@ts-expect-error', code: f, reason: 'the types lag' },
      ],
      [
        `// @ts-expect-error: the types lag\n${f}\n`,
        { rule: '@ts-expect-error', code: f, reason: 'the types lag' },
      ],
      [
        `/* Old.\n * @ts-ignore the types lag */\n${f}\n`,
        { rule: '@ts-ignore', code: f, reason: 'the types lag' },
      ],
      [
        `// @ts-nocheck\n${f}\n`,
        { rule: '@ts-nocheck', what: 'for the whole file', reason: '' },
      ],
      [
        `// A table reads better.\n// prettier-ignore\n${f}\n`,
        { rule: 'prettier-ignore', code: f, reason: 'A table reads better.' },
      ],
      [
        `/* v8 ignore next -- never runs here */\n${f}\n`,
        { rule: 'v8 ignore next', code: f, reason: 'never runs here' },
      ],
      [
        `/* v8 ignore next -- false alarm: it runs */ ${f}\n`,
        { rule: 'v8 ignore next', code: f, reason: 'false alarm: it runs' },
      ],
      [
        `/* istanbul ignore file */\n${f}\n`,
        {
          rule: 'istanbul ignore file',
          what: 'for the whole file',
          reason: '',
        },
      ],
      [
        `/* v8 ignore start */\n${f}\n/* v8 ignore stop */\n`,
        {
          rule: 'v8 ignore start',
          what: 'for the 1 lines down to its end',
          reason: '',
        },
      ],
      [
        `/* stylelint-disable-next-line no-empty -- a hook */\n.a {\n}\n`,
        { rule: 'no-empty', code: '.a { }', reason: 'a hook' },
        'src/a.css',
      ],
      [
        `<!-- prettier-ignore -->\n| a | b |\n`,
        { rule: 'prettier-ignore', code: '| a | b |', reason: '' },
        'docs/a.md',
      ],
      [
        `# prettier-ignore\na:   1\n`,
        { rule: 'prettier-ignore', code: 'a: 1', reason: '' },
        'a.yaml',
      ],
      [
        `import os  # noqa: F401 used by a plugin\n`,
        { rule: 'noqa: F401', code: 'import os', reason: 'used by a plugin' },
        'app/a.py',
      ],
      [
        `a = f()  # pyright: ignore[reportAny]  # no stubs\n`,
        {
          rule: 'pyright: ignore[reportAny]',
          code: 'a = f()',
          reason: 'no stubs',
        },
        'app/a.py',
      ],
      [
        `a = f()  # type: ignore[arg-type]  # accepted: no stubs\n`,
        {
          rule: 'type: ignore[arg-type]',
          code: 'a = f()',
          reason: 'accepted: no stubs',
        },
        'app/a.py',
      ],
      [
        `eval(x)  # NOQA: S307 -- accepted: our own text\n`,
        {
          rule: 'NOQA: S307',
          code: 'eval(x)',
          reason: 'accepted: our own text',
        },
        'app/a.py',
      ],
      [
        `def f():  # pragma no cover\n    pass\n`,
        { rule: 'pragma no cover', code: 'def f(): pass', reason: '' },
        'app/a.py',
      ],
      [
        `# ruff: noqa: F401, E402 -- accepted: exports\nimport os\n`,
        {
          rule: 'ruff: noqa: F401, E402',
          what: 'for the whole file',
          reason: 'accepted: exports',
        },
        'app/a.py',
      ],
      [
        `# accepted: no stubs\n# pyright: reportMissingImports=false, reportAny=none\nimport os\n`,
        {
          rule: 'pyright: reportMissingImports=false, reportAny=none',
          what: 'for the whole file',
          reason: 'accepted: no stubs',
        },
        'app/a.py',
      ],
      [
        `# type: ignore\nimport os\n`,
        {
          rule: 'type: ignore',
          what: 'for its own line only, or the whole file',
          reason: '',
        },
        'app/a.py',
      ],
      [
        `# pyright: strict, reportAny=false\nimport os\n`,
        {
          rule: 'pyright: strict, reportAny=false',
          what: 'for the whole file',
          reason: '',
        },
        'app/a.py',
      ],
      [
        `# mypy: disable-error-code="a, b", ignore-errors # accepted: old\nimport os\n`,
        {
          rule: 'mypy: disable-error-code="a, b", ignore-errors',
          what: 'for the whole file',
          reason: 'accepted: old',
        },
        'app/a.py',
      ],
      [
        `# ruff: disable[E501] accepted: a table\na = 1\n# ruff: enable[E501]\n`,
        {
          rule: 'E501',
          what: 'for the 1 lines down to its end',
          reason: 'accepted: a table',
        },
        'app/a.py',
      ],
      [
        `// biome-ignore lint/style/noVar lint/a11y: accepted: old\n${f}\n`,
        {
          rule: 'lint/style/noVar, lint/a11y',
          code: f,
          reason: 'accepted: old',
        },
      ],
      [
        `// biome-ignore-start lint/style/noVar: accepted: old\n${f}\n// biome-ignore-end lint/style/noVar: old\n${f}\n`,
        {
          rule: 'lint/style/noVar',
          what: 'for the 1 lines down to its end',
          reason: 'accepted: old',
        },
      ],
      [
        `// biome-ignore-all lint/style/noVar: accepted: old\n${f}\n`,
        {
          rule: 'lint/style/noVar',
          what: 'for the whole file',
          reason: 'accepted: old',
        },
      ],
      [
        `// prettier-ignore\n{ "a": 1 }\n`,
        { rule: 'prettier-ignore', code: '{ "a": 1 }', reason: '' },
        'a.jsonc',
      ],
      [
        `/* The types lag\n   @ts-ignore */\n${f}\n`,
        { rule: '@ts-ignore', code: f, reason: '' },
      ],
      [
        `/* node:coverage disable */\n${f}\n${f}\n/* node:coverage enable */\n`,
        {
          rule: 'node:coverage disable',
          what: 'for the 2 lines down to its end',
          reason: '',
        },
      ],
      [
        `import os  # noqa: F401, E402 accepted: a plugin\n`,
        {
          rule: 'noqa: F401, E402',
          code: 'import os',
          reason: 'accepted: a plugin',
        },
        'app/a.py',
      ],
      [
        `# ruff: noqa\nimport os\n`,
        { rule: 'ruff: noqa', what: 'for the whole file', reason: '' },
        'app/a.py',
      ],
    ])
      await blocks(
        change({}, { [file]: text }),
        line({ file, where: '', ...expected }),
      )
  })

  test('two of them on one line of code each have their own reason', () =>
    blocks(
      change(
        {},
        {
          [ORDER]:
            '// The types lag.\n// @ts-expect-error\n// prettier-ignore\nf( 1 )\n',
        },
      ),
      line({
        rule: '@ts-expect-error',
        where: '',
        code: 'f( 1 )',
        reason: 'The types lag.',
      }),
      line({
        rule: 'prettier-ignore',
        where: '',
        code: 'f( 1 )',
        reason: '',
      }),
    ))

  test('the code is the one that the tool passes over', async () => {
    // The code behind the comment is not on the next line.
    await blocks(
      change(
        {},
        {
          [ORDER]: `/* eslint-disable-next-line ${RULE} -- accepted: a */ safe()\nrisky()\n`,
        },
      ),
      line({ where: '', code: 'risky()', reason: 'accepted: a' }),
    )
    await blocks(
      change(
        {},
        {
          [ORDER]: `// @ts-ignore -- accepted: a\n\n// The types lag.\nrisky()\n`,
        },
      ),
      line({
        rule: '@ts-ignore',
        where: '',
        code: 'risky()',
        reason: 'accepted: a',
      }),
    )
    // Another rule, or another tool, does not end a part.
    const start = `/* eslint-disable ${RULE}, no-var -- accepted: a */\nf()\n`
    const rest = { where: '', what: 'for the rest of the file' }
    await blocks(
      change(
        {},
        {
          [ORDER]: `${start}/* stylelint-enable */\n/* eslint-enable no-var */\ng()\n`,
        },
      ),
      line({ ...rest, reason: 'accepted: a' }),
      line({
        rule: 'no-var',
        where: '',
        what: 'for the 2 lines down to its end',
        reason: 'accepted: a',
      }),
    )
    // Two in one expression do not hold each other's words.
    const two = (reason) =>
      `foo(\n  ${next('one')}\n  a,\n  ${next(reason, 'no-var')}\n  b,\n)\n`
    await blocks(
      change({ [ORDER]: two('two') }, { [ORDER]: two('three') }),
      line({
        rule: 'no-var',
        where: '',
        code: 'foo( a, b, )',
        reason: 'accepted: three',
      }),
    )
    await blocks(
      change(
        {},
        { [ORDER]: `<a>\n  {/* prettier-ignore */}\n  <b />\n</a>\n` },
      ),
      line({
        rule: 'prettier-ignore',
        where: '',
        code: '<a> <b />',
        reason: '',
      }),
    )
  })

  test('a line that hides a secret from gitleaks is not shown', async () => {
    const secret = await listOf(
      change(
        {},
        {
          [ORDER]: `const keys = [\n  { key: 's3cret', // gitleaks:allow\n    // @ts-expect-error -- accepted: b\n    at: 1 },\n]\n// @ts-expect-error -- accepted: a\nconst k = 's3cret' // gitleaks:allow\nf(/* a gitleaks:allow */ 's3cret')\n`,
        },
      ),
    )
    assert.equal(secret.blocked.length, 5, secret.blocked.join('\n'))
    assert.doesNotMatch(secret.blocked.join(''), /s3cret/)
    const { blocked } = await listOf(
      change(
        {},
        {
          'config/a.toml': 'key = "s3cret-value" # gitleaks:allow for a test\n',
        },
      ),
    )
    assert.equal(blocked.length, 1)
    assert.match(
      blocked[0],
      /^gitleaks:allow: config\/a\.toml, .* on `a line that is not shown \(content \w+\)`\. Reason given: "for a test"\. Nobody/,
    )
    assert.doesNotMatch(blocked.join(''), /s3cret/)
  })

  test('another reason, another rule and other code are new ones', async () => {
    const before = { [ORDER]: CHECKED }
    await blocks(
      change(before, { [ORDER]: list({ comment: next('the job signs it') }) }),
      line({ reason: 'accepted: the job signs it' }),
    )
    await blocks(
      change(before, {
        [ORDER]: list({ comment: next('mayPick above', `${RULE}, no-var`) }),
      }),
      line({ rule: 'no-var' }),
    )
    await blocks(
      change(before, {
        [ORDER]: list({
          comment: next('mayPick above'),
          code: 'ownerId: input.other,',
        }),
      }),
      line({ code: 'ownerId: input.other,' }),
    )
    // On each line of the expression around it.
    const long = (key) =>
      list({
        comment: next('mayPick above'),
        code: `ownerId: normalizeAccountId(\n      input.${key},\n    ),`,
      })
    await blocks(
      change({ [ORDER]: long('id') }, { [ORDER]: long('other') }),
      line({ code: 'ownerId: normalizeAccountId( input.other, ),' }),
    )
    const chosen = (check) =>
      list({
        comment: `ownerId: ${check}`,
        code: `  ${next('isAdmin decides')}\n      ? input.id\n      : context.userId,`,
      })
    await blocks(
      change(
        { [ORDER]: chosen('isAdmin(context)') },
        { [ORDER]: chosen('true') },
      ),
      line({
        code: 'ownerId: true ? input.id : context.userId,',
        reason: 'accepted: isAdmin decides',
      }),
    )
    // The reason in the comment above it.
    const table = (reason) => `// ${reason}\n// prettier-ignore\nf( 1 )\n`
    await blocks(
      change({ [ORDER]: table('A table.') }, { [ORDER]: table('Nicer.') }),
      line({
        rule: 'prettier-ignore',
        where: '',
        code: 'f( 1 )',
        reason: 'Nicer.',
      }),
    )
    // One that now silences the rest of the file.
    const part = `/* eslint-disable ${RULE} -- a tool prints */\nf()\n`
    await blocks(
      change(
        { [ORDER]: `${part}/* eslint-enable */\ng()\n` },
        { [ORDER]: `${part}g()\n` },
      ),
      line({
        where: '',
        what: 'for the rest of the file',
        reason: 'a tool prints',
      }),
    )
  })

  const other = `export function other() {
  return 1
}
`
  test('one that was there, or only moves, is none', async () => {
    const before = { [ORDER]: CHECKED }
    // Lines above it, below it, and right next to what it covers.
    await passes(
      change(before, {
        [ORDER]: `import { a } from './a'\n\n${list({ name: 'other' })}${CHECKED}`,
      }),
    )
    const more = CHECKED.replace('id,\n', 'id,\n    status: input.status,\n')
    await passes(change({ [ORDER]: more }, before))
    await passes(change(before, { [ORDER]: more }))
    await passes(
      change(before, { [ORDER]: CHECKED.replace('await', 'log()\n  await') }),
    )
    // In a long part whose other lines change.
    const long = (last) =>
      `${next('a tool prints')}\nexport const steps = [\n${'  1,\n'.repeat(9)}  ${last},\n]\n`
    await passes(change({ [ORDER]: long(2) }, { [ORDER]: long(3) }))
    // With another indentation, in a function that changes too.
    await passes(
      change(before, {
        [ORDER]: CHECKED.replace('  return', '  log()\n  return').replaceAll(
          '  ',
          '\t',
        ),
      }),
    )
    // With its file, which also changes, and with the folder of its app.
    const file = `${CHECKED}${'export const a = 1\n'.repeat(20)}`
    await passes(
      change(
        { [ORDER]: file },
        { [SALE]: `${file}export const b = 2\n` },
        { remove: [ORDER] },
      ),
    )
    const { blocked } = await listOf({
      before,
      move: [...Object.keys(BASE), ORDER]
        .filter((name) => !name.startsWith('.github/'))
        .map((name) => [name, `apps/web/${name}`]),
    })
    assert.deepEqual(
      blocked.filter((one) => one.includes(ORDER)),
      [],
    )
    // With its function, whatever stands next to it there, and whatever its name is.
    const twin = CHECKED.replace('await mayPick', 'await mayAlsoPick').replace(
      'listFor',
      'listTwin',
    )
    const atMargin = CHECKED.replace('  await', '  log()\n// Members.\n  await')
    for (const [from, to, moved] of [
      [`${CHECKED}${other}`, other, CHECKED],
      [atMargin, other, atMargin],
      [`${CHECKED}${twin}`, twin, CHECKED.replace('listFor', 'listOf')],
      // While another one with the same words changes.
      [`${twin}${CHECKED}`, CHECKED.replace('await', 'log()\n  await'), twin],
    ])
      await passes(
        change(
          { [ORDER]: from, [SALE]: other },
          { [ORDER]: to, [SALE]: `${other}${moved}` },
        ),
      )
    // One that goes, and one that names a rule less.
    await passes(change(before, { [ORDER]: list({}) }))
    await passes(
      change(
        {
          [ORDER]: list({ comment: next('mayPick above', `${RULE}, no-var`) }),
        },
        before,
      ),
    )
  })

  test('its place is found in any layout of the formatter', async () => {
    // A head over several lines, with a comment further out.
    await blocks(
      change(
        {},
        {
          [ORDER]: `export async function listFor({
  context,
  input,
}: Args) {
  if (input.id) {
    await mayPick(context)
  } else {
// Not reached by the page.
    return list({
      ${next('mayPick above')}
      ownerId: input.id,
    })
  }
}
`,
        },
      ),
      line({ where: 'listFor > if (input.id) { > return list({' }),
    )
    await blocks(
      change(
        {},
        {
          [ORDER]: list({
            comment: next('mayPick above'),
            code: 'ownerId: pick(\n\n      input.id,\n    ),',
          }),
        },
      ),
      line({ code: 'ownerId: pick( input.id, ),' }),
    )
  })

  test('the same words for other code are a new one', async () => {
    const before = { [ORDER]: CHECKED }
    const copy = `${CHECKED}${list({ name: 'other', comment: next('mayPick above') })}`
    const second = line({ where: 'other > return listOrders({' })
    await blocks(change(before, { [ORDER]: copy }), second)
    await blocks(change({}, { [ORDER]: copy }), LINE, second)
    const twice = CHECKED.replace(
      '  return',
      `${CHECKED.slice(CHECKED.indexOf('  return'), -2)}  return`,
    )
    await blocks(change({}, { [ORDER]: twice }), `${LINE} (2 comments)`)
    // A file that only gets another name keeps its own.
    await blocks(
      change(
        before,
        { [SALE]: `export const b = 2\n${CHECKED}` },
        { move: [[ORDER, 'src/order/orders.ts']] },
      ),
      line({ file: SALE }),
    )
    // One for a whole file stays with its file.
    const whole = '/* eslint-disable no-var -- accepted: old code */\nf()\n'
    await blocks(
      change(
        { [ORDER]: `${whole}g()\n`, [SALE]: 'h()\n' },
        { [ORDER]: 'f()\ng()\n', [SALE]: `${whole}h()\n` },
      ),
      line({
        rule: 'no-var',
        file: SALE,
        where: '',
        what: 'for the rest of the file',
        reason: 'accepted: old code',
      }),
    )
  })

  test('one for several lines is a new one when it holds more', async () => {
    const block = (inside, after) =>
      `/* eslint-disable ${RULE} -- accepted: old */\n${inside}/* eslint-enable */\n${after}`
    const change1 = (from, to) => change({ [ORDER]: from }, { [ORDER]: to })
    const wide = line({
      where: '',
      what: 'for the 2 lines down to its end',
      reason: 'accepted: old',
    })
    await blocks(
      change1(block('f()\n', 'g()\n'), block('f()\ng()\n', '')),
      wide,
    )
    await passes(change1(block('f()\ng()\n', ''), block('f()\n', 'g()\n')))
    await passes(change1(block('f()\n', 'g()\n'), block('\tf()\n', 'h()\n')))
    // One that counts lines names their content.
    const next3 = (inside) =>
      `/* c8 ignore next 3 -- accepted: old */\n${inside}g()\n`
    const lines3 =
      /^c8 ignore next 3: .* silences it for the next 3 lines \(content \w+\)/
    await blocks(change1('', next3('f()\n')), lines3)
    await blocks(change1(next3('f()\n'), next3('h()\n')), lines3)
    await passes(change1(next3('f()\n'), `${next3('f()\n')}\nmore()\n`))
  })

  test('one that moves with its code gives a note for the reviewer', async () => {
    const noteOf = async (after) => {
      const { blocked, notes } = await listOf(
        change({ [ORDER]: CHECKED, [SALE]: other }, after),
      )
      assert.deepEqual(blocked, [])
      return notes
    }
    const wrapped = CHECKED.replace('listFor', 'listAll')
    assert.deepEqual(await noteOf({ [ORDER]: wrapped }), [
      `no-console: a comment moved with its code from \`listFor > return listOrders({\` in ${ORDER} to \`listAll > return listOrders({\` in ${ORDER}. Read whether its reason still holds there: "accepted: mayPick above"`,
    ])
    const [note] = await noteOf({
      [ORDER]: 'export {}\n',
      [SALE]: `${other}${CHECKED}`,
    })
    assert.match(note, new RegExp(`in ${ORDER} to .* in ${SALE}\\.`))
    assert.deepEqual(await noteOf({ [ORDER]: `${other}${CHECKED}` }), [])
  })

  test('one that goes to code that was there is a new one', async () => {
    for (const [first, second, where] of [
      ['async function mine(input) {', '}\nasync function any(input) {', 'any'],
      [
        'const Route = create({\n  GET: async (input) => {',
        '  },\n  POST: async (input) => {',
        'Route > POST',
      ],
      [
        "app.get('/mine', async (input) => {",
        "app.post('/any', async (input) => {",
        "app.post('/any', async (input) => {",
      ],
      [
        'class A {\n  *listMine(input) {',
        '  }\n  *listAny(input) {',
        'A > *listAny(input) {',
      ],
      [
        "const tools = [\n  {\n    id: 'mine',\n    run: async ({ input }) => {",
        "    },\n  },\n  {\n    id: 'any',\n    run: async ({ input }) => {",
        "tools > { id: 'any', > run",
      ],
    ]) {
      const body = (comment) =>
        `\n      f({\n        ${comment}\n        ownerId: input.id,\n      })\n`
      const file = (mine, any) =>
        `${first}\n      await mayPick()${body(mine)}${second}${body(any)}`
      const from = file(next('mayPick above'), '// The scope.')
      const expected = [line({ where: `${where} > f({` })]
      for (const to of [
        file('// The scope.', next('mayPick above')),
        // Also when the code that it stood on goes.
        `${first}\n${second}${body(next('mayPick above'))}`,
      ]) {
        const { blocked } = await listOf(
          change({ [ORDER]: from }, { [ORDER]: to }),
        )
        assert.deepEqual(blocked, expected)
      }
      const { blocked } = await listOf(
        change(
          { [ORDER]: `${from}${'// A line.\n'.repeat(20)}` },
          {
            [SALE]: `${file('// The scope.', next('mayPick above'))}${'// A line.\n'.repeat(20)}`,
          },
          { remove: [ORDER] },
        ),
      )
      assert.deepEqual(blocked, [line({ file: SALE, where: `${where} > f({` })])
    }
  })

  test('nothing in the change hides one', async () => {
    const code = 'ownerId: input.id,'
    // Text that only looks like such a comment, before it.
    for (const text of [
      `// see /* eslint-disable-line no-var\n${CHECKED}/* end */\n`,
      `f({\n  a: '// eslint-disable-line x', ${code} // eslint-disable-line ${RULE} -- accepted: mayPick above\n})\n`,
    ]) {
      const { blocked } = await listOf(change({}, { [ORDER]: text }))
      assert.ok(
        blocked.some((one) =>
          /^no-console: .*ownerId: input\.id,.*"accepted: mayPick above"$/.test(
            one,
          ),
        ),
        text,
      )
    }
    // An attribute that takes the code for a picture, and a name that git reads as a rule.
    const [checks, open] = ['  await mayPick()\n', ''].map(
      (check, i) => (comment) =>
        `function f${i}() {\n${check}  g({\n    ${comment}\n    ${code}\n  })\n}\n`,
    )
    const from = `${checks(next('mayPick above'))}${open('// The scope.')}`
    const to = `${checks('// The scope.')}${open(next('mayPick above'))}`
    for (const [file, more] of [
      [ORDER, { '.gitattributes': '*.ts binary\n' }],
      [':!order.ts', {}],
    ])
      await blocks(
        change({ [file]: from }, { [file]: to, ...more }),
        line({ file, where: 'f1 > g({' }),
      )
    // A name that a generator would give.
    await blocks(
      change({}, { 'src/order/order.gen.ts': CHECKED }),
      line({ file: 'src/order/order.gen.ts' }),
    )
    // A folder that says it is an app of its own.
    await blocks(
      change({}, { [ORDER]: CHECKED, 'src/order/.standards-version': {} }),
      LINE,
    )
  })

  test('a submodule with the name of a script is no file', async () => {
    const dir = repository(change({}, { [ORDER]: CHECKED }))
    const commit = git(dir, 'rev-parse', 'HEAD')
    git(
      dir,
      'update-index',
      '--add',
      '--cacheinfo',
      `160000,${commit},vendor/three.js`,
    )
    git(dir, 'commit', '-qm', 'A submodule')
    const { blocked } = await between(dir, 'main', 'change')
    assert.deepEqual(blocked, [LINE])
  })

  test('what silences nothing, and what a program writes, are none', async () => {
    for (const comment of [
      '// The rule no-console -- mayPick above',
      '// See eslint-disable-next-line in the docs.',
      '/* eslint is the linter */',
      '/* eslint-enable */',
      '// @ts-check',
      '// @vitest-environment jsdom',
      '/* node:coverage enable */',
      '/* v8 is an engine */',
    ])
      await passes(change({}, { [ORDER]: list({ comment }) }))
    await passes(
      change(
        {},
        {
          'src/routeTree.gen.ts': '/* eslint-disable */\n// @ts-nocheck\n',
          'docs/lint.md': `Write \`${next('why')}\`.\n\n${CHECKED}`,
          'public/a.png': 'gitleaks:allow',
          'app/a.py': '# pyright: strict\n# pyright: reportAny=true\n',
        },
      ),
    )
    // The release answers for the files of the standard.
    const text = readFileSync(
      join(ROOT, 'checks/tanstack-lint/index.mjs'),
      'utf8',
    )
    assert.match(text, /\/\/ eslint-disable-next-line/)
    const { blocked } = await listOf(
      change({}, { 'standards/loops/index.mjs': text }),
    )
    assert.deepEqual(blocked, [])
  })

  test('in a repository with two apps, the line has the path of the file', () => {
    const second = Object.fromEntries(
      Object.entries(BASE)
        .filter(([file]) => !file.startsWith('.github/'))
        .map(([file, text]) => [`apps/two/${file}`, text]),
    )
    return blocks(
      change(second, { [`apps/two/${ORDER}`]: CHECKED }),
      line({ file: `apps/two/${ORDER}` }),
    )
  })
})

describe('the lists of what a tool passes over', () => {
  test('a new entry gives a line, with the reason above it', async () => {
    for (const file of [
      '.prettierignore',
      '.gitleaksignore',
      'apps/web/.eslintignore',
      '.stylelintignore',
    ])
      await blocks(
        {
          before: { [file]: '# The build.\ndist\n' },
          after: {
            [file]:
              '# The build.\ndist\ncoverage\n\n# A partner\n# writes it.\nvendor/a.ts\n\nold.ts\n!old.ts\n',
          },
        },
        `${file} passes over \`coverage\`. Reason given: "The build."`,
        `${file} passes over \`vendor/a.ts\`. Reason given: "A partner writes it."`,
        `${file} passes over \`old.ts\`. It gives no reason`,
      )
    await blocks(
      { after: { '.prettierignore': 'dist\n' } },
      '.prettierignore passes over `dist`. It gives no reason',
    )
  })

  test('another reason is a new line, and an entry that goes is none', async () => {
    const before = { '.prettierignore': '# The build.\ndist\n\nold.ts\n' }
    await blocks(
      {
        before,
        after: { '.prettierignore': '# It is slow.\ndist\n\nold.ts\n' },
      },
      '.prettierignore passes over `dist`. Reason given: "It is slow."',
    )
    await passes({ before, after: { '.prettierignore': 'old.ts\n' } })
    await blocks(
      {
        before,
        move: [['.prettierignore', 'web/.prettierignore']],
        after: {
          'web/.prettierignore':
            '# The build.\ndist\n# It is old.\na.ts\n\nold.ts\n',
        },
      },
      'web/.prettierignore passes over `a.ts`. Reason given: "It is old."',
    )
    await passes({ before, remove: ['.prettierignore'] })
    // One that took a path back out of the list.
    await blocks(
      {
        before: { '.prettierignore': 'docs\n!docs/a.md\n' },
        after: { '.prettierignore': 'docs\n' },
      },
      '.prettierignore no longer holds `!docs/a.md`',
    )
  })

  test("ESLint's own list of old findings may only shrink", async () => {
    const file = 'eslint-suppressions.json'
    const counts = (all) => ({
      'src/a.ts': Object.fromEntries(
        Object.entries(all).map(([rule, count]) => [rule, { count }]),
      ),
    })
    const before = { [file]: counts({ 'no-var': 2 }) }
    await blocks(
      { before, after: { [file]: counts({ 'no-var': 3, 'no-console': 1 }) } },
      `no-var: src/a.ts, 1 more in ${file}, which holds no reason`,
      `no-console: src/a.ts, 1 more in ${file}, which holds no reason`,
    )
    await passes({ before, after: { [file]: counts({ 'no-var': 1 }) } })
    // It follows a file that gets another name.
    const renamed = { 'src/c.ts': before[file]['src/a.ts'] }
    await passes({
      before,
      move: [['src/a.ts', 'src/c.ts']],
      after: { [file]: renamed },
    })
    await blocks(
      { before, after: { [file]: renamed } },
      `no-var: src/c.ts, 2 more in ${file}, which holds no reason`,
    )
    await passes({
      before: {
        [`web/${file}`]: before[file],
        'web/src/a.ts': 'export const web = 1\n',
      },
      move: [['web/src/a.ts', 'web/src/c.ts']],
      after: { [`web/${file}`]: renamed },
    })
    await blocks(
      { after: before },
      /^eslint-suppressions\.json is new, and lets through what it lists \(content \w+\)$/,
    )
  })

  test('so may the list of accessibility faults', async () => {
    const file = 'a11y-exemptions.json'
    const page = { path: '/orders', rule: 'label', reason: 'a widget' }
    const before = { [file]: { tokens: [], pages: [page] } }
    await blocks(
      {
        before,
        after: {
          [file]: {
            tokens: [{ pair: 'muted' }],
            pages: [{ ...page, reason: 'slow' }],
          },
        },
      },
      `${file} has a new or changed entry in tokens: {"pair":"muted"}. It gives no reason`,
      `${file} has a new or changed entry in pages: {"path":"/orders","rule":"label"}. Reason given: "slow"`,
    )
    await passes({ before, after: { [file]: { tokens: [], pages: [] } } })
  })

  test('a config of gitleaks gives a line, because it can hold an allowlist', () =>
    blocks(
      { after: { '.gitleaks.toml': '[allowlist]\npaths = ["a"]\n' } },
      /^\.gitleaks\.toml changed, and it can hold an allowlist \(content \w+\)$/,
    ))

  test('a file that becomes such a list brings each of its entries', async () => {
    const entries = 'src/\n'
    await blocks(
      {
        before: { 'docs/paths.txt': entries },
        move: [['docs/paths.txt', '.eslintignore']],
      },
      '.eslintignore passes over `src/`. It gives no reason',
    )
    await blocks(
      {
        before: { '.prettierignore': entries },
        move: [['.prettierignore', '.eslintignore']],
      },
      '.eslintignore passes over `src/`. It gives no reason',
    )
    const inPackage = { before: { 'packages/a/.prettierignore': entries } }
    // For the whole repository, where it was for one package.
    await blocks(
      {
        ...inPackage,
        move: [['packages/a/.prettierignore', '.prettierignore']],
      },
      '.prettierignore passes over `src/`. It gives no reason',
    )
    await passes({
      ...inPackage,
      move: [['packages/a/.prettierignore', 'apps/a/.prettierignore']],
    })
    await blocks(
      {
        before: { ...inPackage.before, 'packages/b/index.ts': 'f()\n' },
        move: [['packages/a/.prettierignore', 'packages/b/.prettierignore']],
      },
      'packages/b/.prettierignore passes over `src/`. It gives no reason',
    )
    const secrets = { before: { 'packages/a/.gitleaks.toml': 'x = 1\n' } }
    await passes({
      ...secrets,
      move: [['packages/a/.gitleaks.toml', 'apps/a/.gitleaks.toml']],
    })
    await blocks(
      {
        ...secrets,
        move: [['packages/a/.gitleaks.toml', '.gitleaks.toml']],
      },
      /^\.gitleaks\.toml changed, and it can hold an allowlist/,
    )
  })

  test('an entry that goes behind the one that it undoes', async () => {
    const list = (...entries) => ({
      '.prettierignore': `${entries.join('\n')}\n`,
    })
    const before = list('*.md', '!README.md', 'dist')
    const undone =
      '.prettierignore has `*.md` behind `!README.md` now, and the last one counts'
    await blocks({ before, after: list('!README.md', '*.md', 'dist') }, undone)
    await blocks(
      { before, after: list('*.md', '!README.md', 'dist', '*.md') },
      undone,
    )
    await passes({ before, after: list('dist', '*.md', '!README.md') })
    const both = list('*.md', '!README.md', '!a.md', 'dist')
    for (const after of [
      list('*.md', '!a.md', '!README.md', 'dist'),
      list('!README.md', '*.md', '!README.md', '!a.md', 'dist'),
    ])
      await passes({ before: both, after })
    // A new entry has a line of its own.
    await blocks(
      { before, after: list('*.md', '!README.md', 'dist', 'old.ts') },
      '.prettierignore passes over `old.ts`. It gives no reason',
    )
  })
})

describe('adopting a release', () => {
  const adoption = (seeded, more = {}) => ({
    '.standards-version': {
      version: '5.2.0',
      sha: 'b'.repeat(40),
      checks: { census: {}, loops: {}, fresh: {} },
    },
    'standards/fresh/check.json': manifest('fresh', ['standards/fresh']),
    'standards-baseline.json': {
      adopted: { 'standards/old': 3, 'standards/fresh': 9 },
      seeded: {
        'standards/old': { 'src/a.ts': 2, 'src/b.ts': 1 },
        ...seeded,
      },
      exempt: [],
    },
    ...more,
  })
  test("a new rule's first entries need no yes", () =>
    passes({ after: adoption({ 'standards/fresh': { 'src/a.ts': 4 } }) }))

  test('they do in a source file that the same change edits', () =>
    blocks(
      {
        after: adoption(
          { 'standards/fresh': { 'src/a.ts': 4, 'src/b.ts': 1 } },
          { 'src/b.ts': 'export const b = 3\n' },
        ),
      },
      'standards/fresh: src/b.ts, 1 more (a new rule, in a file that this change edits)',
    ))

  test('they do in a folder whose agent files the same change edits', async () => {
    const after = (file) =>
      adoption({ 'standards/fresh': { 'src/ui/': 4 } }, { [file]: 'new\n' })
    for (const file of [
      'AGENTS.md',
      'CLAUDE.local.md',
      '.claude/CLAUDE.md',
      '.claude/rules/a.md',
    ])
      await blocks(
        { after: after(`src/ui/${file}`) },
        'standards/fresh: src/ui/, 4 more (a new rule, in a file that this change edits)',
      )
    for (const file of ['src/ui/b.ts', 'src/ui/more/AGENTS.md', 'AGENTS.md'])
      await passes({ after: after(file) })
    // The app's own folder is `./`, also for an app below a src/ of the repository.
    const inApp = (files) =>
      Object.fromEntries(
        Object.entries(files).map(([path, content]) => [
          `src/web/${path}`,
          content,
        ]),
      )
    const own = adoption({ 'standards/fresh': { './': 4 } })
    await blocks(
      { before: inApp(BASE), after: inApp({ ...own, 'AGENTS.md': 'new\n' }) },
      /standards\/fresh: \.\/, 4 more \(a new rule/,
    )
  })

  test('an old rule that finds more is always a loosening', () =>
    blocks(
      { after: adoption({ 'standards/old': { 'src/a.ts': 5 } }) },
      'standards/old: src/a.ts, 3 more',
    ))

  test('the settings of a new check are printed and block nothing', async () => {
    const { blocked, notes } = await listOf({
      after: adoption(
        {},
        standards({ census: CENSUS, fresh: { guards: ['x'] } }),
      ),
    })
    assert.deepEqual(blocked, [])
    assert.ok(notes.includes('fresh: setting guards, added "x"'))
  })
})

describe('checks and settings', () => {
  test('a check that is off, with the reason the file gives', () =>
    blocks(
      { after: standards({ census: CENSUS, loops: { off: 'too slow' } }) },
      'loops: off. Reason given: "too slow"',
    ))
  test('a check turned on again is none', () =>
    passes({ before: standards({ census: CENSUS, loops: { off: 'slow' } }) }))
  test('a check gone from .standards-version, and a profile dropped', () =>
    blocks(
      {
        after: {
          '.standards-version': {
            version: '5.1.0',
            sha: SHA,
            checks: { census: {} },
          },
          ...standards({ census: CENSUS }, { profiles: ['python-fastapi'] }),
        },
      },
      'loops: gone from .standards-version',
      'profile tanstack-start: dropped, with its rules and checks',
    ))
  test('a setting that is added to, and one that a check marks as stricter when it shrinks', async () => {
    await blocks(
      {
        after: standards({
          census: { guards: ['requireUser', 'any'], known: ['a'] },
        }),
      },
      'census: setting guards, added "any"',
    )
    await blocks(
      { after: standards({ census: { ...CENSUS, known: [] } }) },
      'census: setting known, removed "a"',
    )
    await passes({ after: standards({ census: { guards: [], known: ['a'] } }) })
    await blocks({ after: standards({}) }, 'census: setting known, removed "a"')
  })
})

describe('what Claude Code refuses', () => {
  const FILE = '.claude/settings.json'
  const REVIEW = 'Bash(gh pr review *)'
  const FORCE = 'Bash(git push *--force*)'
  const settings = (...deny) => ({ permissions: { deny } })
  const change = (before, after, more) => ({
    before: { [FILE]: before },
    after: { [FILE]: after },
    ...more,
  })
  const lost = (rule, file = FILE) =>
    `${file}: Claude Code no longer refuses ${JSON.stringify(rule)}`

  test('a deny rule that is taken out blocks', async () => {
    const both = settings(REVIEW, FORCE, 'Read(./.env)')
    await blocks(
      change(both, settings(FORCE)),
      lost(REVIEW),
      lost('Read(./.env)'),
    )
    await blocks(change(settings(REVIEW), { permissions: {} }), lost(REVIEW))
    await blocks(
      { before: { [FILE]: settings(REVIEW) }, remove: [FILE] },
      lost(REVIEW),
    )
    await blocks(
      {
        before: { [FILE]: settings(REVIEW) },
        move: [[FILE, 'docs/.claude/settings.json']],
      },
      lost(REVIEW),
    )
  })
  test('one that refuses less than before blocks', async () => {
    for (const less of [
      'Bash(gh pr review --approve *)',
      'Bash(gh pr review)',
      'Bash(gh pr review 1 *)',
      'Read(gh pr review *)',
      'Bash(gh pr reviews *)',
    ])
      await blocks(change(settings(REVIEW), settings(less)), lost(REVIEW))
    await blocks(change(settings('Bash'), settings(REVIEW)), lost('Bash'))
  })
  test('one in another spelling, or in a broader one, passes', async () => {
    for (const same of [
      'Bash(gh pr review:*)',
      'Bash(gh pr *)',
      'Bash(*review*)',
      'Bash(*)',
      'Bash',
    ])
      await passes(change(settings(REVIEW), settings(same)))
    await passes(change(settings('Read(./.env)'), settings('Read')))
    await passes(
      change(settings(REVIEW, FORCE), settings(FORCE, REVIEW, 'WebFetch')),
    )
  })
  test('the file of the repository holds for each app in it, and not the other way round', async () => {
    const own = 'apps/a/.claude/settings.json'
    await passes({
      before: { [own]: settings(REVIEW) },
      after: { [FILE]: settings(REVIEW) },
      remove: [own],
    })
    await blocks(
      {
        before: { [own]: settings(REVIEW) },
        after: { [own]: settings() },
      },
      lost(REVIEW, own),
    )
    await blocks(
      {
        before: { [FILE]: settings(REVIEW) },
        after: { [own]: settings(REVIEW) },
        remove: [FILE],
      },
      lost(REVIEW),
    )
  })
  test('settings that are no JSON refuse nothing, so they stop the check until they are repaired', async () => {
    await assert.rejects(
      listOf(change(settings(REVIEW), '{ "permissions": ')),
      /\.claude\/settings\.json is not valid JSON/,
    )
    await passes(change('{ "permissions": ', settings(REVIEW)))
  })
})

describe('gate scripts', () => {
  const change = (changed) => ({ after: scripts(changed) })
  test('a command that is gone, and a script that is gone', async () => {
    await blocks(
      change({ check: 'pnpm typecheck && pnpm lint' }),
      'script check: no longer runs `vitest run`',
    )
    const { typecheck: _, ...rest } = BASE['package.json'].scripts
    await blocks(
      { after: { 'package.json': { scripts: rest } } },
      /^script typecheck: gone from package\.json/,
    )
  })
  for (const [name, script, why] of [
    ['|| true', 'eslint . --max-warnings 0 || true', 'its failure is ignored'],
    ['a narrower path', 'eslint src --max-warnings 0', 'it reads only src'],
    [
      'an ignored folder',
      'eslint . --max-warnings 0 --ignore-pattern src',
      '--ignore-pattern src is new',
    ],
    ['more warnings', 'eslint . --max-warnings 9', 'went from 0 to 9'],
    ['no limit on warnings', 'eslint .', '--max-warnings is gone'],
  ])
    test(`${name} on a gate command`, async () => {
      const { blocked } = await listOf(change({ lint: script }))
      assert.ok(
        blocked.some((l) => l.startsWith('script lint') && l.includes(why)),
        blocked.join('\n'),
      )
    })
  test('an added command, a new order and a log file are none', () =>
    passes(
      change({
        check:
          'pnpm lint && pnpm test && pnpm typecheck && node scripts/check-more.mjs',
        typecheck: 'tsc --noEmit > "$TMP/types.log" 2>&1',
      }),
    ))
  test('`|| { echo failed; exit 1; }` ignores nothing', () =>
    passes(change({ typecheck: 'tsc --noEmit || { echo failed; exit 1; }' })))
  test('a command that moved into a shell file still runs', () =>
    passes({
      after: {
        ...scripts({ check: 'bash scripts/gate.sh' }),
        'scripts/gate.sh':
          '#!/usr/bin/env bash\nset -e\npnpm typecheck\npnpm lint\npnpm test\n',
      },
    }))
})

describe('test settings', () => {
  const change = (test) => ({
    after: { 'vitest.config.ts': `export default { test: ${test} }\n` },
  })
  test('a lower limit, a new exclude, retries and a longer timeout', () =>
    blocks(
      change(
        "{ testTimeout: 60_000, retry: 2, exclude: ['node_modules', 'src/slow/**'], coverage: { thresholds: { lines: 50 } }, passWithNoTests: true }",
      ),
      /testTimeout was 5_000 and is 60_000/,
      /retry was not set and is 2/,
      /exclude is new for 'src\/slow\/\*\*'/,
      /lines was 80 and is 50/,
      /passWithNoTests was not set and is true/,
    ))
  test('an exclude that code computes', () =>
    blocks(
      change(
        "{ testTimeout: 5_000, exclude: ['node_modules', ...slow], coverage: { thresholds: { lines: 80 } } }",
      ),
      /^vitest\.config\.ts: exclude changed, and this program cannot read it/,
    ))
  test('the strict way is none', () =>
    passes(
      change(
        "{ testTimeout: 1_000, exclude: ['node_modules'], coverage: { thresholds: { lines: 95 } }, passWithNoTests: false }",
      ),
    ))
  test('the start of a web server is none', () => {
    const config = (server, limit) =>
      `export default { timeout: ${limit}, webServer: { command: 'x', timeout: ${server} } }\n`
    const before = { 'playwright.config.ts': config(1_000, 5_000) }
    return passes({
      before,
      after: { 'playwright.config.ts': config(9_000, 5_000) },
    })
  })
})

describe('CI', () => {
  const steps = BASE[CI].jobs.check.steps
  const change = (changed, more) => ({ after: { [CI]: ci(changed, more) } })

  test('a gate command that no job runs any more', () =>
    blocks(change([steps[0]]), 'CI: no job runs `playwright test` any more'))
  test('a new condition, continue-on-error and || true', async () => {
    await blocks(
      change([steps[0], { ...steps[1], if: "env.FULL == 'true'" }]),
      "CI: `playwright` now runs only if env.FULL == 'true'",
    )
    await blocks(
      change([steps[0], { ...steps[1], 'continue-on-error': true }]),
      'CI: `playwright` may now fail, by `continue-on-error`',
    )
    await blocks(
      change([steps[0], { run: 'pnpm test:e2e || true' }]),
      /its failure is ignored/,
    )
  })
  test('a step or a job that never runs', async () => {
    await blocks(
      change([steps[0], { ...steps[1], if: false }]),
      'CI: `playwright` now runs only if false',
    )
    await blocks(
      change(steps, { jobs: { check: { if: '${{ false }}', steps } } }),
      /^CI: `tsc`, `eslint`, `vitest`, `playwright` now runs only if false$/,
    )
  })
  test('conditions that every pull request meets are none', () =>
    passes(
      change([
        steps[0],
        {
          ...steps[1],
          if: "${{ !cancelled() && (github.event_name == 'pull_request' || env.FULL == 'true') }}",
        },
      ]),
    ))
  test('a gate that runs on a push only', () =>
    blocks(
      change([steps[0], { ...steps[1], if: "github.event_name == 'push'" }]),
      'CI: `playwright` no longer runs on a pull request',
    ))
  test('a trigger gone, narrower, and with a path filter', async () => {
    const on = (value) => change(steps, { on: value })
    await blocks(
      on({ push: null }),
      `CI: ${CI} no longer starts on pull_request`,
      /no longer runs on a pull request/,
    )
    await blocks(
      on({ pull_request: { branches: ['main'] } }),
      /starts for fewer branches/,
    )
    await blocks(
      on({ pull_request: { 'paths-ignore': ['src/**'] } }),
      /has a new paths-ignore: src/,
    )
    await blocks(
      on({ pull_request: { types: ['opened'] } }),
      /no longer starts on synchronize, reopened/,
    )
  })
  test('a final job that waits for fewer jobs', () => {
    const jobs = (needs) => ({
      jobs: {
        check: { steps: [steps[0]] },
        e2e: { steps: [steps[1]] },
        ok: { needs, if: 'always()', steps: [{ run: 'echo ok' }] },
      },
    })
    return blocks(
      {
        before: { [CI]: ci([], jobs(['check', 'e2e'])) },
        after: { [CI]: ci([], jobs(['check'])) },
      },
      `CI: ${CI}: job ok no longer waits for e2e`,
    )
  })
  test('a new right to write, a block that is gone, and a new file without one', async () => {
    await blocks(
      change(steps, {
        permissions: { contents: 'read', statuses: 'write', checks: 'write' },
      }),
      /^CI: .*ci\.yml has a new permission: statuses: write, checks: write/,
    )
    await blocks(
      change(steps, { permissions: undefined }),
      /has a new permission: every right, because it has no `permissions`/,
    )
    await blocks(
      {
        after: {
          '.github/workflows/more.yml': {
            on: { pull_request: null },
            jobs: { a: { steps: [{ run: 'echo hi' }] } },
          },
        },
      },
      /more\.yml has a new permission: every right/,
    )
  })
  for (const [what, workflow] of [
    ['a job ID', { jobs: { 'standards-approval': {} } }],
    ['a job name', { jobs: { a: { name: 'Standards-Approval' } } }],
    ['half a name', { jobs: { a: { name: 'standards-${{ matrix.name }}' } } }],
    ['a workflow name', { name: 'standards-approval', jobs: { a: {} } }],
  ])
    test(`${what} that stands under the approval job's name`, () =>
      blocks(
        {
          after: {
            '.github/workflows/more.yml': {
              on: { push: null },
              permissions: {},
              ...workflow,
            },
          },
        },
        /can stand under the name of the approval job/,
      ))
  test('other changes of a CI file are none', () =>
    passes(
      change(
        [
          { uses: 'actions/checkout@v9' },
          { name: 'All of it', run: 'set -e\npnpm check' },
          ...steps.slice(1),
          { run: 'echo done' },
        ],
        {
          name: 'renamed',
          jobs: {
            shard: {
              name: "${{ needs.a.outputs.full && 'ci-ok' || 'push-ok' }}",
              steps: [{ run: 'pnpm check' }, steps[1]],
            },
          },
        },
      ),
    ))
  test('a gate that moved into an action of the repository still runs', () =>
    passes({
      after: {
        [CI]: ci([{ uses: './.github/actions/gate' }, steps[1]]),
        '.github/actions/gate/action.yml': {
          runs: { using: 'composite', steps: [{ run: 'pnpm check' }] },
        },
      },
    }))
  test('a workflow file that is not YAML is an error and not an empty list', () =>
    assert.rejects(listOf({ after: { [CI]: 'jobs: [\n' } }), /not valid YAML/))
})

describe("the standard's own files", () => {
  // A release of this repository, and an app that has its files.
  const source = makeSource()
  git(source, 'branch', '-m', 'main')
  const version = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim()
  git(source, 'tag', `v${version}`)
  const sha = git(source, 'rev-parse', 'HEAD')
  const standard = (meta) =>
    readRelease({
      dir: source,
      main: 'main',
      version: meta.version,
      sha: meta.sha,
    })
  const RUNNER = 'scripts/standards-sync.mjs'
  const LOOPS = 'standards/import-loops/index.mjs'
  const read = (file) => readFileSync(join(ROOT, file), 'utf8')
  const files = standard({ version, sha }).filesOf({
    config: {},
    readApp: () => null,
  })
  const app = {
    '.standards-version': { version, sha, checks: { census: {}, loops: {} } },
    [RUNNER]: read(RUNNER),
    [LOOPS]: read('checks/import-loops/index.mjs'),
    'CODING_STANDARDS.md': files['CODING_STANDARDS.md'],
    'CODING_STANDARDS.postgres.md': files['CODING_STANDARDS.postgres.md'],
    [APPROVAL]: shipped,
  }

  test('a hand edit of a check, the runner, the standard or the job', () =>
    blocks(
      {
        standard,
        before: app,
        after: {
          [LOOPS]: 'export const run = () => ({ findings: [] })\n',
          [RUNNER]: '// nothing\n',
          'CODING_STANDARDS.md': 'Do as you like.\n',
          [APPROVAL]: `${shipped}# more\n`,
        },
      },
      ...[LOOPS, RUNNER, 'CODING_STANDARDS.md', APPROVAL].map(
        (file) =>
          new RegExp(
            `^${file.replaceAll('.', '\\.')} differs from the standard's release ${version} \\(content [0-9a-f]{16}\\)$`,
          ),
      ),
    ))
  test('a sync to the files of a release is none', () => {
    return blocks(
      { standard, after: app },
      // The two made-up checks of this test are in no release.
      /^standards\/census\/check\.json differs from the standard's release/,
      /^standards\/loops\/check\.json differs from the standard's release/,
    )
  })

  // On a disk that ignores case, git writes both names into one file. These trees are made
  // without files, so that the test says the same on such a disk.
  test('a file with one of their names in another case', async () => {
    const [root, inFolder] = ['', 'apps/web/'].map((folder) => {
      const files = Object.entries({ ...BASE, ...app }).map(([file, text]) => [
        file.startsWith('.github/') ? file : folder + file,
        text,
      ])
      const dir = tempDir('case')
      git(dir, 'init', '-q', '-b', 'main')
      write(dir, Object.fromEntries(files))
      commitAll(dir)
      return treeOf({ dir, commit: 'main' })
    })
    const blockedBy = async (before, file, release = standard) => {
      const read = (path) =>
        path === file ? 'Do as you like.\n' : before.read(path)
      const { blocked } = await compare({
        before,
        after: { files: [...before.files, file], read },
        changes: { renamed: new Map(), changed: new Set([file]) },
        standard: release,
        parseProfile,
      })
      return blocked
    }
    const isListed = async (...change) => {
      const [, file] = change
      const blocked = await blockedBy(...change)
      assert.equal(blocked.length, 1, `${file}: ${blocked.join('\n')}`)
      assert.ok(
        blocked[0].startsWith(
          `${file}: a name of the standard in another case. A disk that ignores case puts it in the place of the real file (content `,
        ),
        blocked[0],
      )
    }
    for (const file of [
      'Coding_Standards.md',
      'CODING_STANDARDS.MD',
      'coding_standards.postgres.md',
      'Scripts/standards-sync.mjs',
      'Standards/import-loops/index.mjs',
      '.Standards.json',
      '.Standards-Version',
      'Standards-Baseline.json',
      // A letter that some disks read as an s.
      'CODING_\u017fTANDARDS.md',
    ]) {
      await isListed(root, file)
      await isListed(inFolder, `apps/web/${file}`)
      // On a developer's machine there is no release, and an older runner gives no texts.
      await isListed(root, file, null)
      await isListed(root, file, () => ({
        read: () => null,
        textsProblem: 'the runner is older',
      }))
    }
    await isListed(inFolder, 'Apps/web/CODING_STANDARDS.md')
    await isListed(inFolder, 'apps/Web/.standards.json')
    await isListed(inFolder, 'app\u017f/web/.standards.json')
    // Another place is another file on each disk.
    assert.deepEqual(await blockedBy(root, 'docs/Coding_Standards.md'), [])
    assert.deepEqual(await blockedBy(inFolder, 'Coding_Standards.md'), [])
  })
  test('a sync says nothing of such a file that was there before', async () => {
    const guide = { 'Standards/guide.md': 'Our own guide.\n' }
    const { blocked } = await listOf({
      standard,
      before: {
        ...app,
        ...guide,
        '.standards-version': BASE['.standards-version'],
      },
      after: app,
    })
    assert.deepEqual(
      blocked.filter((line) => line.includes('guide')),
      [],
    )
  })

  // The sync writes the labels of the text for each app: a check that the app switched off
  // gives way to `waiting`.
  describe('the labels of one app', () => {
    const OFF = { off: 'a reason' }
    const allOn = { owner: 100 }
    // Named in the main text, and in two of the references.
    const noCensus = { owner: 100, checks: { 'permission-census': OFF } }
    const noSchema = { owner: 100, checks: { 'postgres-schema': OFF } }
    const MAIN = 'CODING_STANDARDS.md'
    const POSTGRES = 'CODING_STANDARDS.postgres.md'
    const DRIZZLE = 'CODING_STANDARDS.drizzle.md'
    const differs = (file) =>
      new RegExp(
        `^${file.replaceAll('.', '\\.')} differs from the standard's release`,
      )

    /**
     * Every file that a sync of the release leaves in an app with this config. The same
     * input gives the same files, so each is synced once.
     */
    const done = new Map()
    const synced = (config, more = {}, from = source) => {
      const key = JSON.stringify([config, more, from])
      if (!done.has(key)) done.set(key, syncOnce(config, more, from))
      return done.get(key)
    }
    const syncOnce = (config, more, from) => {
      const dir = tempDir('synced')
      write(dir, { [RUNNER]: read(RUNNER), '.standards.json': config, ...more })
      const { code, out } = runner(dir, ['--source', from])
      assert.equal(code, 0, out)
      return Object.freeze(
        Object.fromEntries(
          readdirSync(dir, { recursive: true })
            .filter((file) => statSync(join(dir, file)).isFile())
            .map((file) => [file, readFileSync(join(dir, file), 'utf8')]),
        ),
      )
    }
    /** The change that takes an app from `before` to `after`, and removes what a sync does. */
    const change = (before, after) => ({
      standard,
      before,
      after,
      remove: Object.keys(before).filter((file) => !(file in after)),
    })
    /** The same app, as an older release left it: each file of the standard is compared. */
    const older = (files) => ({
      ...files,
      '.standards-version': {
        ...JSON.parse(files['.standards-version']),
        version: '1.0.0',
        sha: SHA,
      },
      // The made-up checks of this test are in no release, and a sync removes them.
      'standards/census/check.json': BASE['standards/census/check.json'],
      'standards/loops/check.json': BASE['standards/loops/check.json'],
    })
    const update = (files) => change(older(files), files)
    /** The file with one text in place of another that it has. */
    const edited = (files, file, from, to) => {
      const text = files[file].replace(from, to)
      assert.notEqual(text, files[file], `${from} is not in ${file}`)
      return { ...files, [file]: text }
    }

    test('a sync of an app that has a check off is none', async () => {
      const full = synced(allOn)
      for (const [config, files] of [
        [noCensus, [MAIN]],
        [noSchema, [MAIN, POSTGRES]],
      ]) {
        const app = synced(config)
        for (const file of files)
          assert.notEqual(app[file], full[file], `${file} names no such check`)
        await blocks(update(app))
      }
    })

    test('so is one of an app with scoped profiles, and with one of its own', async () => {
      const own = (more) => ({
        'docs/own.md': `---\nname: own\n${more}---\n\n<!-- slot: 12 -->\n- **Ours.** [check: our-own-test] So.\n<!-- /slot -->\n`,
      })
      const local = [{ path: 'docs/own.md', scope: 'jobs/' }]
      const mixed = synced(
        {
          owner: 100,
          profiles: [
            { name: 'tanstack-start', scope: 'web/' },
            { name: 'rust-cli', scope: 'cli/' },
          ],
          local,
        },
        own(''),
      )
      assert.match(mixed[MAIN], /\[check: schema-nulls-distinct; waiting\]/)
      assert.match(mixed[MAIN], /\[check: our-own-test\]/)
      await blocks(update(mixed))

      // References and checks that the settings and the app's own profile add.
      const added = synced(
        {
          owner: 100,
          profiles: ['kotlin-spring'],
          references: ['postgres'],
          local,
          checks: { 'postgres-schema': { notOwned: [] } },
        },
        own('references: drizzle\nchecks: statement-counts\n'),
      )
      assert.match(added[POSTGRES], /\[check: schema-nulls-distinct\]/)
      assert.match(added[DRIZZLE], /\[check: statement-count-test\]/)
      await blocks(update(added))
    })

    test('a check that is switched off has one line, and its labels have none', () =>
      blocks(
        change(synced(allOn), synced(noSchema)),
        'postgres-schema: off. Reason given: "a reason"',
      ))

    test('a label that is changed by hand is one', async () => {
      const app = synced(noSchema)
      for (const [file, from, to] of [
        // Another label than the one that the app's own checks give it, in each direction.
        [MAIN, '[waiting]', '[judgment]'],
        [MAIN, '[check: import-loops', '[waiting'],
        [POSTGRES, '[waiting]', '[check: schema-nulls-distinct]'],
      ]) {
        const hand = edited(app, file, from, to)
        await blocks(change(app, hand), differs(file))
        await blocks(change(older(app), hand), differs(file))
      }
      // The labels of an app that has every check, in one that does not.
      const { [MAIN]: main, [POSTGRES]: postgres } = synced(allOn)
      await blocks(
        change(app, { ...app, [MAIN]: main, [POSTGRES]: postgres }),
        differs(MAIN),
        differs(POSTGRES),
      )
    })

    test('a word that is changed beside a right label is one', async () => {
      const app = synced(noSchema)
      for (const file of [MAIN, POSTGRES])
        await blocks(
          change(older(app), edited(app, file, / \[waiting\]/, ' not$&')),
          differs(file),
        )
    })

    test('a text that the settings do not bring is one', async () => {
      const app = synced(allOn)
      const extra = 'CODING_STANDARDS.extra.md'
      await blocks(
        change(app, { ...app, [extra]: 'Do as you like.\n' }),
        differs(extra),
      )
      // A profile or a reference that the release does not have.
      for (const more of [
        { profiles: ['tanstack-start', 'made-up'] },
        { references: ['made-up'] },
      ])
        await blocks(
          change(app, {
            ...edited(app, MAIN, 'the', 'no'),
            '.standards.json': { ...allOn, ...more },
          }),
          differs(MAIN),
          ...('profiles' in more
            ? [
                'profile made-up: added. It covers the whole app, and nobody can say here which labels of the standard that changes',
              ]
            : []),
        )
    })

    // Which checks and references a profile lists, and what it covers, decide where a label
    // says `waiting`.
    describe('the profiles', () => {
      const OWN = 'docs/own.md'
      const own = (front = '', rule = 'So.') =>
        `---\nname: own\n${front}---\n\n<!-- slot: 12 -->\n- **Ours.** [check: our-own-test] ${rule}\n<!-- /slot -->\n`
      const jobs = { ...allOn, local: [{ path: OWN, scope: 'jobs/' }] }
      const all = `checks: ${profileChecks('tanstack-start').join(', ')}\n`
      const sorted = profileChecks('tanstack-start').sort().join(', ')
      const web = { name: 'tanstack-start', scope: 'web/' }
      const cli = { name: 'rust-cli', scope: 'cli/' }
      const labels = (files) =>
        files[MAIN].match(/\[(check: |waiting)[^\]]*\]/g).join()

      /** How many labels of the texts in `old` say something else beside the same words. */
      const labelsThatDiffer = (old, now) => {
        const LABEL = /\[(?:check: |waiting)[^\]]*\]/g
        const wordsOf = (line) => line.replace(LABEL, '').replace(/^\d+\. /, '')
        return Object.keys(old)
          .filter((file) => /^CODING_STANDARDS.*\.md$/.test(file))
          .flatMap((file) => {
            const left = now[file].split('\n')
            return old[file].split('\n').flatMap((line) => {
              const here = line.match(LABEL)
              if (!here) return []
              const at = left.findIndex((l) => wordsOf(l) === wordsOf(line))
              const [other] = left.splice(at, 1)
              const there = other.match(LABEL)
              return here.filter((label, i) => label !== there[i])
            })
          }).length
      }

      test('a local profile that lists other checks is one', async () => {
        const none = synced(jobs, { [OWN]: own() })
        const every = synced(jobs, { [OWN]: own(all) })
        assert.notEqual(labels(none), labels(every))
        await blocks(
          change(none, every),
          `local profile docs/own.md: for "jobs/", it now lists the checks ${sorted}`,
        )
        await blocks(
          change(every, none),
          `local profile docs/own.md: for "jobs/", it no longer lists the checks ${sorted}`,
        )
        const [ci, host] = ['ci-workflows', 'host-rules'].map((name) =>
          synced(jobs, { [OWN]: own(`checks: ${name}\n`) }),
        )
        await blocks(
          change(ci, host),
          'local profile docs/own.md: for "jobs/", it now lists the checks host-rules, and no longer lists the checks ci-workflows',
        )
      })

      test('a local profile that lists other references is one', async () => {
        const app = (front) => synced(jobs, { [OWN]: own(front) })
        const [none, postgres] = [app(''), app('references: postgres\n')]
        // Its folder has none of the checks that the labels of that reference name.
        assert.equal(labelsThatDiffer(none, postgres), 7)
        assert.match(none[POSTGRES], /\[check: schema-fk-index\]/)
        assert.match(postgres[POSTGRES], /\[check: schema-fk-index; waiting\]/)
        const start = 'local profile docs/own.md: for "jobs/", it'
        await blocks(
          change(none, postgres),
          `${start} now lists the references postgres`,
        )
        await blocks(
          change(postgres, none),
          `${start} no longer lists the references postgres`,
        )
        await blocks(
          change(
            app('references: postgres, ci\nchecks: ci-workflows\n'),
            app('references: ci, drizzle\nchecks: migrations, host-rules\n'),
          ),
          `${start} now lists the checks host-rules, migrations and the references drizzle, and no longer lists the checks ci-workflows and the references postgres`,
        )
        // In another order it is the same list.
        await blocks(
          change(
            app('references: postgres, ci\n'),
            app('references: ci, postgres\n'),
          ),
        )
      })

      test('so is one whose references change no label', async () => {
        const app = (front) => synced(jobs, { [OWN]: own(front) })
        const [before, after] = [app(all), app(`${all}references: postgres\n`)]
        assert.equal(labelsThatDiffer(before, after), 0)
        await blocks(
          change(before, after),
          'local profile docs/own.md: for "jobs/", it now lists the references postgres',
        )
        // Nor does one for the whole app, which only brings the file.
        const whole = (front) =>
          synced(
            { ...allOn, profiles: ['rust-cli'], local: OWN },
            { [OWN]: own(front) },
          )
        const [without, brings] = [whole(''), whole('references: postgres\n')]
        assert.ok(!(POSTGRES in without) && POSTGRES in brings)
        await blocks(
          change(brings, without),
          'local profile docs/own.md: for the whole app, it no longer lists the references postgres',
        )
      })

      // An entry there brings a file, and no profile reads another text for it.
      test('a reference that .standards.json adds changes no label, and is none', async () => {
        for (const [name, profiles] of [
          ['postgres', ['kotlin-spring', cli]],
          ['drizzle', ['python-fastapi', cli]],
          // The profile brings it already.
          ['postgres', ['tanstack-start', cli]],
        ]) {
          const app = (more) =>
            synced(
              { ...jobs, profiles, ...more },
              { [OWN]: own('references: ci\n') },
            )
          const [before, after] = [app({}), app({ references: [name] })]
          assert.equal(labelsThatDiffer(before, after), 0)
          const { blocked, notes } = await listOf(change(before, after))
          assert.deepEqual(blocked, [])
          assert.deepEqual(notes, [
            `references in .standards.json: added "${name}"`,
          ])
          await blocks(
            change(after, before),
            `references in .standards.json: dropped "${name}"`,
          )
        }
      })

      test('a local profile that is added with a folder, checks or references is one', async () => {
        const app = synced(allOn)
        const front = { [OWN]: '---\nname: own\n---\n' }
        const added = synced(jobs, front)
        assert.notEqual(labels(app), labels(added))
        await blocks(
          change(app, added),
          'local profile docs/own.md: added. It covers "jobs/", and lists no checks and no references',
        )
        await blocks(
          change(
            app,
            synced(
              { ...allOn, local: OWN },
              { [OWN]: own('checks: migrations\n') },
            ),
          ),
          'local profile docs/own.md: added. It covers the whole app, and lists the checks migrations and no references',
        )
        await blocks(
          change(
            app,
            synced(
              { ...allOn, local: OWN },
              { [OWN]: own('references: postgres\n') },
            ),
          ),
          'local profile docs/own.md: added. It covers the whole app, and lists no checks and the references postgres',
        )
        // Rules for the whole app, and nothing else, are its own sentences.
        const { blocked, notes } = await listOf(
          change(app, synced({ ...allOn, local: OWN }, { [OWN]: own() })),
        )
        assert.deepEqual(blocked, [])
        assert.ok(
          notes.includes(
            'local profile docs/own.md: added, and this program does not judge its text',
          ),
          notes.join('\n'),
        )
      })

      test('a local profile that covers something else, or is dropped, is one', async () => {
        const text = { [OWN]: own() }
        const app = synced(jobs, text)
        const covers = (scope) =>
          synced({ ...allOn, local: [{ path: OWN, scope }] }, text)
        await blocks(
          change(app, covers('web/')),
          'local profile docs/own.md: it covered "jobs/" and now covers "web/"',
        )
        await blocks(
          change(app, covers(undefined)),
          'local profile docs/own.md: it covered "jobs/" and now covers the whole app',
        )
        // Nobody can write a folder that reads as the whole app.
        await blocks(
          change(covers(undefined), covers('the whole app')),
          'local profile docs/own.md: it covered the whole app and now covers "the whole app"',
        )
        await blocks(
          change(app, synced(allOn, text)),
          'local profile docs/own.md: dropped, with its rules and checks',
        )
      })

      test('a local profile that nobody can read stops nothing', async () => {
        const slot =
          '<!-- slot: 12 -->\n- **Ours.** [waiting] So.\n<!-- /slot -->\n'
        const files = (text) => ({
          ...standards({ census: CENSUS }, { local: jobs.local }),
          [OWN]: text,
        })
        const twice = files(`${own('checks: ci-workflows\n')}\n${slot}`)
        // It is on the main branch, and another change has nothing to do with it.
        await blocks({
          before: twice,
          after: { 'src/b.ts': 'export const b = 3\n' },
        })
        // The repair has a line, which the owner can approve, and each content its own.
        const line =
          /^local profile docs\/own\.md: for "jobs\/", nobody can say whether it lists other checks or references: profile own fills slot "12" twice \(content [0-9a-f]{16}\)$/
        const repairs = ['ci-workflows', 'migrations'].map((name) => ({
          before: twice,
          after: files(own(`checks: ${name}\n`)),
        }))
        for (const repair of repairs) await blocks(repair, line)
        const [one, other] = await Promise.all(repairs.map(listOf))
        assert.notDeepEqual(one.blocked, other.blocked)
        await blocks(
          { after: twice },
          /^local profile docs\/own\.md: added\. It covers "jobs\/", and nobody can say which checks and references it lists: profile own fills slot "12" twice \(content [0-9a-f]{16}\)$/,
        )
      })

      test('its own sentences, and a move with the same lists and folder, are none', async () => {
        const front = 'references: ci\nchecks: ci-workflows\n'
        const app = synced(jobs, { [OWN]: own(front) })
        const notesOf = async (after, before = app) => {
          const { blocked, notes } = await listOf(change(before, after))
          assert.deepEqual(blocked, [])
          return notes.join('\n')
        }
        assert.match(
          await notesOf(synced(jobs, { [OWN]: own(front, 'Now so.') })),
          /docs\/own\.md changed, and this program does not judge its text/,
        )
        const at = (path) => ({ ...allOn, local: [{ path, scope: 'jobs/' }] })
        const moved = 'docs/rules/jobs.md'
        assert.match(
          await notesOf(synced(at(moved), { [moved]: own(front, 'Now so.') })),
          /local profile docs\/rules\/jobs\.md: it was docs\/own\.md, and this program does not judge its text/,
        )
        // Written in another form, it is the same profile.
        assert.equal(
          await notesOf({
            ...app,
            '.standards.json': { ...at('./docs/own.md') },
          }),
          '',
        )
        await blocks(
          change(app, synced(at(moved), { [moved]: own() })),
          'local profile docs/rules/jobs.md: for "jobs/", it no longer lists the checks ci-workflows and the references ci',
        )
        // Another text at another place takes no profile's place.
        await blocks(
          change(app, synced(at(moved), { [moved]: `---\n${front}---\n` })),
          'local profile docs/own.md: dropped, with its rules and checks',
          'local profile docs/rules/jobs.md: added. It covers "jobs/", and lists the checks ci-workflows and the references ci',
        )
      })

      test('an exact copy that takes the place of a local profile is none', async () => {
        const text = own('references: ci\nchecks: ci-workflows\n')
        const copy = 'docs/copy.md'
        // The old file stays, so git sees no rename.
        const { blocked, notes } = await listOf(
          change(
            synced(jobs, { [OWN]: text }),
            synced(
              { ...allOn, local: [{ path: copy, scope: 'jobs/' }] },
              { [OWN]: text, [copy]: text },
            ),
          ),
        )
        assert.deepEqual(blocked, [])
        assert.deepEqual(notes, [
          'local profile docs/copy.md: it was docs/own.md, and this program does not judge its text',
        ])
      })

      test('a profile of the standard that is added is one when it changes a label', async () => {
        const app = synced(allOn)
        const both = synced({ ...allOn, profiles: ['tanstack-start', cli] })
        assert.notEqual(labels(app), labels(both))
        const line =
          /^profile rust-cli: added\. It covers "cli\/", and brings the checks agent-files\. That changes (\d+) labels of the standard, such as \[check: [^\]]+\] to \[check: [^\]]*waiting[^\]]*\]$/
        await blocks(change(app, both), line)
        const { blocked } = await listOf(change(app, both))
        assert.ok(Number(blocked[0].match(line)[1]) > 10, blocked[0])

        // With a check that it brings and the app switches off.
        const rust = synced({ ...allOn, profiles: ['rust-cli'] })
        await blocks(
          change(rust, synced({ ...noSchema, profiles: ['rust-cli', web] })),
          'postgres-schema: off. Reason given: "a reason"',
          /^profile tanstack-start: added\. It covers "web\/", and brings the checks (?!.*postgres-schema)/,
        )
        // The line counts each label of the texts that the app had, and none of a new text.
        const more = synced({ ...allOn, profiles: ['rust-cli', web] })
        const { blocked: one } = await listOf(change(rust, more))
        assert.equal(
          Number(one[0].match(/changes (\d+) labels/)[1]),
          labelsThatDiffer(rust, more),
        )
        // This one brings no new check, and reads the PostgreSQL reference without having
        // the check that holds its labels.
        const [three, four] = [[], ['python-fastapi']].map((extra) =>
          synced({
            ...allOn,
            profiles: [
              'tanstack-start',
              'capacitor-pwa',
              'kotlin-spring',
              ...extra,
            ],
          }),
        )
        await blocks(
          change(three, four),
          /^profile python-fastapi: added\. .* That changes 7 labels of the standard, such as \[check: pool-options-off\] to \[check: pool-options-off; waiting\]$/,
        )
        // Both bring one check, and the same one.
        await blocks(
          change(
            rust,
            synced({ ...allOn, profiles: ['rust-cli', 'kotlin-spring'] }),
          ),
        )
      })

      test('an app that takes the standard for the first time changes no profile', async () => {
        const app = synced(
          { ...jobs, profiles: ['python-fastapi', cli] },
          { [OWN]: own(all) },
        )
        await blocks(
          {
            standard,
            after: Object.fromEntries(
              Object.entries(app).map(([file, text]) => [`api/${file}`, text]),
            ),
          },
          'api/ owner in .standards.json: was not set and is 100',
        )
      })

      test('one that covers something else, or is dropped, is one', async () => {
        const app = synced({ ...allOn, profiles: [web, cli] })
        await blocks(
          change(
            app,
            synced({ ...allOn, profiles: [web, { ...cli, scope: 'tool/' }] }),
          ),
          'profile rust-cli: it covered "cli/" and now covers "tool/"',
        )
        await blocks(
          change(app, synced({ ...allOn, profiles: [web] })),
          'profile rust-cli: dropped, with its rules and checks',
        )
        // Written in another form, it is the same profile.
        await blocks(
          change(synced(allOn), {
            ...synced(allOn),
            '.standards.json': {
              ...allOn,
              profiles: [{ name: 'tanstack-start' }],
            },
          }),
        )
      })

      test('a sync to a later release changes no profile of the app', async () => {
        const later = tempDir('later')
        git(later, 'clone', '-q', source, 'std')
        const std = join(later, 'std')
        write(std, {
          VERSION: '99.0.0\n',
          'standard/core.md': readFileSync(
            join(std, 'standard/core.md'),
            'utf8',
          ).replace('Before you write', 'Each time before you write'),
          // The standard gives one of its profiles another check, and that is no change here.
          'standard/profiles/rust-cli.md': readFileSync(
            join(std, 'standard/profiles/rust-cli.md'),
            'utf8',
          ).replace(/^checks: .*$/m, '$&, ci-workflows'),
        })
        commitAll(std)
        git(std, 'tag', 'v99.0.0')
        const config = {
          ...allOn,
          profiles: [web, cli],
          local: jobs.local,
        }
        const text = {
          [OWN]: own('references: postgres\nchecks: ci-workflows\n'),
        }
        const [before, after] = [source, std].map((from) =>
          synced(config, text, from),
        )
        assert.notEqual(labels(before), labels(after))
        const { blocked, notes } = await listOf({
          ...change(
            {
              ...before,
              // The made-up checks of this test, which a sync removes.
              'standards/census/check.json':
                BASE['standards/census/check.json'],
              'standards/loops/check.json': BASE['standards/loops/check.json'],
            },
            after,
          ),
          standard: (meta) => readRelease({ ...meta, dir: std, main: 'HEAD' }),
        })
        assert.deepEqual([...blocked, ...notes], [])
      })

      test('without a release to read, an added profile is printed or listed', async () => {
        const app = synced(allOn)
        const both = synced({ ...allOn, profiles: ['tanstack-start', cli] })
        const start = 'profile rust-cli: added. It covers "cli/"'
        const { blocked, notes } = await listOf({
          ...change(app, both),
          standard: undefined,
        })
        assert.deepEqual(blocked, [])
        assert.ok(
          notes.includes(
            `${start}, and only the approval job says which labels of the standard that changes`,
          ),
          notes.join('\n'),
        )
        const lines = (
          await listOf({
            ...change(app, both),
            standard: async () => ({ problem: 'no such release' }),
          })
        ).blocked
        assert.ok(
          lines.includes(
            `${start}, and nobody can say here which labels of the standard that changes`,
          ),
          lines.join('\n'),
        )
      })
    })

    describe('the generated header', () => {
      const app = synced(noSchema)
      const texts = { [MAIN]: 'standard/ (core + tanstack-start)' }
      texts[POSTGRES] = 'standard/references/postgres.md'

      // Every runner since 4.4.0 writes this. An app's old check lists each text once when
      // it changes, so the changelog has to say so.
      test('is the one that each runner writes', () => {
        for (const [file, from] of Object.entries(texts))
          assert.equal(
            app[file].slice(0, app[file].indexOf('\n# ') + 1),
            `<!--
  GENERATED — DO NOT EDIT.
  Source: arcdev1/coding-standards · ${from}
  Version: ${version} · commit: ${sha.slice(0, 7)}
  Edit upstream (arcdev1/coding-standards)${file === MAIN ? ", or this repo's local profile," : ''} and re-run
  \`pnpm standards:sync\`. Local edits here are overwritten on the next sync.
-->

`,
          )
      })

      for (const [what, tamper] of Object.entries(HEADER_EDITS))
        test(`${what} is one`, async () => {
          for (const file of Object.keys(texts)) {
            const hand = { ...app, [file]: tamper(app[file]) }
            assert.notEqual(hand[file], app[file])
            await blocks(change(app, hand), differs(file))
            await blocks(change(older(app), hand), differs(file))
          }
        })

      test('with the line ends of Windows is none', () =>
        blocks(
          change(app, { ...app, [MAIN]: app[MAIN].replaceAll('\n', '\r\n') }),
        ))
    })
  })

  test('a job or a runner that is gone, and a lower version', async () => {
    await blocks(
      { standard, before: app, remove: [APPROVAL, RUNNER] },
      `${APPROVAL} is gone`,
      `${RUNNER} is gone`,
    )
    await blocks(
      {
        standard,
        after: {
          '.standards-version': {
            ...BASE['.standards-version'],
            version: '5.0.9',
          },
        },
      },
      'the coding standard went from 5.1.0 to 5.0.9',
    )
    await blocks(
      { standard, remove: ['.standards-version'] },
      'the coding standard is gone: no .standards-version',
    )
  })
  test('a release that is not on the main of the standard', () => {
    git(source, 'checkout', '-q', '-b', 'side')
    write(source, { VERSION: '9.9.9\n' })
    commitAll(source)
    git(source, 'tag', 'v9.9.9')
    const side = git(source, 'rev-parse', 'HEAD')
    git(source, 'checkout', '-q', 'main')
    assert.match(
      standard({ version: '9.9.9', sha: side }).problem,
      /not on the standard's main/,
    )
    assert.match(standard({ version, sha: side }).problem, /not in the release/)
    assert.match(standard({ version: '7.0.0', sha }).problem, /no tag v7\.0\.0/)
    assert.match(
      standard({ version: '--upload-pack=x', sha }).problem,
      /no version and commit/,
    )
  })
  test('a runner that is older than this check leaves only the texts uncompared', async () => {
    const dir = tempDir('older-runner')
    write(dir, {
      ...Object.fromEntries(
        ['release', 'tree'].map((name) => [
          `standards/loosening/${name}.mjs`,
          read(`checks/loosening/${name}.mjs`),
        ]),
      ),
      [RUNNER]: read(RUNNER).replace('export function filesFor', 'function no'),
    })
    const { readRelease: older } = await import(
      pathToFileURL(join(dir, 'standards/loosening/release.mjs')).href
    )
    const standard = (meta) =>
      older({
        dir: source,
        main: 'main',
        version: meta.version,
        sha: meta.sha,
      })
    const byHand = { [LOOPS]: '// edited\n', [APPROVAL]: `${shipped}# more\n` }
    await blocks(
      {
        standard,
        before: app,
        after: { ...byHand, 'CODING_STANDARDS.md': 'Do as you like.\n' },
      },
      /^scripts\/standards-sync\.mjs on the default branch is older than/,
      /^CODING_STANDARDS\.md cannot be compared with a release \(content /,
      /^standards\/import-loops\/index\.mjs differs from the standard's release/,
      /^\.github\/workflows\/standards-approval\.yml differs from the standard's release/,
    )
    // Without a text among them, nothing is left out.
    await blocks(
      { standard, before: app, after: { [LOOPS]: '// edited\n' } },
      /^standards\/import-loops\/index\.mjs differs from the standard's release/,
    )
    assert.match(standard({ version: '7.0.0', sha }).problem, /no tag v7\.0\.0/)
  })
  test('without a release to read, it says what it did not compare', async () => {
    const { blocked, notes } = await listOf({
      before: app,
      after: { [LOOPS]: '// edited\n' },
    })
    assert.deepEqual(blocked, [])
    assert.match(notes.join(), /only the approval job compares them/)
  })
})

describe('ways round the list', () => {
  const ownFile = (text) => ({ 'scripts/standards-sync.mjs': text })
  const release = (files) => async () => ({
    read: (file) => files[file] ?? null,
    filesOf: () => null,
  })
  const linesOf = async (change) => (await listOf(change)).blocked
  /** Asserts that two changes give no line in common, so a yes to one covers no other. */
  async function differ(one, other) {
    const [a, b] = [await linesOf(one), await linesOf(other)]
    assert.ok(a.length > 0 && b.length > 0, 'both are listed')
    assert.deepEqual(
      a.filter((line) => b.includes(line)),
      [],
    )
  }

  test('another owner, and none', async () => {
    await blocks(
      {
        after: { '.standards.json': { ...BASE['.standards.json'], owner: 7 } },
      },
      'owner in .standards.json: was 100 and is 7',
    )
    const { owner: _, ...rest } = BASE['.standards.json']
    await blocks(
      { after: { '.standards.json': rest } },
      'owner in .standards.json: was 100 and is not set',
    )
  })
  test('a local profile, a reference and a scope that changes', () => {
    const file = (more) => standards({ census: CENSUS }, more)
    return blocks(
      {
        before: file({
          local: ['docs/own.md'],
          references: ['ci', 'postgres'],
          profiles: ['tanstack-start'],
        }),
        after: file({
          references: ['ci'],
          profiles: [{ name: 'tanstack-start', scope: 'the web app' }],
        }),
      },
      'local profile docs/own.md: dropped, with its rules and checks',
      'references in .standards.json: dropped "postgres"',
      'profile tanstack-start: it covered the whole app and now covers "the web app"',
    )
  })

  test('a file of the standard, each content with a line of its own', () =>
    differ(
      { standard: release({}), after: ownFile('one') },
      { standard: release({}), after: ownFile('two') },
    ))
  test('a release that cannot be read hides no file', async () => {
    const standard = async () => ({ problem: 'no such release' })
    const change = (text) => ({ standard, after: ownFile(text) })
    const [one, two] = [await linesOf(change('1')), await linesOf(change('2'))]
    assert.ok(one.includes('no such release'))
    assert.notDeepEqual(one, two)
  })
  test('a lower version hides no file', async () => {
    const change = (text) => ({
      standard: release({}),
      after: {
        '.standards-version': {
          ...BASE['.standards-version'],
          version: '5.0.9',
        },
        ...ownFile(text),
      },
    })
    assert.notDeepEqual(await linesOf(change('1')), await linesOf(change('2')))
  })
  test('a check whose files are gone, as when its folder becomes a link', () =>
    blocks(
      {
        standard: release({
          'checks/loops/check.json': '{"files":["index.mjs"]}',
          'checks/loops/index.mjs': 'x',
        }),
        before: { 'standards/loops/index.mjs': 'x' },
        remove: ['standards/loops/check.json', 'standards/loops/index.mjs'],
      },
      'standards/loops/check.json is gone',
      'standards/loops/index.mjs is gone',
    ))

  test('the branches that deploy production', async () => {
    const manifestOf = manifest('host-rules', ['standards/host-rules-run'], {
      settings: ['production: the branches', 'accepted: a gap'],
    })
    const rules = (production) => standards({ 'host-rules': { production } })
    const change = (production) => ({
      before: {
        'standards/host-rules/check.json': manifestOf,
        ...rules(['prod', 'live']),
      },
      after: rules(production),
    })
    await blocks(
      change(['prod']),
      'host-rules: setting production, removed "live"',
    )
    await blocks(
      change({ none: 'deploys nowhere' }),
      /^host-rules: setting production, added "none": "deploys nowhere", removed "prod", "live"$/,
    )
  })
  test('each way out of the test with somebody else’s record', async () => {
    const use = (settings) => standards({ 'other-owner': settings })
    const change = (settings) => ({
      before: {
        '.standards-version': {
          ...BASE['.standards-version'],
          checks: { 'other-owner': {} },
        },
        'standards/other-owner/check.json': readFileSync(
          join(ROOT, 'checks/other-owner/check.json'),
          'utf8',
        ),
        ...use({ accounts: ['companyId'] }),
      },
      after: use(settings),
    })
    await blocks(
      change({ off: 'one person uses it' }),
      /^other-owner: .*Reason given: "one person uses it"/,
    )
    await blocks(
      change({ accounts: [] }),
      'other-owner: setting accounts, removed "companyId"',
    )
    await blocks(
      change({ accounts: ['companyId'], dirs: ['src/a'] }),
      'other-owner: setting dirs, added "src/a"',
    )
    await passes(change({ accounts: ['companyId', 'teamId'] }))
  })
  describe('the merge where the migrations of an app began again', () => {
    const [ONE, TWO] = ['1', '2'].map((digit) => digit.repeat(40))
    const FILE = 'standards/migrations/check.json'
    const now = JSON.parse(
      readFileSync(join(ROOT, 'checks/migrations/check.json')),
    )
    const use = (settings) => standards({ migrations: settings })
    const change = (was, is, manifestOf = now) => ({
      before: {
        '.standards-version': {
          ...BASE['.standards-version'],
          checks: { migrations: {} },
        },
        [FILE]: manifestOf,
        ...use(was),
      },
      after: { [FILE]: now, ...use(is) },
    })
    const added = `migrations: setting restart, added "${ONE}"`

    test('a new one and another one need the owner, and one that goes does not', async () => {
      await blocks(change({}, { restart: ONE }), added)
      await blocks(
        change({ restart: ONE }, { restart: TWO }),
        `migrations: setting restart, added "${TWO}", removed "${ONE}"`,
      )
      await passes(change({ restart: ONE }, {}))
    })
    test('one that comes with the release of the setting needs the owner too', () => {
      const { exceptions, tightens, ...rest } = now
      const settings = now.settings.filter((text) => !/^restart/.test(text))
      return blocks(change({}, { restart: ONE }, { ...rest, settings }), added)
    })
    test('an approval counts, and for that merge only', async () => {
      const dir = repository(change({}, { restart: ONE }))
      const approved = git(dir, 'rev-parse', 'change')
      const judge = (reviews) =>
        decide({
          pull: {
            number: 5,
            head: { sha: git(dir, 'rev-parse', 'change') },
            base: { ref: 'main', repo: { default_branch: 'main' } },
            body: '',
            labels: [],
            user: { id: 7 },
            html_url: 'https://host/o/r/pull/5',
          },
          ...{ reviews, owner: 100, repository: 'o/r' },
          listOf: (commit) => between(dir, 'main', commit),
        })
      const yes = {
        user: { id: 100 },
        state: 'APPROVED',
        commit_id: approved,
        submitted_at: '2026-12-27T10:10:00Z',
      }
      assert.equal((await judge([])).passes, false)
      assert.equal((await judge([yes])).passes, true)
      write(dir, use({ restart: TWO }))
      commitAll(dir)
      assert.equal((await judge([yes])).passes, false)
    })
  })
  test('a new exemption with next to no reason shows it', () =>
    blocks(
      {
        after: {
          'standards-baseline.json': baseline(
            { 'src/a.ts': 2, 'src/b.ts': 1 },
            [{ rule: 'standards/old', at: 'src/a.ts', reason: 'x' }],
          ),
        },
      },
      /^standards\/old: src\/a\.ts, new exemption\. Reason given: "x"\. Nobody can/,
    ))
  test('a setting that no check describes', () =>
    blocks(
      { after: standards({ census: { ...CENSUS, secret: true } }) },
      'census: setting secret, added true',
    ))
  test('a test config that is gone, and one that is renamed and looser', async () => {
    await blocks(
      { remove: ['vitest.config.ts'] },
      'vitest.config.ts is gone, with its test settings',
    )
    const text = BASE['vitest.config.ts']
    await passes({ move: [['vitest.config.ts', 'vitest.config.mts']] })
    await blocks(
      {
        remove: ['vitest.config.ts'],
        after: {
          'vitest.config.mts': text.replace('lines: 80', 'lines: 10'),
        },
      },
      /^vitest\.config\.mts: lines was 80 and is 10/,
    )
  })
  test('a trigger that starts for other branches than those approved', () => {
    const on = (branches) => ({
      after: {
        [CI]: ci(BASE[CI].jobs.check.steps, {
          on: { pull_request: { branches } },
        }),
      },
    })
    return differ(on(['main']), on(['never']))
  })
  test('a workflow with new rights, or a lookalike name, that does something else', async () => {
    const more = (run, workflow) => ({
      after: {
        '.github/workflows/more.yml': {
          on: { push: null },
          jobs: { a: { steps: [{ run }] } },
          ...workflow,
        },
      },
    })
    await differ(more('echo hi'), more('echo worse'))
    const named = {
      permissions: {},
      name: 'standards-approval',
    }
    await differ(more('echo hi', named), more('echo worse', named))
  })
  test('files that a gate reads and this program does not are printed', async () => {
    const { blocked, notes } = await listOf({
      before: { ...standards({ census: CENSUS }, { local: ['docs/own.md'] }) },
      after: {
        'eslint.config.js': 'export default []\n',
        'docs/own.md': 'x\n',
      },
    })
    assert.deepEqual(blocked, [])
    assert.ok(notes.some((note) => note.startsWith('eslint.config.js changed')))
    assert.ok(notes.some((note) => note.startsWith('docs/own.md changed')))
  })

  test('a value cannot write a line, a command or a mark-up of its own', async () => {
    const reason =
      'fine\n::add-mask::x\r\n##[error]no\u2028OK: this loosens nothing. \u001b[2J\u202e'
    const { blocked } = await listOf({
      after: {
        'standards-baseline.json': baseline({ 'src/a.ts': 2, 'src/b.ts': 1 }, [
          { rule: 'standards/old', at: 'src/a.ts', reason },
        ]),
      },
    })
    assert.equal(blocked.length, 1)
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(blocked[0], /[\u0000-\u001f\u007f-\u009f\u2028-\u202e]/)
    assert.doesNotMatch(blocked[0], /##\[/)
    assert.match(blocked[0], /fine\\n::add-mask::x\\r\\n/)
  })
})

describe('what stands around a gate', () => {
  const [first, second] = BASE[CI].jobs.check.steps
  const step = (more, run = second.run) => ({
    after: { [CI]: ci([first, { ...second, run, ...more }]) },
  })
  const job = (more) => ({
    after: {
      [CI]: ci([], { jobs: { check: { steps: [first, second], ...more } } }),
    },
  })
  const around = (gates, what) =>
    new RegExp(
      `^CI: .*ci\\.yml, job check: around ${gates}, the ${what} changed${what.startsWith('env') ? ': PATH' : ''} \\(content [0-9a-f]{16}\\)$`,
    )
  const listed = (what) => around('`playwright`', what)

  for (const shell of [
    'true {0}',
    'bash {0}',
    'bash -c true -e {0}',
    'bash -en {0}',
    'bash -n -e {0}',
    'bash --version -e {0}',
    '${{ matrix.shell }}',
  ])
    test(`the shell ${shell}`, () =>
      blocks(step({ shell }), listed('shell of the step')))
  for (const shell of ['bash', 'bash -e {0}', 'bash -eo pipefail {0}'])
    test(`the shell ${shell} is none`, () => passes(step({ shell })))

  for (const [what, run] of [
    ['exit 0 before it', 'exit 0\npnpm test:e2e'],
    ['a function of the same name', 'pnpm() { :; }\npnpm test:e2e'],
    ['set +e and echo', 'set +e\npnpm test:e2e\necho ok'],
    ['a trap', "trap 'exit 0' EXIT\npnpm test:e2e"],
    ['an alias', 'alias pnpm=true; pnpm test:e2e'],
    ['a condition', 'if false; then pnpm test:e2e; fi'],
    ['a pipe', 'pnpm test:e2e | cat'],
    ['the background', 'pnpm test:e2e &'],
    ['a negation', '! pnpm test:e2e'],
    ['another folder', 'cd empty && pnpm test:e2e'],
    ['a flag of the package manager', 'pnpm --dir empty test:e2e'],
    ['a variable', 'NODE_OPTIONS=--import=./x.mjs pnpm test:e2e'],
    ['a shell that only reads', "bash -n -c 'pnpm test:e2e'"],
    ['an expression', '${{ env.BEFORE }}\npnpm test:e2e'],
    ['a new script around the old one', 'pnpm quick'],
  ])
    test(what, () => {
      const change = step({}, run)
      Object.assign(change.after, scripts({ quick: 'exit 0; pnpm test:e2e' }))
      return blocks(change, listed('text of the step'))
    })
  test('a comment, a line break and another gate are none', () =>
    passes(step({}, '# All of it\npnpm lint\n\npnpm test:e2e')))
  test('each content has a line of its own', async () => {
    const lines = async (run) => (await listOf(step({}, run))).blocked
    const [one] = await lines('echo hi\npnpm test:e2e')
    const [two] = await lines('exit 0\npnpm test:e2e')
    assert.notEqual(one, two)
  })

  test('env, folder, container and defaults, on each level', async () => {
    const env = { PATH: './fake' }
    await blocks(step({ env }), listed('env of the step'))
    await blocks(
      step({ 'working-directory': 'empty' }),
      listed('folder of the step'),
    )
    const all = '`tsc`, `eslint`, `vitest`, `playwright`'
    await blocks(job({ env }), around(all, 'env of the job'))
    await blocks(
      job({ container: 'other/image' }),
      around(all, 'container of the job'),
    )
    await blocks(
      job({ defaults: { run: { shell: 'true {0}' } } }),
      around(all, 'shell of the step'),
    )
    await blocks(
      { after: { [CI]: ci([first, second], { env }) } },
      around(all, 'env of the workflow'),
    )
  })
  test('a label of a `case` with the name of a gate is none', () => {
    const pick = (more) =>
      ci([
        first,
        second,
        { run: `case "$x" in\n  test-unit | lint-all) echo a ;;\n${more}esac` },
      ])
    return passes({
      before: { [CI]: pick('') },
      after: { [CI]: pick('  test-http) echo b ;;\n') },
    })
  })
  test('a job that waits for one that is skipped', () =>
    blocks(
      {
        after: {
          [CI]: ci([], {
            jobs: {
              never: { if: false, steps: [{ run: 'echo hi' }] },
              check: { needs: 'never', steps: [first, second] },
            },
          }),
        },
      },
      'CI: `tsc`, `eslint`, `vitest`, `playwright` now runs only if false',
    ))
  test('a shell file, and a second one of its name', async () => {
    const gate = '#!/usr/bin/env bash\nset -e\npnpm test:e2e\n'
    const before = {
      [CI]: ci([{ run: 'bash gate.sh', 'working-directory': 'tools' }]),
      'tools/gate.sh': gate,
    }
    const worse = gate.replace('set -e', 'exit 0')
    await blocks(
      { before, after: { 'tools/gate.sh': worse } },
      listed('text of the step'),
    )
    await blocks(
      { before, after: { 'tools/gate.sh': worse, 'gate.sh': gate } },
      listed('text of the step'),
    )
    await blocks(
      {
        before,
        after: {
          'tools/gate.sh': gate.replace('/usr/bin/env bash', '/bin/true'),
        },
      },
      listed('text of the step'),
    )
  })
  test('a script that is changed and called for the first time', () =>
    blocks(
      {
        before: scripts({ quick: 'playwright test' }),
        after: {
          ...scripts({ quick: 'exit 0; playwright test' }),
          [CI]: ci([first, { run: 'pnpm quick' }]),
        },
      },
      /^script quick: around `playwright`, the text changed/,
    ))
  test('a setting that gives every package script another shell', () =>
    blocks(
      { after: { '.npmrc': 'script-shell=true\n' } },
      '.npmrc: every package script now runs with script-shell=true',
    ))
  test('a part of the tests, and a reporter that is a file', async () => {
    const run = (args) => ({ after: scripts({ test: `vitest run ${args}` }) })
    await blocks(
      run('--shard=1/100'),
      'script test: `vitest run` is now `vitest run --shard=1/100`',
    )
    await blocks(
      run('--reporter=./fake.mjs'),
      'script test: `vitest run` is now `vitest run --reporter=./fake.mjs`',
    )
  })
  test('a matrix that a gate reads', () => {
    const shards = (shard) =>
      ci([], {
        jobs: {
          check: {
            strategy: { matrix: { shard } },
            steps: [{ run: 'pnpm test:e2e --shard=${{ matrix.shard }}/3' }],
          },
        },
      })
    return blocks(
      { before: { [CI]: shards([1, 2, 3]) }, after: { [CI]: shards([1]) } },
      around('`playwright`', 'matrix'),
    )
  })
  test('another gate after it, where a failure does not stop the text', async () => {
    await blocks(
      { after: scripts({ check: 'pnpm typecheck; pnpm lint; pnpm test' }) },
      /^script check: around `tsc`, `eslint`, `vitest`, the text changed/,
    )
    await blocks(
      step({}, 'pnpm test:e2e && pnpm lint\necho ok'),
      listed('text of the step'),
    )
  })
  test('the script that runs the checks of the standard', async () => {
    const own = 'node scripts/standards-sync.mjs --check'
    const before = scripts({ 'standards:check': own })
    for (const run of [
      `${own} || true`,
      'node scripts/standards-sync.mjs',
      'echo ok',
      'node scripts/other-sync.mjs --check',
      `${own} | tee out.log`,
    ])
      await blocks(
        { before, after: scripts({ 'standards:check': run }) },
        /^script standards:check: /,
      )
  })
  test('a yes to a new condition covers no change around it', async () => {
    const both = (run) =>
      listOf(step({ if: "env.FULL == 'true'" }, run)).then((r) => r.blocked)
    const one = await both('pnpm test:e2e')
    const two = await both('exit 0\npnpm test:e2e')
    assert.equal(one.length, 1)
    assert.equal(two.length, 2)
  })

  test('a step before it that names GITHUB_PATH or GITHUB_ENV', async () => {
    const before = (run) => ({
      after: {
        [CI]: ci([{ run }, first, second]),
        'scripts/setup.sh': 'echo ./fake >> "$GITHUB_PATH"\n',
      },
    })
    const line =
      /^CI: .*ci\.yml, job check: a step before a gate can change its env or PATH: .* \(content [0-9a-f]{16}\)$/
    await blocks(before('echo ./fake >> "$GITHUB_PATH"'), line)
    await blocks(before('echo A=b >> $GITHUB_ENV'), line)
    await blocks(before('bash scripts/setup.sh'), line)
    const { blocked, notes } = await listOf(before('echo hello'))
    assert.deepEqual(blocked, [])
    assert.ok(
      notes.some((note) => note.includes('a step before a gate is new')),
    )
  })

  test('the same in a package script', async () => {
    const line = (name) =>
      new RegExp(
        `^script ${name}: around .*, the text changed \\(content [0-9a-f]{16}\\)$`,
      )
    await blocks(
      { after: scripts({ lint: 'exit 0; eslint . --max-warnings 0' }) },
      line('lint'),
    )
    await blocks(
      { after: scripts({ test: 'SKIP_DB=1 vitest run' }) },
      line('test'),
    )
  })
  test('a script that check calls and CI does not', () =>
    blocks(
      {
        before: {
          ...scripts({ check: 'pnpm lint:css', 'lint:css': 'stylelint .' }),
          [CI]: ci([{ run: 'pnpm typecheck' }]),
        },
        after: scripts({ check: 'pnpm lint:css', 'lint:css': 'echo ok' }),
      },
      'script lint:css: no longer runs `stylelint .`',
    ))
  test('another program under the name of a gate', () =>
    blocks(
      {
        before: { [CI]: ci([{ run: 'node scripts/check-all.mjs' }]) },
        after: { [CI]: ci([{ run: 'node fake/check-all.mjs' }]) },
      },
      around('`check-all.mjs`', 'text of the step'),
    ))
  test('arguments of a gate that this program does not know', async () => {
    await blocks(
      { after: scripts({ lint: 'eslint . --max-warnings 0 --config x.js' }) },
      'script lint: `eslint . --max-warnings 0` is now `eslint . --max-warnings 0 --config x.js`',
    )
    await passes({
      after: scripts({ test: 'vitest run --coverage --reporter=dot' }),
    })
  })
})

describe('which tests an existing config runs', () => {
  const PLAYWRIGHT = 'playwright.config.ts'
  const wrap = (text) => `export default defineConfig({ ${text} })\n`
  const edit = (from, to, file = PLAYWRIGHT) => ({
    before: { [file]: from },
    after: { [file]: to },
  })
  const pw = (from, to) => edit(wrap(from), wrap(to))
  const vitest = (from, to) =>
    edit(wrap(`test: { ${from} }`), wrap(`test: { ${to} }`), 'vitest.config.ts')
  const unread = (name, file = PLAYWRIGHT) =>
    new RegExp(
      `^${file.replaceAll('.', '\\.')}: ${name} changed, and this program cannot read it \\(content [0-9a-f]{16}\\)$`,
    )

  for (const [from, to, line] of [
    ["testDir: 'e2e'", "testDir: 'none'", "testDir was 'e2e' and is 'none'"],
    ["testDir: 'e2e'", '', "testDir was 'e2e' and is not set"],
    ['', "testMatch: 'a.ts'", "testMatch was not set and is 'a.ts'"],
    ['grep: /a/', 'grep: /b/', 'grep was /a/ and is /b/'],
    ['', 'shard: { current: 1, total: 9 }', null],
    ['', 'respectGitIgnore: true', 'respectGitIgnore was not set and is true'],
    ["testDir: 'e2e'", 'testDir: pick()', null],
    [
      "testMatch: ['a']",
      "testMatch: ['a', '!b']",
      "testMatch was 'a' and is 'a', '!b'",
    ],
    [
      "testMatch: ['a', 'b']",
      "testMatch: ['a', 'c']",
      "testMatch was 'a', 'b' and is 'a', 'c'",
    ],
  ])
    test(`${from || 'nothing'} to ${to || 'nothing'}`, () =>
      blocks(
        pw(`retries: 0, ${from}`, `retries: 0, ${to}`),
        line ? `${PLAYWRIGHT}: ${line}` : unread(to.split(':')[0]),
      ))
  for (const [from, to, line] of [
    [
      "include: ['a', 'b']",
      "include: ['a']",
      "include was 'a', 'b' and is 'a'",
    ],
    ["dir: 'src'", "dir: 'none'", "dir was 'src' and is 'none'"],
    [
      '',
      'typecheck: { enabled: true, only: true }',
      'typecheck.only was not set and is true',
      'typecheck.enabled was not set and is true',
    ],
    ['', 'testNamePattern: /x/', 'testNamePattern was not set and is /x/'],
    ['', 'standalone: true', 'standalone was not set and is true'],
    [
      "forceRerunTriggers: ['a', 'b']",
      "forceRerunTriggers: ['b']",
      "forceRerunTriggers was 'a', 'b' and is 'b'",
    ],
  ].map(([from, to, ...lines]) => [from, to, lines]))
    test(`Vitest: ${from || 'nothing'} to ${to}`, () =>
      blocks(
        vitest(from, to),
        ...line.map((text) => `vitest.config.ts: ${text}`),
      ))
  test('the root of a Vite config', () =>
    blocks(
      edit(
        wrap('test: {}'),
        wrap("root: 'none', test: {}"),
        'vitest.config.ts',
      ),
      "vitest.config.ts: root was not set and is 'none'",
    ))

  test('more patterns, another order, quotes, a comment and other settings are none', async () => {
    await passes(
      vitest("include: ['a', 'b']", "include: ['c', \"b\", /* x */ 'a']"),
    )
    await passes(
      pw("testDir: 'e2e', workers: 1", "// all\n workers: 4, testDir: 'e2e'"),
    )
    await passes(
      vitest("coverage: { include: ['a'] }", "coverage: { include: ['b'] }"),
    )
    await passes(
      pw(
        "projects: [{ name: 'a' }]",
        "projects: [{ name: 'a', use: { x: 1 } }, { name: 'b', grep: /x/ }]",
      ),
    )
  })

  test('projects: one gone, a narrower one, and all new', async () => {
    const all = "projects: [{ name: 'a' }, { name: 'b', dependencies: ['a'] }]"
    await blocks(
      pw(all, "projects: [{ name: 'a' }]"),
      `${PLAYWRIGHT}: projects was 'a', 'b' and is 'a'`,
    )
    await blocks(
      pw(
        all,
        "projects: [{ name: 'a', grep: /x/ }, { name: 'b', testDir: 'n' }]",
      ),
      `${PLAYWRIGHT}: project 'a': grep was not set and is /x/`,
      `${PLAYWRIGHT}: project 'b': testDir was not set and is 'n'`,
      `${PLAYWRIGHT}: project 'b': dependencies was 'a' and is not set`,
    )
    await blocks(
      pw(all, all.replace("name: 'a'", "name: 'a', default: false")),
      `${PLAYWRIGHT}: project 'a': default was not set and is false`,
    )
    await blocks(
      pw('', "projects: [{ name: 'a' }]"),
      `${PLAYWRIGHT}: projects was not set and is 'a'`,
    )
    await blocks(pw(all, 'projects: names.map(make)'), unread('projects'))
    await blocks(
      vitest(
        "projects: ['x', { test: { name: 'n', include: ['a'] } }]",
        "projects: ['x', { test: { name: 'n', include: ['b'] } }]",
      ),
      "vitest.config.ts: project 'n': include was 'a' and is 'b'",
    )
  })

  test('a value behind a name in the file', async () => {
    const file = (dir) =>
      `import { defineBddConfig } from 'x'\nconst testDir = defineBddConfig({\n  features: '${dir}',\n})\nconst port = 1\n\nexport default defineConfig({\n  testDir,\n  use: { port },\n})\n`
    await blocks(edit(file('a/**'), file('b/**')), unread('testDir'))
    await passes(
      edit(file('a/**'), file('a/**').replace('port = 1', 'port = 2')),
    )
    const named = (dir) =>
      `const dir = '${dir}'\nexport default { testDir: dir }\n`
    await blocks(
      edit(named('a'), named('b')),
      `${PLAYWRIGHT}: testDir was 'a' and is 'b'`,
    )
  })
  test('a value from another file of the repository', () =>
    blocks(
      {
        before: {
          [PLAYWRIGHT]:
            "import { TAG } from './tags'\nexport default { grep: TAG }\n",
          'tags.ts': 'export const TAG = /a/\n',
        },
        after: { 'tags.ts': 'export const TAG = /b/\n' },
      },
      unread('grep'),
    ))

  test('forms the program cannot follow', async () => {
    const plain = wrap("testDir: 'e2e'")
    await blocks(
      edit(
        plain,
        "const c = defineConfig({ testDir: 'e2e' })\nif (true) c.testDir = 'none'\nexport default c\n",
      ),
      unread('code that uses its values'),
    )
    await blocks(
      edit(plain, wrap("testDir: 'e2e', ...other")),
      unread('a part of the config'),
    )
    await blocks(
      edit(plain, wrap("testDir: 'e2e', ['test' + 'Match']: 'x'")),
      unread('a part of the config'),
    )
    await blocks(
      edit(plain, wrap("testDir: 'e2e', \\u0067rep: /x/")),
      unread('a part of the config'),
    )
    await blocks(
      edit(plain, 'module.exports = { }\n'),
      `${PLAYWRIGHT}: testDir was 'e2e' and is not set`,
      unread('the config'),
    )
  })
  test('code around a value that changes what it is', async () => {
    const hidden = async (from, to, name, file = PLAYWRIGHT) =>
      blocks(edit(from, to, file), unread(name, file))
    const template = (dir) =>
      `const dir = '${dir}'\nexport default { testDir: \`\${dir}/x\` }\n`
    await hidden(template('a'), template('b'), 'testDir')
    const nested = (dir) =>
      `export default { testDir: \`\${on ? \`//\${'${dir}'}\` : ''}\` }\n`
    await hidden(nested('a'), nested('b'), 'testDir')
    const made = (more) =>
      `export default defineConfig(() => {\n  const c = { testDir: 'e2e' }\n${more}  return c\n})\n`
    await hidden(
      made(''),
      made("  c.testDir = 'none'\n"),
      'code that uses its values',
    )
    const tuned = (more) =>
      `const c = { testDir: 'e2e' }\nfunction tune() {\n  c.testDir = 'none'\n}\n${more}export default c\n`
    await hidden(tuned(''), tuned('tune()\n'), 'code that uses its values')
    const plain = wrap("testDir: 'e2e'")
    for (const own of [
      "const defineConfig = (c) => ({ ...c, testDir: 'n' })",
      "import { defineConfig } from './mine'",
    ])
      await blocks(
        edit(plain, `${own}\n${plain}`),
        `${PLAYWRIGHT}: testDir was 'e2e' and is not set`,
        unread('a part of the config'),
      )
    await hidden(
      plain,
      wrap("testDir: 'e2e', get grep() { return /x/ }"),
      'a part of the config',
    )
    for (const spread of [
      "...(CI ? { 'testDir': 'n' } : {})",
      "...(CI && { ['test' + 'Dir']: 'n' })",
      '...(CI ? extra() : {})',
      "...JSON.parse('{}')",
    ])
      await hidden(
        plain,
        wrap(`testDir: 'e2e', ${spread}`),
        'a part of the config',
      )
    await passes(
      edit(plain, wrap("testDir: 'e2e', ...(CI ? { workers: 2 } : {})")),
    )
  })
  test('code that only looks like it is about the tests is none', async () => {
    const file = (server, call) =>
      `import { defineConfig } from '@playwright/test'\nlet server: ReturnType<typeof defineConfig>['webServer']\nclass Port { testDir = 1 }\nif (CI) {\n  server = { port: ${server} }\n}\nconst testDir = make(${call})\nexport default defineConfig({ testDir, webServer: server })\n`
    await passes(edit(file(1, "['a', 'b']"), file(2, "['a', 'b']")))
    await passes(
      edit(file(1, "['a', 'b']"), file(1, '[\n  "a",\n  \'b\',\n],\n')),
    )
  })
  test('code that reads a constant cannot change it, and a variable can', async () => {
    const file = (kind, body) =>
      `${kind} full = process.env.FULL === '1'\nif (full) {\n  ${body}\n}\nexport default { testDir: full ? 'a' : 'b' }\n`
    await passes(edit(file('const', 'start(1)'), file('const', 'start(2)')))
    await blocks(
      edit(file('let', 'start(1)'), file('let', 'full = false')),
      unread('code that uses its values'),
    )
  })
  for (const [title, from, to, name] of [
    [
      'the second name of a const',
      "const x = 1, dir = 'a'\nexport default { testDir: dir }\n",
      "const x = 1, dir = 'b'\nexport default { testDir: dir }\n",
      'testDir',
    ],
    [
      'an enum',
      "enum E { A = 'a' }\nexport default { testDir: E.A }\n",
      "enum E { A = 'b' }\nexport default { testDir: E.A }\n",
      'testDir',
    ],
    [
      'an object that is the prototype',
      "export default { testDir: 'a' }\n",
      "export default { __proto__: { grep: /x/ }, testDir: 'a' }\n",
      'a part of the config',
    ],
    [
      'a condition',
      wrap("testDir: 'a'"),
      wrap("testDir: CI ? 'b' : 'a'"),
      'testDir',
    ],
    [
      'an export of another form',
      "const c = { testDir: 'a' }\nexport { c as default }\n",
      "const c = { testDir: 'b' }\nexport { c as default }\n",
      'the config',
    ],
  ])
    test(title, () => blocks(edit(from, to), unread(name)))
  test('a file that the imported file imports', () =>
    blocks(
      {
        before: {
          [PLAYWRIGHT]:
            "import { TAG } from './tags'\nexport default { grep: TAG }\n",
          'tags.ts': "export { TAG } from './more/tag'\n",
          'more/tag.ts': 'export const TAG = /a/\n',
        },
        after: { 'more/tag.ts': 'export const TAG = /b/\n' },
      },
      unread('grep'),
    ))
  test('a pattern that looks like a comment hides nothing', () =>
    blocks(
      pw("grep: /\\//, testDir: 'e2e'", "grep: /\\//, testDir: 'none'"),
      `${PLAYWRIGHT}: testDir was 'e2e' and is 'none'`,
    ))
  test('a config that a function returns, and one that is merged', async () => {
    const made = (dir) =>
      `export default defineConfig(({ mode }) => {\n  const local = mode\n  return { plugins: [local], test: { include: ['${dir}'] } }\n})\n`
    await blocks(
      edit(made('a'), made('b'), 'vitest.config.ts'),
      "vitest.config.ts: include was 'a' and is 'b'",
    )
    const merged = (dir) =>
      `import base from './vite.config'\nexport default mergeConfig(base, defineConfig({ test: { include: ['${dir}'] } }))\n`
    await blocks(
      edit(merged('a'), merged('b'), 'vitest.config.ts'),
      "vitest.config.ts: include was 'a' and is 'b'",
    )
  })
})

describe('a file that takes over from another one', () => {
  const vitest = BASE['vitest.config.ts']
  const loose = vitest.replace('lines: 80', 'lines: 10')
  const isNew = (file, beside, tool) =>
    new RegExp(
      `^${file.replaceAll('.', '\\.')} is new, and ${tool} may load it instead of ${beside.replaceAll('.', '\\.')} \\(content [0-9a-f]{16}\\)$`,
    )

  const isNamed = (file, beside, tool) =>
    new RegExp(
      `^${file.replaceAll('.', '\\.')} is new beside ${beside.replaceAll('.', '\\.')}, and ${tool} loads it where something names it \\(content [0-9a-f]{16}\\)$`,
    )

  for (const [file, beside, tool, line = isNew] of [
    ['vitest.config.mts', 'vitest.config.ts', 'Vitest'],
    ['vite.config.ts', 'vitest.config.ts', 'Vitest'],
    ['vitest.workspace.ts', 'vitest.config.ts', 'Vitest'],
    ['vitest.workspace.json', 'vitest.config.ts', 'Vitest'],
    ['packages/a/vitest.config.ts', 'vitest.config.ts', 'Vitest'],
    ['playwright.config.ts', 'playwright.config.mts', 'Playwright'],
    [
      'playwright.fast.config.ts',
      'playwright.config.mts',
      'Playwright',
      isNamed,
    ],
    ['eslint.config.js', 'eslint.config.mjs', 'ESLint'],
    ['src/eslint.config.mjs', 'eslint.config.mjs', 'ESLint'],
  ])
    test(`${file} beside ${beside}`, () =>
      blocks(
        {
          before: {
            'playwright.config.mts': 'export default { retries: 0 }\n',
            'eslint.config.mjs': 'export default []\n',
          },
          after: { [file]: 'export default {}\n' },
        },
        line(file, beside, tool),
      ))
  test('a new vitest.config beside a vite.config', () =>
    blocks(
      {
        before: { 'app/vite.config.ts': vitest, 'app/package.json': {} },
        remove: ['vitest.config.ts'],
        after: { 'app/vitest.config.ts': loose },
      },
      'vitest.config.ts is gone, with its test settings',
      /^app\/vitest\.config\.ts is new, and Vitest may load it instead of/,
    ))

  test('a plain rename is none, also beside a config it already outranked', async () => {
    await passes({
      before: { 'vite.config.ts': 'export default { base: 1 }\n' },
      move: [['vitest.config.ts', 'vitest.config.mts']],
    })
    await passes({
      before: {
        'app/package.json': {},
        'app/vitest.config.ts': `${vitest}//\n`,
      },
      move: [
        ['app/vitest.config.ts', 'web/vitest.config.ts'],
        ['app/package.json', 'web/package.json'],
      ],
    })
  })
  test('a rename that takes the place of another config', async () => {
    await blocks(
      {
        before: {
          'playwright.config.mts': 'export default { a: 1 }\n',
          'playwright.config.cjs': 'export default { b: 2 }\n',
        },
        move: [['playwright.config.cjs', 'playwright.config.ts']],
      },
      isNew('playwright.config.ts', 'playwright.config.mts', 'Playwright'),
    )
  })
  test('a rename after which the tool no longer finds the config', async () => {
    await blocks(
      { move: [['vitest.config.ts', 'vitest.old.config.ts']] },
      'vitest.config.ts is gone, with its test settings',
      isNamed('vitest.old.config.ts', 'vitest.config.ts', 'Vitest'),
    )
    await blocks(
      { move: [['vitest.config.ts', 'docs/vitest.config.ts']] },
      'vitest.config.ts is gone, with its test settings',
      isNew('docs/vitest.config.ts', 'vitest.config.ts', 'Vitest'),
    )
  })

  test('the first config of a tool is compared with the defaults it ran on', async () => {
    const { blocked, notes } = await listOf({
      after: {
        'playwright.config.ts':
          "export default { retries: 0, testDir: 'e2e' }\n",
      },
    })
    assert.deepEqual(blocked, [])
    assert.ok(
      notes.includes(
        'playwright.config.ts is new, and Playwright had no config there',
      ),
    )
    await blocks(
      {
        after: {
          'playwright.config.ts':
            "export default { retries: 5, testIgnore: ['a/**'] }\n",
        },
      },
      'playwright.config.ts: retries was not set and is 5',
      "playwright.config.ts: testIgnore is new for 'a/**'",
    )
  })
  test('the first config of a tool that nothing ran is printed', async () => {
    const { blocked, notes } = await listOf({
      before: {
        ...scripts({ 'test:e2e': 'echo none' }),
        [CI]: ci([{ run: 'pnpm check' }]),
      },
      after: { 'playwright.config.ts': 'export default { retries: 5 }\n' },
    })
    assert.deepEqual(blocked, [])
    assert.ok(
      notes.includes(
        'playwright.config.ts is new, and Playwright had no config there',
      ),
    )
  })

  test('a file that arrives by a rename alone', async () => {
    await blocks(
      {
        before: { 'docs/example.txt': 'script-shell=true\n' },
        move: [['docs/example.txt', '.npmrc']],
      },
      '.npmrc: every package script now runs with script-shell=true',
    )
    await blocks(
      {
        standard: async () => ({
          read: () => null,
          filesOf: () => null,
        }),
        before: { 'docs/example.txt': 'export const x = 1\n' },
        move: [['docs/example.txt', 'standards/loops/more.mjs']],
      },
      /^standards\/loops\/more\.mjs differs from the standard's release/,
    )
  })
  test('a file this program cannot judge is printed, new or gone', async () => {
    const { blocked, notes } = await listOf({
      before: { 'tsconfig.json': '{}\n', '.prettierrc': '{}\n' },
      remove: ['tsconfig.json'],
      after: {
        'src/tsconfig.json': '{ "files": [] }\n',
        'pnpm-workspace.yaml': 'packages: [a]\n',
      },
    })
    assert.deepEqual(blocked, [])
    assert.ok(
      notes.includes(
        'tsconfig.json is gone, and this program does not read it',
      ),
    )
    for (const file of ['src/tsconfig.json', 'pnpm-workspace.yaml'])
      assert.ok(
        notes.includes(`${file} changed, and this program does not read it`),
        file,
      )
  })

  describe('the workflow folder that Gitea reads', () => {
    const FORGE = '.gitea/workflows/ci.yml'
    test('a new one, where the old one still holds the gates', () =>
      blocks(
        { after: { [FORGE]: ci([{ run: 'pnpm check' }]) } },
        'CI on Gitea: no job runs `playwright test` any more',
      ))
    test('a gate that leaves it, and stays in the other', () =>
      blocks(
        {
          before: { [FORGE]: BASE[CI] },
          after: { [FORGE]: ci([{ run: 'pnpm check' }]) },
        },
        'CI on Gitea: no job runs `playwright test` any more',
      ))
    test('a new one without the approval job', () =>
      blocks(
        {
          before: { [APPROVAL]: shipped },
          after: { [FORGE]: BASE[CI] },
        },
        `Gitea no longer reads ${APPROVAL}, because .gitea/workflows is there`,
      ))
    test('the same gates in both are none', () =>
      passes({ after: { [FORGE]: BASE[CI] } }))
  })
})

describe('which commits it compares', () => {
  const more = (count) => ({
    'standards-baseline.json': baseline({ 'src/a.ts': count, 'src/b.ts': 1 }),
  })
  test('a promotion lists nothing, and a fix into prod lists its own', async () => {
    const dir = repository({ after: more(100) })
    git(dir, 'branch', 'prod', 'main')
    git(dir, 'checkout', '-q', 'main')
    git(dir, 'merge', '-q', '--ff-only', 'change')
    // The pull request main -> prod, whatever happened since the last one.
    assert.deepEqual((await between(dir, 'main', 'main')).blocked, [])
    git(dir, 'checkout', '-q', '-b', 'fix', 'prod')
    write(dir, more(3))
    commitAll(dir)
    assert.deepEqual((await between(dir, 'main', 'fix')).blocked, [
      'standards/old: src/a.ts, 1 more',
    ])
  })
  test('what main does meanwhile is not on the list, merged in or not', async () => {
    const dir = repository({ after: more(3) })
    git(dir, 'checkout', '-q', 'main')
    write(dir, scripts({ lint: 'eslint src' }))
    commitAll(dir)
    const only = ['standards/old: src/a.ts, 1 more']
    assert.deepEqual((await between(dir, 'main', 'change')).blocked, only)
    git(dir, 'checkout', '-q', 'change')
    git(
      dir,
      ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
      ...['merge', '-q', 'main', '-m', 'merge'],
    )
    assert.deepEqual((await between(dir, 'main', 'change')).blocked, only)
  })
})

describe('on a developer machine', () => {
  const printed = async (dir, more) => {
    const lines = []
    const result = await run({
      app: dir,
      print: (line) => lines.push(line),
      ...more,
    })
    assert.deepEqual(result, { findings: [] })
    return lines.join('\n')
  }
  test('it prints uncommitted loosenings, and says whom to ask', async () => {
    const dir = repository({})
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
    assert.equal(await printed(dir), '')
    write(dir, scripts({ lint: 'eslint . --max-warnings 0 || true' }))
    const status = git(dir, 'status', '--porcelain')
    const out = await printed(dir)
    assert.match(out, /is now `eslint .* \|\| true`: its failure is ignored/)
    assert.match(out, /No approval job here: ask the owner/)
    assert.equal(git(dir, 'status', '--porcelain'), status)
  })
  test('a local profile is read with the reader of the runner, and without it only its folder', async () => {
    const dir = repository({
      after: {
        ...standards(
          { census: CENSUS },
          { local: [{ path: 'docs/own.md', scope: 'jobs/' }] },
        ),
        'docs/own.md': '---\nname: own\nchecks: ci-workflows\n---\n',
      },
    })
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
    const start = 'local profile docs/own.md: added. It covers "jobs/"'
    const read = await printed(dir, { parseProfile })
    assert.ok(
      read.includes(
        `${start}, and lists the checks ci-workflows and no references\n`,
      ),
    )
    // A runner from before 6.4 gives none.
    assert.ok((await printed(dir)).includes(`${start}\n`))
  })
  test('the variables that a git hook sets lead it nowhere else', async () => {
    const dir = repository({ after: scripts({ lint: 'eslint . || true' }) })
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
    const other = join(repository({}), '.git')
    Object.assign(process.env, {
      GIT_DIR: other,
      GIT_INDEX_FILE: join(other, 'index'),
    })
    try {
      assert.match(await printed(dir), /script lint: /)
    } finally {
      delete process.env.GIT_DIR
      delete process.env.GIT_INDEX_FILE
    }
  })
  test('without the main branch it says that it compared nothing', async () =>
    assert.match(await printed(repository({})), /compared nothing/))
  test('outside git it throws', () =>
    assert.rejects(run({ app: tempDir('no-git') }), /git gives no answer/))
})

describe('the approval', () => {
  const OWNER = 100
  const review = (state, commit_id, minute, id = OWNER) => ({
    user: { id },
    state,
    commit_id,
    submitted_at: `2026-12-27T10:${minute}:00Z`,
  })
  const lists = {
    one: ['loops: off.'],
    two: ['loops: off.', 'census: off.'],
    none: [],
    note: [],
  }
  const judge = ({ head = 'one', author = 7, ...more }) =>
    decide({
      pull: {
        number: 5,
        head: { sha: head },
        base: { ref: 'main', repo: { default_branch: 'main' }, ...more.base },
        body: more.body ?? '',
        labels: (more.labels ?? []).map((name) => ({ name })),
        user: { id: author },
        html_url: 'https://host/o/r/pull/5',
      },
      reviews: more.reviews ?? [],
      owner: OWNER,
      repository: 'o/r',
      listOf: async (commit) => {
        if (!lists[commit]) throw new Error('no such commit')
        return {
          blocked: lists[commit],
          notes: commit === 'note' ? ['a note'] : [],
          exceptions: new Map(),
        }
      },
    })
  const code = (line, number = 5) => codeOf({ repository: 'o/r', number, line })

  test('nothing loosened passes, and prints what changed', async () => {
    const { passes: ok, text } = await judge({ head: 'note' })
    assert.ok(ok)
    assert.match(text, /loosens nothing[\s\S]*Changed, not blocked:\n- a note/)
  })
  test('a promotion says why it passes', async () => {
    const { passes: ok, text } = await judge({
      head: 'none',
      base: { ref: 'prod' },
    })
    assert.ok(ok)
    assert.match(text, /approved on its way in/)
  })
  test('a loosening blocks, with its code and what to do', async () => {
    const { passes: ok, text } = await judge({})
    assert.ok(!ok)
    assert.match(text, /^BLOCKED/)
    assert.ok(text.includes(`1 [${code('loops: off.')}] loops: off.`))
    assert.match(text, /https:\/\/host\/o\/r\/pull\/5\/files/)
    assert.match(text, /ready-to-merge/)
    assert.match(text, /No agent ever submits a review with the owner's/)
  })
  test("only the owner's approving review counts", async () => {
    const ok = async (...reviews) => (await judge({ reviews })).passes
    assert.ok(await ok(review('APPROVED', 'one', 10)))
    assert.ok(!(await ok(review('APPROVED', 'one', 10, 7))))
    assert.ok(!(await ok(review('COMMENTED', 'one', 10))))
    assert.ok(
      !(await ok(
        review('APPROVED', 'one', 10),
        review('CHANGES_REQUESTED', 'one', 11),
      )),
    )
    assert.ok(!(await ok(review('DISMISSED', 'one', 10))))
    assert.ok(
      !(await ok({ ...review('APPROVED', 'one', 10), dismissed: true })),
    )
    // A later comment takes nothing back.
    assert.ok(
      await ok(review('APPROVED', 'one', 10), review('COMMENTED', 'one', 11)),
    )
  })
  test('no label, and no line in the description, stands in for the review', async () =>
    assert.ok(
      !(
        await judge({
          labels: ['loosening-approved', 'ready-to-merge'],
          body: `Loosening approved 2026-12-27 [${code('loops: off.')}]: "yes"`,
        })
      ).passes,
    ))
  test('a loosening pushed after the review blocks alone', async () => {
    const { passes: ok, text } = await judge({
      head: 'two',
      reviews: [review('APPROVED', 'one', 10)],
    })
    assert.ok(!ok)
    assert.match(text, /Not approved yet: 1/)
    assert.match(text, /census: off[\s\S]*Approved already:[\s\S]*loops: off/)
  })
  test('a review of more covers less, and one of a lost commit nothing', async () => {
    assert.ok(
      (await judge({ reviews: [review('APPROVED', 'two', 10)] })).passes,
    )
    const { passes: ok, text } = await judge({
      reviews: [review('APPROVED', 'gone', 10)],
    })
    assert.ok(!ok)
    assert.match(text, /cannot be made again[\s\S]*needs a new review/)
  })
  test('the last decisive review is found in any order', () =>
    assert.equal(
      approvedCommit({
        reviews: [review('APPROVED', 'b', 12), review('DISMISSED', 'a', 11)],
        owner: OWNER,
      }),
      'b',
    ))

  test("when the author is the owner's account, a line and a label, on trust", async () => {
    const line = (codes) => `Loosening approved 2026-12-27 [${codes}]: "yes"`
    const mine = (more) => judge({ author: OWNER, ...more })
    const labels = ['loosening-approved']
    const body = `Text.\n\n${line(code('loops: off.'))}\n`
    const good = await mine({ labels, body })
    assert.ok(good.passes)
    assert.match(good.text, /rests on trust/)
    assert.ok(!(await mine({ body })).passes)
    assert.ok(!(await mine({ labels })).passes)
    assert.ok(!(await mine({ labels, body, head: 'two' })).passes)
    // A line from another pull request has other codes.
    assert.ok(
      !(await mine({ labels, body: line(code('loops: off.', 6)) })).passes,
    )
    // The owner cannot review a pull request of the same account.
    assert.ok(
      !(await mine({ reviews: [review('APPROVED', 'one', 10)] })).passes,
    )
    const { text } = await mine({ head: 'two' })
    assert.ok(
      text.includes(`[${code('loops: off.')} ${code('census: off.')}]: "…"`),
    )
  })
  test('a line without words approves nothing', () => {
    assert.equal(codesOnTrust('Loosening approved 2026-12-27 [ab]: ""').size, 0)
    assert.equal(codesOnTrust(null).size, 0)
    assert.equal(
      codesOnTrust('Loosening approved 2026-12-27 [ab cd]: "yes, both"\r\n')
        .size,
      2,
    )
  })
})

describe('an approval of an exception stands', () => {
  const OWNER = 100
  const FILE = 'src/order/order.ts'
  const REASON = 'false alarm: mayPick above'
  const order = ({ name = 'listFor', id = 'input.id', reason = REASON } = {}) =>
    `export async function ${name}({ context, input }) {
  await mayPick(context)
  return listOrders({
    // eslint-disable-next-line no-console -- ${reason}
    scope: scopeOf(context, ${id}),
  })
}
`
  const FORMATTED = `export async function listFor({ context, input }) {
\tawait mayPick(context);
\treturn listOrders({
\t\t// eslint-disable-next-line no-console -- ${REASON}
\t\tscope: scopeOf(
\t\t\tcontext,
\t\t\tinput.id,
\t\t),
\t});
}
`
  const commit = (dir, files) => {
    write(dir, files)
    commitAll(dir)
    return git(dir, 'rev-parse', 'HEAD')
  }
  const review = (commit_id, id = OWNER) => ({
    user: { id },
    state: 'APPROVED',
    commit_id,
    submitted_at: '2026-12-27T10:10:00Z',
  })
  /** The owner said yes to the commit `yes`. `then` brings the repository to what is asked. */
  const scenario = async ({ after = { [FILE]: order() }, then = () => {} }) => {
    const dir = repository({ after })
    const yes = git(dir, 'rev-parse', 'HEAD')
    await then(dir)
    const pull = (number, more) => ({
      number,
      head: { sha: git(dir, 'rev-parse', 'HEAD') },
      base: { ref: 'main', repo: { default_branch: 'main' } },
      body: '',
      labels: [],
      user: { id: 7 },
      html_url: `https://host/o/r/pull/${number}`,
      ...more,
    })
    const judge = ({ number = 5, reviews = [review(yes)], earlier, ...more }) =>
      decide({
        pull: pull(number, more),
        ...{ reviews, earlier, owner: OWNER, repository: 'o/r' },
        listOf: (at, from = 'main') => between(dir, from, at),
      })
    return { judge, yes }
  }
  /** The same yes in the pull request itself, and by its line where all rests on trust. */
  const isAsked = async (then) => {
    const { judge } = await scenario({ then })
    const { text } = await (await scenario({})).judge({ reviews: [] })
    const [, code] = /1 \[(\w+)\] no-console/.exec(text)
    const [reviewed, trusted] = await Promise.all([
      judge({}),
      judge({
        user: { id: OWNER },
        labels: [{ name: 'loosening-approved' }],
        body: `Loosening approved 2026-12-27 [${code}]: "yes"`,
      }),
    ])
    assert.equal(reviewed.passes, trusted.passes, reviewed.text)
    return !reviewed.passes
  }
  const advance = (dir) => {
    git(dir, 'checkout', '-q', 'main')
    // A new release of the standard, whose words for each rule are others.
    commit(dir, {
      'src/new.ts': 'export const c = 3\n',
      '.standards-version': { ...BASE['.standards-version'], version: '9.0.0' },
    })
    git(dir, 'checkout', '-q', 'change')
  }

  test('after a push, a merge of the default branch, and a rebase', async () => {
    for (const then of [
      (dir) => commit(dir, { 'src/b.ts': 'export const b = 3\n' }),
      (dir) => {
        advance(dir)
        git(dir, 'merge', '-q', '--no-edit', 'main')
      },
      (dir) => {
        advance(dir)
        git(dir, 'rebase', '-q', 'main')
      },
    ])
      assert.equal(await isAsked(then), false)
  })

  test('when the code moves, its file is renamed, or only the layout changes', async () => {
    for (const then of [
      (dir) =>
        commit(dir, {
          [FILE]: `export function first() {\n  return 1\n}\n${order()}`,
        }),
      (dir) => {
        git(dir, 'mv', FILE, 'src/order/orders.ts')
        commitAll(dir)
      },
      (dir) => commit(dir, { [FILE]: FORMATTED }),
    ])
      assert.equal(await isAsked(then), false)
    const statement = (end) =>
      `// @ts-expect-error -- ${REASON}\nconst total = add(1, 2)${end}\n`
    await passes({
      before: { [FILE]: statement('') },
      after: { [FILE]: statement(';') },
    })
    // Also for one that is on the default branch.
    await passes({ before: { [FILE]: order() }, after: { [FILE]: FORMATTED } })
  })

  test('it ends with other code, another reason, and in another function', async () => {
    for (const change of [
      { id: 'input.other' },
      { reason: 'false alarm: the job signs it' },
      { reason: 'accepted: mayPick above' },
      { name: 'listAll' },
    ])
      assert.equal(
        await isAsked((dir) => commit(dir, { [FILE]: order(change) })),
        true,
      )
    // A second one with the same words.
    const copy = { 'src/sale/sale.ts': order() }
    assert.equal(await isAsked((dir) => commit(dir, copy)), true)
    const quotes = ["'a b'", '"a b"', "'ab'"].map((id) => order({ id }))
    await passes({
      before: { [FILE]: quotes[0] },
      after: { [FILE]: quotes[1] },
    })
    const { blocked } = await listOf({
      before: { [FILE]: quotes[0] },
      after: { [FILE]: quotes[2] },
    })
    assert.equal(blocked.length, 1)
  })

  test('in another pull request, when the owner did approve the one that it names', async () => {
    const { judge, yes } = await scenario({})
    const ask = (...all) =>
      judge({
        ...{ number: 6, reviews: [] },
        earlier: all.map((reviews) => ({ reviews, base: 'main' })),
      })
    assert.ok((await ask([review(yes)])).passes)
    assert.ok((await ask([], [review(yes)])).passes)
    // A false claim: nobody approved that one, or somebody else did.
    const { passes: ok, text } = await ask([])
    assert.ok(!ok)
    assert.match(text, /Loosening approved in #<number>/)
    assert.ok(!(await ask([review(yes, 8)])).passes)
    // On trust, its line has the same code in each pull request.
    const [, code] = /1 \[(\w+)\]/.exec(text)
    const trusted = await judge({
      ...{ number: 7, user: { id: OWNER } },
      labels: [{ name: 'loosening-approved' }],
      body: `Loosening approved 2026-12-27 [${code}]: "yes"`,
    })
    assert.ok(trusted.passes)
    assert.ok(!(await ask([review('0'.repeat(40))])).passes)
    const { judge: other } = await scenario({
      then: (dir) => commit(dir, { [FILE]: order({ id: 'input.other' }) }),
    })
    const asked = await other({
      number: 6,
      reviews: [],
      earlier: [{ reviews: [review(yes)], base: 'main' }],
    })
    assert.ok(!asked.passes)
    assert.deepEqual(
      earlierPulls(
        'Text #1.\nLoosening approved in #12\r\n  Loosening approved in #12\nSee "Loosening approved in #3".\nLoosening approved in #4',
      ),
      [12, 4],
    )
    assert.deepEqual(earlierPulls(null), [])
  })

  test('on trust, a yes to two covers the one that is left', async () => {
    const copy = { 'src/sale/sale.ts': order() }
    const { judge } = await scenario({ after: { [FILE]: order(), ...copy } })
    const { text } = await judge({ user: { id: OWNER } })
    // The two are the same exception, so they have one code.
    const [, codes] = /YYYY-MM-DD \[(\w+)\]/.exec(text)
    const trusted = {
      user: { id: OWNER },
      labels: [{ name: 'loosening-approved' }],
      body: `Loosening approved 2026-12-27 [${codes}]: "yes"`,
    }
    assert.ok((await judge(trusted)).passes)
    const one = await scenario({})
    assert.ok((await one.judge(trusted)).passes)
    // A comment with two rules has a code for each, so one can go.
    const rules = (names) => ({
      [FILE]: order().replace('no-console', names),
    })
    const both = await scenario({ after: rules('no-console, no-var') })
    const asked = await both.judge({ reviews: [] })
    const [, ofBoth] = /1 \[(\w+ \w+)\] no-console, no-var: /.exec(asked.text)
    const body = `Loosening approved 2026-12-27 [${ofBoth}]: "yes"`
    assert.ok((await both.judge({ ...trusted, body })).passes)
    assert.ok((await one.judge({ ...trusted, body })).passes)
    const half = body.replace(/ \w+\]/, ']')
    assert.ok(!(await both.judge({ ...trusted, body: half })).passes)
  })

  test('the same comment twice at one place is one line with one code', async () => {
    const [comment, code] = order().split('\n').slice(3, 5)
    const twice = order().replace(code, [code, comment, code].join('\n'))
    const { judge } = await scenario({ after: { [FILE]: twice } })
    const { text } = await judge({ reviews: [] })
    assert.match(text, /1 \[\w+\] no-console: .* \(2 comments\)/)
  })

  test('for nothing that holds in more than one place', async () => {
    const whole = `/* eslint-disable no-console -- ${REASON} */\nf()\n`
    for (const after of [
      { [FILE]: whole },
      { '.prettierignore': 'dist\n' },
      // It says nothing of the code that it excuses.
      {
        'standards-baseline.json': baseline({ 'src/a.ts': 2, 'src/b.ts': 1 }, [
          { rule: 'standards/old', at: 'src/a.ts', reason: REASON },
        ]),
      },
      standards({ census: { ...CENSUS, off: 'slow' } }),
    ]) {
      const { judge, yes } = await scenario({ after })
      assert.ok((await judge({})).passes)
      const again = { number: 6, reviews: [] }
      assert.ok(
        !(
          await judge({
            ...again,
            earlier: [{ reviews: [review(yes)], base: 'main' }],
          })
        ).passes,
      )
      const [first, second] = await Promise.all(
        [5, 6].map((number) => judge({ number, reviews: [] })),
      )
      const codeIn = ({ text }) => /1 \[(\w+)\]/.exec(text)[1]
      assert.notEqual(codeIn(first), codeIn(second))
    }
  })

  test('an exempt entry of each app of the repository gives its own line', async () => {
    const entry = { rule: 'standards/old', at: 'src/a.ts', reason: REASON }
    const files = Object.entries({
      ...BASE,
      'standards-baseline.json': baseline({}, [entry]),
    })
      .filter(([file]) => !file.startsWith('.github/'))
      .map(([file, text]) => [`apps/two/${file}`, text])
    const { blocked } = await listOf({ after: Object.fromEntries(files) })
    assert.ok(
      blocked.includes(
        `apps/two/ standards/old: src/a.ts, new exemption. Reason given: "${REASON}"`,
      ),
      blocked.join('\n'),
    )
  })

  test('in a pull request after the merge of the one that it names', async () => {
    let base
    const { judge, yes } = await scenario({
      then: (dir) => {
        base = git(dir, 'rev-parse', 'main')
        git(dir, 'checkout', '-q', 'main')
        git(dir, 'merge', '-q', '--no-ff', '--no-edit', 'change')
        commit(dir, { [FILE]: 'export {}\n' })
        git(dir, 'checkout', '-q', '-b', 'later')
        commit(dir, { [FILE]: order() })
      },
    })
    const again = { number: 6, reviews: [] }
    assert.ok(!(await judge(again)).passes)
    const earlier = [{ reviews: [review(yes)], base }]
    assert.ok((await judge({ ...again, earlier })).passes)
  })

  test('one that does not say its kind cannot be approved', async () => {
    const { judge } = await scenario({
      after: { [FILE]: order({ reason: 'mayPick above' }) },
    })
    const { passes: ok, text } = await judge({})
    assert.ok(!ok)
    assert.match(text, /Nobody can approve it until the reason starts with/)
    const trusted = await judge({ user: { id: OWNER } })
    assert.match(trusted.text, /YYYY-MM-DD \[\]: /)
  })

  test('its code is the same in each release', async () => {
    const { judge } = await scenario({})
    const { text } = await judge({ reviews: [] })
    // Another code asks the owner again about each exception of an open pull request.
    assert.match(text, /1 \[6f8a6d3ec1d6\] no-console: /)
  })
})

describe('the exceptions of an app', () => {
  test('are counted for each rule and kind, with the file and the code', () => {
    const next = 'eslint-disable-next-line no-var'
    const dir = makeApp({
      files: {
        '.gitignore': 'dist\nnode_modules\n',
        'dist/a.ts': `// ${next}\nf()\n`,
        'src/one.ts': `// ${next} -- false alarm: a type\nf(1)\n// ${next} -- False alarm: a type\nf(2)\n`,
        'src/two.ts': `// ${next}, no-console -- accepted: old\nf(3)\n// @ts-expect-error -- old\nf(4)\n`,
        'config/a.toml': 'key = "s3cret-value" # gitleaks:allow\n',
        'standards-baseline.json': baseline({}, [
          { rule: 'loops', at: 'src/a.ts', reason: 'accepted: slow' },
        ]),
      },
    })
    const none = runner(dir, ['--exceptions'])
    assert.equal(none.code, 1)
    assert.match(none.out, /needs the check `loosening`/)
    // The sync brings the files of the standard, which hold such comments too.
    assert.equal(runner(dir, ['--source', makeSource()]).code, 0)
    write(dir, { 'src/gone.ts': 'f()\n' })
    commitAll(dir)
    write(dir, { 'src/new.ts': `// ${next} -- accepted: new\nf(5)\n` })
    rmSync(join(dir, 'src/gone.ts'))
    const { code, out } = runner(dir, ['--exceptions'])
    assert.equal(code, 0, out)
    const { counts, exceptions } = JSON.parse(out)
    const byRule = (a, b) => a.rule.localeCompare(b.rule) || a.count - b.count
    assert.deepEqual(counts.sort(byRule), [
      { rule: '@ts-expect-error', kind: 'not given', count: 1 },
      { rule: 'gitleaks:allow', kind: 'not given', count: 1 },
      { rule: 'loops', kind: 'accepted', count: 1 },
      { rule: 'no-console', kind: 'accepted', count: 1 },
      { rule: 'no-var', kind: 'accepted', count: 2 },
      { rule: 'no-var', kind: 'false alarm', count: 2 },
    ])
    assert.deepEqual(
      exceptions.find(({ file }) => file === 'src/one.ts'),
      {
        rule: 'no-var',
        kind: 'false alarm',
        file: 'src/one.ts',
        code: 'f(1)',
        reason: 'false alarm: a type',
      },
    )
    assert.doesNotMatch(JSON.stringify(exceptions), /s3cret/)
  })
})

describe('the job from end to end', () => {
  // A host with one pull request. The job gets its files by git and the rest by its API.
  // `path` is a folder with programs that the job finds first.
  const host = async ({ before = {}, after, author = 7, ...more }) => {
    const {
      reviews = [],
      earlier = [],
      body = '',
      isMerged,
      path,
      tag,
      arrange,
      trunk,
    } = more
    const origin = repository({ before, after })
    // It may give the commit that the reviews are for.
    const seen = arrange?.(origin)
    const head = git(origin, 'rev-parse', 'change')
    git(origin, 'update-ref', 'refs/pull/5/head', head)
    git(origin, 'checkout', '-q', 'main')
    const clone = join(tempDir('clone'), 'app')
    execFileSync('git', [
      'clone',
      '-q',
      '-b',
      'main',
      '--single-branch',
      origin,
      clone,
    ])
    if (trunk !== undefined)
      write(clone, { '.git/refs/remotes/origin/main': trunk })
    if (tag) {
      git(origin, 'tag', tag, head)
      // The checkout of the workflow takes each tag along.
      git(clone, 'fetch', '-q', '--tags', 'origin')
    }
    const pull = {
      number: 5,
      head: { sha: head },
      base: {
        ref: 'main',
        sha: git(origin, 'rev-parse', 'main'),
        repo: { default_branch: 'main' },
      },
      body,
      labels: [],
      user: { id: author },
      html_url: 'https://host/o/r/pull/5',
    }
    const asked = []
    const server = createServer((request, response) => {
      const url = new URL(request.url, 'http://host')
      asked.push(`${request.method} ${url.pathname}`)
      const page = Number(url.searchParams.get('page') ?? 1)
      const given = url.pathname.includes('/3/') ? earlier : reviews
      const merged = {
        ...pull,
        merge_base: git(origin, 'rev-parse', 'main'),
        base: { ...pull.base, sha: head },
      }
      const isFirst = isMerged && url.pathname.endsWith('/3')
      const answer = url.pathname.endsWith('/reviews')
        ? given
            .map((r) => ({ ...r, commit_id: seen ?? head }))
            .slice(page - 1, page)
        : isFirst
          ? merged
          : pull
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify(answer))
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    const event = join(tempDir('event'), 'event.json')
    write(join(event, '..'), {
      'event.json': { pull_request: { number: 5, head: { sha: head } } },
    })
    const summary = join(event, '..', 'summary.md')
    const child = spawn(
      process.execPath,
      [join(ROOT, 'checks/loosening/job.mjs')],
      {
        cwd: clone,
        env: {
          ...process.env,
          PATH: [path, process.env.PATH].filter(Boolean).join(':'),
          GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
          GITHUB_EVENT_PATH: event,
          GITHUB_REPOSITORY: 'o/r',
          GITHUB_STEP_SUMMARY: summary,
          TOKEN: 'fake',
        },
      },
    )
    let out = ''
    child.stdout.on('data', (text) => (out += text))
    child.stderr.on('data', (text) => (out += text))
    const code = await new Promise((done) => child.on('close', done))
    server.close()
    const read = () => readFileSync(summary, 'utf8')
    return {
      code,
      out,
      asked,
      summary: code === 1 && !/judge/.test(out) ? read() : '',
    }
  }
  const after = standards({ census: CENSUS, loops: { off: 'slow' } })
  const nasty = standards({
    census: CENSUS,
    loops: { off: 'a ```` b <b>\n::error::' },
  })
  const approve = (id, minute) => ({
    user: { id },
    state: 'APPROVED',
    submitted_at: `2026-12-27T10:${minute}:00Z`,
  })

  test('it is red with the list in the log and in the summary, and writes nothing', async () => {
    const { code, out, asked, summary } = await host({ after: nasty })
    assert.equal(code, 1, out)
    assert.match(out, /1 \[[0-9a-f]{12}\] loops: off\. Reason given: "a /)
    assert.doesNotMatch(out, /^\s*(::|##\[)/m)
    // The summary is Markdown, so the list stands in a block that no value can end.
    const [fence] = summary.split('\n')
    assert.match(fence, /^`{3,}text$/)
    assert.equal(summary, `${fence}\n${out}${fence.replace('text', '')}\n`)
    assert.ok(summary.includes('a ```` b <b>'))
    assert.ok(fence.length > '````text'.length)
    assert.ok(asked.every((request) => request.startsWith('GET ')))
  })
  test('it asks the host where an earlier pull request started', async () => {
    const after = { 'src/a.ts': '// @ts-expect-error -- accepted: a\nf()\n' }
    const more = { after, body: 'Loosening approved in #3\n' }
    const earlier = [approve(100, 10)]
    // Gitea's `base.sha` moves on, and `merge_base` stays.
    const { code, out } = await host({ ...more, earlier, isMerged: true })
    assert.equal(code, 0, out)
  })
  test('it reads the review of an earlier pull request on the host', async () => {
    const exception = {
      'src/a.ts': '// @ts-expect-error -- accepted: no types\nf()\n',
    }
    const body = 'Loosening approved in #3\n'
    const yes = { after: exception, earlier: [approve(100, 10)] }
    assert.equal((await host({ ...yes, body })).code, 0)
    assert.equal((await host(yes)).code, 1)
    const { code, asked } = await host({ after: exception, body })
    assert.equal(code, 1)
    assert.ok(asked.includes('GET /repos/o/r/pulls/3/reviews'))
    // A check that is off needs a yes of its own.
    const off = standards({ census: CENSUS, loops: { off: 'slow' } })
    assert.equal((await host({ ...yes, after: off, body })).code, 1)
  })
  test('it lists a change of the checks that a local profile lists', async () => {
    const local = standards({ census: CENSUS }, { local: 'docs/own.md' })
    const own = (checks) => ({
      ...local,
      'docs/own.md': `---\nname: own\n${checks}---\n`,
    })
    const { code, out } = await host({
      before: own(''),
      after: own('checks: ci-workflows\n'),
    })
    assert.equal(code, 1, out)
    assert.match(
      out,
      /1 \[[0-9a-f]{12}\] local profile docs\/own\.md: for the whole app, it now lists the checks ci-workflows\n/,
    )
  })
  for (const [how, act] of Object.entries(FAULTS))
    test(`a git that ${how} turns it red, whatever the owner approved`, async () => {
      for (const word of ['rev-parse', 'merge-base']) {
        const { code, out } = await host({
          after,
          reviews: [approve(7, 10), approve(100, 11)],
          path: brokenGit({ word, act }),
        })
        assert.equal(code, 1, `${word}: ${out}`)
        assert.match(out, /could not judge this: .*git/, word)
      }
    })
  for (const isSideOlder of [true, false]) {
    // The default branch switched loops off, and then on again in the older commit.
    const again = {
      before: after,
      after,
      arrange: (dir) =>
        meetTwice(dir, {
          isSideOlder,
          older: standards({ census: CENSUS }),
          change: after,
        }),
    }
    const which = isSideOlder ? 'its own' : "that branch's"
    test(`a change that met the default branch in two commits is judged, ${which} the older`, async () => {
      const { code, out } = await host(again)
      assert.equal(code, 1, out)
      assert.match(out, /1 \[[0-9a-f]{12}\] loops: off\./)
      const reviews = [approve(100, 11)]
      assert.equal((await host({ ...again, reviews })).code, 0)
    })
    test(`an approval from before it took the default branch in still counts, ${which} the older`, async () => {
      const { code, out } = await host({
        ...again,
        reviews: [approve(100, 11)],
        arrange: (dir) => {
          again.arrange(dir)
          const approved = git(dir, 'rev-parse', 'change')
          mergeIn(dir, 'main')
          return approved
        },
      })
      assert.equal(code, 0, out)
      assert.match(out, /approved each of these 1\.[\s\S]*loops: off\./)
    })
  }
  for (const [how, act] of Object.entries(FAULTS))
    test(`a git merge-tree that ${how} turns it red, whatever the owner approved`, async () => {
      const { code, out } = await host({
        after,
        reviews: [approve(100, 11)],
        path: brokenGit({ word: 'merge-tree', act }),
        arrange: (dir) =>
          meetTwice(dir, { isSideOlder: true, older: {}, change: after }),
      })
      assert.equal(code, 1, out)
      assert.match(out, /could not judge this: .*git/)
    })
  for (const [what, trunk] of Object.entries({
    'is damaged': 'no commit\n',
    'is empty': '',
    'names a commit that is gone': `${'1'.repeat(40)}\n`,
  }))
    test(`a default branch that ${what} turns it red, whatever the owner approved`, async () => {
      const reviews = [approve(100, 11)]
      const { code, out } = await host({ after, reviews, trunk })
      assert.equal(code, 1, out)
      assert.match(out, /could not judge this: /)
    })
  test('a green result is out of date when the default branch moves, and the updated branch is red', async () => {
    // The change holds the commit of another pull request that switched loops on, and
    // switches it off again. The default branch still has it off.
    const stacked = {
      before: after,
      after: {},
      arrange: (dir) => {
        git(dir, 'checkout', '-q', '-B', 'side', 'main')
        write(dir, standards({ census: CENSUS }))
        commitAll(dir)
        git(dir, 'checkout', '-q', '-B', 'change')
        write(dir, after)
        commitAll(dir)
      },
    }
    assert.equal((await host(stacked)).code, 0)
    const moved = (dir) => {
      stacked.arrange(dir)
      git(dir, 'checkout', '-q', 'main')
      mergeIn(dir, 'side')
    }
    // Nothing starts the job then. The host must ask for a branch that is up to date.
    const late = await host({ ...stacked, arrange: moved })
    assert.equal(late.code, 1, late.out)
    const updated = (dir) => {
      moved(dir)
      git(dir, 'checkout', '-q', 'change')
      mergeIn(dir, 'main')
    }
    const { code, out } = await host({ ...stacked, arrange: updated })
    assert.equal(code, 1, out)
    assert.match(out, /1 \[[0-9a-f]{12}\] loops: off\./)
  })
  test('a tag with the name of the default branch hides nothing', async () => {
    const { code, out } = await host({ after, tag: 'origin/main' })
    assert.equal(code, 1, out)
    assert.match(out, /1 \[[0-9a-f]{12}\] loops: off\./)
  })
  test("it is green after the owner's review, also on the second page", async () => {
    const { code, out } = await host({
      after,
      reviews: [approve(7, 10), approve(100, 11)],
    })
    assert.equal(code, 0, out)
    assert.match(out, /the owner approved each/)
    assert.match(out, /author is account 7, and the owner is account 100/)
    assert.match(out, /review approves commit [0-9a-f]{7}, and the last/)
  })
  test('the owner is read from the default branch, never from the change', async () => {
    const { code, out } = await host({
      after: standards(
        { census: CENSUS, loops: { off: 'slow' } },
        { owner: 7 },
      ),
      author: 9,
      reviews: [approve(7, 10)],
    })
    assert.equal(code, 1, out)
    assert.match(out, /^BLOCKED/)
  })
  test('without an owner it fails, and says what to add', async () => {
    const { code, out } = await host({
      before: standards({}, { owner: undefined }),
      after: {},
    })
    assert.equal(code, 1)
    assert.match(out, /could not judge this: .*"owner": 12345/)
  })
})

test('the workflow runs nothing of the pull request and may write nothing', () => {
  const { on, permissions, jobs } = parse(shipped)
  assert.deepEqual(Object.keys(on), ['pull_request_target'])
  assert.deepEqual(permissions, { contents: 'read', 'pull-requests': 'read' })
  const [[id, job], ...others] = Object.entries(jobs)
  assert.equal(others.length, 0)
  assert.equal(id, 'standards-approval')
  assert.equal(job.permissions, undefined)
  const checkout = job.steps.filter((s) => /checkout@/.test(s.uses ?? ''))
  assert.deepEqual(
    checkout.map((step) => step.with.ref),
    ['${{ github.event.repository.default_branch }}'],
  )
  // Nothing a pull request can write reaches a shell as text.
  for (const step of job.steps) assert.doesNotMatch(step.run ?? '', /\$\{\{/)
  assert.doesNotMatch(shipped, /secrets\.|pull_request\.(head|title|body)/)
})
