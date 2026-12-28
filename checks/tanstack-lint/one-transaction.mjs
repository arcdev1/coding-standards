// A data-access function that writes twice outside a transaction (§7.2).
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit.
//
// It knows the handles that open no transaction: `db`, and `conn(context)`, which is the
// caller's transaction only when the caller has one. Any other handle passes. So do two
// deletes, which often clear tables that have nothing to do with each other.

import ts from 'typescript'

import { bare, functionsAround, variableOf } from './nodes.mjs'

const WRITE =
  'CallExpression[callee.property.name=/^(insert|update|delete)$/][arguments.length=1]'
// One statement, a list that the driver sends as one transaction, or a transaction.
const ATOMIC = /^(as|batch)$|transaction$/i

/** True when the type of `conn`'s argument says that `tx` is always there. */
function hasTransaction(argument, context) {
  const services = context.sourceCode.parserServices
  if (!argument || !services?.program) return false
  const tx = services.getTypeAtLocation(argument).getProperty('tx')
  return Boolean(tx) && !(tx.flags & ts.SymbolFlags.Optional)
}

/** True for `db`, `conn(…)`, `context.tx ?? db`, and a `const` that holds one of them. */
function opensNoTransaction(node, context) {
  const handle = bare(node)
  if (handle?.type === 'LogicalExpression')
    return opensNoTransaction(handle.right, context)
  if (handle?.type === 'CallExpression') {
    const [argument] = handle.arguments
    return handle.callee.name === 'conn' && !hasTransaction(argument, context)
  }
  if (handle?.type !== 'Identifier') return false
  const variable = variableOf(handle, context)
  const [definition] = variable?.defs ?? []
  if (definition?.type === 'Variable' && definition.parent.kind === 'const') {
    const { id, init } = definition.node
    if (id.type === 'Identifier' && init && bare(init).type !== 'NewExpression')
      if (opensNoTransaction(init, context)) return true
  }
  return (
    handle.name === 'db' &&
    (!definition || ['ImportBinding', 'Variable'].includes(definition.type)) &&
    (!variable || /^(module|global)$/.test(variable.scope.type))
  )
}

function ancestors(node) {
  const found = [node]
  while (found.at(-1).parent) found.push(found.at(-1).parent)
  return found
}

const leaves = (node) =>
  /^(Return|Throw|Continue|Break)Statement$/.test(node?.type) ||
  (node?.type === 'BlockStatement' && leaves(node.body.at(-1)))

/** True when one call of the function can run both writes, `first` before `second`. */
function bothRun(first, second) {
  const above = ancestors(second)
  const path = ancestors(first)
  const index = path.findIndex((node) => above.includes(node))
  const common = path[index]
  // The two sides of an `if` or a `?:`, two cases, or a `try` and its `catch`.
  if (/^(If|Try|Switch)Statement$|^ConditionalExpression$/.test(common.type))
    return (
      common.type === 'TryStatement' &&
      common.finalizer === above[above.indexOf(common) - 1]
    )
  // A branch that ends in `return` never gets to the second.
  return !path.slice(0, index).some(leaves)
}

export const writesApart = ({ context, report }) => {
  const writes = new Map()
  return {
    [WRITE](node) {
      const { object, property } = node.callee
      // `new Map().delete(key)` is no query: a write goes on with one of these.
      const next = node.parent.property?.name
      const goesOn = { insert: /^values$|^select$/, update: /^set$/ }
      if (!(goesOn[property.name] ?? /^(where|returning)$/).test(next)) return
      if (!opensNoTransaction(object, context)) return
      const [fn] = functionsAround(node)
      if (!fn) return
      const isAtomic = ancestors(node).some(
        (at) =>
          at.type === 'CallExpression' &&
          at !== node &&
          ATOMIC.test(at.callee.property?.name ?? at.callee.name) &&
          at.arguments.some((a) => ancestors(node).includes(a)),
      )
      if (!isAtomic) writes.set(fn, [...(writes.get(fn) ?? []), node])
    },
    'Program:exit'() {
      for (const nodes of writes.values()) {
        const second = nodes.find((node, i) =>
          nodes
            .slice(0, i)
            .some(
              (before) =>
                bothRun(before, node) &&
                ![before, node].every(
                  (w) => w.callee.property.name === 'delete',
                ),
            ),
        )
        if (second) report(second)
      }
    },
  }
}
