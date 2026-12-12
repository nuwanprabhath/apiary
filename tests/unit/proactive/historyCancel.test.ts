import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HistorySuggestion } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const rule: HistorySuggestion = {
  id: 'h1', kind: 'rule', text: 'r', sessions: ['s'],
  rule: { group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, evidence: { offerIds: [], actionIds: [] } },
}
const emptyScope: HistorySuggestion = { ...rule, id: 'h2', rule: { ...rule.rule!, scope: {} } }

function build(history: () => Promise<HistorySuggestion[]>) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-cancel-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const saved: ProactiveSettings[] = []
  const cancelled = vi.fn()
  const service = new ProactiveService({
    store, settings: () => PROACTIVE_DEFAULTS, saveSettings: (s) => { saved.push(s) }, now: () => 50, emit: () => {},
    agentToken: { set: async () => {}, clear: () => {}, isSet: () => false }, history, cancelHistory: () => { cancelled() },
  })
  return { service, saved, cancelled }
}

afterEach(() => { vi.useRealTimers() })

describe('cancelling and keeping a history scan', () => {
  it('cancel stops the model call; a scan that finishes after it is discarded and cannot be kept', async () => {
    let release: (v: HistorySuggestion[]) => void = () => {}
    const { service, saved, cancelled } = build(() => new Promise((r) => { release = r }))
    const scan = service.scanHistory()
    service.cancelHistory()
    expect(cancelled).toHaveBeenCalledOnce()
    release([rule])
    await expect(scan).rejects.toThrow(/Cancelled/)
    service.keepHistory(['h1'])
    expect(saved).toHaveLength(0)
  })

  it('cancel drops the suggestions of a finished scan', async () => {
    const { service, saved } = build(async () => [rule])
    await service.scanHistory()
    service.cancelHistory()
    service.keepHistory(['h1'])
    expect(saved).toHaveLength(0)
  })

  it('a rule scoped only by scheduleId is not kept, since nothing enforces it', async () => {
    const byId: HistorySuggestion = { ...rule, id: 'h3', rule: { ...rule.rule!, scope: { scheduleId: 12 } } }
    const { service, saved } = build(async () => [byId])
    await service.scanHistory()
    service.keepHistory(['h3'])
    expect(saved[0]?.rules ?? []).toHaveLength(0)
  })

  it('a kept rule asks first, and a rule with an empty scope is not kept', async () => {
    const { service, saved } = build(async () => [rule, emptyScope])
    await service.scanHistory()
    service.keepHistory(['h1', 'h2'])
    expect(saved[0]?.rules).toHaveLength(1)
    expect(saved[0]?.rules[0]).toMatchObject({ id: 'h1', mode: 'ask', source: 'suggested' })
  })
})
