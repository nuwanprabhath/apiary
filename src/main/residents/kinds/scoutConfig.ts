import { isRecord } from '@shared/guards'
import type { ResidentPending, ResidentProgress } from '@shared/domain/residents'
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
  { tool: 'Bash(tka erase:*)', command: 'tka erase', instead: 'nothing: only the user erases, with "Erase stored data" on your card in Settings → Residents' },
]

/** tka's own default for `max_judgments_per_cycle`; the sweep's is four times it. */
export const TKA_JUDGE_BUDGET = 16
const JUDGE_BUDGET_MAX = 200

/** The "Tickets judged per cycle" option as a whole number from 1 to 200, or tka's default. */
function judgeBudget(text: string): number {
  const n = /^\d+$/.test(text) ? Number(text) : Number.NaN
  return n >= 1 && n <= JUDGE_BUDGET_MAX ? n : TKA_JUDGE_BUDGET
}

/** The weekly usage, in percent, at which judging pauses unless the user sets another (0 never). */
export const TKA_WEEKLY_PAUSE = 80

/** The "Pause judging at weekly usage" option as 0 to 100, or the default. */
function weeklyPause(text: string): number {
  const n = /^\d+$/.test(text) ? Number(text) : Number.NaN
  return n >= 0 && n <= 100 ? n : TKA_WEEKLY_PAUSE
}

/**
 * `<space>/tka/usage.json`, written before each cycle: the Claude weekly usage main last knew
 * (null when the usage item has not fetched it) and when, in epoch seconds. tka pauses judging when
 * it is at or above `pause_judging_at_weekly_percent`, and ignores a stale file.
 */
export function tkaUsageFile(weeklyPercent: number | null, nowMs: number): { weekly_percent: number | null; written_at: number } {
  return { weekly_percent: weeklyPercent, written_at: Math.round(nowMs / 1000) }
}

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
    max_judgments_per_cycle: judgeBudget(optionOf(options, 'judgeBudget')),
    max_judgments_per_sweep: judgeBudget(optionOf(options, 'judgeBudget')) * 4,
    pause_judging_at_weekly_percent: weeklyPause(optionOf(options, 'pauseJudgingAtWeekly')),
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

/** No estimate before this many items or this long: the first few are the slowest (a cold glab). */
const ETA_MIN_DONE = 3
const ETA_MIN_ELAPSED_MS = 5000

/**
 * tka's `<state>/progress.json` (`tka/progress.py`: `{ label, done, total, started_at, updated_at,
 * stale_after_s }`, times in epoch seconds) as the badge shows it, with a time left from the pace so
 * far. Null for no file, one it cannot read, a finished count, or one left behind by a step that
 * died (not touched for `stale_after_s`).
 */
export function tkaProgress(text: string, now: number): ResidentProgress | null {
  let p: unknown
  try {
    p = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(p)) return null
  const { label, done, total } = p
  const started = Number(p.started_at) * 1000
  const updated = Number(p.updated_at) * 1000
  const staleMs = Number(p.stale_after_s) * 1000
  if (typeof label !== 'string' || typeof done !== 'number' || typeof total !== 'number' || total <= 0 || done >= total) return null
  if (!Number.isFinite(updated) || !Number.isFinite(staleMs) || now - updated > staleMs) return null
  const elapsed = updated - started
  const etaMs = done >= ETA_MIN_DONE && elapsed >= ETA_MIN_ELAPSED_MS ? Math.round(((total - done) * elapsed) / done) : null
  return { label, done, total, etaMs }
}
