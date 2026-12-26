import type { AccountId } from '@shared/domain/ids'
import type { UsageGap } from '@shared/domain/provider'
import type { Limits } from './limits'

/** A window used this far is the one holding the account back. */
const LIMIT_REACHED_PERCENT = 98

/**
 * The limits the Claude usage plugin last fetched, by account, for code that must not fetch them
 * itself (the residents' digest pause). Only what the plugin already has, so it stays empty while
 * privacy mode holds the meter.
 */
export class UsageFeed {
  /** Invalidated by the plugin's next poll of that account, which records over it. */
  private readonly latest = new Map<AccountId, Limits | undefined>()

  private readonly listeners = new Set<(account: AccountId, limits: Limits) => void>()

  private readonly watchers = new Set<() => void>()
  private explain: (account: AccountId) => UsageGap | null = () => null

  /** The meter says why it has no reading of an account. */
  explainedBy(explain: (account: AccountId) => UsageGap | null): void { this.explain = explain }

  /** Why the 5-hour window has no reading; null when it has one, or while that is not known yet. */
  gapOf(account: AccountId): UsageGap | null {
    return this.fiveHourPercent(account) !== null ? null : this.explain(account)
  }

  /** The meter's state changed: a reading, or why there is none, may be another. */
  changed(): void { for (const fn of this.watchers) fn() }

  onChanged(fn: () => void): () => void {
    this.watchers.add(fn)
    return () => { this.watchers.delete(fn) }
  }

  record(account: AccountId, limits: Limits | undefined): void { this.latest.set(account, limits) }

  /**
   * A running claude reported the account's limits (Apiary's chats and residents, on every turn).
   * The plugin hears it and shows it while it is the newest answer, so a `/usage` run that fails
   * does not leave the item empty.
   */
  reported(account: AccountId, limits: Pick<Limits, 'fiveHour' | 'sevenDay'>, at: number = Date.now()): void {
    const full: Limits = { ...limits, fetchedAt: at }
    for (const fn of this.listeners) fn(account, full)
  }

  /** Hears every `reported`; returns the unsubscribe. */
  onReported(fn: (account: AccountId, limits: Limits) => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  /** The 5-hour window's use in percent, or null when the plugin has not fetched it. */
  fiveHourPercent(account: AccountId): number | null {
    return this.latest.get(account)?.fiveHour?.utilization ?? null
  }

  /** The 7-day window's use in percent, or null when the plugin has not fetched it. */
  sevenDayPercent(account: AccountId): number | null {
    return this.latest.get(account)?.sevenDay?.utilization ?? null
  }

  /**
   * When the account can send again: the reset of the window that is used up (at or near 100%), the
   * later one when both are; null when neither is, or the plugin has not fetched. One model's own limit
   * does not count: the account can still send with another.
   */
  limitResetsAt(account: AccountId): number | null {
    const limits = this.latest.get(account)
    if (limits === undefined) return null
    const resets = [limits.fiveHour, limits.sevenDay]
      .filter((w) => w !== undefined && w.utilization >= LIMIT_REACHED_PERCENT && w.resetsAt !== undefined)
      .map((w) => Date.parse(w?.resetsAt ?? ''))
      .filter((t) => Number.isFinite(t))
    return resets.length === 0 ? null : Math.max(...resets)
  }
}
