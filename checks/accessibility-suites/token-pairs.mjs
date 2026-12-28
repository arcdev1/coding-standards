// Rule: the token test lists each pair of tokens that the app sets text on. A pair in use is
// a `bg-` and a `text-` class of one state in one string, such as "bg-card text-muted".
//
// It leaves out a translucent color, as the class does not say what lies under it.
import { TOKEN_TEST, filesUnder } from './suite-read.mjs'

export const RULE = 'standards/accessibility-token-pairs'
const NOT_SHIPPED =
  /\.(test|spec|gen|stories)\.\w+$|^src\/(test|test-support|design-system)\//

/** Each color of Tailwind that is a token, with the names of the variables behind it. */
function colorsOf(styles) {
  const values = new Map(styles.flatMap((rule) => [...rule.values]))
  const behind = (name, seen = []) => {
    const [, next] = values.get(name)?.match(/^var\(\s*(--[\w-]+)/) ?? []
    return next && !seen.includes(next)
      ? behind(next, [...seen, next])
      : [...seen]
  }
  return new Map(
    [...values.keys()]
      .filter((name) => name.startsWith('--color-'))
      .map((name) => [
        name.slice('--color-'.length),
        [name, ...behind(name)].flatMap((one) => [
          one,
          one.slice(2),
          one.replace(/^--color-/, ''),
        ]),
      ]),
  )
}

/** The pairs { text, on } of a string of classes. */
function pairsIn(classes, colors) {
  const states = new Map()
  for (const one of classes.split(/\s+/)) {
    const [, state, kind, color] = one.match(/^(.*:)?(bg|text)-([\w-]+)$/) ?? []
    if (!colors.has(color) || /disabled/.test(state ?? '')) continue
    const found = states.get(state) ?? { bg: new Set(), text: new Set() }
    found[kind].add(color)
    states.set(state, found)
  }
  return [...states.values()]
    .filter(({ bg, text }) => bg.size === 1 && text.size === 1)
    .map(({ bg, text }) => ({ text: [...text][0], on: [...bg][0] }))
}

/** True for a class of an element that is hidden from a reader or can hold no text. */
function holdsNoText(ts, node) {
  let up = node
  while (up && !ts.isJsxAttribute(up)) up = up.parent
  const element = up?.parent.parent
  if (!element) return false
  return (
    (ts.isJsxSelfClosingElement(element) &&
      /^(div|span|hr|i|svg)$/.test(element.tagName.getText())) ||
    element.attributes.properties.some(
      (one) =>
        ts.isJsxAttribute(one) &&
        one.name.getText() === 'aria-hidden' &&
        !/false/.test(one.initializer?.getText() ?? ''),
    )
  )
}

/** The names in each object and each plain list of the test: one of them is one pair. */
function groupsIn(ts, files) {
  const groups = []
  const wordsOf = (node) => {
    const words = new Set()
    const visit = (one) => {
      if (ts.isStringLiteralLike(one) || ts.isIdentifier(one))
        for (const word of one.text.split(/[^\w-]+/)) words.add(word)
      ts.forEachChild(one, visit)
    }
    visit(node)
    return words
  }
  const visit = (node) => {
    if (
      ts.isObjectLiteralExpression(node) ||
      (ts.isArrayLiteralExpression(node) &&
        node.elements.every((one) => !ts.isObjectLiteralExpression(one)))
    )
      groups.push(wordsOf(node))
    if (ts.isStringLiteralLike(node)) groups.push(wordsOf(node))
    ts.forEachChild(node, visit)
  }
  for (const { source } of files) visit(source)
  return groups
}

export function find({ app, ts, reader, styles, tokenTest }) {
  if (!styles || !tokenTest) return []
  const colors = colorsOf(styles)
  const groups = groupsIn(ts, tokenTest.files)
  const isListed = ({ text, on }) =>
    groups.some((words) =>
      [text, on].every((color) =>
        colors.get(color).some((name) => words.has(name)),
      ),
    )
  // A test that makes its pairs out of the token names lists none that can be read.
  const all = [...colors.keys()]
  const listsPairs = all.some((on) =>
    all.some((text) => text !== on && isListed({ text, on })),
  )
  const makesPairs = tokenTest.texts.some((text) => /^-foreground/.test(text))
  if (!listsPairs || makesPairs) return []

  const used = new Map()
  for (const path of filesUnder(app, 'src')) {
    if (NOT_SHIPPED.test(path)) continue
    const { source } = reader.factsAt(path)
    const visit = (node) => {
      if (ts.isStringLiteralLike(node) && /\bbg-/.test(node.text))
        for (const pair of pairsIn(node.text, colors)) {
          const at = `text-${pair.text} on bg-${pair.on}`
          if (used.has(at) || holdsNoText(ts, node)) continue
          const { line } = source.getLineAndCharacterOfPosition(
            node.getStart(source),
          )
          used.set(at, { pair, place: `${path}:${line + 1}` })
        }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return [...used]
    .filter(([, { pair }]) => !isListed(pair))
    .map(([at, { place }]) => ({
      rule: RULE,
      at,
      why: `${place} sets ${at}, and ${TOKEN_TEST} does not measure that pair. Add it, with what uses it`,
    }))
}
