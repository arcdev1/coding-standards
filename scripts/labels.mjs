// labels.mjs — what holds each rule of the standard. The label is in the rule's own text,
// as `[check: import-loop; waiting]`. The core's "How to use this document" says what each
// one means. scripts/build.mjs refuses a rule without a label.

// Why no tool can decide a rule. A judgment with no reason word is about what the code or
// the text means, which only a reader can tell.
const REASONS = ['design', 'people', 'outside']
const LABEL = /\[(?:check: |waiting|judgment|note)[^\][]*\](?!\()/g
const CODE = /`[^`]*`/g

// What holds no rule of its own: the stack, the reading guide, the baseline of judgment
// calls, and the checklist, which only points at rules.
const NO_RULES =
  /^(Contents|The stack these|How to use this|13\. Code-smell baseline|14\. Review checklist)/
const NO_RULE_SLOTS = ['stack', '14']

// The parts in their order, each one optional. `^` stands for "no part before this one".
const PARTS =
  /^(?:check: (?<checks>[\w:-]+(?:, [\w:-]+)*))?(?:(?:^|; )(?<waiting>waiting))?(?:(?:^|; )(?<judgment>judgment(?:: (?<reason>\w+))?))?$/

/** What a label says, or null when it is not in the form that the standard gives. */
function parseLabel(raw) {
  if (raw === '[note]') return { checks: [], waiting: false, judgment: null }
  const parts = raw.slice(1, -1).match(PARTS)?.groups
  if (!parts || (parts.reason && !REASONS.includes(parts.reason))) return null
  return {
    checks: parts.checks?.split(', ') ?? [],
    waiting: parts.waiting !== undefined,
    judgment: parts.judgment ?? null,
  }
}

/** The paragraphs, list items and tables of a Markdown text, each with its place. */
function blocksOf(text) {
  const blocks = []
  let fence = null
  let heading = null
  let slot = null
  let open = null
  for (const [i, line] of text.split('\n').entries()) {
    const mark = line.match(/^\s*(```+|~~~+)/)?.[1]
    if (fence) {
      if (mark?.startsWith(fence)) fence = null
      continue
    }
    const title = line.match(/^#{2,} (.*)$/)?.[1]
    const start = line.match(/^<!-- slot: (\S+) -->/)?.[1]
    if (mark) fence = mark
    if (title) heading = title
    if (start) slot = start
    if (mark || title || /^\s*<!--|^---$/.test(line) || !line.trim()) {
      open = null
      continue
    }
    const [, indent, bullet, rest] = line.match(/^(\s*)(- |\d+\. )?(.*)$/)
    const table = !bullet && rest.startsWith('|')
    if (open && !bullet && table === (open.kind === 'table')) {
      open.text += ` ${rest}`
      continue
    }
    open = {
      kind: bullet ? 'item' : table ? 'table' : 'text',
      indent: indent.length,
      line: i + 1,
      text: rest,
      heading,
      slot,
    }
    blocks.push(open)
  }
  return blocks
}

const labelsIn = ({ text }) => text.replace(CODE, '').match(LABEL) ?? []

/** The words of a block without its labels, however its lines are wrapped. */
const wordsOf = ({ text }) =>
  text.replace(LABEL, ' ').replace(/\s+/g, ' ').trim()

/**
 * Whether the list under a paragraph is a note as a whole. The paragraph ends in "[note]",
 * and no item has a label: where one has, each needs its own.
 */
function headsNotes(blocks, i) {
  const { text, heading, slot } = blocks[i]
  if (!text.endsWith('[note]')) return false
  const isAfter = (block) =>
    (block.kind === 'text' && block.indent === 0) ||
    block.heading !== heading ||
    block.slot !== slot
  const rest = blocks.slice(i + 1)
  const end = rest.findIndex(isAfter)
  return rest
    .slice(0, end === -1 ? undefined : end)
    .every((block) => labelsIn(block).length === 0)
}

/** Whether a bold line alone only heads the bold rules under it. */
function headsRules(block, next) {
  return (
    /^\*\*[^*]+\*\*$/.test(block.text) &&
    next?.kind === 'item' &&
    next.text.startsWith('**') &&
    (block.kind === 'text' || next.indent > block.indent)
  )
}

/**
 * The labels of a text, and the rules that have none:
 * { labels: [{ line, section, words, checks, waiting, judgment }], problems }.
 *
 * Each paragraph and each list item that opens in bold has a label of its own. A plain
 * item or a table shares the label of the paragraph above it, or of the item that it is
 * under. A paragraph that opens with "Why:" gives a reason, and what stands before the
 * first section introduces the file.
 */
export function readLabels(text) {
  const labels = []
  const problems = []
  let above = []
  let inNotes = false
  let part = null
  const blocks = blocksOf(text)
  for (const [i, block] of blocks.entries()) {
    const { kind, indent, line, heading, slot } = block
    if (heading === null && slot === null) continue
    if (NO_RULES.test(heading ?? '') || NO_RULE_SLOTS.includes(slot)) continue
    if (part !== `${slot} ${heading}`) {
      above = []
      inNotes = false
    }
    part = `${slot} ${heading}`
    const found = []
    for (const raw of labelsIn(block)) {
      const label = parseLabel(raw)
      if (label) found.push(label)
      else problems.push(`${line}: ${raw} is not a label`)
    }
    const section = slot ?? heading.match(/^(\d+(?:\.\d+)?)\.? /)?.[1] ?? '0'
    const words = wordsOf(block)
    labels.push(...found.map((label) => ({ line, section, words, ...label })))
    const top = kind === 'text' && indent === 0
    const own = block.text.startsWith('**') && !(kind === 'item' && inNotes)
    const alone =
      indent === 0 &&
      (top ? !block.text.startsWith('Why:') : above.length === 0)
    if (
      found.length === 0 &&
      (own || alone) &&
      !headsRules(block, blocks[i + 1])
    )
      problems.push(`${line}: no label on "${block.text.slice(0, 60)}"`)
    if (top) {
      above = found
      inNotes = headsNotes(blocks, i)
    }
  }
  return { labels, problems }
}

const saysTheSame = (a, b) =>
  a.waiting === b.waiting &&
  a.judgment === b.judgment &&
  a.checks.toSorted().join() === b.checks.toSorted().join()

/** Whether `waiting` is all that the label gained, and it lost nothing. */
const onlyWaits = ({ before, after }) =>
  !before.waiting && saysTheSame({ ...before, waiting: true }, after)

/** Whether a check or `waiting` is gone from the label, and no check came for it. */
const holdsLess = ({ before, after }) =>
  after.checks.every((name) => before.checks.includes(name)) &&
  (after.checks.length < before.checks.length ||
    (before.waiting && !after.waiting))

/**
 * What changed in the labels of the rules whose words are the same: how many labels only
 * gained `waiting`, and the pairs { before, after } that hold less now.
 */
export function relabelled({ before, after }) {
  const left = Map.groupBy(before, ({ words }) => words)
  const pairs = []
  // Two rules can have the same words, so the labels that did not change go first.
  let rest = after.map((label) => ({ after: label }))
  for (const fits of [
    (pair) => saysTheSame(pair.before, pair.after),
    onlyWaits,
    () => true,
  ])
    rest = rest.filter((pair) => {
      const olds = left.get(pair.after.words) ?? []
      const at = olds.findIndex((old) => fits({ ...pair, before: old }))
      if (at === -1) return true
      pairs.push({ ...pair, before: olds.splice(at, 1)[0] })
      return false
    })
  return {
    corrected: pairs.filter(onlyWaits).length,
    weaker: pairs.filter(holdsLess),
  }
}

const shortId = (id) => id.replace(/^standards\//, '')

/** The names that a label may give a check: each of its rules, or its own name for all. */
const namesOf = ({ name, rules }) => [
  name,
  ...rules.map(({ id }) => shortId(id)),
]

/**
 * What breaks the rule that every rule of the standard has a label, and all the labels.
 * `texts` are { file, text, checks?, isReference? }, where `checks` are the ones a profile
 * ships: only they can hold a rule of that profile. A reference numbers its own sections,
 * so a label there does not say that a rule of the core has its check.
 */
export function judgeLabels({ texts, checks }) {
  const problems = []
  const cited = new Set()
  const labels = []
  const all = checks.map(({ name }) => name)
  for (const { file, text, checks: shipped = all, isReference } of texts) {
    const names = new Set([
      'standards:check',
      ...checks.filter(({ name }) => shipped.includes(name)).flatMap(namesOf),
    ])
    const read = readLabels(text)
    problems.push(...read.problems.map((problem) => `${file}:${problem}`))
    for (const label of read.labels) {
      labels.push({ file, ...label })
      for (const name of label.checks) {
        if (!isReference) cited.add(`${label.section} ${name}`)
        if (!names.has(name))
          problems.push(
            `${file}:${label.line}: "${name}" names no check${shipped === all ? '' : ' of this profile'}`,
          )
      }
    }
  }
  for (const check of checks)
    for (const { id, section } of check.rules)
      if (
        !cited.has(`${section} ${shortId(id)}`) &&
        !cited.has(`${section} ${check.name}`)
      )
        problems.push(
          `checks/${check.name}: no rule of §${section} has the label ${shortId(id)}`,
        )
  return { problems, labels }
}
