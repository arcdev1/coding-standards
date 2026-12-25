// What each rule of checks/tanstack-lint must accept and refuse: rule → examples,
// each [file, code]. A refused example reports the rule exactly once.
const form = (attributes) => `export const F = () => <form ${attributes} />\n`

export const examples = {
  'form-submit': {
    pass: [
      [
        'src/order/order-form.tsx',
        form(
          'onSubmit={(e) => { e.preventDefault(); void form.handleSubmit() }}',
        ),
      ],
      [
        'src/order/helper-form.tsx',
        form('onSubmit={(e) => submitForm(e, form)}'),
      ],
      ['src/components/ui/field.tsx', form('')],
      // A shared wrapper submits with what its caller hands it (2257etc).
      [
        'src/page/form-card.tsx',
        'export const F = ({ form }) => <form onSubmit={form.onSubmit} />\n',
      ],
      [
        'src/page/plain-card.tsx',
        'export function F({ onSubmit }) {\n  return <form onSubmit={onSubmit} />\n}\n',
      ],
    ],
    fail: [
      ['src/order/bare-form.tsx', form('')],
      ['src/order/save-form.tsx', form('onSubmit={() => save(values)}')],
      [
        'src/order/local-form.tsx',
        'const onSubmit = () => save()\nexport const F = () => <form onSubmit={onSubmit} />\n',
      ],
    ],
  },
  'date-import': {
    pass: [
      ['src/lib/datetime.ts', "import { format } from 'date-fns'\nformat(1)\n"],
      ['src/order/a.ts', "import { formatDate } from '#/lib/datetime'\n"],
    ],
    fail: [
      ['src/order/b.ts', "import { format } from 'date-fns'\n"],
      ['src/order/c.ts', "import { tz } from '@date-fns/tz'\n"],
      [
        'src/order/d.ts',
        "export const load = () => import('date-fns/locale')\n",
      ],
    ],
  },
  'display-format': {
    pass: [
      [
        'src/lib/numbers.ts',
        'export const count = (n) => n.toLocaleString()\n',
      ],
      ['src/order/e.ts', 'export const s = (n) => n.toString()\n'],
      ['src/order/e.test.ts', 'export const s = (n) => n.toFixed(2)\n'],
    ],
    fail: [
      ['src/order/f.ts', 'export const s = (n) => n.toFixed(2)\n'],
      ['src/order/g.ts', "export const s = new Intl.NumberFormat('en')\n"],
      ['src/order/h.tsx', 'export const s = (d) => d?.toLocaleDateString()\n'],
    ],
  },
  'fixed-wait': {
    pass: [
      [
        'features/steps/a.ts',
        "export const s = (p) => p.waitForResponse('/x')\n",
      ],
    ],
    fail: [
      [
        'features/steps/b.ts',
        'export const s = (p) => p.waitForTimeout(500)\n',
      ],
      [
        'playwright/c.ts',
        "export const s = (p) => p.waitForLoadState('networkidle')\n",
      ],
    ],
  },
  'suppression-reason': {
    pass: [
      [
        'src/order/i.ts',
        '// eslint-disable-next-line no-console -- the CLI entry prints its result\nconsole.log(1)\n',
      ],
      [
        'src/order/j.ts',
        '// @ts-expect-error the library types this as string\nexport const x: number = lib()\n',
      ],
      ['src/order/k.ts', '/* eslint-enable */\nexport const x = 1\n'],
      [
        'src/order/l.ts',
        '// We never use eslint-disable here\nexport const x = 1\n',
      ],
    ],
    fail: [
      [
        'src/order/m.ts',
        '// eslint-disable-next-line no-console\nconsole.log(1)\n',
      ],
      // A blanket disable must not hide the report about itself.
      ['src/order/n.ts', '/* eslint-disable */\nexport const x = 1\n'],
      [
        'src/order/o.ts',
        '// @ts-expect-error\nexport const x: number = lib()\n',
      ],
      [
        'src/order/p.ts',
        '// @ts-ignore the library types this as string\nexport const x: number = lib()\n',
      ],
      [
        'src/order/q.tsx',
        'export const X = () => (\n  <p>\n    {/* eslint-disable-next-line no-undef */}\n    {y}\n  </p>\n)\n',
      ],
      ['scripts/r.mjs', 'export const x = 1 // eslint-disable-line no-undef\n'],
    ],
  },
  'no-todo': {
    pass: [
      ['src/todo/a.ts', '// The todo list is paged.\nexport const todo = 1\n'],
      ['src/todo/b.ts', "export const label = 'TODO: write'\n"],
    ],
    fail: [
      ['src/order/s.ts', '// TODO: retry\nexport const x = 1\n'],
      [
        'src/order/t.ts',
        '/**\n * Loads.\n * FIXME slow\n */\nexport const x = 1\n',
      ],
      ['src/order/u.ts', '// todo(bill): retry\nexport const x = 1\n'],
    ],
  },
  'named-export': {
    pass: [
      ['src/order/v.ts', 'export const x = 1\n'],
      ['src/routes/page.tsx', 'export default function Page() {}\n'],
      ['src/test/global-setup.ts', 'export default function setup() {}\n'],
      ['vite.config.ts', 'export default {}\n'],
    ],
    fail: [
      ['src/order/w.ts', 'export default function order() {}\n'],
      ['src/order/x.ts', 'const a = 1\nexport { a as default }\n'],
    ],
  },
  'parent-chain': {
    pass: [
      ['src/order/lines/a.ts', "import { a } from '../order'\n"],
      // Outside src/, where #/ does not reach.
      ['src/order/y.test.ts', "import { a } from '../../scripts/a'\n"],
    ],
    fail: [
      ['src/order/lines/b.ts', "import { a } from '../../lib/a'\n"],
      ['src/a/b/c/d.ts', "export { a } from '../../../lib/a'\n"],
    ],
  },
  'edge-repo-import': {
    pass: [
      ['src/order/order.ts', "import { find } from './order-repo'\n"],
      ['src/order/a-fns.ts', "import type { Row } from './order-repo'\n"],
      ['src/order/b-fns.ts', "import { type Row } from './order-repo'\n"],
      ['src/order/b-fns.test.ts', "import { find } from './order-repo'\n"],
    ],
    fail: [
      ['src/order/c-fns.ts', "import { find } from './order-repo'\n"],
      ['src/routes/api/x.ts', "import { find } from '#/order/order-repo.ts'\n"],
      ['src/order/list.tsx', "import { find, type Row } from './order-repo'\n"],
    ],
  },
  'repo-find-first': {
    pass: [
      [
        'src/order/a-repo.ts',
        'export const f = (o) => db.query.x.findMany(o)\n',
      ],
    ],
    fail: [
      [
        'src/order/b-repo.ts',
        'export const f = (o) => db.query.x.findFirst(o)\n',
      ],
    ],
  },
  'repo-one-argument': {
    pass: [
      [
        'src/order/c-repo.ts',
        'export function f({ query }) { return query }\n',
      ],
      [
        'src/order/d-repo.ts',
        'function g(a, b) { return a + b }\nexport const f = (o) => g(o, 1)\n',
      ],
      ['src/order/ee.ts', 'export const add = (a, b) => a + b\n'],
    ],
    fail: [
      [
        'src/order/e-repo.ts',
        'export function f(context, query) { return query }\n',
      ],
      ['src/order/f-repo.ts', 'export const f = async (id, tx) => id\n'],
    ],
  },
  'repo-result': {
    pass: [['src/order/z.ts', "import type { Result } from '#/lib/result'\n"]],
    fail: [
      ['src/order/g-repo.ts', "import type { Result } from '#/lib/result'\n"],
    ],
  },
  'version-increment': {
    pass: [
      [
        'src/order/h-repo.ts',
        'export const f = (t) => ({ version: sql`${t.version} + 1` })\n',
      ],
    ],
    fail: [
      [
        'src/order/i-repo.ts',
        'export const f = (row) => ({ version: row.version + 1 })\n',
      ],
    ],
  },
  'timestamp-lock': {
    pass: [
      [
        'src/order/j-repo.ts',
        'export const f = (t, q) => eq(t.version, q.version)\n',
      ],
    ],
    fail: [
      [
        'src/order/k-repo.ts',
        'export const f = (t, q) => eq(t.updatedAt, q.at)\n',
      ],
    ],
  },
  'validator-transform': {
    pass: [
      [
        'src/order/a-validators.ts',
        'export const s = z.string().refine((v) => v.trim())\n',
      ],
    ],
    fail: [
      [
        'src/order/b-validators.ts',
        'export const s = z.string().transform((v) => v.trim())\n',
      ],
    ],
  },
  'pool-config': {
    pass: [
      ['src/db/a.ts', 'export const db = drizzle({ client: pool, schema })\n'],
      ['src/db/b.ts', 'export const db = drizzle(pool, { schema })\n'],
      ['src/db/c.ts', 'export const db = drizzle(counted(pool))\n'],
    ],
    fail: [
      [
        'src/db/d.ts',
        'export const db = drizzle(process.env.DATABASE_URL!, { schema })\n',
      ],
      [
        'src/db/e.ts',
        "export const db = drizzle(process.env.DATABASE_URL ?? '')\n",
      ],
      ['src/db/f.ts', 'export const db = drizzle(source.url, { schema })\n'],
      [
        'src/db/g.ts',
        'export const db = drizzle({ connection: databaseUrl })\n',
      ],
      ['src/db/h.ts', "export const db = drizzle('postgres://x')\n"],
    ],
  },
  'status-setter': {
    pass: [
      [
        'src/error/error-middleware.ts',
        "import { setResponseStatus } from '@tanstack/react-start/server'\n",
      ],
      [
        'src/order/aa.ts',
        "import { getRequest } from '@tanstack/react-start/server'\n",
      ],
    ],
    fail: [
      [
        'src/order/bb.ts',
        "import { setResponseStatus } from '@tanstack/react-start/server'\n",
      ],
    ],
  },
}
