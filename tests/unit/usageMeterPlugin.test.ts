import { describe, expect, it, vi } from 'vitest'
import type { ProviderUsage } from '@shared/domain/provider'
import { createUsageMeter } from '../../src/main/statusBar/usageMeter/plugin'
import { shortWindow } from '../../src/main/statusBar/usageMeter/present'
import { must } from '../fixtures/must'

const MINUTE = 60_000
const NOW = Date.parse('2026-12-24T10:00:00Z')

const usage = (...percents: number[]): ProviderUsage => ({
  fetchedAtMs: NOW,
  windows: percents.map((usedPercent, i) => ({
    group: 'Gemini Models', label: i === 0 ? 'Weekly Limit' : 'Five Hour Limit', usedPercent, resetsAtMs: NOW + 60 * MINUTE,
  })),
})

interface Harness {
  on: boolean
  answers: (ProviderUsage | Error)[]
  reads: number
  delays: number[]
}

function harness(over: Partial<Harness> = {}) {
  const h: Harness = { on: true, answers: [usage(20, 82.4)], reads: 0, delays: [], ...over }
  let timer: (() => void) | null = null
  let listener = (): void => {}
  const changed = vi.fn()
  const plugin = createUsageMeter({
    provider: 'antigravity', pluginId: 'antigravity-usage', label: 'Antigravity', command: 'agy',
    isOn: () => h.on,
    read: () => {
      h.reads += 1
      const next = h.answers.length > 1 ? h.answers.shift() : h.answers[0]
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(must(next))
    },
    onChanged: (l) => { listener = l; return () => { listener = () => {} } },
    now: () => NOW,
    setTimeout: (fn, ms) => { h.delays.push(ms); timer = fn; return fn },
    clearTimeout: (handle) => { if (timer === handle) timer = null },
  })
  /** Runs the pending timer and lets its read finish. */
  const tick = async (): Promise<void> => {
    const run = timer
    timer = null
    run?.()
    await new Promise((resolve) => { setImmediate(resolve) })
  }
  return {
    h, plugin, tick, changed,
    start: () => { plugin.start({ settings: () => ({}), changed }) },
    switchTo: (on: boolean) => { h.on = on; listener() },
    item: () => must(plugin.items()[0]),
    pending: () => timer !== null,
  }
}

describe('the usage meter of an agent', () => {
  it('says while it is reading again', async () => {
    const p = harness()
    p.start()
    await p.tick()
    expect(p.item().busy).toBe(false)
    const read = p.plugin.refresh()
    expect(p.item().busy).toBe(true)
    await read
    expect(p.item().busy).toBe(false)
  })

  it('names a limit in the few letters the bar has room for', () => {
    expect(['Five Hour Limit', '5-hour limit', 'Weekly Limit', 'Rolling limit', 'Monthly'].map(shortWindow)).toEqual(['5h', '5h', '7d', 'Rolling', 'Monthly'])
  })

  it('sends the tightest of each kind of limit for the bar to draw, the shortest first', async () => {
    const p = harness()
    p.start()
    await p.tick()
    expect(p.item().meters).toEqual([
      { label: '5h', percent: 82, tone: 'warning', resetsAt: NOW + 60 * MINUTE }, { label: '7d', percent: 20, tone: 'normal', resetsAt: NOW + 60 * MINUTE },
    ])
  })

  it('shows the tightest limit, a short text, every limit on hover and no refresh item', async () => {
    const p = harness()
    p.start()
    expect(p.item()).toMatchObject({ text: 'Antigravity', busy: true })
    await p.tick()
    expect(p.plugin.items()).toHaveLength(1)
    expect(p.item()).toMatchObject({ id: 'usage', short: '82%', tone: 'warning', stale: false, action: { kind: 'panel' } })
    expect(p.item().text).toMatch(/^Five Hour 82% \(.+\)$/)
    const table = p.item().detail.find((s) => s.kind === 'table')
    expect(table).toMatchObject({ rows: [['Gemini Models', 'Weekly Limit', '20%', expect.any(String)], ['Gemini Models', 'Five Hour Limit', '82%', expect.any(String)]] })
  })

  it('has a dashboard with Refresh, which reads again', async () => {
    const p = harness()
    p.start()
    await p.tick()
    const panel = must(await p.plugin.panel?.('usage'))
    expect(panel.refreshable).toBe(true)
    expect(panel.sections.find((s) => s.kind === 'gauges')).toMatchObject({ gauges: [{ percent: 20 }, { percent: 82, tone: 'warning' }] })
    p.h.answers = [usage(96)]
    await p.plugin.refresh()
    expect(p.item()).toMatchObject({ short: '96%', tone: 'danger' })
  })

  it('polls every 5 minutes, slower after a failure and no slower than 15', async () => {
    const p = harness({ answers: [usage(1), new Error('x'), new Error('x'), new Error('x'), usage(1)] })
    p.start()
    for (let i = 0; i < 5; i += 1) await p.tick()
    expect(p.h.delays).toEqual([0, 5, 10, 15, 15, 5].map((m) => m * MINUTE))
  })

  it('a failure keeps the last value as stale', async () => {
    const p = harness({ answers: [usage(40), new Error('boom')] })
    p.start()
    await p.tick()
    await p.tick()
    expect(p.item()).toMatchObject({ short: '40%', stale: true })
    expect(JSON.stringify(p.item().detail)).toContain('boom')
  })

  it('says unavailable when it never got an answer', async () => {
    const p = harness({ answers: [new Error('agy was not found')] })
    p.start()
    await p.tick()
    expect(p.item()).toMatchObject({ text: 'Antigravity: unavailable', icon: 'alert' })
    expect(p.item().title).toContain('not found')
  })

  it('is not in the bar while there are no limits, and goes on asking until there are', async () => {
    const p = harness({ answers: [usage(), usage(), usage(12)] })
    p.start()
    await p.tick()
    expect(p.plugin.items()).toEqual([])
    await p.tick()
    expect(p.plugin.items()).toEqual([])
    await p.tick()
    expect(p.item()).toMatchObject({ short: '12%', stale: false })
    expect(p.h.delays).toEqual([0, 5, 5, 5].map((m) => m * MINUTE))
  })

  it('says why when a read fails after one that had no limits', async () => {
    const p = harness({ answers: [usage(), new Error('boom')] })
    p.start()
    await p.tick()
    await p.tick()
    expect(p.item()).toMatchObject({ text: 'Antigravity: unavailable', icon: 'alert' })
    expect(p.item().title).toContain('boom')
  })

  it('off means no process', async () => {
    const p = harness({ on: false })
    p.start()
    await p.plugin.refresh()
    expect(p.pending()).toBe(false)
    expect(p.h.reads).toBe(0)
    expect(p.plugin.items()).toEqual([])
  })

  it('starts reading when switched on, and forgets when switched off', async () => {
    const p = harness({ on: false })
    p.start()
    p.switchTo(true)
    await p.tick()
    expect(p.h.reads).toBe(1)
    p.switchTo(false)
    expect(p.pending()).toBe(false)
    expect(p.plugin.items()).toEqual([])
    expect(p.changed).toHaveBeenCalled()
  })

  it('reads nothing after it is stopped', async () => {
    const p = harness()
    p.start()
    p.plugin.stop()
    await p.tick()
    expect(p.h.reads).toBe(0)
  })
})
