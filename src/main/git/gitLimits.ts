export interface GitLimits {
  /** For reads, several of them polled: a hung one must not pile up. */
  readMs: number
  /** For what a person starts: hooks, big checkouts and slow links take minutes. */
  actionMs: number
}

export const GIT_LIMITS: GitLimits = { readMs: 15_000, actionMs: 10 * 60_000 }

const ACTIONS = new Set(['checkout', 'fetch', 'merge', 'pull', 'push'])
/** git's own options whose value is the next argument, so it is not taken for the subcommand. */
const TAKES_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix'])

function isAction(args: readonly string[]): boolean {
  let at = 0
  while (args[at]?.startsWith('-')) at += TAKES_VALUE.has(args[at] ?? '') ? 2 : 1
  const command = args[at] ?? ''
  return ACTIONS.has(command) || (command === 'worktree' && args[at + 1] === 'add')
}

export function gitTimeoutMs(args: readonly string[], limits: GitLimits = GIT_LIMITS): number {
  return isAction(args) ? limits.actionMs : limits.readMs
}
