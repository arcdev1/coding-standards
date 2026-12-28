// A timestamp as the lock token of an update, whatever the column is called (§7.3).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// The type of the column says that it is a timestamp. It is a lock when one update both
// compares it with a value and sets it: `where startsAt = …` alone is part of a key.
// The names `updatedAt` and `modifiedAt` belong to the selector in index.mjs.

import { bare } from './nodes.mjs'

const NAMED = /^(updated|modified)(At|_at)$/

/** The calls of a chain by name: `db.update(t).set(…).where(…)` gives update, set, where. */
function chainAround(node) {
  let top = node
  while (
    (top.parent.type === 'MemberExpression' && top.parent.object === top) ||
    (top.parent.type === 'CallExpression' && top.parent.callee === top)
  )
    top = top.parent
  const calls = {}
  for (let at = top; at; at = bare(at.callee ?? at.object))
    if (at.type === 'CallExpression' && at.callee.property)
      calls[at.callee.property.name] = at
  return calls
}

/** Drizzle's name for the type of a column, such as PgTimestamp. */
function columnType(node, services) {
  const checker = services.program.getTypeChecker()
  const at = services.esTreeNodeToTSNodeMap.get(node)
  const typeOf = (type, name) => {
    const property = type.getProperty(name)
    return property && checker.getTypeOfSymbolAtLocation(property, at)
  }
  const config = typeOf(services.getTypeAtLocation(node), '_')
  return (config && typeOf(config, 'columnType')?.value) ?? ''
}

export const timestampLocks = ({ context, report }) => {
  const services = context.sourceCode.parserServices
  // `floating-promise` already stops on a file that was parsed without types.
  if (!services?.program) return {}
  return {
    "CallExpression[callee.property.name='update']"(node) {
      const { set, where } = chainAround(node)
      const values = bare(set?.arguments[0])
      if (!where?.arguments[0] || values?.type !== 'ObjectExpression') return
      const isSet = (name) =>
        values.properties.some((p) => p.key?.name === name)
      const visit = (at) => {
        const call = bare(at)
        if (call?.type !== 'CallExpression') return
        if (call.callee.name === 'and') return call.arguments.forEach(visit)
        const column = bare(call.arguments[0])
        const name = column?.property?.name
        if (
          call.callee.name === 'eq' &&
          name &&
          !NAMED.test(name) &&
          isSet(name) &&
          /Timestamp/.test(columnType(column, services))
        )
          report(call)
      }
      visit(where.arguments[0])
    },
  }
}
