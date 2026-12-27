import { must } from './support/must'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { costForTokens } from '../../src/main/statusBar/claudeUsage/pricing'
import { TokenAggregator } from '../../src/main/statusBar/claudeUsage/tokens'
import { statusText, statusTone, fmtTokens, fmtUsd, detailSections, dashboard } from '../../src/main/statusBar/claudeUsage/present'
import { relativeTime } from '../../src/main/statusBar/meterParts'
import { createClaudeUsagePlugin } from '../../src/main/statusBar/claudeUsage/plugin'
import { UsageFeed } from '../../src/main/statusBar/claudeUsage/usageFeed'
import type { UsageAnswer } from '../../src/main/statusBar/claudeUsage/usageCommand'
import { MAIN_ACCOUNT_ID, type AccountInfo } from '@shared/domain/accounts'
import { fakeUsageSource, limitsAnswer } from './support/usageReport'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'apiary-usage-'))
  dirs.push(d)
  return d
}

describe('the status text', () => {
  it('reads like the VS Code extension: 5h with its reset time, then 7d', () => {
    const text = statusText({ fiveHour: { utilization: 10.4, resetsAt: '2026-10-01T04:50:00Z' }, sevenDay: { utilization: 2 }, fetchedAt: 0 })
    expect(text).toMatch(/^5h 10% \(\d{1,2}:\d{2} [ap]m\) · 7d 2%$/)
  })

  it('turns warning, then danger, at the configured levels — on whichever window is worse', () => {
    const t = { warn: 80, danger: 95 }
    expect(statusTone({ fiveHour: { utilization: 10 }, sevenDay: { utilization: 79 }, fetchedAt: 0 }, t)).toBe('normal')
    expect(statusTone({ fiveHour: { utilization: 10 }, sevenDay: { utilization: 80 }, fetchedAt: 0 }, t)).toBe('warning')
    expect(statusTone({ fiveHour: { utilization: 96 }, fetchedAt: 0 }, t)).toBe('danger')
  })

  it('formats tokens and dollars compactly', () => {
    expect([fmtTokens(999), fmtTokens(1500), fmtTokens(2_500_000), fmtTokens(3e9)]).toEqual(['999', '1.5k', '2.5M', '3.00B'])
    expect([fmtUsd(0.1234), fmtUsd(12.345), fmtUsd(123.4)]).toEqual(['$0.123', '$12.35', '$123'])
    expect(relativeTime(0, 90 * 60_000)).toBe('2 hours ago')
  })
})

describe('pricing', () => {
  it('prices cache reads at 0.1× and writes at 1.25× input, and knows a dated model id', () => {
    const t = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheCreate: 1_000_000 }
    expect(costForTokens('claude-haiku-4-5-20251001', t)).toBeCloseTo(1 + 5 + 0.1 + 1.25)
    expect(costForTokens('some-future-model', t)).toBeUndefined()
  })
})

/** A transcript line carrying usage, as Claude Code writes them. */
function usageLine(o: { id: string; req?: string; ts: string; model?: string; input?: number; output?: number }): string {
  return JSON.stringify({
    timestamp: o.ts, requestId: o.req ?? 'r',
    message: { id: o.id, model: o.model ?? 'claude-haiku-4-5', usage: { input_tokens: o.input ?? 100, output_tokens: o.output ?? 10 } },
  })
}

describe('token aggregation over the transcripts', () => {
  it('counts each message once even when a resumed session copied it, by day and by model', async () => {
    const root = tmp()
    const projects = join(root, 'projects')
    mkdirSync(join(projects, '-a'), { recursive: true })
    mkdirSync(join(projects, '-b'), { recursive: true })
    const today = '2026-10-01T10:00:00'
    writeFileSync(join(projects, '-a', 's1.jsonl'), [
      usageLine({ id: 'm1', ts: new Date(today).toISOString() }),
      '{"type":"user","message":{"content":"hi"}}',
      usageLine({ id: 'm2', ts: new Date('2026-09-29T10:00:00').toISOString(), input: 1000 }),
    ].join('\n'))
    // A resume copies m1 into its own file: counted once.
    writeFileSync(join(projects, '-b', 's2.jsonl'), usageLine({ id: 'm1', ts: new Date(today).toISOString() }))

    const stats = await new TokenAggregator(projects, () => new Date('2026-10-01T12:00:00')).compute()
    expect(stats.days).toHaveLength(7)
    expect(must(stats.days[6]).input).toBe(100)
    expect(must(stats.days[4]).input).toBe(1000)
    expect(stats.totals.input).toBe(1100)
    expect(must(stats.byModel['claude-haiku-4-5']).requests).toBe(2)
    expect(stats.hasUnpricedModel).toBe(false)

    const hover = detailSections({ limits: undefined, stats, stale: false, error: undefined, now: stats.computedAt })
    expect(hover.find((s) => s.kind === 'table')).toBeDefined()
    const panel = dashboard({ limits: undefined, stats, error: undefined, thresholds: { warn: 80, danger: 95 } })
    expect(panel.sections.map((s) => s.kind)).toEqual(expect.arrayContaining(['stacked-bars', 'table', 'line']))
  })
})

describe('the Claude usage plugin', () => {
  interface Timer { fn: () => void; ms: number }
  const SIGNED_IN: AccountInfo = { id: MAIN_ACCOUNT_ID, label: 'Main', email: 'me@example.test', isMain: true, signIn: null }
  function harness(answer: () => UsageAnswer, opts: { feed?: UsageFeed; account?: AccountInfo } = {}) {
    const timers: Timer[] = []
    let changes = 0
    let clock = 1_000_000
    const usage = fakeUsageSource(answer)
    const plugin = createClaudeUsagePlugin({
      configRoot: tmp(), usage: usage.source, now: () => new Date(clock),
      accounts: {
        list: () => ({ accounts: [opts.account ?? SIGNED_IN], defaultId: MAIN_ACCOUNT_ID }),
        launchEnv: () => ({}), accountOf: () => MAIN_ACCOUNT_ID, onChanged: () => () => {},
      },
      ...(opts.feed !== undefined ? { feed: opts.feed } : {}),
      setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
      clearTimeout: (h) => { const i = timers.indexOf(h as Timer); if (i >= 0) timers.splice(i, 1) },
    })
    const settings: Record<string, number> = {}
    plugin.start({ settings: () => settings, changed: () => { changes++ } })
    return { plugin, timers, settings, usage, changes: () => changes, later: (ms: number) => { clock += ms } }
  }
  const fails = (): never => { throw new Error('Claude Code could not report usage (exit 1).') }

  it('shows the limits, keeps them marked stale when a later run fails, and backs off', async () => {
    let fail = false
    const h = harness(() => (fail ? fails() : limitsAnswer({ fiveHour: { utilization: 42 }, sevenDay: { utilization: 3 } })))
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 42% · 7d 3%', tone: 'normal', stale: false, action: { kind: 'panel' } })
    expect(h.timers.at(-1)?.ms).toBe(5 * 60_000)

    fail = true
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 42% · 7d 3%', stale: true })
    expect(h.timers.at(-1)?.ms).toBe(10 * 60_000)
    expect(h.changes()).toBeGreaterThan(0)
    h.plugin.stop()
    expect(h.timers).toHaveLength(0)
  })

  it('asks nothing and shows nothing, not even that privacy mode holds it, until Claude is found', async () => {
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 42 } }))
    h.usage.find(false)
    await h.plugin.refresh()
    expect(h.usage.asked).toEqual([])
    expect(h.plugin.items()).toEqual([])
    h.usage.allow(false)
    expect(h.plugin.items()).toEqual([])
    h.usage.find(true)
    expect(h.plugin.items()).toHaveLength(1)
    expect(h.plugin.items()[0]?.text).toContain('allow in Settings')
    h.usage.allow(true)
    await h.plugin.refresh()
    expect(h.usage.asked).toEqual(['main'])
    expect(h.plugin.items()[0]?.text).toContain('42%')
    h.plugin.stop()
  })

  it('says whose meter it is and gives the highest limit as its short text, its text as it was', async () => {
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 42 }, sevenDay: { utilization: 63.4 } }))
    expect(h.plugin.provider).toBe('claude')
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 42% · 7d 63%', short: '63%', title: 'Claude usage' })
    expect(h.plugin.items()[0]?.meters).toEqual([{ label: '5h', percent: 42, tone: 'normal' }, { label: '7d', percent: 63, tone: 'normal' }])
    h.plugin.stop()
  })

  it('a model\'s own week is on hover and in the dashboard, and does not hold the account back', async () => {
    const feed = new UsageFeed()
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 1 }, scoped: [{ label: '7-day Opus', utilization: 100, resetsAt: '2026-10-01T04:50:00Z' }] }), { feed })
    await h.plugin.refresh()
    expect(JSON.stringify(must(h.plugin.items()[0]).detail)).toContain('7-day Opus')
    expect(JSON.stringify(await h.plugin.panel?.('usage'))).toContain('7-day Opus')
    expect(feed.limitResetsAt(MAIN_ACCOUNT_ID)).toBeNull()
    h.plugin.stop()
  })

  it('a failed run shows the limits a running claude reported, and a later failure keeps them, stale', async () => {
    const feed = new UsageFeed()
    const h = harness(fails, { feed })
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: 'Claude: unavailable', title: 'Claude Code could not report usage (exit 1).' })
    feed.reported(MAIN_ACCOUNT_ID, { fiveHour: { utilization: 14 }, sevenDay: { utilization: 5 } })
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 14% · 7d 5%', stale: false })
    expect(feed.fiveHourPercent(MAIN_ACCOUNT_ID)).toBe(14)
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 14% · 7d 5%', stale: true })
    h.plugin.stop()
  })

  it('a report without limits means signed out, too old, or not available for the account', async () => {
    const first = async (version: string | null, account?: AccountInfo) => {
      const h = harness(() => ({ kind: 'none', version }), account === undefined ? {} : { account })
      await h.plugin.refresh()
      h.plugin.stop()
      return h.plugin.items()[0]
    }
    expect(await first('2.1.358', { ...SIGNED_IN, email: null })).toMatchObject({ text: 'Claude: sign in', icon: 'alert' })
    const old = { text: 'Claude: too old, update', title: 'Claude Code 2.1.99 is too old to report usage. Update Claude Code to see your limits.' }
    expect(await first('2.1.99')).toMatchObject(old)
    expect(await first('2.1.99', { ...SIGNED_IN, email: null })).toMatchObject(old)
    expect(await first('2.1.400')).toMatchObject({ text: 'Claude: no limits', icon: 'gauge', title: 'Usage is not available for this account.' })
  })

  it('says why there is no 5-hour reading, for what waits on one, and that it changed', async () => {
    const feed = new UsageFeed()
    const gap = () => feed.gapOf(MAIN_ACCOUNT_ID)
    const heard = vi.fn()
    feed.onChanged(heard)
    expect(gap()).toBeNull()
    let answer: () => UsageAnswer = () => ({ kind: 'none', version: '2.1.400' })
    const h = harness(() => answer(), { feed })
    expect([gap(), heard.mock.calls.length > 0]).toEqual([null, true])
    h.usage.look(null)
    expect(gap()).toBeNull()
    h.usage.find(false)
    h.usage.look({ version: '2.1.358' })
    await h.plugin.refresh()
    expect(gap()).toBe('not-reported')
    h.usage.look({ version: '2.1.99' })
    expect(gap()).toBe('too-old')
    h.usage.look({ version: '2.1.358' })
    h.usage.allow(false)
    expect(gap()).toBe('held')
    h.usage.find(false)
    expect(gap()).toBe('not-found')
    h.usage.find(true)
    h.usage.allow(true)
    answer = fails
    await h.plugin.refresh()
    expect(gap()).toBe('not-reported')
    answer = () => limitsAnswer({ sevenDay: { utilization: 3 } })
    await h.plugin.refresh()
    expect(gap()).toBe('not-reported')
    answer = () => limitsAnswer({ fiveHour: { utilization: 3 } })
    await h.plugin.refresh()
    expect(gap()).toBeNull()
    // The last reading still counts.
    h.usage.allow(false)
    expect(gap()).toBeNull()
    h.plugin.stop()
  })

  it('a stopped meter, or an account that is not signed in, gives no reading either', async () => {
    const feed = new UsageFeed()
    const h = harness(() => ({ kind: 'none', version: '2.1.400' }), { feed, account: { ...SIGNED_IN, email: null } })
    await h.plugin.refresh()
    expect(feed.gapOf(MAIN_ACCOUNT_ID)).toBe('signed-out')
    h.plugin.stop()
    expect(feed.gapOf(MAIN_ACCOUNT_ID)).toBe('meter-off')
  })

  it('shows nothing where Claude Code is not installed', async () => {
    const h = harness(() => ({ kind: 'missing' }))
    await h.plugin.refresh()
    expect(h.plugin.items()).toEqual([])
    h.plugin.stop()
  })

  it('while privacy mode holds it, asks nothing and links to Settings; allowing it asks at once', async () => {
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 42 } }))
    h.usage.allow(false)
    await h.plugin.refresh()
    expect(h.usage.asked).toEqual([])
    expect(h.plugin.items()).toMatchObject([{ id: 'usage', action: { kind: 'settings', section: 'privacy' } }])
    h.usage.allow(true)
    expect(h.timers).toMatchObject([{ ms: 0 }])
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ text: '5h 42%' })
    h.plugin.stop()
  })

  it('polls faster near the limit, but never more than once a minute whatever is set', async () => {
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 91 } }))
    h.settings.highUsagePollIntervalSeconds = 5
    await h.plugin.refresh()
    expect(h.timers.at(-1)?.ms).toBe(60_000)
    expect(must(h.plugin.items()[0]).tone).toBe('warning')
    h.later(20_000)
    h.plugin.settingsChanged?.()
    expect(h.timers).toMatchObject([{ ms: 40_000 }])
    h.plugin.stop()
  })

  it('a second refresh joins the one under way', async () => {
    const h = harness(() => limitsAnswer({ fiveHour: { utilization: 1 } }))
    await Promise.all([h.plugin.refresh(), h.plugin.refresh()])
    expect(h.usage.asked).toHaveLength(1)
    h.plugin.stop()
  })
})
