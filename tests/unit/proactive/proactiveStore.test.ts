import { mkdtempSync, writeFileSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer } from '@shared/domain/proactive'
import { ProactiveStore, SAVE_MS } from '../../../src/main/proactive/proactiveStore'

const offer = (id: string): Offer => ({
  id, createdAt: 1, expiresAt: 2, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 1 },
  summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false,
})

const files = (): { main: string; actions: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'proactive-'))
  return { main: join(dir, 'proactive.json'), actions: join(dir, 'proactive-actions.json') }
}

afterEach(() => { vi.useRealTimers() })

describe('ProactiveStore', () => {
  it('a missing file loads empty', () => {
    const s = new ProactiveStore(files())
    expect(s.read().offers).toEqual([])
    expect(s.readActions().events).toEqual([])
  })
  it('two updates inside the window write once', () => {
    vi.useFakeTimers()
    const f = files()
    const s = new ProactiveStore(f)
    s.update((d) => ({ ...d, offers: [offer('a')] }))
    s.update((d) => ({ ...d, offers: [...d.offers, offer('b')] }))
    expect(() => statSync(f.main)).toThrow()
    vi.advanceTimersByTime(SAVE_MS)
    const saved = JSON.parse(readFileSync(f.main, 'utf8')) as { offers: unknown[] }
    expect(saved.offers).toHaveLength(2)
  })
  it('flush writes at once, privately', () => {
    vi.useFakeTimers()
    const f = files()
    const s = new ProactiveStore(f)
    s.update((d) => ({ ...d, offers: [offer('a')] }))
    s.flush()
    expect(statSync(f.main).mode & 0o777).toBe(0o600)
  })
  it('a damaged offer is dropped and the rest kept', () => {
    const f = files()
    writeFileSync(f.main, JSON.stringify({ version: 1, offers: [offer('good'), { id: 'bad' }], agentToken: 'sealed' }))
    const s = new ProactiveStore(f)
    expect(s.read().offers.map((o) => o.id)).toEqual(['good'])
    expect(s.read().agentToken).toBe('sealed')
  })
})
