// The scenarios of the feature files, with their tags and whether they run.

const BLOCK =
  /^(Feature|Rule|Background|Scenario Outline|Scenario Template|Scenario|Example|Examples|Scenarios):/
const STEP = /^(Given|When|Then|And|But|\*)\s/
// The runner leaves out the first three. A @fail scenario passes when the app is wrong.
const NOT_RUN = ['@pending', '@skip', '@fixme', '@fail']

/**
 * Every scenario of one feature file, as { line, name, tags, steps, tables, idle }. `tags` holds
 * those of its feature, its rule and its Examples too, as [{ tag, line }]. `idle` says why
 * the scenario shows nothing, if so.
 */
export function readFeature({ path, text }) {
  const scenarios = []
  let feature
  let rule = []
  let waiting = []
  let scenario
  let examples
  let quote
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    const language = line.match(/^#\s*language\s*:\s*(\S+)/)
    if (language && language[1] !== 'en')
      throw new Error(
        `${path} is written with the keywords of "${language[1]}", and this check reads the English ones`,
      )
    if (quote) {
      if (line.startsWith(quote)) quote = undefined
      continue
    }
    const opened = line.match(/^("""|```)/)
    if (opened) {
      quote = opened[1]
      continue
    }
    if (line.startsWith('@')) {
      for (const tag of line.replace(/\s#.*$/, '').match(/@[^\s@]+/g) ?? [])
        waiting.push({ tag, line: index + 1 })
      continue
    }
    const [, keyword] = line.match(BLOCK) ?? []
    if (!keyword) {
      if (examples && line.startsWith('|')) examples.rows.push(line)
      else if (scenario && line.startsWith('|')) scenario.tables.push(line)
      else if (scenario && STEP.test(line)) scenario.steps.push(line)
      continue
    }
    const tags = waiting
    waiting = []
    examples = undefined
    if (keyword === 'Feature') feature = tags
    else if (keyword === 'Rule') {
      rule = tags
      scenario = undefined
    } else if (keyword === 'Background') scenario = undefined
    else if (/^(Examples|Scenarios)$/.test(keyword)) {
      if (!scenario) continue
      examples = { tags, rows: [] }
      scenario.examples.push(examples)
    } else {
      scenario = {
        line: index + 1,
        name: line.slice(keyword.length + 1).trim(),
        own: [...(feature ?? []), ...rule, ...tags],
        isOutline: / (Outline|Template)$/.test(keyword),
        steps: [],
        tables: [],
        examples: [],
      }
      scenarios.push(scenario)
    }
  }
  if (quote)
    throw new Error(
      `${path} has a ${quote} that nothing closes, so its end is lost`,
    )
  if (!feature && /^\s*[^\s#]/m.test(text))
    throw new Error(`${path} has no line "Feature:", so it cannot be read`)
  return scenarios.flatMap(split)
}

/** An outline is one scenario for each of its Examples, because each has tags. */
function split({ own, isOutline, examples, ...scenario }) {
  if (!isOutline && examples.length === 0)
    return [
      { ...scenario, tags: own, idle: whyIdle({ ...scenario, tags: own }) },
    ]
  if (examples.length === 0)
    return [{ ...scenario, tags: own, idle: 'has no Examples' }]
  return examples.map((example) => {
    const tags = [...own, ...example.tags]
    return {
      ...scenario,
      tables: [...scenario.tables, ...example.rows],
      tags,
      // The first row holds the names.
      idle:
        example.rows.length < 2
          ? 'has no example'
          : whyIdle({ ...scenario, tags }),
    }
  })
}

function whyIdle({ tags, steps }) {
  const left = tags.find(({ tag }) => NOT_RUN.includes(tag))
  if (left) return `is ${left.tag}`
  return steps.length === 0 ? 'has no steps' : undefined
}
