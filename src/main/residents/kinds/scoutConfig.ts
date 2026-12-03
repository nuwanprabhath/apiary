import { isRecord } from '@shared/guards'
import type { ResidentPending } from '@shared/domain/residents'
import { parseGitlabProject } from '@shared/mentions/gitlabProject'
import type { BlockedCommand } from './cliTools'
import { optionOf } from './mrDeskConfig'

/** The subagents tka's cycle hands batches to, copied from `<tka>/agents/` into `<space>/.claude/agents/`. */
export const TKA_AGENTS = ['tka-judge', 'tka-check', 'tka-updates'] as const

/**
 * What Scout's claude may never run, and what it uses instead: it only reads and recommends, so
 * GitLab writes and anything that starts work in the user's clone are blocked.
 */
export const SCOUT_BLOCKED: readonly BlockedCommand[] = [
  { tool: 'Bash(glab issue:*)', command: 'glab issue', instead: '`tka show <n>` or `tka highlights` (you never write to a ticket)' },
  { tool: 'Bash(glab mr:*)', command: 'glab mr', instead: 'nothing: merge requests are the MR desk\'s' },
  { tool: 'Bash(glab api:*)', command: 'glab api', instead: 'the `tka` commands, which read GitLab for you' },
  { tool: 'Bash(git push:*)', command: 'git push', instead: 'nothing: never push' },
  { tool: 'Bash(git commit:*)', command: 'git commit', instead: 'nothing: never start work' },
  { tool: 'Bash(git checkout:*)', command: 'git checkout', instead: 'nothing: never start work' },
  { tool: 'Bash(git switch:*)', command: 'git switch', instead: 'nothing: never start work' },
  { tool: 'Bash(git worktree:*)', command: 'git worktree', instead: 'nothing: never start work' },
]

const usernamesIn = (text: string): string[] => text.split(/[\s,]+/).map((n) => n.replace(/^@/, '')).filter((n) => n !== '')

/**
 * The `config.json` tka reads, from the resident's options. `active_hours` is null because Apiary's
 * schedule decides when a cycle runs, and `assigned_check_hours` is 1 so each hourly cycle looks for
 * new comments; everything else is tka's own default. A project given as a URL becomes its path
 * plus `gitlab_host`.
 */
export function tkaConfigFor(options: Readonly<Record<string, string>>): Record<string, unknown> {
  const username = optionOf(options, 'username')
  const parsed = parseGitlabProject(optionOf(options, 'project'))
  return {
    project: parsed?.project ?? optionOf(options, 'project'),
    ...(parsed === null || parsed.host === null ? {} : { gitlab_host: parsed.host }),
    repo_paths: [optionOf(options, 'repoPath')],
    ...(username === '' ? {} : { username }),
    lead_usernames: usernamesIn(optionOf(options, 'leads')),
    active_hours: null,
    assigned_check_hours: 1,
  }
}

/**
 * The comments waiting for the user, from `tka highlights --pending` (`{ count, summary, items }`):
 * they stay on the badge until the user replies on the ticket or says they saw it. Null for none,
 * and for output it cannot read.
 */
export function highlightsPending(stdout: string): ResidentPending | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.count !== 'number' || parsed.count <= 0 || typeof parsed.summary !== 'string') return null
  const items = Array.isArray(parsed.items) ? parsed.items.filter((i): i is string => typeof i === 'string') : []
  return { count: parsed.count, summary: parsed.summary, items }
}
