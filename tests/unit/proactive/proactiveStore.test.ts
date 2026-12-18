import { mkdtempSync, writeFileSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer } from '@shared/domain/proactive'
import { JsonStore } from '../../../src/main/fs/jsonStore'
import { ProactiveStore, SAVE_MS } from '../../../src/main/proactive/proactiveStore'
import { log } from '../../../src/main/log/logger'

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
  it('a save that throws does not escape the timer, and the next flush writes the data again', () => {
    vi.useFakeTimers()
    const f = files()
    const s = new ProactiveStore(f)
    const save = vi.spyOn(JsonStore.prototype, 'save').mockImplementationOnce(() => { throw new Error('disk full') })
    s.update((d) => ({ ...d, offers: [offer('a')] }))
    expect(() => vi.advanceTimersByTime(SAVE_MS)).not.toThrow()
    expect(save).toHaveBeenCalledTimes(1)
    s.flush()
    expect(save).toHaveBeenCalledTimes(2)
    const saved = JSON.parse(readFileSync(f.main, 'utf8')) as { offers: { id: string }[] }
    expect(saved.offers.map((o) => o.id)).toEqual(['a'])
    save.mockRestore()
  })
  it('the action log is its own private file', () => {
    vi.useFakeTimers()
    const f = files()
    const s = new ProactiveStore(f)
    s.updateActions((a) => ({ events: [...a.events, { id: 'e1', at: Date.now(), kind: 'jobRetried', subject: { type: 'job', project: 'g/p', id: 1 } }] }))
    s.flush()
    expect(statSync(f.actions).mode & 0o777).toBe(0o600)
    expect(() => statSync(f.main)).toThrow()
    const saved = JSON.parse(readFileSync(f.actions, 'utf8')) as { events: { id: string }[] }
    expect(saved.events.map((e) => e.id)).toEqual(['e1'])
  })
  it('compacts before it writes', () => {
    vi.useFakeTimers()
    const order: string[] = []
    const f = files()
    const save = vi.spyOn(JsonStore.prototype, 'save').mockImplementation(() => { order.push('save') })
    const s = new ProactiveStore(f, { compact: () => { order.push('compact') } })
    s.update((d) => d)
    vi.advanceTimersByTime(SAVE_MS)
    expect(order).toEqual(['compact', 'save'])
    save.mockRestore()
  })
  it('a damaged offer is dropped and the rest kept', () => {
    const f = files()
    writeFileSync(f.main, JSON.stringify({ version: 1, offers: [offer('good'), { id: 'bad' }], agentToken: 'sealed' }))
    const s = new ProactiveStore(f)
    expect(s.read().offers.map((o) => o.id)).toEqual(['good'])
    expect(s.read().agentToken).toBe('sealed')
  })
  it('says how many records of each kind it dropped on load, so a loss after a restart is in the log', () => {
    const f = files()
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    writeFileSync(f.main, JSON.stringify({ version: 1, offers: [offer('good'), { id: 'bad' }], checkBacks: [{ id: 'c', at: 1, about: 'x'.repeat(5000) }] }))
    new ProactiveStore(f)
    expect(warn).toHaveBeenCalledWith('proactive', 'records dropped on load', { offers: 1, checkBacks: 1 })
    warn.mockClear()
    new ProactiveStore(files())
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
