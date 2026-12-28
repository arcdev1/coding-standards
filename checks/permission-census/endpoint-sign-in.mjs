// A test endpoint that signs a person in still checks their credentials (§11.1). One that
// opens a session for any account it is told lets every caller in as anyone, on the day
// that its guard fails.
//
// These are the ways in which Better Auth opens a session without a password. Only files
// that nothing but the test endpoints imports are read, because the app's own sign-in may
// open a session by hand after a check of its own.
const RULE = 'standards/test-endpoint-sign-in'

/** Whether a call is one that opens a session for an account it is told. */
function opensSession({ ts, node }) {
  if (!ts.isCallExpression(node)) return false
  const { expression: called } = node
  if (ts.isIdentifier(called)) return called.text === 'setSessionCookie'
  if (!ts.isPropertyAccessExpression(called)) return false
  const holder = ts.isPropertyAccessExpression(called.expression)
    ? called.expression.name.text
    : ts.isIdentifier(called.expression)
      ? called.expression.text
      : ''
  return (
    (holder === 'internalAdapter' && called.name.text === 'createSession') ||
    // The helpers of Better Auth's testUtils plugin.
    (holder === 'test' &&
      ['login', 'getAuthHeaders', 'getCookies'].includes(called.name.text))
  )
}

const CHECKS_CREDENTIALS =
  /\b(signIn(Email|Username|PhoneNumber)|verifyPassword|checkPassword|password\s*\.\s*verify)\s*\(/

/** The paths that only the test endpoints lead to, the endpoints included. */
function onlyForTests({ ts, files, fileOf, endpoints }) {
  const importers = new Map()
  for (const { path, text } of files) {
    if (/(^|\/)routeTree\.gen\.[jt]s$/.test(path)) continue
    for (const { fileName } of ts.preProcessFile(text, true, true)
      .importedFiles) {
      const target = fileOf(fileName, path)
      if (target)
        importers.set(target, [...(importers.get(target) ?? []), path])
    }
  }
  const own = new Set(endpoints)
  for (let before = -1; before !== own.size;) {
    before = own.size
    for (const [path, from] of importers)
      if (from.every((one) => own.has(one))) own.add(path)
  }
  return own
}

/** The calls in test endpoints that sign a person in without a check of credentials. */
export function uncheckedSignIns({ ts, edges, files, parse, fileOf }) {
  const endpoints = edges
    .filter(({ forTests }) => forTests)
    .map(({ path }) => path)
  if (endpoints.length === 0) return []
  const own = onlyForTests({ ts, files, fileOf, endpoints })
  return files
    .filter(({ path, text }) => own.has(path) && !CHECKS_CREDENTIALS.test(text))
    .flatMap(({ path }) => {
      const { node: file } = parse(path)
      const find = (node) =>
        opensSession({ ts, node }) ? node : ts.forEachChild(node, find)
      const call = find(file)
      if (!call) return []
      const { line } = file.getLineAndCharacterOfPosition(call.getStart(file))
      return [
        {
          rule: RULE,
          at: `${path}#sign-in`,
          path,
          line: line + 1,
          say: `this opens a session for a test endpoint and checks no credentials, so whoever reaches it is anyone they name (${RULE}, §11.1). Take the email and password from the request and call the auth library's own sign-in, such as auth.api.signInEmail`,
        },
      ]
    })
}
