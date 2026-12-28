// Runs one rule of checks/tanstack-lint on a piece of a data-access module, with types.
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { ESLint } from 'eslint10'
import { parser } from 'typescript-eslint'

import { ROOT, tempDir, write } from './support.mjs'

const TABLES = `
import { sql, eq, and, lt } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { date, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
export { sql, eq, and, lt }
export const db = drizzle('')
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export const conn = (context?: { tx?: Tx }) => context?.tx ?? db
export const inTransaction = <T>(context: { tx?: Tx } | undefined, work: (tx: Tx) => Promise<T>) =>
  context?.tx ? work(context.tx) : db.transaction(work)
export const order = pgTable('order', {
  id: integer('id').primaryKey(),
  title: text('title').notNull(),
  version: integer('version').default(0).notNull(),
  day: date('day').notNull(),
  touched: timestamp('touched').notNull(),
})
export const line = pgTable('line', { id: integer('id').primaryKey(), orderId: integer('order_id') })
`
const IMPORTS =
  "import { and, conn, db, eq, inTransaction, line, lt, order, sql, type Tx } from './tables'\n"

/**
 * `count(code)`: how often `find` reports on the code of a data-access module. With
 * `files`, the code is a service that brings its own imports.
 */
export function linter(find) {
  const app = tempDir('data-rule')
  mkdirSync(join(app, 'node_modules'))
  symlinkSync(
    join(ROOT, 'node_modules/drizzle-orm'),
    join(app, 'node_modules/drizzle-orm'),
  )
  write(app, {
    'package.json': { name: 'app', type: 'module' },
    'tsconfig.json': {
      compilerOptions: {
        strict: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        target: 'es2022',
        skipLibCheck: true,
      },
      include: ['src'],
    },
    'src/tables.ts': TABLES,
  })
  const rule = {
    create: (context) =>
      find({
        context,
        report: (node) => context.report({ node, message: 'found' }),
      }),
  }
  const eslint = new ESLint({
    cwd: app,
    overrideConfigFile: true,
    overrideConfig: {
      files: ['**/*.ts'],
      languageOptions: {
        parser,
        parserOptions: { projectService: true, tsconfigRootDir: app },
      },
      plugins: { data: { rules: { rule } } },
      rules: { 'data/rule': 'error' },
    },
  })
  let made = 0
  return async (code, files = {}) => {
    const isService = Object.keys(files).length > 0
    const file = `src/a${++made}${isService ? '' : '-repo'}.ts`
    write(app, { ...files, [file]: (isService ? '' : IMPORTS) + code })
    const [{ messages }] = await eslint.lintFiles([file])
    const other = messages.find((m) => m.message !== 'found')
    if (other) throw new Error(other.message)
    return messages.length
  }
}
