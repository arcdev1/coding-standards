// The comments of each tool that silence it, for comments.mjs.

const CODE = /\.([cm]?[jt]sx?|vue|svelte|astro)$/
const STYLE = /\.(css|scss|less|pcss)$/
const DATA = /\.(json[c5]?|html?|graphql|gql)$/
const PROSE = /\.(mdx?|ya?ml)$/
const PYTHON = /\.pyi?$/
const oneOf = (...files) =>
  new RegExp(files.map(({ source }) => source).join('|'))
const LINTED = oneOf(CODE, STYLE, DATA)

/** The names before two dashes or more, and the reason after them. */
const namesAndReason = (body) => {
  const [names, ...rest] = body.split(/\s-{2,}\s/)
  const rules = names
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  return { rules, reason: rest.join(' -- ') }
}
/** Biome's form: `lint/style/noVar lint/a11y: reason`. */
const namesAndColon = (body) => {
  const [names, ...rest] = body.split(':')
  return { rules: names.split(/\s+/).filter(Boolean), reason: rest.join(':') }
}

/** Ruff's form: `[E501, F401] reason`. */
const namesInBrackets = (body) => {
  const [names, ...rest] = body.replace('[', '').split(']')
  const reason = rest.join(']').replace(/^[\s#:-]+/, '')
  return { rules: names.split(',').map((name) => name.trim()), reason }
}

/** The rules of Ruff and Flake8, as `F401, E402`. */
const CODES = String.raw`[a-z]+\d+(?:[,\s]+[a-z]+\d+)*`
const listOf = (item) => String.raw`${item}(?:,\s*${item})*`
/** Settings of Pyright that make it stricter. */
const STRICTER = String.raw`(?:strict|\w+=(?:true|error))\b`

/**
 * `words` is the directive, and `covers` is what it silences: the `next` line, `here` for
 * the code on its own line or else the next one, its own `line`, or the `file`. A part has
 * an `end` in place of it. `read` finds the rules and the reason in the rest of the
 * comment. One with `isBare` can stand on a line of a block comment that has no `*`.
 */
export const KINDS = [
  {
    files: LINTED,
    words: /(?:es|ox|style)lint-disable-(?:next-)?line/,
    covers: (words) => (/next/.test(words) ? 'next' : 'line'),
    read: namesAndReason,
    every: 'every lint rule',
  },
  {
    files: LINTED,
    words: /(?:es|ox|style)lint-disable/,
    end: /(?:es|ox|style)lint-enable/,
    read: namesAndReason,
    every: 'every lint rule',
  },
  {
    // A config for one file: `/* eslint no-console: "off" */`.
    files: LINTED,
    words: /eslint(?=\s+["'@\w/-]+\s*:)/,
    covers: () => 'file',
    read: namesAndReason,
  },
  {
    files: LINTED,
    words: /biome-ignore-start/,
    end: /biome-ignore-end/,
    read: namesAndColon,
  },
  {
    files: LINTED,
    words: /biome-ignore(?:-all)?/,
    covers: (words) => (/all/.test(words) ? 'file' : 'here'),
    read: namesAndColon,
  },
  {
    files: CODE,
    words: /@ts-(?:expect-error|ignore)/,
    covers: () => 'next',
    isBare: true,
  },
  { files: CODE, words: /@ts-nocheck/, covers: () => 'file', isBare: true },
  {
    files: oneOf(LINTED, PROSE),
    words: /prettier-ignore-start/,
    end: /prettier-ignore-end/,
  },
  {
    files: oneOf(LINTED, PROSE),
    words: /prettier-ignore(?:-attribute)?/,
    covers: () => 'here',
  },
  {
    files: CODE,
    words: /(?:v8|c8|istanbul|node:coverage)\s+ignore\s+start/,
    end: /(?:v8|c8|istanbul|node:coverage)\s+ignore\s+stop/,
  },
  {
    files: CODE,
    words: /node:coverage\s+disable/,
    end: /node:coverage\s+enable/,
  },
  {
    files: CODE,
    words:
      /(?:v8|c8|istanbul|node:coverage)\s+ignore\s+(?:next(?:\s+\d+)?|if|else|file)/,
    covers: (words) => (/file/.test(words) ? 'file' : 'here'),
  },
  {
    files: PYTHON,
    words: /ruff:\s*disable(?=\[)/,
    end: /ruff:\s*enable(?=\[)/,
    read: namesInBrackets,
  },
  {
    files: PYTHON,
    words: new RegExp(
      [
        String.raw`(?:ruff|flake8)[:=]\s*noqa(?::\s*${CODES})?`,
        String.raw`pyright:\s*(?!ignore|${listOf(STRICTER)}\s*(?:$|#))${listOf(String.raw`\w+(?:=\w+)?`)}`,
        String.raw`mypy:\s*${listOf(String.raw`[\w-]+(?:=(?:"[^"]*"|[^\s,#]+))?`)}`,
        String.raw`fmt:\s*off`,
      ].join('|'),
      'i',
    ),
    covers: () => 'file',
  },
  {
    files: PYTHON,
    words: new RegExp(
      [
        String.raw`noqa(?::\s*${CODES})?`,
        String.raw`(?:type|pyright):\s*ignore(?:\[[^\]]*\])?`,
        String.raw`fmt:\s*skip`,
        String.raw`pragma[:\s]?\s*no\s*cover`,
      ].join('|'),
      'i',
    ),
    covers: () => 'line',
  },
]

/** gitleaks looks for it anywhere in a line, in a file of any kind. */
export const GITLEAKS = {
  words: /gitleaks:allow/,
  covers: () => 'line',
  isAnywhere: true,
}
