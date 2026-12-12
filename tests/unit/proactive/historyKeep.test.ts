import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HistorySuggestion } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const found: HistorySuggestion[] = [
  { id: 'h1', kind: 'rule', text: 'r', sessions: ['s'], rule: { group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, evidence: { offerIds: [], actionIds: [] } } },
  { id: 'h2', kind: 'routine', text: 'n', sessions: ['s'], routine: { id: 'history-h2', name: 'N', enabled: true, days: [1], time: '08:00', instructions: '', allowsInvestigate: false } },
]

function build() {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-hist-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const saved: ProactiveSettings[] = []
  const service = new ProactiveService({
    store, settings: () => PROACTIVE_DEFAULTS, saveSettings: (s) => { saved.push(s) }, now: () => 50, emit: () => {},
    agentToken: { set: async () => {}, clear: () => {}, isSet: () => false }, history: async () => found,
  })
  return { service, store, saved }
}

afterEach(() => { vi.useRealTimers() })

describe('history scan in the service', () => {
  it('a scan writes nothing; keep saves only the ticked ones, a routine switched off', async () => {
    const { service, store, saved } = build()
    const update = vi.spyOn(store, 'update')
    expect(await service.scanHistory()).toHaveLength(2)
    expect(update).not.toHaveBeenCalled()
    expect(saved).toHaveLength(0)
    service.keepHistory(['h2'])
    expect(saved[0]?.rules).toEqual(PROACTIVE_DEFAULTS.rules)
    expect(saved[0]?.routines.find((r) => r.id === 'history-h2')?.enabled).toBe(false)
    service.keepHistory(['h1'])
    expect(saved).toHaveLength(1)
  })

  it('a kept rule is a suggested one', async () => {
    const { service, saved } = build()
    await service.scanHistory()
    service.keepHistory(['h1'])
    expect(saved[0]?.rules.at(-1)).toMatchObject({ id: 'h1', source: 'suggested', createdAt: 50 })
  })
})
