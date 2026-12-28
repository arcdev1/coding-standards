import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { judgeLabels, readLabels, relabelled } from '../scripts/labels.mjs'
import { labelsFor, partialChecks } from '../scripts/standards-sync.mjs'
import {
  ROOT,
  commitAll,
  makeApp,
  makeBuild,
  makeSource,
  runner,
  tempDir,
} from './support.mjs'

const edit = (dir, file, change) => {
  const path = join(dir, file)
  const before = readFileSync(path, 'utf8')
  const after = change(before)
  assert.notEqual(after, before, `${file} did not change`)
  writeFileSync(path, after)
}
const problemsOf = (text) => readLabels(`## 1. Part\n\n${text}\n`).problems

// ---- what needs a label ----

test('each paragraph and each bold list item needs a label of its own', () => {
  for (const text of [
    '**Do this.** It is a rule.',
    'Write state as a union.',
    '- **Do this.** It is a rule.',
    '1. **Do this.** It is a rule.',
    '- a plain item with nothing above it',
    '- **Do this.** [waiting]\n- a plain item beside a labelled one',
    '- **Do this.** [waiting]\n  - **And this.** It is a rule too.',
    'It works so. [note] It has parts:\n\n- **Do this.** It is a rule.',
    'It works so: [note]\n\n- **One.** [waiting]\n- **Two.** It is a rule too.',
    '| a | table |\n| --- | --- |',
    'Do this: [waiting]\n\nDo that.',
    '**Do this.**\n\nDo that. [waiting]',
    '**Name it so.** `[waiting]` in code is no label.',
    '**Name it so.** [waiting](#a-link) is no label either.',
  ])
    assert.equal(problemsOf(text).length, 1, text)
})

test('a list, a table and a reason share the label above them', () => {
  for (const text of [
    '**Do this.** [waiting] It is a rule.',
    'Do each of these: [judgment]\n\n- one\n- two\n  - three',
    'Use these: [check: import-loop]\n\n| a | table |\n| --- | --- |',
    '- **Do this.** [waiting; judgment: people] Such as:\n  - one\n\n  | a | table |',
    'It works so: [note]\n\n- **One thing.** It is no rule.',
    '**Do this.** [waiting]\n\nWhy: it never fails.',
    '**These hold it.**\n\n- **One.** [waiting]\n- **Two.** [note]',
    '```sh\n**not text**\n```',
  ])
    assert.deepEqual(problemsOf(text), [], text)
})

test('a part that holds no rule needs no label, and a new part covers nothing', () => {
  assert.deepEqual(readLabels('# Title\n\nAn introduction.\n').problems, [])
  for (const [heading, count] of [
    ['14. Review checklist', 0],
    // A reference numbers its own parts.
    ['14. Kinetic type', 1],
  ])
    assert.equal(
      readLabels(`## ${heading}\n\n1. **Green?** Yes.\n`).problems.length,
      count,
      heading,
    )
  assert.equal(
    readLabels('## 1. One\n\nA rule: [waiting]\n\n## 2. Two\n\n- an item\n')
      .problems.length,
    1,
  )
})

test('a new rule without a label is found at every place in the core', () => {
  const lines = readFileSync(join(ROOT, 'standard/core.md'), 'utf8').split('\n')
  const from = lines.findIndex((line) => /^## 0\. /.test(line))
  const to = lines.findIndex((line) => /^## 14\. /.test(line))
  assert.ok(from > 0 && to > from)
  const missed = lines.slice(from, to).flatMap((line, i) => {
    const indent = line.match(/^(\s*)(?:- |\d+\. )\*\*/)?.[1]
    if (indent === undefined) return []
    const text = lines.toSpliced(
      from + i,
      0,
      `${indent}- **Our new rule.** So.`,
    )
    const { problems } = readLabels(text.join('\n'))
    return problems.some((p) => p.includes('Our new rule')) ? [] : [line]
  })
  assert.deepEqual(missed, [])
})

test('a label in another form is refused', () => {
  for (const label of [
    '[waiting; check: import-loop]',
    '[judgment: taste]',
    '[check: ]',
    '[note; waiting]',
    '[waiting for a tool]',
  ])
    assert.match(
      problemsOf(`**Do this.** ${label}`).join('\n'),
      /is not a label/,
      label,
    )
})

// ---- what a label may name ----

const CHECKS = [
  { name: 'one', rules: [{ id: 'standards/a-rule', section: '1' }] },
  { name: 'two', rules: [] },
]
const judge = (text, more = {}) =>
  judgeLabels({
    texts: [{ file: 'a.md', text: `## 1. Part\n\n${text}\n`, ...more }],
    checks: CHECKS,
  })
const waitingIn = ({ labels }) => labels.filter((l) => l.waiting).length

test('a label names a rule of a check, a whole check, or standards:check', () => {
  const good = judge('Do. [check: a-rule, two, standards:check; waiting]')
  assert.deepEqual(good.problems, [])
  assert.equal(waitingIn(good), 1)
  assert.deepEqual(judge('Do. [check: one]').problems, [])
  assert.deepEqual(judge('Do. [check: a-rule, no-such]').problems, [
    'a.md:3: "no-such" names no check',
  ])
})

test('a profile names only the checks that it ships', () => {
  assert.deepEqual(
    judge('Do. [check: a-rule, two]', { checks: ['one'] }).problems,
    ['a.md:3: "two" names no check of this profile'],
  )
})

test('each rule of a check is in the section that its manifest cites', () => {
  for (const [text, more] of [
    ['## 2. Other\n\nDo this. [check: a-rule]\n', {}],
    // §1 of a reference is not §1 of the standard.
    ['## 1. Part\n\nDo this. [check: a-rule]\n', { isReference: true }],
  ])
    assert.deepEqual(
      judgeLabels({ texts: [{ file: 'a.md', text, ...more }], checks: CHECKS })
        .problems,
      ['checks/one: no rule of §1 has the label a-rule'],
    )
})

// ---- what changed in a label ----

test('a label may gain "waiting" when the words of its rule stay the same', () => {
  const read = (text) => readLabels(`## 1. Part\n\n${text}\n`).labels
  const change = (before, after) => {
    const { corrected, weaker } = relabelled({
      before: read(before),
      after: read(after),
    })
    return [corrected, weaker.length]
  }
  for (const [before, after, expected] of [
    ['[check: one]', '[check: one; waiting]', [1, 0]],
    ['[check: one, two]', '[check: two, one; waiting]', [1, 0]],
    ['[judgment: design]', '[waiting; judgment: design]', [1, 0]],
    // A note asks for nothing, so it has nothing to lose.
    ['[note]', '[waiting]', [1, 0]],
    ['[check: one]', '[waiting]', [0, 1]],
    ['[check: one, two]', '[check: one; waiting]', [0, 1]],
    ['[judgment]', '[waiting]', [0, 0]],
    ['[check: one; waiting]', '[waiting]', [0, 1]],
    ['[check: one; waiting]', '[check: one]', [0, 1]],
    ['[waiting]', '[judgment]', [0, 1]],
    ['[waiting]', '[note]', [0, 1]],
    ['[waiting]', '[check: one]', [0, 0]],
    ['[check: one]', '[check: two]', [0, 0]],
    ['[check: one]', '[check: one]', [0, 0]],
  ])
    assert.deepEqual(
      change(`**Do this.** ${before} So.`, `**Do this.** ${after} So.`),
      expected,
      `${before} to ${after}`,
    )

  const [checked, waits] = ['[check: one]', '[check: one; waiting]']
  // Other line breaks are the same words, and another word is another rule.
  assert.deepEqual(
    change(`Do this and\nthat. ${checked}`, `Do this\nand that. ${waits}`),
    [1, 0],
  )
  assert.deepEqual(change(`Do this. ${checked}`, `Do that. ${waits}`), [0, 0])
  // Each rule of the base allows for one rule, whatever their order.
  const list = (...labels) =>
    labels.map((l) => `- **Do this.** ${l}`).join('\n')
  assert.deepEqual(change(list(checked), list(waits, waits)), [1, 0])
  assert.deepEqual(change(list(waits, checked), list(waits, waits)), [1, 0])
  assert.deepEqual(
    change(list('[note]', checked), list(waits, '[note]')),
    [1, 0],
  )
})

// ---- the build ----

test('the build refuses a rule without a label, in the core, a profile and a reference', () => {
  const { dir, build } = makeBuild()
  assert.equal(build().code, 0)
  const places = [
    ['standard/core.md', '### 5.3 Comments\n'],
    ['standard/profiles/rust-cli.md', '<!-- slot: 5.1 -->\n'],
    ['standard/references/ci.md', '## 3. Labels\n'],
  ]
  for (const [file, at] of places)
    edit(dir, file, (text) =>
      text.replace(at, `${at}\n**A new rule.** Do as it says.\n\n`),
    )
  for (const args of [[], ['--check']]) {
    const { code, out } = build(args)
    assert.equal(code, 1)
    for (const [file] of places)
      assert.match(
        out,
        new RegExp(`${file}:\\d+: no label on "\\*\\*A new rule`),
      )
  }
})

const addRule = (label) => (text) =>
  text.replace(
    '### 5.3 Comments\n',
    `### 5.3 Comments\n\n**A new rule.** ${label}\n`,
  )
const MORE = /(\d+) rules wait for a check, and (\d+) did before/

test('the build refuses more waiting rules than the last commit has', () => {
  const { dir, build } = makeBuild()
  edit(dir, 'standard/core.md', addRule('[waiting]'))
  for (const args of [[], ['--check']]) {
    const { code, out } = build(args)
    assert.equal(code, 1)
    const [, now, before] = out.match(MORE)
    assert.equal(Number(now), Number(before) + 1)
  }

  // The new rule is a judgment, and one that waited has a check now.
  edit(dir, 'standard/core.md', (text) =>
    text
      .replace('**A new rule.** [waiting]', '**A new rule.** [judgment]')
      .replace(
        '**Start independent awaits together.** [waiting]',
        '**Start independent awaits together.** [check: list-limit]',
      ),
  )
  assert.equal(build().code, 0)
  assert.equal(build(['--check']).code, 0)
  commitAll(dir)

  // What one change has won, the next one cannot spend.
  edit(dir, 'standard/core.md', (text) =>
    text.replace('**A new rule.** [judgment]', '**A new rule.** [waiting]'),
  )
  assert.match(build().out, MORE)
})

test('a corrected label may raise the number, and one that holds less is printed', () => {
  const { dir, build } = makeBuild()
  const correct = (text) =>
    text.replace(
      '[check: schema-nulls-distinct]',
      '[check: schema-nulls-distinct; waiting]',
    )
  edit(dir, 'standard/core.md', correct)
  const corrected = build()
  assert.equal(corrected.code, 0, corrected.out)
  assert.doesNotMatch(corrected.out, /For the reviewer/)

  // It makes no room for a new rule that waits.
  edit(dir, 'standard/core.md', addRule('[waiting]'))
  const { code, out } = build()
  assert.equal(code, 1)
  assert.match(out, MORE)
  assert.match(out, /did before\. 1 more may/)

  // A judgment in place of `waiting` makes room for one, so the build prints it.
  edit(dir, 'standard/core.md', (text) =>
    text.replace(
      '**Start independent awaits together.** [waiting]',
      '**Start independent awaits together.** [judgment]',
    ),
  )
  const traded = build()
  assert.equal(traded.code, 0, traded.out)
  assert.match(
    traded.out,
    /For the reviewer: standard\/core\.md:\d+ has the same words and lost waiting: "\*\*Start independent awaits together/,
  )
})

test('without git the build sets no limit and says so, but never on a pull request', () => {
  const { dir, build } = makeBuild()
  assert.doesNotMatch(build().out, /no git here/)
  renameSync(join(dir, '.git'), join(dir, 'not-git'))
  edit(dir, 'standard/core.md', addRule('[waiting]'))
  const { code, out } = build()
  assert.equal(code, 0, out)
  assert.match(out, /no git here/)
  assert.equal(build(['--check']).code, 0)
  assert.notEqual(build(['--check'], { GITHUB_BASE_REF: 'main' }).code, 0)
})

test('on a pull request, the base that it was merged with sets the limit', () => {
  const { dir, build } = makeBuild()
  assert.equal(build().code, 0)
  commitAll(dir)
  const git = (at, ...args) =>
    execFileSync('git', ['-C', at, ...args], { encoding: 'utf8' }).trim()
  const branch = git(dir, 'branch', '--show-current')
  const base = tempDir('base')
  git(base, 'clone', '-q', dir, '.')
  git(dir, 'remote', 'add', 'origin', base)
  const onPullRequest = (ref) =>
    build(['--check'], { GITHUB_BASE_REF: branch, GITHUB_REF: ref })
  const MERGE = 'refs/pull/7/merge'

  // The change adds a waiting rule and commits it.
  git(dir, 'checkout', '-q', '-b', 'change')
  edit(dir, 'standard/core.md', addRule('[waiting]'))
  assert.match(build().out, MORE)
  commitAll(dir)
  assert.equal(build().code, 0)
  for (const ref of [MERGE, 'refs/heads/change'])
    assert.match(onPullRequest(ref).out, MORE, ref)

  // Another change adds nothing, and the base wins a check after CI made the merge.
  git(dir, 'checkout', '-q', '-f', '-b', 'other', branch)
  writeFileSync(join(dir, 'NOTES.txt'), 'no rule\n')
  commitAll(dir)
  git(dir, 'checkout', '-q', '--detach', branch)
  git(
    dir,
    ...['-c', 'user.name=test', '-c', 'user.email=test@example.com'],
    ...['merge', '-q', '--no-ff', '-m', 'merge', 'other'],
  )
  edit(base, 'standard/core.md', (text) =>
    text.replace(
      '**Start independent awaits together.** [waiting]',
      '**Start independent awaits together.** [check: list-limit]',
    ),
  )
  commitAll(base)
  assert.equal(onPullRequest(MERGE).code, 0)
  assert.match(onPullRequest('refs/heads/other').out, MORE)
})

test('a base from before the labels sets no limit', () => {
  const { dir, build } = makeBuild()
  for (const file of readdirSync(join(dir, 'standard'), { recursive: true }))
    if (file.endsWith('.md'))
      writeFileSync(join(dir, 'standard', file), '# A rule without a label\n')
  commitAll(dir)
  cpSync(join(ROOT, 'standard'), join(dir, 'standard'), { recursive: true })
  assert.equal(build().code, 0)
})

// ---- what an app sees ----

test('a check that an app does not have gives way to "waiting"', () => {
  const checks = [
    { name: 'one', rules: [{ id: 'standards/a-rule' }] },
    { name: 'two', rules: [] },
  ]
  for (const [label, shown] of [
    ['[check: a-rule]', '[check: a-rule]'],
    ['[check: one; judgment]', '[check: one; judgment]'],
    ['[check: standards:check]', '[check: standards:check]'],
    ['[check: a-rule, b-rule]', '[check: a-rule; waiting]'],
    ['[check: b-rule]', '[waiting]'],
    ['[check: b-rule; waiting]', '[waiting]'],
    ['[check: b-rule; judgment: people]', '[waiting; judgment: people]'],
    [
      '[check: a-rule, b-rule; waiting; judgment]',
      '[check: a-rule; waiting; judgment]',
    ],
    ['`[check: <names>]`', '`[check: <names>]`'],
    ['[check: b-rule](#a-link)', '[check: b-rule](#a-link)'],
  ])
    assert.equal(
      labelsFor({ text: `Do. ${label} So.`, checks }),
      `Do. ${shown} So.`,
    )
})

test('a check of one part of an app holds only a part of what all parts share', () => {
  const [one, two, both, alone] = ['one', 'two', 'both', 'alone'].map(
    (name) => ({ name, rules: [{ id: `standards/${name}-rule` }] }),
  )
  const checks = [one, two, both, alone]
  const front = { scope: 'front/', checks: ['one', 'both'] }
  const back = { scope: 'back/', checks: ['two', 'both'] }
  assert.deepEqual(partialChecks({ profiles: [front, back], checks }), [
    one,
    two,
  ])
  assert.deepEqual(partialChecks({ profiles: [front], checks }), [])
  // Without a scope too: one of the two stacks does not bring the check.
  const everywhere = [front, back].map((p) => ({ ...p, scope: undefined }))
  assert.deepEqual(partialChecks({ profiles: everywhere, checks }), [one, two])

  for (const [label, shown] of [
    ['[check: one-rule]', '[check: one-rule; waiting]'],
    ['[check: both-rule, one]', '[check: both-rule, one; waiting]'],
    ['[check: one; judgment]', '[check: one; waiting; judgment]'],
    ['[check: both]', '[check: both]'],
  ])
    assert.equal(labelsFor({ text: label, checks, partial: [one, two] }), shown)
})

const source = makeSource()
const copyOf = (app) => readFileSync(join(app, 'CODING_STANDARDS.md'), 'utf8')
const syncedApp = (config) => {
  const app = makeApp({
    files: {
      '.standards.json': config,
      'docs/local.md':
        '---\nname: local\n---\n\n<!-- slot: 12 -->\n- **Ours.** [check: our-own-test] So.\n<!-- /slot -->\n',
    },
  })
  const { code, out } = runner(app, ['--source', source])
  assert.equal(code, 0, out)
  return app
}

test('the vendored copy shows what holds each rule in that app', () => {
  const nulls =
    /\*\*Uniqueness that spans nullable columns must be `NULLS NOT DISTINCT`\*\* \(Postgres\s+15\+\)\. (\[[^\]]*\])/
  const labelOf = (app) => copyOf(app).match(nulls)[1]
  const rust = syncedApp({ profiles: ['rust-cli'], local: 'docs/local.md' })
  assert.equal(labelOf(rust), '[waiting]')
  assert.match(copyOf(rust), /\[check: agent-file-size; judgment\]/)
  assert.match(copyOf(rust), /\*\*Ours\.\*\* \[check: our-own-test\]/)

  for (const profiles of [
    [
      { name: 'tanstack-start', scope: 'web/' },
      { name: 'rust-cli', scope: 'cli/' },
    ],
    ['tanstack-start', 'rust-cli'],
  ]) {
    const mixed = syncedApp({ profiles })
    assert.equal(labelOf(mixed), '[check: schema-nulls-distinct; waiting]')
    // Both bring this one, and the web app's own rules are about the web app.
    assert.match(copyOf(mixed), /\[check: agent-file-size; judgment\]/)
    assert.match(
      copyOf(mixed),
      /\*\*Look up by id with `findMany`, not `findFirst`\.\*\* \[check: repo-find-first\]/,
    )
  }

  // A local profile without a scope is no part of the app.
  const start = syncedApp({ checks: {}, local: 'docs/local.md' })
  assert.equal(labelOf(start), '[check: schema-nulls-distinct]')
  // Switching a check off changes the copy, although the commit is the same.
  writeFileSync(
    join(start, '.standards.json'),
    JSON.stringify({
      checks: { 'postgres-schema': { off: 'a reason' } },
      local: 'docs/local.md',
    }),
  )
  assert.match(runner(start, ['--source', source]).out, /rebuilt/)
  assert.equal(labelOf(start), '[waiting]')
  assert.match(runner(start, ['--source', source]).out, /already up to date/)
})

test('--check refuses a label whose check the app lacks or has switched off', () => {
  for (const config of [
    { profiles: ['rust-cli'], local: 'docs/local.md' },
    {
      checks: { 'tanstack-lint': { off: 'a reason' } },
      local: 'docs/local.md',
    },
  ]) {
    const app = syncedApp(config)
    const check = () => {
      const { code, out } = runner(app, ['--check'])
      return { code, refused: /has no such check/.test(out), out }
    }
    // The app's own label names a check of its own, and that is no fault.
    assert.equal(check().refused, false)

    // What a runner from before the labels leaves: the labels as they are written, with a
    // hash that agrees.
    const relabel = (change) => {
      edit(app, 'CODING_STANDARDS.md', change)
      const body = copyOf(app).replace(/^<!--[\s\S]*?-->\n\n/, '')
      const hash = createHash('sha256').update(body).digest('hex')
      edit(app, '.standards-version', (text) =>
        JSON.stringify({ ...JSON.parse(text), bodyHash: `sha256:${hash}` }),
      )
    }
    relabel((text) =>
      text.replace(
        /(\*\*Never merge a `TODO` or `FIXME`\.\*\*) \[waiting\]/,
        '$1 [check: no-todo; waiting]',
      ),
    )
    const { code, out } = check()
    assert.equal(code, 1)
    assert.match(
      out,
      /CODING_STANDARDS\.md says that no-todo holds a rule, and this app has no such check\. Copy the current scripts\/standards-sync\.mjs/,
    )
    // A copy from before the labels has none.
    relabel((text) =>
      text.replace(/ \[(check: |waiting|judgment|note)[^\]]*\]/g, ''),
    )
    assert.equal(check().refused, false)
  }
})
