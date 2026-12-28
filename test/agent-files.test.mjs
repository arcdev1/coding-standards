// What an agent loads before it starts to work holds at most 5,000 characters.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { run } from '../checks/agent-files/index.mjs'
import { rulesIn } from '../checks/agent-files/rules.mjs'
import { run as loosened } from '../checks/loosening/index.mjs'
import {
  commitAll,
  describe,
  leftovers,
  makeApp,
  makeSource,
  readJson,
  ROOT,
  runner,
  tempDir,
  write,
} from './support.mjs'

const LIMIT = 5000
const RULE = 'standards/agent-file-size'
const chars = (length) => 'x'.repeat(length)

/** A git repository with `files`, and `links` as { path: target }. */
function repo({ links = {}, ...files }) {
  const dir = tempDir('agent-files')
  execFileSync('git', ['init', '-q', dir])
  write(dir, files)
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    symlinkSync(target, join(dir, path))
  }
  return dir
}

/** How many characters each place is over the limit: { place: number }. */
function over(files, app = '.') {
  const { findings } = run({ app: join(repo(files), app), settings: {} })
  const counts = {}
  for (const { rule, at } of findings) {
    assert.equal(rule, RULE)
    counts[at] = (counts[at] ?? 0) + 1
  }
  return counts
}

/** How many characters a session loads from `files`, seen through the limit. */
function loads(files) {
  // The filler takes the whole limit, so everything else is over it.
  const { './': found = 0 } = over({
    ...files,
    '.claude/CLAUDE.md': chars(LIMIT),
  })
  return found
}

describe('the limit', () => {
  test('a repository with neither file passes', () => {
    assert.deepEqual(over({ 'README.md': chars(9000) }), {})
  })

  test('a file under the limit passes, and so does one exactly at it', () => {
    assert.deepEqual(over({ 'AGENTS.md': chars(LIMIT - 1) }), {})
    assert.deepEqual(over({ 'AGENTS.md': chars(LIMIT) }), {})
    assert.deepEqual(over({ 'CLAUDE.md': chars(LIMIT) }), {})
  })

  test('each character over the limit is one finding', () => {
    assert.deepEqual(over({ 'AGENTS.md': chars(LIMIT + 1) }), { './': 1 })
    assert.deepEqual(over({ 'CLAUDE.md': chars(LIMIT + 70) }), { './': 70 })
  })

  test('it counts characters, and not bytes or the line endings of Windows', () => {
    assert.equal(loads({ 'AGENTS.md': 'é→👍\r\nx' }), 5)
  })
})

describe('the root files count together', () => {
  test('two files are added up', () => {
    assert.deepEqual(
      over({ 'AGENTS.md': chars(3000), 'CLAUDE.md': chars(2001) }),
      { './': 1 },
    )
  })

  test('one that is a symlink to the other counts once', () => {
    const text = chars(LIMIT + 3)
    assert.deepEqual(
      over({ 'AGENTS.md': text, links: { 'CLAUDE.md': 'AGENTS.md' } }),
      { './': 3 },
    )
    assert.deepEqual(
      over({ 'CLAUDE.md': text, links: { 'AGENTS.md': 'CLAUDE.md' } }),
      { './': 3 },
    )
  })

  test('the ones in .claude/ load with them', () => {
    assert.deepEqual(
      over({ 'CLAUDE.md': chars(LIMIT), '.claude/CLAUDE.md': chars(2) }),
      { './': 2 },
    )
    const linked = {
      'AGENTS.md': chars(4000),
      '.agents/CLAUDE.md': chars(4000),
    }
    assert.deepEqual(over({ ...linked, links: { '.claude': '.agents' } }), {
      './': 3000,
    })
    assert.deepEqual(over(linked), {})
    // A CLAUDE.local.md loads too, unless git ignores it.
    const local = { 'CLAUDE.local.md': chars(LIMIT + 1) }
    assert.deepEqual(over(local), { './': 1 })
    assert.deepEqual(over({ 'src/CLAUDE.local.md': chars(LIMIT + 1) }), {
      'src/': 1,
    })
    assert.deepEqual(over({ ...local, '.gitignore': '*.local.md\n' }), {})
    // And not once more as a folder of their own.
    const long = { '.claude/CLAUDE.md': chars(LIMIT + 1) }
    assert.deepEqual(over(long), { './': 1 })
    assert.deepEqual(over({ ...long, 'CLAUDE.md': 'x' }), { './': 2 })
  })
})

describe('an import', () => {
  test('brings in its file, once', () => {
    const root = '@AGENTS.md @docs/a.md\n@docs/a.md'
    assert.equal(
      loads({ 'CLAUDE.md': root, 'AGENTS.md': chars(10), 'docs/a.md': 'four' }),
      root.length + 10 + 4,
    )
  })

  /** Asserts that a session loads the import in each text, or that it does not. */
  const assertImports = (texts, found) => {
    for (const text of texts)
      assert.equal(
        loads({ 'AGENTS.md': text, 'docs/a.md': chars(100) }),
        text.length + (found ? 100 : 0),
        text,
      )
  }

  test('is found where Claude Code finds it', () =>
    assertImports(
      [
        'See @docs/a.md.',
        'Read @docs/a.md, then go on',
        '- @docs/a.md',
        '>@docs/a.md',
        '# Title @docs/a.md',
        '| a |\n|---|\n| @docs/a.md |',
        '**@docs/a.md** and _@docs/a.md_',
        '[@docs/a.md](https://example.com)',
        '[a](b.md)@docs/a.md',
        '\\(@docs/a.md\\)',
        '{x @docs/a.md}',
        'see \\`@docs/a.md\\`',
        '<b>@docs/a.md</b>',
        '@docs/a.md#section',
        '@./docs/a.md',
        // Claude Code reads what is in a code span of a list item.
        '- run `x @docs/a.md y`',
        '- a\n  goes on `x @docs/a.md y`',
        '1. a\n>\n`x @docs/a.md y`',
        '- run `x`@docs/a.md',
        // A backtick without a pair on its line.
        'a ` b @docs/a.md\n\nand ` c',
        '`two\nlines` then @docs/a.md and `one`',
        '- a ` b\n- @docs/a.md\n- c ` d',
        'Press \\` then @docs/a.md and \\`',
        'C:\\\\`ls` then @docs/a.md and `ls`',
        '\\`a b`\n(`@docs/a.md`)\n`c`',
        // After a fence, and after what only looks like one.
        '```sh\nls\n```\n@docs/a.md',
        '```\nls\n ```\n@docs/a.md\n\n```\nls\n```',
        '```not a fence``` here\n@docs/a.md\n\n```\nls\n```',
        'a\n    ~~~\n    @docs/a.md\n    ~~~',
        '- a\n      ```\n      x @docs/a.md y\n      ```',
        '  ```\nls\n\n```\n@docs/a.md\n\n```\nls\n```',
        '  ~~~\nls\n\n~~~\n@docs/a.md\n\n~~~\nls\n~~~',
        '```\nls\n    ```\n\n```\n\n@docs/a.md\n\n```\nls\n```',
        '<div>\n```\n</div>\n\n@docs/a.md\n\n```\nls\n```',
        '<pre>\n\n```\n</pre>\n\n@docs/a.md\n\n```\nls\n```',
        '<!--\n\n```\n\n-->\n\n@docs/a.md\n\n```\nls\n```',
        '<div>\n<!--\n\n@docs/a.md\n\n-->',
      ],
      true,
    ))

  // Claude Code 2.1.358 does not load these. The README names them.
  test('counts in code that is no plain fence or span, and in a comment', () =>
    assertImports(
      [
        '- a\n\n  ```\n  @docs/a.md\n  ```',
        'a:\n```\n@docs/a.md\n```',
        '> ```\n> @docs/a.md\n> ```',
        '    @docs/a.md',
        '- a\n\n  ```\n  ls\n  ```\n\nb\n\n```\n@docs/a.md\n```',
        '```\n@docs/a.md',
        'a `b\nc @docs/a.md d` e',
        '<!-- @docs/a.md -->',
        '<div>\n@docs/a.md\n</div>',
      ],
      true,
    ))

  test('is not one in a plain fence or span, or inside a word', () =>
    assertImports(
      [
        '`@docs/a.md`',
        '- see `@docs/a.md`',
        '| `@docs/a.md` | the database |',
        'Run `curl -d @docs/a.md x` or `ls`\non `x`',
        '# Title `x @docs/a.md y`',
        '> a `x @docs/a.md y`',
        '``a ` @docs/a.md``',
        '```\n@docs/a.md\n```',
        'a\n\n```sh\ncurl -d @docs/a.md x\n   # `\n~~~\n```',
        '~~~md\n```\n@docs/a.md\n~~~',
        '````\n```\n@docs/a.md\n`````',
        '<!-- a -->\n\n```\n@docs/a.md\n```',
        'me@docs/a.md',
        '(@docs/a.md)',
        '"@docs/a.md"',
      ],
      false,
    ))

  test('takes a path with spaces when each has a backslash', () => {
    const text = String.raw`@Design\ Docs/a.md`
    assert.equal(
      loads({ 'AGENTS.md': text, 'Design Docs/a.md': chars(100) }),
      text.length + 100,
    )
  })

  test('that leads to no text of the repository brings in nothing', () => {
    const outside = tempDir('outside')
    write(outside, { 'notes.md': chars(100) })
    const text = `@types/node @docs @gone.md @logo.png @notes.local.md @~/notes.md @${outside}/notes.md`
    assert.equal(
      loads({
        'AGENTS.md': text,
        'docs/a.md': chars(100),
        'logo.png': '\x89PNG\0\0',
        'notes.local.md': chars(100),
        '.gitignore': '*.local.md\n',
      }),
      text.length,
    )
  })

  test('is not looked for under a word too long to be a path', () => {
    assert.equal(loads({ 'AGENTS.md': `@${chars(5000)}` }), 5001)
  })

  test('starts from the folder of the file that holds it, also behind a symlink', () => {
    assert.equal(
      loads({
        'CLAUDE.md': '@docs/a.md',
        'docs/a.md': '@b.md',
        'docs/b.md': chars(100),
        'b.md': chars(7),
      }),
      10 + 5 + 100,
    )
    assert.equal(
      loads({
        links: { 'CLAUDE.md': 'docs/a.md' },
        'docs/a.md': '@b.md',
        'docs/b.md': chars(100),
        'b.md': chars(7),
      }),
      5 + 100,
    )
  })

  test('is followed for four hops', () => {
    const hops = Object.fromEntries(
      [1, 2, 3, 4, 5].map((n) => [`hop${n}.md`, `@hop${n + 1}.md`]),
    )
    assert.equal(loads({ 'AGENTS.md': '@hop1.md', ...hops }), 5 * 8)
  })

  test('that comes back to its own file ends there', () => {
    assert.equal(
      loads({
        'AGENTS.md': '@CLAUDE.md @a.md',
        'CLAUDE.md': '@AGENTS.md',
        'a.md': '@a.md @AGENTS.md',
      }),
      16 + 10 + 16,
    )
  })
})

describe('a file in .claude/rules/', () => {
  const rule = (head, body = 'text') => `---\n${head}\n---\n${body}\n`
  const loadsRule = (text) => loads({ '.claude/rules/a.md': text })

  test('counts with the root files, also from a folder below', () => {
    assert.equal(
      loads({
        'AGENTS.md': chars(1),
        '.claude/rules/a.md': chars(20),
        '.claude/rules/web/forms/b.md': chars(300),
        '.claude/rules/.web/.c.md': chars(4000),
        '.claude/rules/not-one.txt': chars(9),
        '.claude/rules/not-one.mdx': chars(9),
      }),
      4321,
    )
    // Also where the repository has no AGENTS.md and no CLAUDE.md.
    assert.deepEqual(over({ '.claude/rules/a.md': chars(LIMIT + 1) }), {
      './': 1,
    })
  })

  // Each of these waits for a matching file in Claude Code 2.1.358.
  test('does not count when it has paths', () => {
    for (const text of [
      rule('paths:\n  - "src/**/*.ts"'),
      rule("paths:\n- 'src/**'\n- lib/a.ts"),
      rule('paths:\n\n  # the source\n  - "src/**" # all of it'),
      rule('paths: src/**/*.ts, lib/**'),
      rule('paths: **/*.ts'),
      rule('paths: {src,lib}/*.ts'),
      rule('paths: ["src/**"]'),
      rule('paths: [\n  "src/**",\n  "lib/**",\n]'),
      rule('paths: "**/*"'),
      rule('paths:\n  - "**"\n  - "src/**"'),
      rule('description: forms: all\ntags:\n  - web\npaths: "src/**"'),
      rule('meta:\n  owner: x\npaths: "src/**"\nother: y'),
      rule('"paths": "src/**"'),
      rule('paths: "1e3"'),
      rule('paths: "src/**" # one, two'),
      rule('paths: "**,src/**"'),
      rule('paths: "src/{a,b}/**"'),
      rule('paths: ["src/**/*.{ts,tsx}", \'lib/{a,b}/**\']'),
      rule('paths: [src/**/*.{ts,tsx}]'),
      rule('paths: [\n  "src/**/*.{ts,tsx}",\n  \'lib/{a,b}/**\'\n]'),
      rule('# note\npaths: # the source\n  - "src/**"'),
      rule('description: "Forms, see #12"\npaths: "src/ #a/**" # b'),
      rule('description: a\ndescription: b\npaths: "src/**"'),
      // Other fields may go on over more lines.
      rule('description: >\n  a\n  # b\n# note\npaths: "src/**"'),
      rule('description: >\n  long\n  more: x\npaths: "src/**"'),
      rule('description: |-\n  one\n\n  - two\npaths: "src/**"'),
      rule('description: long\n  goes on\npaths: "src/**"'),
      rule('paths: "src/**"\ntags: [a,\n  b]'),
      rule("description: \"Say \\\"x\\\", it's\"\npaths: 'it''s/**'"),
      // The front matter ends at the first three dashes.
      rule('paths: "src/**"\ndescription: a --- b'),
      '---\n\npaths: "src/**"\n  --- text\n',
      rule('paths: "src/**"').replaceAll('\n', '\r\n'),
      `\uFEFF${rule('paths: "src/**"')}`,
      '--- \npaths: "src/**"\n--- \ntext\n',
    ])
      assert.equal(loadsRule(text), 0, text)
  })

  // And each of these loads at the start of a session there.
  test('counts when its paths name nothing, everything, or cannot be read', () => {
    for (const text of [
      rule('description: x'),
      rule('globs: "src/**"'),
      rule('Paths: "src/**"'),
      rule('meta:\n  paths: "src/**"'),
      rule('# paths: "src/**"'),
      rule('paths:'),
      rule('paths: # none yet'),
      rule('paths: []'),
      rule('paths: ""'),
      rule('paths: ","'),
      rule('paths: null'),
      rule('paths: ~'),
      rule('paths: true'),
      ...['5', '1e3', '0x10', '+1', '.5', '.inf', '-.INF', '.nan'].map((n) =>
        rule(`paths: ${n}`),
      ),
      rule('paths: [1e3]'),
      rule('paths:\n  - 0o17'),
      rule('paths: {src,lib}'),
      rule('paths:\n  - ""'),
      rule('paths: "**"'),
      rule('paths: ["**"]'),
      rule('paths: "/**"'),
      rule('paths:\n  - "**"\n  - "**"'),
      rule('paths:\n  a: "src/**"'),
      rule('paths:\n  - "src/**"\n  a: b'),
      rule('paths: "src/**"\nno field'),
      rule('paths: # none, yet'),
      rule('paths: [] # none, yet'),
      rule('paths: "**" # all, always'),
      rule('paths: "{**,**}"'),
      rule('paths:\n  - "**, **"'),
      rule('paths:\n  - "src/**"\n    - "lib/**"'),
      rule('paths:\n    - "src/**"\n  - "lib/**"'),
      rule('paths: "src/**"\n  - "lib/**"'),
      rule('paths: [\n  **/*.ts,\n]'),
      rule('paths: [\n  src/*.{ts,tsx},\n]'),
      rule('paths: [\n  "src/**",,\n]'),
      rule('paths:\n  - "src/**"#x'),
      rule('paths: !src'),
      rule('paths: "src/**"\ndescription: long\n  goes: on'),
      rule('paths: "src/**"\ndescription: "long'),
      rule('paths: "src/**"\ndescription: a\n  # note\n  b'),
      rule('paths: "src/**"\ndescription: "a"\n  b'),
      rule('paths: "src/**"\ndescription: |\n    a\n  b'),
      // Claude Code puts quotes round `**/*.ts`, and with it round the start of the text.
      rule('paths: **/*.ts\ndescription: >\n  long'),
      rule('"paths": **/*.ts'),
      // Nor can it repair these.
      rule('paths: "src/**"\nx: ? a'),
      rule('paths: "src/**"\nx: - a'),
      // The front matter ends at the first three dashes, so these have no paths in it.
      rule('# --- web ---\npaths: "src/**"'),
      rule('description: a --- b\npaths: "src/**"'),
      rule('paths: "src/a---b/**"'),
      rule('paths:"src/**"'),
      rule('paths: "src/**"\npaths:'),
      // YAML takes a star or a brace without quotes for something else.
      rule('paths:\n  - **/*.ts'),
      rule('paths:\n  - {src,lib}/*.ts'),
      rule('paths:\n  - src/**\n  - *.md'),
      rule('paths: "src/**"\ntags:\n  - *web'),
      `\n${rule('paths: "src/**"')}`,
      `text\n\n${rule('paths: "src/**"')}`,
      '---\npaths: "src/**"\ntext\n',
      '---\npaths: "src/**"\n...\ntext\n',
      '----\npaths: "src/**"\n----\ntext\n',
    ])
      assert.equal(loadsRule(text), text.length, text)
    // This one does with the line endings of Windows.
    const open = rule('paths:\n  - "src/**"\ntags: [a')
    assert.equal(loadsRule(open.replaceAll('\n', '\r\n')), open.length)
  })

  test('counts once, by its real file, behind any number of links', () => {
    const outside = tempDir('outside-rules')
    write(outside, { 'c.md': chars(9000) })
    assert.equal(
      loads({
        'docs/a.md': chars(10),
        'docs/more/b.md': chars(200),
        'docs/more/b.txt': chars(9),
        'docs/plain.txt': chars(3000),
        'docs/scoped.md': rule('paths: "src/**"'),
        links: {
          '.claude/rules/a.md': '../../docs/a.md',
          '.claude/rules/again.md': '../../docs/a.md',
          '.claude/rules/more': '../../docs/more',
          '.claude/rules/more-again': '../../docs/more',
          // The name of the link decides, and not the name of the file.
          '.claude/rules/plain.md': '../../docs/plain.txt',
          '.claude/rules/scoped.md': '../../docs/scoped.md',
          '.claude/rules/loop': '.',
          '.claude/rules/gone.md': 'nowhere.md',
          '.claude/rules/self.md': 'self.md',
          '.claude/rules/outside': outside,
        },
      }),
      3210,
    )
    // The whole folder can be a link too.
    assert.equal(
      loads({ 'docs/a.md': chars(7), links: { '.claude/rules': '../docs' } }),
      7,
    )
  })

  test('is read once where links lead round', () => {
    const app = repo({ 'a.md': 'x', links: { loop: '.' } })
    assert.deepEqual(rulesIn(app), [join(app, 'a.md')])
  })

  test('brings in its imports, also when it has paths', () => {
    const files = { 'docs/a.md': '@b.md', 'docs/b.md': chars(100) }
    const text = '@../../docs/a.md'
    assert.equal(
      loads({ ...files, '.claude/rules/r.md': text }),
      text.length + 5 + 100,
    )
    // Claude Code holds back the rule alone, and not what it imports.
    assert.equal(
      loads({ ...files, '.claude/rules/r.md': rule('paths: "src/**"', text) }),
      5 + 100,
    )
  })

  test('counts when another file imports it, whatever its paths', () => {
    const text = rule('paths: "src/**"')
    assert.equal(
      loads({ 'CLAUDE.md': '@.claude/rules/r.md', '.claude/rules/r.md': text }),
      19 + text.length,
    )
  })

  test('counts when CLAUDE.md is a link to it, whatever its paths', () => {
    const text = rule('paths: "src/**"')
    assert.equal(
      loads({
        '.claude/rules/r.md': text,
        links: { 'CLAUDE.md': '.claude/rules/r.md' },
      }),
      text.length,
    )
  })

  test('counts with the folder that holds its .claude/', () => {
    assert.deepEqual(
      over({
        'AGENTS.md': chars(LIMIT),
        'apps/api/AGENTS.md': chars(LIMIT),
        'apps/api/.claude/rules/a.md': chars(2),
        'apps/api/.claude/rules/b.md': rule('paths: "src/**"', chars(9000)),
        'apps/web/.claude/rules/web/a.md': chars(LIMIT + 3),
      }),
      { 'apps/api/': 2, 'apps/web/': 3 },
    )
    // Git lists a .claude that is a link, and not what is in it.
    assert.deepEqual(
      over({
        'shared/rules/a.md': chars(LIMIT + 4),
        links: { 'apps/web/.claude': '../../shared' },
      }),
      { 'apps/web/': 4 },
    )
  })
})

describe('another folder', () => {
  test('has the same limit on its own', () => {
    assert.deepEqual(
      over({
        'AGENTS.md': chars(LIMIT),
        'src/db/AGENTS.md': chars(LIMIT),
        'src/ui/CLAUDE.md': chars(LIMIT + 2),
        'apps/api/AGENTS.md': chars(LIMIT + 3),
        'apps/api/docs/a.md': chars(4),
        'apps/api/.claude/CLAUDE.md': '@../docs/a.md',
        links: { 'apps/api/CLAUDE.md': 'AGENTS.md' },
      }),
      { 'src/ui/': 2, 'apps/api/': 3 + 13 + 4 },
    )
  })

  test('does not count when it is a skill, a package or not the app’s', () => {
    const long = { 'AGENTS.md': chars(9000), 'CLAUDE.md': chars(9000) }
    const under = (folder) =>
      Object.fromEntries(
        Object.entries(long).map(([file, text]) => [`${folder}/${file}`, text]),
      )
    const files = {
      ...under('.agents/skills/tables'),
      ...under('.agents/skills/tables/references'),
      '.agents/skills/tables/SKILL.md': '# Tables\n',
      ...under('node_modules/tool'),
      ...under('packages/a/node_modules/tool'),
      ...under('out'),
      '.gitignore': 'out/\n',
      ...leftovers(long),
    }
    assert.deepEqual(over(files), {})

    // A worktree or a submodule is a repository of its own.
    const app = repo({ 'AGENTS.md': 'x' })
    const inner = join(app, '.claude/worktrees/w1')
    execFileSync('git', ['init', '-q', inner])
    write(inner, long)
    assert.deepEqual(run({ app, settings: {} }).findings, [])
  })

  test('counts under any name once git tracks it', () => {
    // A feature can have the name of a folder that a test run leaves.
    const app = repo({ 'app/coverage/AGENTS.md': chars(LIMIT + 1) })
    const places = () => run({ app, settings: {} }).findings.map(({ at }) => at)
    assert.deepEqual(places(), [])
    commitAll(app)
    assert.deepEqual(places(), ['app/coverage/'])
  })

  // An agent finds a skill in skills/<name>/ alone.
  test('counts beside a SKILL.md that is in another place', () => {
    assert.deepEqual(
      over({
        'src/SKILL.md': '',
        'src/AGENTS.md': chars(LIMIT + 1),
        'src/ui/CLAUDE.md': chars(LIMIT + 2),
      }),
      { 'src/': 1, 'src/ui/': 2 },
    )
  })

  test('counts beside a skill, and in the folder that holds the skills', () => {
    const text = chars(LIMIT + 1)
    assert.deepEqual(
      over({
        'SKILL.md': '# The whole repository is a skill\n',
        'AGENTS.md': text,
        '.claude/skills/AGENTS.md': text,
        '.claude/skills/tables/SKILL.md': '# Tables\n',
      }),
      { './': 1, '.claude/skills/': 1 },
    )
  })
})

test('an app in a folder of its repository answers for its own files', () => {
  const files = {
    'AGENTS.md': chars(9000),
    'docs/shared.md': chars(10),
    // What it imports from above counts, because it loads with the file.
    'apps/web/CLAUDE.md': `@../../docs/shared.md ${chars(LIMIT)}`,
    'apps/web/src/AGENTS.md': chars(LIMIT + 1),
    'apps/api/AGENTS.md': chars(9000),
  }
  assert.deepEqual(over(files, 'apps/web'), {
    './': 22 + 10,
    'src/': 1,
  })
})

test('the README says what it leaves out, and how an app without pnpm runs it', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const part = (from, to) => readme.split(from)[1].split(to)[0]
  assert.match(part('**It leaves out**', '\n  - **'), /outside the repository/)
  const step = part('**On `kotlin-spring` and `rust-cli`**', '\n3. ')
  assert.match(step, /`node scripts\/standards-sync\.mjs --check`/)
  assert.match(step, /package\.json/)
})

describe('what it says', () => {
  const said = (files) => {
    const { findings, explain } = run({ app: repo(files), settings: {} })
    return explain(findings)
  }

  test('the size, the limit, each file, and what to do', () => {
    const [message, ...more] = said({
      'AGENTS.md': chars(6000),
      'CLAUDE.md': '@AGENTS.md\n@docs/a.md\n',
      'docs/a.md': chars(1500),
    })
    assert.deepEqual(more, [])
    assert.equal(
      message,
      'An agent loads 7,522 characters at the start of every session, and the limit is 5,000 (standards/agent-file-size, §5.4): AGENTS.md (6,000), CLAUDE.md (22), docs/a.md (1,500, imported). Keep what every task needs, and a table that says which page to read for which work. Move the rest to those pages. Name such a page without the @, because an import loads at once. A file that standards-baseline.json already allows over the limit may shrink, and never grow.',
    )
  })

  test('when the file of another folder loads, and no word of imports without one', () => {
    const [message] = said({ 'src/db/AGENTS.md': chars(5001) })
    assert.match(
      message,
      /^An agent loads 5,001 characters when it starts to work in src\/db\/, .*: src\/db\/AGENTS\.md \(5,001\)\. /,
    )
    assert.doesNotMatch(message, /@|paths/)
  })

  test('how a rule waits for a matching file, when a rule counts', () => {
    const [message] = said({ '.claude/rules/web.md': chars(5001) })
    assert.match(message, /§5\.4\): \.claude\/rules\/web\.md \(5,001\)\. /)
    assert.match(
      message,
      / Give a rule in \.claude\/rules\/ its paths, each in quotes, so that it loads only for matching files\. /,
    )
  })
})

test('it takes no setting, so no app has another limit', () => {
  assert.throws(
    () => run({ app: repo({}), settings: { limit: 9000 } }),
    /has no setting "limit"/,
  )
})

test('it stops where git gives no answer', () => {
  const app = tempDir('no-git')
  write(app, { 'AGENTS.md': chars(9000) })
  assert.throws(() => run({ app, settings: {} }), /git gives no answer in/)
})

describe('a file that is over the limit when the app adopts the check', () => {
  const check = (app, expected) => {
    const { code, out } = runner(app, ['--check'])
    assert.equal(code, expected ? 1 : 0, out)
    if (expected) assert.match(out, expected)
  }

  test('waits in the baseline, where it may shrink and never grow', () => {
    const app = makeApp({
      files: {
        '.standards.json': { profiles: ['rust-cli'] },
        'AGENTS.md': chars(130_000),
      },
    })
    const seeded = () => readJson(app, 'standards-baseline.json').seeded[RULE]
    assert.equal(runner(app, ['--source', makeSource()]).code, 0)
    check(app, /does not record any rule yet: run .* --baseline/)
    assert.match(
      runner(app, ['--baseline']).out,
      /agent-file-size: adopted with 125000/,
    )
    assert.deepEqual(seeded(), { './': 125_000 })
    check(app)

    write(app, { 'AGENTS.md': chars(130_001) })
    check(app, /An agent loads 130,001 characters/)
    // Another run of --baseline takes no growth in.
    runner(app, ['--baseline'])
    assert.deepEqual(seeded(), { './': 125_000 })
    check(app, /An agent loads 130,001 characters/)

    write(app, { 'AGENTS.md': chars(6000) })
    check(app, /allows more of standards\/agent-file-size than there is/)
    runner(app, ['--baseline'])
    assert.deepEqual(seeded(), { './': 1000 })
    check(app)
    // The other name, and a link from the first one, change nothing.
    renameSync(join(app, 'AGENTS.md'), join(app, 'CLAUDE.md'))
    check(app)
    symlinkSync('CLAUDE.md', join(app, 'AGENTS.md'))
    check(app)
    write(app, { 'AGENTS.md': chars(6001) })
    check(app, /An agent loads 6,001 characters/)
  })

  test('gets more room only as a loosening', async () => {
    const before = {
      '.standards-version': {
        version: '6.1.0',
        sha: 'a'.repeat(40),
        checks: { 'agent-files': {} },
      },
      '.standards.json': { profiles: ['rust-cli'], checks: {} },
      'standards-baseline.json': {
        adopted: { [RULE]: 900 },
        seeded: { [RULE]: { './': 400 } },
        exempt: [],
      },
    }
    const app = repo(before)
    cpSync(
      join(ROOT, 'checks/agent-files'),
      join(app, 'standards/agent-files'),
      { recursive: true },
    )
    commitAll(app)
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], {
      cwd: app,
    })
    const baseline = before['standards-baseline.json']
    const reason = 'accepted: why not'
    for (const [change, expected] of [
      [{}, null],
      [
        {
          'standards-baseline.json': {
            ...baseline,
            seeded: { [RULE]: { './': 450 } },
          },
        },
        `${RULE}: ./, 50 more`,
      ],
      [
        {
          'standards-baseline.json': {
            ...baseline,
            exempt: [{ rule: RULE, at: './', count: 50, reason }],
          },
        },
        `${RULE}: ./, new exemption for 50. Reason given: "accepted: why not"`,
      ],
    ]) {
      write(app, { ...before, ...change })
      const lines = []
      await loosened({ app, print: (line) => lines.push(line) })
      const blocked = lines.filter((line) => line.startsWith('  - '))
      assert.deepEqual(blocked, expected ? [`  - ${expected}`] : [])
    }
  })
  test('has no way to switch the check off', () => {
    const source = makeSource()
    const app = makeApp({
      files: { '.standards.json': { profiles: ['rust-cli'] } },
    })
    assert.equal(runner(app, ['--source', source]).code, 0)
    write(app, {
      '.standards.json': {
        profiles: ['rust-cli'],
        checks: { 'agent-files': { off: 'the file is long' } },
      },
    })
    const refused = /switches off agent-files, which every app runs/
    check(app, refused)
    const { code, out } = runner(app, ['--source', source])
    assert.equal(code, 1)
    assert.match(out, refused)
  })
})
