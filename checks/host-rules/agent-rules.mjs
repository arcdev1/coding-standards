// The commands that Claude Code refuses in this repository (§12, §0): the deny rules in
// .claude/settings.json hold in every permission mode. They stop the usual spelling of a
// command, for Claude Code alone. The rules of the branch on the host stop the rest.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SETTINGS = '.claude/settings.json'

/** `stops` are commands that the settings must refuse, and `add` the rules that do. */
const GUARDS = [
  {
    thing: 'approve',
    why: 'an agent can approve a loosened guard with the owner’s account',
    stops: [
      'gh pr review 1 --approve',
      'gh api -X POST repos/o/r/pulls/1/reviews -f event=APPROVE',
    ],
    add: ['Bash(gh pr review *)', 'Bash(gh api *APPROVE*)'],
  },
  {
    thing: 'force-push',
    why: 'an agent can rewrite history that others build on',
    stops: [
      'git push --force origin main',
      'git push origin main --force',
      'git push -f origin main',
      'git push origin main -f',
    ],
    add: [
      'Bash(git push *--force*)',
      'Bash(git push -f *)',
      'Bash(git push * -f)',
      'Bash(git push * -f *)',
    ],
  },
  {
    thing: 'no-verify',
    why: 'an agent can commit or push past the hooks',
    stops: [
      'git commit -m x --no-verify',
      'git commit -n -m x',
      'git push --no-verify',
    ],
    add: [
      'Bash(git commit *--no-verify*)',
      'Bash(git commit -n *)',
      'Bash(git push *--no-verify*)',
    ],
  },
  {
    thing: 'shadcn init',
    rule: 'standards/agent-deny-shadcn',
    applies: (app) => existsSync(join(app, 'components.json')),
    why: 'an agent can run shadcn init, which overwrites the primitives and the theme of the app',
    stops: ['pnpm dlx shadcn@latest init'],
    add: ['Bash(*shadcn* init*)'],
  },
]

/** Whether Claude Code's rule covers the command: `*` is any text, and ` *` at the end also none. */
export function covers(rule, command) {
  if (rule === 'Bash') return true
  const [, spec] = rule.match(/^Bash\((.*)\)$/s) ?? []
  if (spec === undefined) return false
  const glob = spec.replace(/:\*$/, ' *')
  const [body, end] = glob.endsWith(' *')
    ? [glob.slice(0, -2), '( .*)?']
    : [glob, '']
  const pattern = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${pattern}${end}$`, 's').test(command)
}

function denied(folders) {
  return folders.flatMap((folder) => {
    const file = join(folder, SETTINGS)
    if (!existsSync(file)) return []
    let settings
    try {
      settings = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new Error(`${SETTINGS} is not valid JSON`)
    }
    const deny = settings?.permissions?.deny
    return Array.isArray(deny) ? deny.filter((r) => typeof r === 'string') : []
  })
}

export function agentRules({ app, root }) {
  const rules = denied([...new Set([root, app])])
  return GUARDS.filter(({ applies }) => !applies || applies(app))
    .filter(({ stops }) =>
      stops.some((command) => !rules.some((rule) => covers(rule, command))),
    )
    .map(({ thing, rule = 'standards/agent-deny', why, add }) => ({
      rule,
      at: `${SETTINGS}#${thing}`,
      message: `${why}. Add to permissions.deny: ${add
        .filter((entry) => !rules.includes(entry))
        .map((entry) => JSON.stringify(entry))
        .join(', ')}.`,
    }))
}
