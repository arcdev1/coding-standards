import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { judgeLabels, readLabels } from '../scripts/labels.mjs'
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

test('a label names a rule of a check, a whole check, or standards:check', () => {
  assert.deepEqual(
    judge('Do. [check: a-rule, two, standards:check; waiting]'),
    { problems: [], waiting: 1 },
  )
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
        '**Never run a query in a loop.** [waiting]',
        '**Never run a query in a loop.** [check: list-limit]',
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
      '**Never run a query in a loop.** [waiting]',
      '**Never run a query in a loop.** [check: list-limit]',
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
  // Without a scope, each profile is about the whole app.
  const everywhere = [front, back].map((p) => ({ ...p, scope: undefined }))
  assert.deepEqual(partialChecks({ profiles: everywhere, checks }), [])

  for (const [label, shown] of [
    ['[check: one-rule]', '[check: one-rule; waiting]'],
    ['[check: both-rule, one]', '[check: both-rule, one; waiting]'],
    ['[check: one; judgment]', '[check: one; waiting; judgment]'],
    ['[check: both]', '[check: both]'],
  ])
    assert.equal(labelsFor({ text: label, checks, partial: [one, two] }), shown)
})

test('the vendored copy shows what holds each rule in that app', () => {
  const from = makeSource()
  const copy = (config) => {
    const app = makeApp({
      files: {
        '.standards.json': config,
        'docs/local.md':
          '---\nname: local\n---\n\n<!-- slot: 12 -->\n- **Ours.** [check: our-own-test] So.\n<!-- /slot -->\n',
      },
    })
    const { code, out } = runner(app, ['--source', from])
    assert.equal(code, 0, out)
    return { app, text: readFileSync(join(app, 'CODING_STANDARDS.md'), 'utf8') }
  }
  const named = /\*\*Name your exports\.\*\* (\[[^\]]*\])/
  const rust = copy({ profiles: ['rust-cli'], local: 'docs/local.md' })
  assert.equal(rust.text.match(named)[1], '[waiting]')
  assert.match(rust.text, /\[check: agent-file-size; judgment\]/)
  assert.match(rust.text, /\*\*Ours\.\*\* \[check: our-own-test\]/)

  const mixed = copy({
    profiles: [
      { name: 'tanstack-start', scope: 'web/' },
      { name: 'rust-cli', scope: 'cli/' },
    ],
  })
  assert.equal(mixed.text.match(named)[1], '[check: named-export; waiting]')
  // Both bring this one, and the web app's own rules are about the web app.
  assert.match(mixed.text, /\[check: agent-file-size; judgment\]/)
  assert.match(
    mixed.text,
    /\*\*Export named entry points from logic modules\.\*\* \[check: named-export\]/,
  )

  const start = copy({ checks: {} })
  assert.equal(start.text.match(named)[1], '[check: named-export]')
  // Switching a check off changes the copy, although the commit is the same.
  writeFileSync(
    join(start.app, '.standards.json'),
    JSON.stringify({ checks: { 'tanstack-lint': { off: 'a reason' } } }),
  )
  assert.match(runner(start.app, ['--source', from]).out, /rebuilt/)
  assert.equal(
    readFileSync(join(start.app, 'CODING_STANDARDS.md'), 'utf8').match(
      named,
    )[1],
    '[waiting]',
  )
  assert.match(runner(start.app, ['--source', from]).out, /already up to date/)
})
