// §8: who is acting is required in the context of a service.

import { relative, sep } from 'node:path'

import ts from 'typescript'

import { isTest, nodesIn } from './source-files.mjs'

export const RULE = 'standards/optional-actor'

const CONTEXT = ['context', 'ctx']
const ACTOR =
  /^(user|actor|viewer|org|organization|tenant|member)(Id)?$|^(org|member|user)?role$/i
// What a service takes beside the actor. A context with none of it, as a logger's, may be
// about nobody.
const RUNTIME = [
  'tx',
  'db',
  'transaction',
  'clock',
  'random',
  'mail',
  'mailer',
  'sms',
]
const SERVICE = /-service\.[cm]?ts$/
// The edge fills the context, so a part of it may still be missing there.
const EDGE = /-(middleware|fns)\.[cm]?ts$|(^|\/)routes\//

const isExported = (node) =>
  ts.isFunctionDeclaration(node)
    ? node.modifiers?.some((one) => one.kind === ts.SyntaxKind.ExportKeyword)
    : (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
      ts.isVariableDeclaration(node.parent) &&
      node.parent.parent.parent.modifiers?.some(
        (one) => one.kind === ts.SyntaxKind.ExportKeyword,
      )

const nameOf = (node) => (node.name ?? node.parent.name)?.getText() ?? 'default'

export function optionalActor({ app, reader }) {
  const services = reader
    .files(/^src\/.*(?<!\.d)\.[cm]?ts$/)
    .filter(
      (path) =>
        !isTest(path) &&
        !EDGE.test(path) &&
        /\b(context|ctx)\b/.test(reader.text(path)),
    )
  if (services.length === 0) return []
  const program = ts.createProgram(
    services.map((path) => `${app}/${path}`),
    { ...reader.options, strictNullChecks: true, skipLibCheck: true },
  )
  const checker = program.getTypeChecker()

  /** The context that a parameter is, or holds, as a type. */
  const contextOf = (parameter) => {
    const type = checker.getTypeAtLocation(parameter)
    if (CONTEXT.includes(parameter.name.getText())) return type
    const inside = CONTEXT.map((name) => type.getProperty(name)).find(Boolean)
    return inside && checker.getTypeOfSymbolAtLocation(inside, parameter)
  }
  const isOptional = (symbol, node) => {
    if (symbol.flags & ts.SymbolFlags.Optional) return true
    const type = checker.getTypeOfSymbolAtLocation(symbol, node)
    return (
      type.isUnion() &&
      type.types.some((one) => one.flags & ts.TypeFlags.Undefined)
    )
  }

  const found = new Map()
  for (const path of services) {
    const source = program.getSourceFile(`${app}/${path}`)
    for (const node of nodesIn(source, isExported))
      for (const parameter of node.parameters) {
        const type = contextOf(parameter)
        if (!type) continue
        const members = checker.getPropertiesOfType(
          checker.getNonNullableType(type),
        )
        if (
          !SERVICE.test(path) &&
          !members.some(({ name }) => RUNTIME.includes(name))
        )
          continue
        for (const member of members) {
          if (!ACTOR.test(member.name) || !isOptional(member, parameter))
            continue
          const declared = member.declarations?.[0]
          const file = declared
            ? relative(app, declared.getSourceFile().fileName)
                .split(sep)
                .join('/')
            : path
          if (/^\.\.|node_modules\//.test(file)) continue
          const at = `${file}#${member.name}`
          if (found.has(at)) continue
          const place = declared ?? parameter
          found.set(at, {
            rule: RULE,
            at,
            file,
            line:
              place
                .getSourceFile()
                .getLineAndCharacterOfPosition(place.getStart()).line + 1,
            message: `the context of ${nameOf(node)}() can lack \`${member.name}\`, so a caller that forgets who is acting still compiles. Make it required, and give work that nobody asked for a context of its own (§8)`,
          })
        }
      }
  }
  return [...found.values()]
}
