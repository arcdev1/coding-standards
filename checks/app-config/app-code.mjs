// What the app's own code and packages say: the error codes, the database pool, and a
// second library for a job that already has one.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createEvaluator } from './evaluate.mjs'

const CODE = /\.[cm]?[jt]sx?$/
const TEST_CODE =
  /\.(test|spec)\.[cm]?[jt]sx?$|^src\/(test|test-?support)\/|^(?!src\/)/

// ---- §9 the error codes ----

const CODES = [
  'NOT_AUTHENTICATED',
  'FORBIDDEN',
  'REAUTH_REQUIRED',
  'NOT_FOUND',
  'CONFLICT',
  'VALIDATION',
  'RATE_LIMITED',
  'UNKNOWN',
]

export function errorCodes({ app, ts, files, reader, off, tell }) {
  if (off.has('error-codes')) return
  const usual = 'src/error/app-error.ts'
  const holders = files.filter(
    (file) =>
      CODE.test(file) &&
      !TEST_CODE.test(file) &&
      /\bclass AppError\b/.test(readFileSync(join(app, file), 'utf8')),
  )
  if (holders.length === 0) {
    tell(
      'error-codes',
      usual,
      `${usual} is missing: no file under src/ declares the class AppError. Add it, with a code from the standard's list (§9)`,
    )
    return
  }
  for (const file of holders) {
    const source = reader.open(join(app, file))
    const type = codeType({ ts, source })
    if (!type) {
      // A file that only names the class in a comment or a text.
      if (!declaresAppError({ ts, source })) continue
      throw new Error(
        `${file}: AppError has no "code" with a type this check can read. Declare \`readonly code: ErrorCode\`, a union of texts`,
      )
    }
    for (const code of members({ ts, reader, type, file }))
      if (!CODES.includes(code))
        tell(
          'error-codes',
          `${file}#${code}`,
          `${file}: the error code ${code} is not one of the standard's: ${CODES.join(', ')}. Use the one that asks the same of the caller, and put the detail in the message or the cause (§9)`,
        )
  }
}

const appErrorClass = ({ ts, source }) =>
  source.statements.find(
    (s) => ts.isClassDeclaration(s) && s.name?.text === 'AppError',
  )
const declaresAppError = (args) => Boolean(appErrorClass(args))

/** The type of `code` on AppError, as a property or a constructor's own. */
function codeType({ ts, source }) {
  const found = appErrorClass({ ts, source })
  if (!found) return
  for (const member of found.members) {
    if (ts.isPropertyDeclaration(member) && member.name.getText() === 'code')
      return member.type
    if (ts.isConstructorDeclaration(member)) {
      const own = member.parameters.find(
        (p) => p.name.getText() === 'code' && p.modifiers?.length > 0,
      )
      if (own) return own.type
    }
  }
}

/** The texts a type allows. */
function members({ ts, reader, type, file, seen = [] }) {
  const next = (inner) =>
    members({ ts, reader, type: inner, file, seen: [...seen, type] })
  const fail = () => {
    throw new Error(
      `${file}: the type of AppError's code, \`${type.getText()}\`, is not one this check can read. Write it as a union of texts`,
    )
  }
  if (seen.includes(type)) return []
  if (ts.isParenthesizedTypeNode(type)) return next(type.type)
  if (ts.isUnionTypeNode(type)) return type.types.flatMap(next)
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal))
    return [type.literal.text]
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const alias = typeAlias({ ts, reader, name: type.typeName })
    return alias ? next(alias.type) : fail()
  }
  // `(typeof CODES)[number]` and `keyof typeof CODES`.
  const isKeyOf =
    ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.KeyOfKeyword
  const inner = isKeyOf
    ? type.type
    : ts.isIndexedAccessTypeNode(type)
      ? type.objectType
      : undefined
  const query = inner && ts.isParenthesizedTypeNode(inner) ? inner.type : inner
  if (!query || !ts.isTypeQueryNode(query) || !ts.isIdentifier(query.exprName))
    return fail()
  const [list] = reader.resolve(query.exprName)
  if (!list?.node) return fail()
  if (isKeyOf && ts.isObjectLiteralExpression(list.node))
    return list.node.properties.map((p) => p.name?.text ?? fail())
  if (!isKeyOf && ts.isArrayLiteralExpression(list.node))
    return reader.elements([list]).map((ref) => {
      const text = reader.literal(ref)
      return typeof text === 'string' ? text : fail()
    })
  return fail()
}

function typeAlias({ ts, reader, name }) {
  const local = name
    .getSourceFile()
    .statements.find(
      (s) => ts.isTypeAliasDeclaration(s) && s.name.text === name.text,
    )
  const found = local ?? reader.definition(name)
  return found && ts.isTypeAliasDeclaration(found) ? found : undefined
}

// ---- §7.5 the pool ----

const POOL_OPTIONS = {
  idleTimeoutMillis:
    'how long an unused connection stays open. The default, 10 seconds, closes it between two actions of a person',
  connectionTimeoutMillis:
    'how long a request waits for a connection. The default waits for ever',
}

export function poolOptions({ app, ts, files, reader, off, tell, known }) {
  if (off.has('pool-options')) return
  const { definition } = reader
  const { evaluate, property } = createEvaluator({ ts, definition })
  for (const file of files) {
    if (!CODE.test(file) || TEST_CODE.test(file)) continue
    const path = join(app, file)
    const text = readFileSync(path, 'utf8')
    if (!/\bPool\s*\(|\bdrizzle\s*\(/.test(text)) continue
    const pools = [
      ...reader
        .constructions(
          path,
          ({ name, from }) =>
            name === 'Pool' && /^pg(-pool)?$/.test(from ?? ''),
        )
        .map(({ arguments: [node] = [] }) => ({
          node,
          options: node ? evaluate(node) : [{ value: undefined }],
        })),
      // `drizzle({ connection: { … } })` makes a pool from `connection`. A bare
      // connection string is standards/pool-config's.
      ...reader
        .calls(
          path,
          ({ name, from }) =>
            name === 'drizzle' && from === 'drizzle-orm/node-postgres',
        )
        .flatMap(({ arguments: args }) =>
          args.map((node) => ({
            node,
            options: property(evaluate(node), 'connection'),
          })),
        )
        .filter(({ options }) => options.some((v) => v.literal || v.layers)),
    ]
    for (const { node, options } of pools)
      for (const [key, why] of Object.entries(POOL_OPTIONS)) {
        const at = `${file}#${key}`
        const values = property(options, key)
        if (values.some((v) => v.hidden))
          known('pool-options', at, [reader.asUnknown(node)])
        // Set in one branch, it is a choice for each host. 0 is `no limit` for the wait.
        const none = (v) =>
          'value' in v &&
          (v.value === undefined ||
            (key === 'connectionTimeoutMillis' && v.value === 0))
        if (values.every(none))
          tell(
            'pool-options',
            at,
            `${file}: the pool does not set ${key}, ${why}. Set it on new Pool() (§7.5)`,
          )
      }
  }
}

// ---- §0 one library for each job ----

const INSTEAD = [
  [
    'date-fns',
    ['dayjs', 'moment', 'moment-timezone', 'luxon', '@js-joda/core'],
  ],
  [
    'Zod',
    [
      'yup',
      'joi',
      'valibot',
      'superstruct',
      'arktype',
      'io-ts',
      'class-validator',
    ],
  ],
  [
    'TanStack Form',
    ['react-hook-form', 'formik', 'final-form', 'react-final-form'],
  ],
  ['TanStack Query', ['swr', 'react-query', '@reduxjs/toolkit', 'react-redux']],
  ['TanStack Router', ['react-router', 'react-router-dom', 'wouter']],
  [
    'Drizzle',
    [
      '@prisma/client',
      'typeorm',
      'sequelize',
      'knex',
      'kysely',
      '@mikro-orm/core',
    ],
  ],
  [
    'Better Auth',
    ['next-auth', '@auth/core', 'lucia', 'passport', 'iron-session'],
  ],
  [
    'shadcn/ui over Radix',
    [
      '@base-ui/react',
      '@mui/material',
      '@chakra-ui/react',
      '@mantine/core',
      '@headlessui/react',
      'antd',
      'react-bootstrap',
    ],
  ],
  [
    'the Result type in src/lib/result.ts',
    ['neverthrow', 'effect', 'ts-results'],
  ],
]

export function secondLibraries({ pkg, tell }) {
  const named = { ...pkg.dependencies, ...pkg.devDependencies }
  for (const [use, others] of INSTEAD)
    for (const name of others)
      if (Object.hasOwn(named, name))
        tell(
          'second-library',
          `package.json#${name}`,
          `package.json: ${name} does a job this stack gives to ${use}. Move its uses there and remove the package (§0)`,
        )
}

// ---- §10.1 the design system's page ----

const SUITES =
  /\.(test|spec)\.[cm]?[jt]sx?$|\.feature$|^(features|playwright|e2e|tests?)[/-]/

export function designSystemPage({ app, files, reader, routes, off, tell }) {
  if (off.has('design-system-page')) return
  const pages = files
    .filter((file) => file.startsWith(routes) && CODE.test(file))
    .filter((file) =>
      readFileSync(join(app, file), 'utf8').includes('design-system'),
    )
    .flatMap((file) =>
      reader
        .calls(join(app, file), ({ name }) => name === 'createFileRoute')
        .flatMap((call) => {
          // createFileRoute(path)(options)
          const path = call.expression.arguments?.[0]
          const id = path && reader.literal(reader.resolve(path)[0])
          if (typeof id !== 'string' || call.arguments.length === 0) return []
          // A folder such as `_app` groups routes and is not in the address.
          const address = id.replace(/\/_[^/]+/g, '')
          return /^\/design-system(_?\/|$)/.test(address)
            ? [{ file, address, guarded: answersNotFound(reader, call) }]
            : []
        }),
    )
  if (pages.length === 0) return
  const under = (page, parent) => page.address.startsWith(`${parent.address}/`)
  for (const page of pages) {
    const { file, address } = page
    if (page.guarded) continue
    // A parent's guard covers it, and a parent without one is reported itself.
    if (pages.some((parent) => under(page, parent))) continue
    tell(
      'design-system-page',
      `${file}#beforeLoad`,
      `${file}: production serves ${address}. Throw notFound() in its beforeLoad when the server's flag is not set (§10.1)`,
    )
  }
  const tested = files.some((file) => {
    if (!SUITES.test(file)) return false
    const text = readFileSync(join(app, file), 'utf8')
    const lines = file.endsWith('.feature')
      ? text.replace(/^\s*[#@].*$/gm, '')
      : text.replace(/^\s*(\/\/|\/?\*).*$|^.*\bfrom ['"].*$/gm, '')
    return /\/design-system(?![\w-]|\/\w)/.test(lines)
  })
  if (!tested)
    tell(
      'design-system-page',
      `${pages[0].file}#test`,
      `${pages[0].file}: no test asks for /design-system. Request it from a server started without the flag, and assert the 404 (§10.1)`,
    )
}

/** True when the route's own beforeLoad, or a function it calls, calls notFound(). */
function answersNotFound(reader, call) {
  return reader
    .present(reader.resolve(call.arguments[0]), 'beforeLoad')
    .some(
      ({ node }) =>
        node &&
        reader.sourceOf(node).some((text) => /\bnotFound \(/.test(text)),
    )
}

// ---- §10.2 accessibility ----

export function accessibility({ app, pkg, files, off, tell }) {
  if (off.has('accessibility-check')) return
  const text = (file) => readFileSync(join(app, file), 'utf8')
  const axe = files.some(
    (file) =>
      CODE.test(file) &&
      !file.startsWith('src/') &&
      /from\s+['"]@axe-core\/playwright['"]/.test(text(file)) &&
      /\bnew\s+AxeBuilder\b/.test(text(file)),
  )
  if (!axe || !pkg.devDependencies?.['@axe-core/playwright'])
    tell(
      'accessibility-check',
      'features#axe',
      axe
        ? 'the browser suite imports @axe-core/playwright, which devDependencies does not name. Add it (§10.2)'
        : 'the browser suite checks no page for accessibility. Add @axe-core/playwright to devDependencies, and run it after each outcome step: CODING_STANDARDS.tanstack-testing.md, section 1 (§10.2)',
    )
  const contrast = files.some((file) =>
    /contrast[^/]*\.(test|spec)\.[cm]?tsx?$/.test(file),
  )
  if (!contrast)
    tell(
      'accessibility-check',
      'src#contrast',
      'no test measures the contrast of the design tokens. Add src/styles.contrast.test.ts, which reads the stylesheet and measures each pair in each theme (§10.2)',
    )
}
