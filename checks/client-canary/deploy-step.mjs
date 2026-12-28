// The deploy step in the app's own words (§6). The check knows the commands of the common
// hosts. When it knows none in CI, only the app can say what deploys, so it is asked.

/** The "deploy" setting as a list of commands, or null when the app does not say. */
export function namedDeploys(settings) {
  const { deploy } = settings ?? {}
  if (deploy === undefined) return null
  const named = Array.isArray(deploy) ? deploy : [deploy]
  if (named.some((text) => typeof text !== 'string' || text.trim() === ''))
    throw new Error(
      '"deploy" in .standards.json, under client-canary, is not a list of commands, such as ["pnpm ship"], or [] when no CI step deploys',
    )
  return named.map((text) => text.trim())
}

/** Whether a CI step runs `command`: in a line of its own or of a script, or as its action. */
export function runsCommand({ step: { uses, lines }, command }) {
  // `pnpm ship` is not in `pnpm ship:dry`.
  const text = command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const whole = new RegExp(`(?<![\\w:./-])${text}(?![\\w:./-])`)
  return (
    uses === command ||
    uses.split('@')[0] === command ||
    lines.some(({ line }) => whole.test(line) && !/--dry-?run\b/i.test(line))
  )
}

/** What the app still has to say about its deploy, as findings. */
export function deployStep({ jobs, marked, named }) {
  const rule = 'client-canary-deploy-step'
  if (named)
    return named
      .filter(
        (command) =>
          !jobs.some(({ steps }) =>
            steps.some((step) => runsCommand({ step, command })),
          ),
      )
      .map((command) => ({
        rule,
        at: command,
        message: `"deploy" names \`${command}\`, and no CI step runs it, so a deploy of the build with markers would go unseen. Write the command as the step or the script has it, or [] when no CI step deploys (§6)`,
      }))
  if (!marked || jobs.some(({ deploys }) => deploys)) return []
  return [
    {
      rule,
      at: 'ci',
      message:
        'CI makes a build with markers, and this check knows no step that deploys, so it cannot tell whether that build is deployed. Name the command in .standards.json, under client-canary, as "deploy": ["pnpm ship"]. Write "deploy": [] when no CI step deploys (§6)',
    },
  ]
}
