// Loops between slices that no single file closes (§4), for the import-loop check.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. index.mjs runs it over the imports that it read.
//
// dependency-cruiser has a rule for folders, which needs a run of its own, compares a folder
// with the folders inside it, and leaves out a composition root altogether. Here a root is a
// place of its own, so a slice that imports it back is found.

const RULE = 'standards/slice-loop'

/**
 * The imports between slices in a loop, as [{ rule, at, path }] with the shortest loop
 * through each. Leaves out what `inFileLoop` already reports.
 */
export function sliceLoops({
  imports,
  place,
  loopsIn,
  shortestLoop,
  inFileLoop,
}) {
  const nodeOf = (path) => {
    const at = place(path)
    if (at?.root) return path
    return at?.slice ? `${at.prefix}src/${at.folder}` : undefined
  }
  const between = imports
    .map((by) => ({ from: nodeOf(by.from), to: nodeOf(by.to), by }))
    .filter(({ from, to }) => from && to && from !== to)
  return loopsIn(between).flatMap((loop) =>
    loop
      .filter(({ by }) => !inFileLoop.has(by.at))
      .map((cut) => ({
        rule: RULE,
        at: cut.by.at,
        path: shortestLoop({ loop, cut }).map(({ by }) => by),
      })),
  )
}

/** One message for each pair of places, with the other imports of the pair counted. */
export function explainSliceLoops({ fresh, placeOf }) {
  const byLoop = new Map()
  for (const { path } of fresh) {
    const [cut, ...rest] = path
    const key = [
      cut.from.replace(/[^/]+$/, ''),
      ...rest.map(({ at }) => at),
    ].join()
    byLoop.set(key, [...(byLoop.get(key) ?? []), path])
  }
  return [...byLoop.values()].map(([path, ...more]) =>
    [
      `${RULE} (§4): a loop between slices, which no single file closes:`,
      ...path.map((i) => `    ${placeOf(i)}`),
      ...(more.length > 0
        ? [
            `  ${more.length} more like the first: ${more.map(([i]) => placeOf(i)).join('; ')}.`,
          ]
        : []),
      '  Move what both slices need into a module below them, or pass it in as an argument. A module that only wires slices together goes in "compositionRoots" of import-loops in .standards.json, and no slice that it wires imports it back. What every slice may import goes in "sharedHomes".',
    ].join('\n'),
  )
}
