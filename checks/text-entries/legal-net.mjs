// The texts that look like legal ones, in the app's own source (§11.1). An app lists its
// legal texts by hand, and this finds one that somebody forgot. It judges what a text
// says, the version a file gives its words, and the name of a file with a long text.

// "Until you confirm it" and "what you agree to" speak of the act, and are not it.
const ABOUT =
  '(?<!\\b(?:if|until|when|before|after|once|unless|whether|that|what|do|did|as) )'
const WHO = String.raw`\b(?:I|we|you)(?: (?:hereby|also|both|each))?`
const SAYS = new RegExp(
  [
    `${ABOUT}${WHO} (?:agree|consent|attest|certify|confirm|acknowledge|warrant)\\b`,
    String.raw`\bI (?:hereby )?(?:understand|declare|authori[sz]e)\b`,
    String.raw`\bgoverned by the laws?\b|\bgoverning law\b`,
    String.raw`\b(?:j['’]accepte|je consens|j['’]atteste|je certifie|je confirme|vous (?:acceptez|consentez))(?!\p{L})`,
    String.raw`\brégie?s? par les lois\b|\bdroit applicable\b`,
  ].join('|'),
  'iu',
)
const SENTENCE = 30
const LONG = 200
const VERSION = /(^|_)(TERMS|CONSENT|ATTESTATION|NOTICE|PRIVACY)_VERSION$/
const NAME = /(terms|privacy|legal|consent|waiver|agreement)[^/]*$/i
export const NOT_PRODUCTION =
  /\.(test|spec|stories)\.|(^|\/)(tests?|test-?support|fixtures|mocks|__\w+__)\//i

/**
 * The texts that are in neither list, or that have the mark and are not in `legal`:
 * [{ path, name, node, why }], without a name when the file as a whole is meant.
 */
export function unlistedTexts({ source, isLegal, isSettled, mark }) {
  return source
    .filesUnder('src')
    .filter((path) => !NOT_PRODUCTION.test(path))
    .flatMap((path) => {
      const text = source.read(path)
      if (!SAYS.test(text) && !/_VERSION\b/.test(text) && !NAME.test(path)) {
        if (!mark || !text.includes(mark)) return []
      }
      return judge({ source, path, isLegal, isSettled, mark })
    })
}

function judge({ source, path, isLegal, isSettled, mark }) {
  const { ts } = source
  const { file, own, json } = source.parse(path)
  const texts = textsIn({ ts, root: json ?? file })
  const named = new Map()
  const note = ({ node, why }) => {
    const part = json ? { node: json } : topOf({ ts, node, own })
    if (!named.has(part.name)) named.set(part.name, { path, ...part, why })
  }

  if (mark && !json)
    for (const node of marked({ ts, file, mark })) {
      const { name } = topOf({ ts, node, own })
      if (!isLegal({ path, name })) note({ node, why: `has "${mark}"` })
    }
  for (const { text, node } of texts) {
    const found = text.length > SENTENCE && text.match(SAYS)
    if (!found) continue
    const { name } = json ? {} : topOf({ ts, node, own })
    if (!isSettled({ path, name })) note({ node, why: `says "${found[0]}"` })
  }
  if (named.size > 0) return [...named.values()]

  // What follows judges the file, so one listed text of it is enough.
  const names = [undefined, ...own.keys()]
  if (names.some((name) => isSettled({ path, name }))) return []
  const whole = (why) => [{ path, node: json ?? file, why }]
  const version = [...own.keys()].find((name) => VERSION.test(name))
  if (version && texts.some(({ text }) => text.length > SENTENCE))
    return whole(`has a sentence and ${version}`)
  if (NAME.test(path) && texts.some(({ text }) => text.length > LONG))
    return whole('has a long text and a name that says it is legal')
  return []
}

/** The top-level declaration that `node` is in: { name, node }. */
function topOf({ ts, node, own }) {
  for (let at = node; at; at = at.parent)
    for (const [name, declaration] of own)
      if (declaration === at) return { name, node }
  const statement = ts.findAncestor(node, (at) => ts.isSourceFile(at.parent))
  return { name: undefined, node: statement ?? node }
}

function textsIn({ ts, root }) {
  const found = []
  const add = (text, node) => {
    const words = text.replace(/\s+/g, ' ').trim()
    if (words.includes(' ')) found.push({ text: words, node })
  }
  const wordsOf = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) return node.text
    if (ts.isTemplateExpression(node))
      return [
        node.head.text,
        ...node.templateSpans.map(({ literal }) => literal.text),
      ].join('…')
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    )
      return wordsOf(node.left) + wordsOf(node.right)
    if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node))
      return node.expression ? wordsOf(node.expression) : ''
    if (ts.isJsxElement(node) || ts.isJsxFragment(node))
      return node.children.map(wordsOf).join('')
    return '…'
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return
    // An element that has words of its own is one text with what is inside it.
    const isText =
      ts.isJsxElement(node) || ts.isJsxFragment(node)
        ? node.children.some(
            (child) => ts.isJsxText(child) && /\p{L}/u.test(child.text),
          )
        : ts.isStringLiteralLike(node) ||
          ts.isTemplateExpression(node) ||
          ts.isBinaryExpression(node)
    if (isText) add(wordsOf(node), node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return found
}

/** The properties named `mark` that have a fixed value: `legalGroup: 'terms'`. */
function marked({ ts, file, mark }) {
  const found = []
  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.text === mark &&
      (ts.isStringLiteralLike(node.initializer) ||
        node.initializer.kind === ts.SyntaxKind.TrueKeyword)
    )
      found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}
