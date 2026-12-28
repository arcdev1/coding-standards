// The rules that one pattern over the code holds, and the files that each reads.
//
// Vendored from arcdev1/coding-standards. Do not edit: `standards:check` fails on a
// hand edit. index.mjs makes a rule of each entry. `selectors` takes the app's names
// from app-names.mjs. `accept` turns down a match that other code shows to be right.

import {
  accepts,
  catchesErrors,
  hasErrorHandler,
  readsNoPage,
} from './accepts.mjs'

/** A transaction: db.transaction(…) and the helper inTransaction(…). */
const TX =
  ':matches(CallExpression[callee.property.name="transaction"],CallExpression[callee.name="inTransaction"])'
const SOURCE = ['src/**/*.{ts,tsx}']
const TEST = [
  '**/*.{test,spec,test-d}.{ts,tsx}',
  '**/{__tests__,test,test-support,testsupport,devsupport}/**',
]
const APP = { files: SOURCE, ignores: TEST }
const REPO = { files: ['src/**/*-repo.ts'], ignores: TEST }
const TESTS = {
  files: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**/*.{ts,tsx}'],
}
const STEPS = { files: ['features/**/*.ts'] }
const any = (names) => `/^(${names.join('|')})$/`
/** No entry of a list: a selector that never matches keeps the rule's name known. */
const when = (names, selectors) => (names.length > 0 ? selectors : [])

/** Where the app says that its code has another name. */
const elsewhere = (setting) =>
  ` When the app has it under another name, write that name under "${setting}" of tanstack-lint in .standards.json.`

const PATTERNS = [
  {
    name: 'random-source',
    files: (s) => [s.randomModule],
    message: `Draw from the platform: \`crypto.getRandomValues\`, or \`randomBytes\` and \`randomInt\` of node:crypto (§8).${elsewhere('randomModule')}`,
    selectors: () => [
      'Program:not(:has(ImportDeclaration[source.value=/^(node:)?crypto$/])):not(:has(MemberExpression[property.name="getRandomValues"]))',
    ],
  },
  {
    name: 'global-middleware',
    files: ['src/start.ts'],
    message: (s) =>
      `Register ${s.requestMiddleware.map((name) => `\`${name}\``).join(' and ')} in \`requestMiddleware\`: it covers every request there, and nowhere else (§9).${elsewhere('requestMiddleware')}`,
    // An app that names its own middleware has to have each one there.
    acceptFor: (s) =>
      s.requestMiddleware.join() === 'requestErrorMiddleware'
        ? hasErrorHandler
        : undefined,
    selectors: (s) =>
      s.requestMiddleware.map(
        (name) =>
          `Program:not(:has(Property[key.name="requestMiddleware"] Identifier[name="${name}"]))`,
      ),
  },
  {
    name: 're-export',
    accept: accepts['re-export'],
    ...APP,
    ignores: [...TEST, 'src/**/index.{ts,tsx}'],
    message:
      'Import from the module that has it: a re-export pulls that module into every file that imports this one (§6).',
    selectors: () => [
      ':matches(ExportNamedDeclaration[source.type="Literal"],ExportAllDeclaration)[exportKind!="type"][source.value=/^([#@~]|\\.{1,2})\\//]',
    ],
  },
  {
    name: 'secret-marker',
    accept: accepts['secret-marker'],
    ...APP,
    message:
      "Make `import '@tanstack/react-start/server-only'` the first import: this module reads a secret (§6).",
    selectors: () => [
      'Program:not(:has(ImportDeclaration[source.value="@tanstack/react-start/server-only"])) MemberExpression[object.object.name="process"][object.property.name="env"][property.name=/^(?!VITE_|.*PUBLIC).*(SECRET|TOKEN|PASSWORD|_KEY)$/]',
    ],
  },
  {
    name: 'session-insert',
    files: ['{src,scripts,features,playwright,e2e}/**/*.{ts,tsx}'],
    // A test of the session table itself writes rows there.
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    message:
      'Sign in through the auth library: a session written by hand skips what the library checks and signs (§11.1).',
    selectors: () => [
      'CallExpression[callee.property.name="insert"] > .arguments:matches(Identifier[name=/^sessions?$/],MemberExpression[property.name=/^sessions?$/])',
    ],
  },
  {
    name: 'columns-false',
    ...APP,
    message:
      'Name the columns you need: with `false`, each new column of the table goes out too (Drizzle §10).',
    selectors: () => [
      'Property[key.name="columns"] > ObjectExpression > Property > Literal[value=false]',
    ],
  },
  {
    name: 'owner-in-input',
    ...APP,
    message:
      'Take the owner from `context`: a client that sends it can write to another owner (§8). The fields that name an owner here are the "ownerFields" of tanstack-lint in .standards.json.',
    selectors: (s) =>
      when(s.ownerFields, [
        `CallExpression[callee.property.name=/^(object|strictObject|looseObject|extend|safeExtend)$/] > ObjectExpression > Property[key.name=${any(s.ownerFields)}]`,
      ]),
  },
  {
    name: 'role-literal',
    ...APP,
    ignores: [...TEST, 'src/authorization/**'],
    message:
      'Ask the permission matrix, not the role: `permits(role, { … })` (§8.1).',
    selectors: (s) =>
      when(s.roles, [
        `BinaryExpression[operator=/^[!=]==?$/]:matches([left.name=/role$/i],[left.property.name=/role$/i],[left.expression.property.name=/role$/i]) > Literal.right[value=${any(s.roles)}]`,
        `CallExpression[callee.property.name="includes"][callee.object.type="ArrayExpression"]:has(Literal[value=${any(s.roles)}])`,
      ]),
  },
  {
    name: 'access-control-home',
    ...APP,
    ignores: [...TEST, 'src/authorization/permissions.ts'],
    message:
      'Define the matrix in `src/authorization/permissions.ts` and nowhere else (§8.1).',
    selectors: () => ['ImportSpecifier[imported.name="createAccessControl"]'],
  },
  {
    name: 'transaction-result',
    accept: accepts['transaction-result'],
    ...APP,
    message:
      'Throw to abort: a returned failure commits what the transaction already wrote (§5.2).',
    selectors: () => [
      `${TX} ReturnStatement > ObjectExpression > Property[key.name="ok"][value.value=false]`,
      `${TX} ReturnStatement > CallExpression[callee.name=/^(err|fail)$/]`,
    ],
  },
  {
    name: 'version-in-where',
    ...APP,
    message:
      'Compare the `version` that the caller read in the WHERE, so the second of two writers gets CONFLICT (§7.3).',
    selectors: () => [
      'CallExpression[callee.property.name="where"]:has(CallExpression[callee.property.name="set"] Property[key.name="version"]) > .arguments:not(:has(Identifier[name=/version/i]))',
    ],
  },
  {
    name: 'version-from-code',
    accept: accepts['version-from-code'],
    ...APP,
    message:
      'Increment `version` in SQL, as `sql`${order.version} + 1``: with a number that the program read, two writers overwrite each other (§7.3).',
    selectors: () => [
      'CallExpression[callee.property.name="set"][callee.object.callee.property.name="update"] > ObjectExpression > Property[key.name="version"]',
    ],
  },
  {
    name: 'call-in-transaction',
    ...APP,
    message:
      'Call it after the commit: here it holds a connection and row locks, and a rollback cannot take it back (§7.5). What sends something here goes under "transports" of tanstack-lint in .standards.json.',
    selectors: (s) => [
      `${TX} CallExpression[callee.name="fetch"]`,
      ...when(s.transports.context, [
        `${TX} MemberExpression[object.name="context"][property.name=${any(s.transports.context)}]`,
        `${TX} MemberExpression[object.property.name="context"][property.name=${any(s.transports.context)}]`,
      ]),
      ...when(s.transports.functions, [
        `${TX} CallExpression:matches([callee.name=${any(s.transports.functions)}],[callee.property.name=${any(s.transports.functions)}])`,
      ]),
    ],
  },
  {
    name: 'state-in-update',
    ...APP,
    message:
      'Leave the state out: a form that saves the record would set any state it was sent. Give each move a call of its own (§8.2). The columns that hold a state here are the "stateColumns" of tanstack-lint in .standards.json.',
    selectors: (s) =>
      when(s.stateColumns, [
        `VariableDeclarator[id.name=/update/i] CallExpression[callee.property.name=/^(object|strictObject|extend|safeExtend)$/] > ObjectExpression > Property[key.name=${any(s.stateColumns)}]`,
      ]),
  },
  {
    name: 'repo-connection',
    ...REPO,
    message:
      'Use `conn(context)` or `inTransaction(context, work)`: `db` leaves the caller’s transaction (§7.2).',
    selectors: () => [
      'ImportDeclaration[importKind!="type"][source.value=/^([#@~]|\\.\\.?(\\/\\.\\.)*)\\/db(\\/index(\\.ts)?)?$/] > ImportSpecifier[imported.name="db"][importKind!="type"]',
    ],
  },
  {
    name: 'duplicate-code',
    ...APP,
    accept: accepts['duplicate-code'],
    ignores: (s) => [...TEST, s.duplicateModule],
    message: (s) =>
      `Use the one helper that recognizes a duplicate by 23505 and the constraint, from the error’s \`cause\` (§7.2). It is looked for in ${s.duplicateModule}. When the app has it in another file, write that file under "duplicateModule" of tanstack-lint in .standards.json.`,
    selectors: () => ['Literal[value="23505"]'],
  },
  {
    name: 'cursor-precision',
    ...APP,
    message:
      'Carry the timestamp as text from SQL: a Date holds milliseconds and PostgreSQL microseconds, so rows are skipped (Drizzle §5).',
    selectors: () => [
      ':matches(Property[key.name=/cursor/i],VariableDeclarator[id.name=/cursor/i]) CallExpression[callee.property.name="toISOString"]',
    ],
  },
  {
    name: 'pool-limits',
    ...APP,
    message:
      'Keep an idle connection 5 to 10 minutes, and wait at most 10 seconds for one (PostgreSQL §5).',
    selectors: () => [
      'NewExpression[callee.name="Pool"] Property[key.name="idleTimeoutMillis"]:matches([value.value<300000],[value.value>600000])',
      'NewExpression[callee.name="Pool"] Property[key.name="connectionTimeoutMillis"][value.value>10000]',
    ],
  },
  {
    name: 'pool-options-off',
    ...APP,
    message:
      'Leave this option off the app’s pool: `allowExitOnIdle` is for scripts and tests, and a pooler refuses the server settings (Drizzle §1).',
    selectors: (s) => [
      `NewExpression[callee.name="Pool"] Property[key.name=${any([
        'maxLifetimeSeconds',
        'allowExitOnIdle',
        ...(s.pooler
          ? [
              'statement_timeout',
              'idle_in_transaction_session_timeout',
              'lock_timeout',
            ]
          : []),
      ])}]`,
    ],
  },
  {
    name: 'pool-keepalive',
    ...APP,
    message:
      'Set `keepAlive: true` and `min` on the pool: a load balancer drops a quiet connection after 4 minutes (PostgreSQL §5).',
    selectors: () => [
      'NewExpression[callee.name="Pool"] > ObjectExpression:not(:has(> SpreadElement)):not(:has(Property[key.name="keepAlive"][value.value!=false]))',
      'NewExpression[callee.name="Pool"] > ObjectExpression:not(:has(> SpreadElement)):not(:has(Property[key.name="min"]))',
    ],
  },
  {
    name: 'catch-all-result',
    accept: accepts['catch-all-result'],
    ...APP,
    message:
      'Catch the one error you expect and let the rest go up: this turns a bug into an ordinary failure (§5.2).',
    selectors: () => [
      'CatchClause[param=null] ReturnStatement > ObjectExpression > Property[key.name="ok"][value.value=false]',
    ],
  },
  {
    name: 'repo-argument-names',
    ...REPO,
    message: 'Take `{ context, query }` and nothing beside them (§7.2).',
    selectors: () => [
      ':matches(ExportNamedDeclaration > FunctionDeclaration,ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression) > ObjectPattern.params > Property:not([key.name=/^(context|query)$/])',
      // opts: { context?: …; query: … }
      'ExportNamedDeclaration > FunctionDeclaration > Identifier.params > TSTypeAnnotation > TSTypeLiteral > TSPropertySignature:not([key.name=/^(context|query)$/])',
    ],
  },
  {
    name: 'transport-import',
    ...APP,
    files: ['src/**/*.ts'],
    ignores: (s) => [
      ...TEST,
      'src/routes/**',
      'src/{start,server}.ts',
      'src/**/*-{fns,middleware,cli}.ts',
      ...s.transportModules,
    ],
    message:
      'Take the transport from `context`, so a test can catch what it sends (§8). The module that makes the transport goes under "transportModules" of tanstack-lint in .standards.json.',
    selectors: (s) =>
      when(s.transports.modules, [
        `ImportDeclaration[importKind!="type"][source.value=${any(s.transports.modules.map((m) => m.replaceAll('/', '\\/')))}]`,
      ]),
  },
  {
    name: 'status-in-domain',
    ...APP,
    files: ['src/**/*.ts'],
    ignores: [
      ...TEST,
      'src/{error,routes}/**',
      'src/{start,server}.ts',
      'src/**/*-{middleware,route,fns}.ts',
    ],
    message:
      'Throw an AppError with a code: the error middleware turns it into the status (§9).',
    // A module that builds a Response is an edge, whatever its name.
    selectors: () => [
      ':not(NewExpression[callee.name="Response"],CallExpression[callee.object.name="Response"]) > ObjectExpression > Property[key.name=/^status(Code)?$/] > Literal[value>=400]',
    ],
  },
  {
    name: 'app-error-class',
    ...APP,
    message: 'AppError extends Error, so it has a stack and a cause (§9).',
    selectors: () => [
      'ClassDeclaration[id.name="AppError"]:not([superClass.name="Error"])',
    ],
  },
  {
    name: 'error-middleware-first',
    files: ['src/start.ts'],
    message: (s) =>
      `Put \`${s.errorMiddleware}\` first: it catches only what runs after it (§9).${elsewhere('errorMiddleware')}`,
    acceptFor: (s) =>
      s.errorMiddleware === 'errorMiddleware' ? catchesErrors : undefined,
    selectors: (s) => [
      `Property[key.name="functionMiddleware"] > ArrayExpression > .elements:first-child:not([name="${s.errorMiddleware}"])`,
    ],
  },
  {
    name: 'position-in-form',
    ...APP,
    message:
      'Leave the position out of form state: the order of the array is the order (§10).',
    selectors: () => [
      'Property[key.name="defaultValues"] Property[key.name=/^(position|sortOrder|sortIndex)$/]',
    ],
  },
  {
    name: 'limit-on-join',
    accept: accepts['limit-on-join'],
    ...APP,
    message:
      'Limit the parents first: on a join, `limit` counts joined rows and cuts the last parent’s children (Drizzle §2).',
    selectors: () => [
      'CallExpression[callee.property.name="limit"][arguments.0.value!=1]:has(CallExpression[callee.property.name=/^(left|right|inner|full)Join$/])',
    ],
  },
  {
    name: 'field-in-state',
    files: ['src/**/*.tsx'],
    ignores: TEST,
    message: 'Keep the value in the form: `form.Field` holds it (§2).',
    selectors: () => {
      const inForm = 'JSXElement[openingElement.name.name="form"] '
      return [
        `${inForm}JSXOpeningElement[name.name=/^(input|textarea|select|Input|Textarea|Select)$/]:has(JSXAttribute[name.name=/^on(Value|Checked)?Change$/] CallExpression[callee.name=/^set[A-Z]/])`,
        `${inForm}JSXAttribute[name.name=/^on(Value|Checked)?Change$/] > JSXExpressionContainer > Identifier[name=/^set[A-Z]/]`,
      ]
    },
  },
  {
    name: 'hand-made-drag',
    ...APP,
    message:
      'Use @dnd-kit: a drag made by hand does not work from the keyboard (§10).',
    selectors: () => [
      'JSXOpeningElement[name.name=/^[a-z]/]:has(> JSXAttribute[name.name=/^(onDragStart|draggable)$/][value.expression.value!=false][value.value!="false"])',
    ],
  },
  {
    name: 'design-system-parts',
    files: [
      'src/routes/**/design-system*.tsx',
      'src/routes/**/design-system*/**/*.tsx',
    ],
    message:
      'Show the real components of `src/components/`, not copies of them (§10.1).',
    selectors: () => [
      'Program:not(:has(ImportDeclaration[source.value=/^[#@~]\\/(components|.*design-system)(\\/|$)/]))',
    ],
  },
  {
    name: 'hand-made-context',
    ...TESTS,
    ignores: ['src/routes/**'],
    message:
      'Build it with `testContext({ … })`, and name only what this test varies (§11).',
    selectors: () => [
      'CallExpression > ObjectExpression.arguments:has(> Property[key.name=/^(query|input)$/]) > Property[key.name="context"] > ObjectExpression.value[properties.length>0]:not(:has(> SpreadElement)):not(:has(> Property[key.name="tx"]))',
    ],
  },
  {
    name: 'write-in-before-all',
    ...TESTS,
    message:
      'Write rows in `beforeEach` or in the test: another test can change what `beforeAll` made (§11).',
    selectors: () => [
      'CallExpression[callee.name="beforeAll"] CallExpression[callee.property.name=/^(insert|update|delete)$/]:matches([callee.object.name=/^(db|tx|trx)$/],[callee.object.callee.name="conn"])',
    ],
  },
  {
    name: 'scenario-in-gherkin',
    files: ['{features,src}/**/*.{spec,test,steps}.ts'],
    message:
      'Write a scenario in a feature file, and its steps with playwright-bdd (§11.1).',
    selectors: () => [
      'ImportDeclaration[source.value="@playwright/test"] > ImportSpecifier[imported.name="test"]',
    ],
  },
  {
    name: 'absence-only',
    ...STEPS,
    message:
      'First assert that the right page is on screen: an empty page also lacks this (§11.1).',
    accept: accepts['absence-only'],
    messageFor: (node, context) =>
      readsNoPage(node, context)
        ? 'First assert what the answer has to hold: an empty answer also lacks this (§11.1).'
        : undefined,
    selectors: () => {
      const negated =
        'CallExpression:matches([callee.object.property.name="not"],[callee.property.name="toBeHidden"],[callee.property.name="toHaveCount"][arguments.0.value=0])'
      const positive =
        'CallExpression[callee.object.type="CallExpression"][callee.property.name!="toBeHidden"]:not([callee.property.name="toHaveCount"][arguments.0.value=0]):matches([callee.object.callee.name="expect"],[callee.object.callee.object.name="expect"])'
      return [
        `CallExpression[callee.name="Then"]:has(${negated}):not(:has(${positive})):not(:has(CallExpression[callee.name=/^(expect|assert|verify)[A-Z]/]))`,
      ]
    },
  },
  {
    name: 'late-wait',
    ...STEPS,
    message:
      'Start waiting before the action: a fast answer is gone by the time this line runs (§11.1).',
    selectors: () => [
      'ExpressionStatement > AwaitExpression > CallExpression[callee.property.name=/^waitFor(Response|Request|Event)$/]',
      'VariableDeclarator > AwaitExpression > CallExpression[callee.property.name=/^waitFor(Response|Request|Event)$/]',
    ],
  },
  {
    name: 'given-by-click',
    ...STEPS,
    message:
      'Put the state in place through the app’s services, with a helper or a test endpoint (§11.1).',
    selectors: () => [
      'CallExpression[callee.name="Given"] CallExpression[callee.property.name=/^(click|fill|press|check|selectOption|type)$/]',
    ],
  },
  {
    name: 'scenario-retries',
    files: ['playwright.config.ts'],
    message: 'Retry once in CI and never on a developer’s machine (§12.1).',
    selectors: () => [
      'Property[key.name="retries"]:not([value.value=0]):not([value.type="ConditionalExpression"][value.consequent.value=1][value.alternate.value=0])',
    ],
  },
  {
    name: 'feature-home',
    files: ['playwright.config.ts'],
    message:
      'Keep the scenarios in `features/` and the steps in `features/steps/` (§11.1).',
    selectors: () => [
      'CallExpression[callee.name="defineBddConfig"] Property[key.name="features"] Literal[value!=/^(\\.\\/)?features\\//]',
      'CallExpression[callee.name="defineBddConfig"] Property[key.name="steps"] Literal[value!=/^(\\.\\/)?features\\/steps\\//]',
    ],
  },
  {
    name: 'test-pool',
    files: ['src/test/**/*.ts'],
    message:
      'Give a test’s pool `max` of 5 or less: each worker has one of its own (Drizzle §1).',
    selectors: () => [
      'NewExpression[callee.name="Pool"] > ObjectExpression:not(:has(> SpreadElement)):not(:has(Property[key.name="max"]))',
      'NewExpression[callee.name="Pool"] > ObjectExpression:has(Property[key.name="max"][value.value>5])',
    ],
  },
  {
    name: 'stylesheet-rerun',
    accept: accepts['stylesheet-rerun'],
    files: ['vitest.config.ts'],
    message:
      'Name `**/src/styles.css` in `forceRerunTriggers`: a changed color then runs the contrast test (tanstack-testing §1).',
    selectors: () => [
      'Program:not(:has(Property[key.name="forceRerunTriggers"] Literal[value=/styles\\.css$/]))',
    ],
  },
  {
    name: 'query-per-item',
    accept: accepts['query-per-item'],
    ...APP,
    files: ['src/**/*.ts'],
    message:
      'Load them in one query, `inArray(id, ids)`, and write them in one statement: this sends one for each item (§7.5).',
    selectors: () => {
      const query =
        ':matches(CallExpression[callee.property.name=/^(select|selectDistinct|insert|update|delete|execute)$/]:matches([callee.object.name=/^(db|tx|trx)$/],[callee.object.callee.name="conn"]),CallExpression[callee.property.name=/^(findMany|findFirst)$/],CallExpression[callee.name=/^(find|list|insert|update|delete)[A-Z]/])'
      const each =
        'CallExpression[callee.property.name=/^(map|flatMap)$/] > :matches(ArrowFunctionExpression,FunctionExpression)'
      return [
        `CallExpression[callee.object.name="Promise"] ${each}:has(${query})`,
      ]
    },
  },
  {
    name: 'one-statement-transaction',
    accept: accepts['one-statement-transaction'],
    ...APP,
    message: 'A single statement needs no transaction (Drizzle §7).',
    // `tx.transaction(…)` is a savepoint, which one statement can need.
    selectors: () => {
      const outer = `${TX}:not([callee.object.name=/^(tx|trx|sp)$/]) > ArrowFunctionExpression`
      const statement =
        ':has(CallExpression[callee.property.name=/^(insert|update|delete|select|execute)$/])'
      return [
        `${outer}[body.type!="BlockStatement"]${statement}`,
        `${outer} > BlockStatement[body.length=1]${statement}:not(:has(:matches(ForOfStatement,ForStatement,IfStatement,TryStatement)))`,
      ]
    },
  },
  {
    name: 'guard-calls',
    files: ['src/routes/**/*.tsx'],
    message:
      'Make one server call in `beforeLoad`, and move the rest to the loader: guards run one after the other, on every navigation (§7.5).',
    selectors: () => [
      'Property[key.name="beforeLoad"] BlockStatement > :has(AwaitExpression) ~ :has(AwaitExpression)',
      'Property[key.name="beforeLoad"] CallExpression[callee.object.name="Promise"]',
    ],
  },
  {
    name: 'count-in-sql',
    ...APP,
    message:
      'Count with `db.$count(table, filter)`, or select one row to see if any exists: this reads every row (Drizzle §4).',
    selectors: () => [
      'MemberExpression[property.name="length"] > AwaitExpression.object:has(CallExpression[callee.property.name=/^(select|findMany)$/])',
    ],
  },
  {
    name: 'limit-without-order',
    ...APP,
    message:
      'Order by a unique key too: without an order, each page can show other rows (Drizzle §5).',
    accept: accepts['limit-without-order'],
    selectors: () => [
      'CallExpression[callee.property.name="limit"][arguments.0.value!=1]:has(CallExpression[callee.property.name="from"]):not(:has(CallExpression[callee.property.name="orderBy"]))',
    ],
  },
  {
    name: 'migrate-once',
    files: ['src/test/**/*setup*.ts'],
    ignores: ['src/test/**/global-*.ts'],
    message:
      'Migrate in `globalSetup`: this file runs again for every test file (tanstack-testing §2).',
    selectors: () => [
      'ImportDeclaration[source.value=/^(drizzle-orm\\/.*migrator|drizzle-kit)(\\/|$)/]',
      'CallExpression[callee.name="migrate"]',
      'CallExpression[callee.name=/^(exec|execSync|execFileSync|spawnSync)$/]:has(:matches(Literal[value=/migrat|drizzle/],TemplateElement[value.raw=/migrat|drizzle/]))',
    ],
  },
  {
    name: 'second-result',
    ...APP,
    ignores: [...TEST, 'src/lib/result.ts'],
    message: 'Use `Result` of `src/lib/result.ts` (§5.2).',
    selectors: () => [
      'TSTypeAliasDeclaration[id.name="Result"]',
      'TSUnionType > TSTypeLiteral > TSPropertySignature[key.name="ok"][typeAnnotation.typeAnnotation.literal.value=false]',
    ],
  },
  {
    name: 'positional-parameters-inside',
    accept: accepts['positional-parameters-inside'],
    ...APP,
    message:
      'Take one object with named fields: at most two parameters are positional (§5.1). `positional-parameters` holds this for exported functions.',
    selectors: () => [
      ':matches(Program,BlockStatement) > FunctionDeclaration[params.length>2][id.name=/^(?!use[A-Z])[a-z]/]',
      ':matches(Program,BlockStatement) > VariableDeclaration > VariableDeclarator[id.name=/^(?!use[A-Z])[a-z]/]:not([id.typeAnnotation]) > ArrowFunctionExpression[params.length>2]',
    ],
  },
  {
    name: 'schema-suffix',
    ...APP,
    message:
      'Only a type has the suffix: name the schema for what it holds, such as `orderCreateSchema` (§8).',
    selectors: () => [
      'VariableDeclarator[id.name=/^[a-z].*(Payload|Draft|Insert|Write|Aggregate)$/][init.type="CallExpression"]:has(Identifier[name="z"])',
    ],
  },
  {
    name: 'cn-package',
    ...APP,
    message:
      "Write `export { cn } from 'cn'`: `pnpm dlx shadcn@latest migrate cn` does it once (§0).",
    selectors: () => [
      ':matches(FunctionDeclaration[id.name="cn"],VariableDeclarator[id.name="cn"])',
    ],
  },
  {
    name: 'schema-home',
    files: ['drizzle.config.ts'],
    message: 'Keep the schema in `src/db/` (§7.4).',
    selectors: () => [
      'Property[key.name="schema"] Literal[value!=/^(\\.\\/)?src\\/db\\//]',
    ],
  },
]

const given = (value, names) =>
  typeof value === 'function' ? value(names) : value

/** The patterns with the app's names filled in: [{ name, files, ignores, message, selector }]. */
export const patternsFor = (names) =>
  PATTERNS.map(({ files, ignores, selectors, acceptFor, ...pattern }) => ({
    ...pattern,
    accept: acceptFor ? acceptFor(names) : pattern.accept,
    message: given(pattern.message, names),
    files: given(files, names),
    ignores: given(ignores, names),
    // Empty when the app has none of the names: the rule is there and finds nothing.
    selector: selectors(names).join(', '),
  }))
