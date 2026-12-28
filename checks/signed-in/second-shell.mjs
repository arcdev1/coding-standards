// §8.1: every signed-in page renders under one layout, whatever the person's role.

export const RULE = 'standards/second-shell'

export function secondShell({ reader, shells }) {
  const [first, ...others] = [...shells].sort((a, b) => b.pages - a.pages)
  return others.map(({ route }) => {
    const source = reader.open(route.path)
    return {
      rule: RULE,
      at: `${route.path}#shell`,
      file: route.path,
      line:
        source.getLineAndCharacterOfPosition(route.component.node.getStart())
          .line + 1,
      message: `the layout ${route.id} has a sign-in guard and a navigation of its own, beside ${first.route.id}. Put its pages under ${first.route.id}, and let the permission of each entry decide who sees it (§8.1)`,
    }
  })
}
