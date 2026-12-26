import type { AccountInfo } from '@shared/domain/accounts'
import type { UsageGap } from '@shared/domain/provider'
import { errorMessage } from '@shared/errors'
import { log } from '../../log/logger'
import type { Limits } from './limits'
import type { UsageFeed } from './usageFeed'
import { isTooOld, type UsageAnswer, type UsageSource } from './usageCommand'

/** Why there is no fresh answer, and what it means for the item. */
export interface UsageProblem {
  kind: 'signed-out' | 'too-old' | 'not-reported' | 'failed'
  text: string
}

/** What is known about one account's usage. Limits, problems, backoff and the poll timer are each its own. */
export interface AccountState {
  info: AccountInfo
  timer: unknown
  limits: Limits | undefined
  problem: UsageProblem | undefined
  /** The last run found no Claude Code on this machine. */
  missing: boolean
  backoffMs: number
  /** When the last run was asked for; a scheduled one keeps its distance from it. */
  askedAtMs: number | undefined
  inFlight: Promise<void> | null
}

export function newAccountState(info: AccountInfo, askedAtMs?: number): AccountState {
  return { info, timer: null, limits: undefined, problem: undefined, missing: false, backoffMs: 0, askedAtMs, inFlight: null }
}

export type SettingReader = <T extends string | number | boolean>(key: string, fallback: T) => T

const MAX_BACKOFF_MS = 15 * 60 * 1000
/** Each poll starts a program, so no setting makes it more frequent than this. */
const MIN_POLL_MS = 60_000

/** Faster once the 5-hour window is at the high-usage threshold, the moment it matters most. */
export function pollDelayMs(limits: Limits | undefined, setting: SettingReader): number {
  const five = limits?.fiveHour !== undefined ? Math.round(limits.fiveHour.utilization) : undefined
  const wanted = five !== undefined && five >= setting('highUsageThreshold', 90)
    ? setting('highUsagePollIntervalSeconds', 60) * 1000
    : setting('pollIntervalMinutes', 5) * 60_000
  return Math.max(MIN_POLL_MS, wanted)
}

/** `ms`, or longer while the account was asked less than a minute ago. */
export function politeDelayMs(acc: AccountState, ms: number, nowMs: number): number {
  if (acc.askedAtMs === undefined) return ms
  return Math.max(ms, Math.min(MIN_POLL_MS, acc.askedAtMs + MIN_POLL_MS - nowMs))
}

function noReport(info: AccountInfo, version: string | null): UsageProblem {
  if (isTooOld(version)) {
    return { kind: 'too-old', text: `Claude Code ${version ?? ''} is too old to report usage. Update Claude Code to see your limits.` }
  }
  if (info.email === null && info.signIn === null) {
    return { kind: 'signed-out', text: 'Claude Code reports no usage. Sign in with `claude /login` first.' }
  }
  return { kind: 'not-reported', text: 'Usage is not available for this account.' }
}

function takeAnswer(acc: AccountState, answer: UsageAnswer, feed: UsageFeed | undefined, setting: SettingReader): void {
  acc.missing = answer.kind === 'missing'
  if (answer.kind === 'held' || answer.kind === 'missing') return
  if (answer.kind === 'none') {
    acc.problem = noReport(acc.info, answer.version)
    lengthenBackoff(acc, setting)
    return
  }
  acc.limits = answer.limits
  acc.problem = undefined
  acc.backoffMs = 0
  feed?.record(acc.info.id, acc.limits)
}

function lengthenBackoff(acc: AccountState, setting: SettingReader): void {
  acc.backoffMs = Math.min(Math.max(acc.backoffMs * 2, pollDelayMs(acc.limits, setting)), MAX_BACKOFF_MS)
}

/** One run for one account, recorded on `acc` unless the account signed in as someone else meanwhile. */
export async function pollLimits(
  acc: AccountState,
  o: { source: UsageSource; feed: UsageFeed | undefined; setting: SettingReader; isCurrent: () => boolean },
): Promise<void> {
  try {
    const answer = await o.source.read(acc.info)
    if (o.isCurrent()) takeAnswer(acc, answer, o.feed, o.setting)
  } catch (e) {
    acc.problem = { kind: 'failed', text: errorMessage(e) }
    lengthenBackoff(acc, o.setting)
    log.warn('usage', 'could not read the limits', { detail: acc.problem.text })
  }
}

/** A claude's own report replaces an older answer and clears a failed run's problem, being newer; false when it is older. */
export function takeReport(acc: AccountState, limits: Limits): boolean {
  if (acc.limits !== undefined && acc.limits.fetchedAt > limits.fetchedAt) return false
  acc.limits = { ...limits, ...(acc.limits?.scoped !== undefined ? { scoped: acc.limits.scoped } : {}) }
  acc.problem = undefined
  return true
}

/** Why an account has no 5-hour reading; null while that is not known yet. */
export function gapOf(acc: AccountState | undefined, source: UsageSource): UsageGap | null {
  if (!source.looked()) return null
  if (!source.found()) return 'not-found'
  if (!source.allowed()) return 'held'
  if (isTooOld(source.version())) return 'too-old'
  // An added account is asked only once somebody has signed in to it.
  if (acc === undefined) return 'signed-out'
  if (acc.missing) return 'not-found'
  if (acc.problem !== undefined) return acc.problem.kind === 'failed' ? 'not-reported' : acc.problem.kind
  return acc.limits === undefined ? null : 'not-reported'
}
