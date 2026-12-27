import { must } from './support/must'
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAIN_ACCOUNT_ID, signInInfo, type AccountInfo, type AccountsState } from '@shared/domain/accounts'
import { asAccountId } from '@shared/domain/ids'
import { createClaudeUsagePlugin } from '../../src/main/statusBar/claudeUsage/plugin'
import { UsageFeed } from '../../src/main/statusBar/claudeUsage/usageFeed'
import { fakeUsageSource, limitsAnswer } from './support/usageReport'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const info = (id: string, label: string, email: string | null): AccountInfo =>
  ({ id: asAccountId(id), label, email, isMain: id === 'main', signIn: null })

interface Timer { fn: () => void; ms: number }

function harness(accounts: AccountInfo[]) {
  const root = mkdtempSync(join(tmpdir(), 'apiary-usage-acc-'))
  dirs.push(root)
  const state: AccountsState = { accounts, defaultId: MAIN_ACCOUNT_ID }
  const listeners = new Set<() => void>()
  const failing = new Set<string>()
  const usage = fakeUsageSource((a) => {
    if (failing.has(a.id)) throw new Error('no')
    return limitsAnswer({ fiveHour: { utilization: a.id === 'work' ? 70 : 10 } })
  })
  const timers: Timer[] = []
  const feed = new UsageFeed()
  const plugin = createClaudeUsagePlugin({
    configRoot: root, usage: usage.source, feed,
    accounts: {
      list: () => state,
      launchEnv: () => ({}),
      accountOf: () => MAIN_ACCOUNT_ID,
      onChanged: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
    clearTimeout: (h) => { const i = timers.indexOf(h as Timer); if (i >= 0) timers.splice(i, 1) },
  })
  plugin.start({ settings: () => ({}), changed: () => {} })
  const change = (next: AccountInfo[]): void => { state.accounts = next; for (const fn of listeners) fn() }
  return { plugin, timers, asked: usage.asked, failing, change, feed }
}

const TWO = [info('main', 'Main', 'me@x.com'), info('work', 'Work', 'work@x.com')]

describe('the usage plugin with several accounts', () => {
  it('polls every signed-in account, by login or by token, and emits usage:<id> items', async () => {
    const ci = { ...info('ci', 'CI', null), signIn: signInInfo(1) }
    const h = harness([...TWO, info('ghost', 'Ghost', null), ci])
    await h.plugin.refresh()
    expect(h.plugin.items().map((i) => i.id)).toEqual(['usage', 'usage:work', 'usage:ci', 'refresh'])
    expect(h.asked.sort()).toEqual(['ci', 'main', 'work'])
    expect(h.plugin.items()[1]).toMatchObject({ text: 'Work · 5h 70%', account: 'Work', title: 'Claude usage (Work)' })
    expect(h.plugin.items()[0]).toMatchObject({ text: 'Main · 5h 10%' })
    h.plugin.stop()
  })

  it('main keeps the id usage, and with one account every string is as before', async () => {
    const h = harness([info('main', 'Main', 'me@x.com')])
    await h.plugin.refresh()
    expect(h.plugin.items()[0]).toMatchObject({ id: 'usage', text: '5h 10%', title: 'Claude usage' })
    h.plugin.stop()
  })

  it('limits and backoff are per account', async () => {
    const h = harness(TWO)
    await h.plugin.refresh()
    h.failing.add('work')
    await h.plugin.refresh()
    const [main, work] = h.plugin.items()
    expect(main).toMatchObject({ text: 'Main · 5h 10%' })
    expect(must(main).stale).toBeFalsy()
    expect(work).toMatchObject({ text: 'Work · 5h 70%', stale: true })
    // Main's timer is at the normal interval; work's is backed off beyond it.
    const delays = h.timers.map((t) => t.ms).sort((a, b) => a - b)
    expect(delays[0]).toBe(5 * 60_000)
    expect(delays[1]).toBeGreaterThan(5 * 60_000)
    h.plugin.stop()
  })

  it('a removed account\'s item goes away, and an added one appears', async () => {
    const h = harness(TWO)
    await h.plugin.refresh()
    expect(h.timers).toHaveLength(2)
    h.change([must(TWO[0])])
    expect(h.plugin.items().map((i) => i.id)).toEqual(['usage', 'refresh'])
    expect(h.timers).toHaveLength(1)
    h.change([...TWO, info('home', 'Home', 'h@x.com')])
    expect(h.plugin.items().map((i) => i.id)).toEqual(['usage', 'usage:work', 'usage:home', 'refresh'])
    h.plugin.stop()
  })

  it('signing in as someone else drops the old limits; a new name keeps them', async () => {
    const h = harness(TWO)
    await h.plugin.refresh()
    h.change([must(TWO[0]), info('work', 'Office', 'work@x.com')])
    expect(h.plugin.items()[1]).toMatchObject({ text: 'Office · 5h 70%' })
    h.change([must(TWO[0]), info('work', 'Office', 'other@x.com')])
    expect(must(h.plugin.items()[1]).text).toBe('Office · Claude')
    expect(h.feed.fiveHourPercent(asAccountId('work'))).toBeNull()
    h.plugin.stop()
  })
})
