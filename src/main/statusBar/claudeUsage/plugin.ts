import { join } from 'node:path'
import { errorMessage } from '@shared/errors'
import { MAIN_ACCOUNT_ID, usageItemId, type AccountInfo, type AccountsState } from '@shared/domain/accounts'
import type { AccountId, SessionId } from '@shared/domain/ids'
import { log } from '../../log/logger'
import type { Thresholds } from '../meterParts'
import type { StatusBarPlugin, StatusBarPluginContext } from '../types'
import { accountItems, HELD_ITEM, type Shown } from './items'
import { withLimitHits, type LimitHit } from './limitHits'
import { gapOf, newAccountState, politeDelayMs, pollDelayMs, pollLimits, takeReport, type AccountState, type SettingReader } from './poll'
import { dashboard } from './present'
import { TokenAggregator, type TokenStats } from './tokens'
import type { UsageSource } from './usageCommand'
import type { UsageFeed } from './usageFeed'

/** What the usage plugin needs of `AccountService`: who to ask for, and when that changes. */
export interface UsageAccounts {
  list(): AccountsState
  launchEnv(id: AccountId): Record<string, string>
  /** Whose limit a session's transcript records a hit on. */
  accountOf(sessionId: SessionId): AccountId
  onChanged(fn: () => void): () => void
}

export interface ClaudeUsageDeps {
  /** Claude's config root (`~/.claude`, or CLAUDE_CONFIG_DIR), for the transcripts. */
  configRoot: string
  /** Where the limits come from: the installed Claude Code (`usageCommand.ts`). */
  usage: UsageSource
  /** The Claude accounts. `null` where there are none to ask (a test harness): main alone is polled. */
  accounts: UsageAccounts | null
  /** Told each account's limits as they are read, for the residents' usage pause. */
  feed?: UsageFeed
  now?: () => Date
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

const DESCRIPTION = 'Your Claude plan’s 5-hour and weekly limits in the status bar, with token and cost totals on hover and a dashboard on click. Apiary asks the Claude Code you installed (`/usage`), which uses no tokens; it never reads your sign-in.'

const USAGE_SETTINGS: StatusBarPlugin['settings'] = [
  { kind: 'number', key: 'pollIntervalMinutes', label: 'Refresh every (minutes)', default: 5, min: 1, max: 60 },
  { kind: 'number', key: 'warnThreshold', label: 'Warning colour from (%)', default: 80, min: 0, max: 100 },
  { kind: 'number', key: 'dangerThreshold', label: 'Danger colour from (%)', default: 95, min: 0, max: 100 },
  {
    kind: 'number', key: 'highUsageThreshold', label: 'Refresh faster once the 5-hour limit reaches (%)',
    default: 90, min: 0, max: 100,
  },
  {
    kind: 'number', key: 'highUsagePollIntervalSeconds', label: '…refreshing every (seconds)',
    default: 60, min: 60, max: 300,
  },
]

const IDENTITY = {
  id: 'claude-usage', provider: 'claude', name: 'Claude usage', description: DESCRIPTION, defaultEnabled: true, settings: USAGE_SETTINGS,
} satisfies Partial<StatusBarPlugin>

/** Takes each report for an account it polls into that account's state; returns the unsubscribe. */
function hearReports(feed: UsageFeed, states: Map<AccountId, AccountState>, changed: () => void): () => void {
  return feed.onReported((account, limits) => {
    const acc = states.get(account)
    if (acc !== undefined && takeReport(acc, limits)) { feed.record(account, acc.limits); changed() }
  })
}

/** The accounts of a caller that has none to offer (a test harness): main alone. */
function mainOnlyAccounts(): UsageAccounts {
  return {
    list: () => ({ accounts: [{ id: MAIN_ACCOUNT_ID, label: 'Main', email: null, isMain: true, signIn: null }], defaultId: MAIN_ACCOUNT_ID }),
    launchEnv: () => ({}),
    accountOf: () => MAIN_ACCOUNT_ID,
    onChanged: () => () => {},
  }
}

/** The residents' usage pause holds off too when Claude Code says the limit is hit. */
function feedLimitHits(feed: UsageFeed | undefined, acc: AccountState, shown: Shown): void {
  if (shown.fromTranscript) feed?.record(acc.info.id, shown.limits)
}

/** `acc`'s limits with the hits recorded in its own sessions (the transcripts are shared by every account). */
function shownLimits(acc: AccountState, hits: readonly LimitHit[], accounts: UsageAccounts, nowMs: number): Shown {
  return withLimitHits(acc.limits, hits.filter((h) => accounts.accountOf(h.sessionId) === acc.info.id), nowMs)
}

const sameSignIn = (a: AccountInfo, b: AccountInfo): boolean => a.email === b.email && a.signIn?.setAt === b.signIn?.setAt

/**
 * Claude's usage limits in the status bar — the claude-usage-stats VS Code extension, as an Apiary
 * plugin: the 5-hour and 7-day utilization with the 5-hour reset time, coloured at the warning and
 * danger levels, token and cost totals on hover, and a dashboard on click.
 *
 * One item per signed-in account (main's is `usage`, the others `usage:<id>`), each with its own
 * limits, backoff and poll timer; the renderer shows the one for the focused session's account.
 * Polls every `pollIntervalMinutes`, or every `highUsagePollIntervalSeconds` once the 5-hour window
 * is at `highUsageThreshold` or above (the moment it matters most), and never more than once a
 * minute. A failed run keeps the last answer on screen, marked stale, and backs off.
 */
export function createClaudeUsagePlugin(deps: ClaudeUsageDeps): StatusBarPlugin {
  const now = deps.now ?? (() => new Date())
  const setT = deps.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms))
  const clearT = deps.clearTimeout ?? ((h: unknown) => { clearTimeout(h as NodeJS.Timeout) })
  // The added accounts link their projects folder to main's, so one total serves them all.
  const aggregator = new TokenAggregator(join(deps.configRoot, 'projects'), now)
  const accounts = deps.accounts ?? mainOnlyAccounts()

  let ctx: StatusBarPluginContext | null = null
  /** What `start` subscribed to, undone by `stop`. */
  const offs: Array<() => void> = []
  let stats: TokenStats | undefined
  let busyCount = 0
  const states = new Map<AccountId, AccountState>()
  const setting: SettingReader = (key, fallback) => {
    const v = ctx?.settings()[key]
    return (typeof v === typeof fallback ? v : fallback) as typeof fallback
  }
  const thresholds = (): Thresholds => ({ warn: setting('warnThreshold', 80), danger: setting('dangerThreshold', 95) })
  const isCurrent = (acc: AccountState): boolean => states.get(acc.info.id) === acc

  const tell = (): void => { ctx?.changed(); deps.feed?.changed() }
  deps.feed?.explainedBy((id) => (ctx === null ? 'meter-off' : gapOf(states.get(id), deps.usage)))

  const cancel = (acc: AccountState): void => {
    if (acc.timer !== null) clearT(acc.timer)
    acc.timer = null
  }
  const scheduleNext = (acc: AccountState): void => {
    if (ctx !== null && isCurrent(acc)) schedule(acc, pollDelayMs(acc.limits, setting) + acc.backoffMs)
  }
  const schedule = (acc: AccountState, ms: number): void => {
    cancel(acc)
    acc.timer = setT(() => {
      acc.timer = null
      void refresh(acc).finally(() => { scheduleNext(acc) })
    }, politeDelayMs(acc, ms, now().getTime()))
  }

  const refreshOnce = async (acc: AccountState): Promise<void> => {
    if (!deps.usage.found() || !deps.usage.allowed()) return
    busyCount++
    tell()
    try {
      try {
        stats = await aggregator.compute()
      } catch (e) {
        // Keep the last totals; the hover says when they were computed.
        log.warn('usage', 'could not total local usage', { error: errorMessage(e) })
      }
      // Switched off while the transcripts were being totalled: nothing is started for nobody.
      if (ctx === null || !isCurrent(acc)) return
      acc.askedAtMs = now().getTime()
      await pollLimits(acc, { source: deps.usage, feed: deps.feed, setting, isCurrent: () => isCurrent(acc) })
      if (isCurrent(acc)) feedLimitHits(deps.feed, acc, shown(acc))
    } finally {
      busyCount--
      tell()
    }
  }

  /** Joins a refresh in flight rather than starting a second one beside it. */
  const refresh = (acc: AccountState): Promise<void> => {
    acc.inFlight ??= refreshOnce(acc).finally(() => { acc.inFlight = null })
    return acc.inFlight
  }

  /** Main always; an added account once it is signed in, by a login of its own or by a sign-in token. */
  const polled = (): AccountInfo[] => accounts.list().accounts.filter((a) => a.isMain || a.email !== null || a.signIn !== null)

  const syncAccounts = (): void => {
    const wanted = polled()
    for (const [id, acc] of states) {
      if (wanted.some((a) => a.id === id)) continue
      cancel(acc)
      states.delete(id)
    }
    for (const info of wanted) {
      const existing = states.get(info.id)
      if (existing !== undefined && sameSignIn(existing.info, info)) { existing.info = info; continue }
      // Another login's limits are not this one's.
      if (existing !== undefined) { cancel(existing); deps.feed?.record(info.id, undefined) }
      const acc = newAccountState(info, existing?.askedAtMs)
      states.set(info.id, acc)
      if (ctx !== null) schedule(acc, 0)
    }
    tell()
  }

  const shown = (acc: AccountState): Shown => shownLimits(acc, aggregator.limitHits(), accounts, now().getTime())

  const eachState = (fn: (acc: AccountState) => void): void => { for (const acc of states.values()) fn(acc) }
  const pollAgain = (): void => {
    tell()
    eachState((acc) => { acc.backoffMs = 0; schedule(acc, 0) })
  }

  return {
    ...IDENTITY,
    start(c) {
      ctx = c
      syncAccounts()
      eachState((acc) => { schedule(acc, 0) })
      offs.push(accounts.onChanged(syncAccounts), deps.usage.onAllowedChanged(pollAgain))
      if (deps.feed !== undefined) offs.push(hearReports(deps.feed, states, () => tell()))
    },
    stop() {
      ctx = null
      for (const off of offs.splice(0)) off()
      eachState(cancel)
      tell()
    },
    settingsChanged: pollAgain,
    refresh: async () => {
      eachState((acc) => { acc.backoffMs = 0 })
      await Promise.all([...states.values()].map(async (acc) => {
        await refresh(acc)
        scheduleNext(acc)
      }))
    },
    items() {
      const found = deps.usage.found()
      if (!deps.usage.allowed()) return found ? [HELD_ITEM] : []
      return accountItems([...states.values()], {
        found, several: accounts.list().accounts.length > 1, stats, nowMs: now().getTime(), thresholds: thresholds(), busy: busyCount > 0, shown,
      })
    },
    async panel(itemId) {
      const acc = [...states.values()].find((a) => usageItemId(a.info.id) === itemId) ?? states.get(MAIN_ACCOUNT_ID)
      return dashboard({
        limits: acc === undefined ? undefined : shown(acc).limits, stats: stats ?? (await aggregator.compute()),
        error: acc?.problem?.text, thresholds: thresholds(),
      })
    },
  }
}
