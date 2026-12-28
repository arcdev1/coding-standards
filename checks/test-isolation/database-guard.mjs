// §11: the tests run on a database of their own, and stop before a query to another.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'

import { nodesIn, valueOf } from './source-files.mjs'
import { isolationCalls } from './vitest-setup.mjs'

export const RULE = 'standards/test-database-guard'

// What opens a connection to a database with a name in its URL.
const DRIVER =
  /^(pg|postgres|mysql2|@neondatabase\/serverless|@vercel\/postgres|drizzle-orm\/(node-postgres|postgres-js|mysql2|neon-[\w-]+))(\/|$)/

/**
 * A guard of the app's own: a throw about the database, behind a question about the test
 * family. A question whether TEST_DATABASE_URL is set is none.
 */
const hasOwnGuard = ({ reader, path }) =>
  reader
    .closure(path)
    .some(
      (file) =>
        /test/i.test(reader.text(file)) &&
        nodesIn(
          reader.open(file),
          (node) =>
            ts.isIfStatement(node) &&
            nodesIn(
              node.expression,
              (one) =>
                ts.isCallExpression(one) ||
                ts.isStringLiteralLike(one) ||
                ts.isRegularExpressionLiteral(one),
            ).some((one) =>
              /test/i.test(one.getText().replace('.test(', '(')),
            ) &&
            nodesIn(node.thenStatement, ts.isThrowStatement).some((one) =>
              /database/i.test(one.getText()),
            ),
        ).length > 0,
    )

const isGuarded = ({ reader, path }) =>
  hasOwnGuard({ reader, path }) ||
  isolationCalls({ reader, path }).some(
    (options) =>
      options &&
      ts.isObjectLiteralExpression(options) &&
      valueOf(options, 'databaseUrl') &&
      valueOf(options, 'family'),
  )

export function databaseGuard({ app, reader, suites }) {
  const { dependencies = {} } = JSON.parse(
    readFileSync(join(app, 'package.json'), 'utf8'),
  )
  if (!Object.keys(dependencies).some((name) => DRIVER.test(name))) return []
  const opensDatabase = (path) =>
    reader
      .closure(path)
      .some((file) =>
        reader.importsOf(file).some(({ from }) => DRIVER.test(from)),
      )
  return suites.flatMap(({ at, file, line, setups, globalSetups }) => {
    const finding = (thing, message) => ({
      rule: RULE,
      at: `${at}${thing}`,
      file,
      line,
      message: `${message} isolateTestRun({ databaseUrl, family }) from standards/test-isolation/setup.mjs, so nothing stops a run on the development database (§11)`,
    })
    return [
      ...(setups.some((path) => isGuarded({ reader, path }))
        ? []
        : [finding('', 'no file in "setupFiles" calls')]),
      // It runs in another process, before the setup files.
      ...globalSetups
        .filter((path) => opensDatabase(path) && !isGuarded({ reader, path }))
        .map((path) =>
          finding(`:${path}`, `${path} opens a database and does not call`),
        ),
    ]
  })
}
