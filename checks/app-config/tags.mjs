// Cucumber tag expressions: `not @pending and (@a or @b)`. playwright-bdd reads them with
// @cucumber/tag-expressions, which pnpm does not let an app import.

/** { names, matches(set) } of one expression; an empty one matches every scenario. */
export function parseTags(text) {
  const words = text.match(/\(|\)|[^\s()]+/g) ?? []
  const names = []
  let at = 0
  const fail = () => {
    throw new Error(`"${text}" is not a tag expression this check can read`)
  }

  const either = () => {
    let left = both()
    while (words[at] === 'or') {
      at++
      const [a, b] = [left, both()]
      left = (tags) => a(tags) || b(tags)
    }
    return left
  }
  const both = () => {
    let left = one()
    while (words[at] === 'and') {
      at++
      const [a, b] = [left, one()]
      left = (tags) => a(tags) && b(tags)
    }
    return left
  }
  const one = () => {
    const word = words[at++]
    if (word === 'not') {
      const inner = one()
      return (tags) => !inner(tags)
    }
    if (word === '(') {
      const inner = either()
      if (words[at++] !== ')') fail()
      return inner
    }
    if (!word?.startsWith('@')) fail()
    names.push(word)
    return (tags) => tags.has(word)
  }

  if (words.length === 0) return { names, matches: () => true }
  const matches = either()
  if (at < words.length) fail()
  return { names, matches }
}
