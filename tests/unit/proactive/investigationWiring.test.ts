import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { wireInvestigations } from '../../../src/main/app/proactiveContainer'
import { Investigations } from '../../../src/main/proactive/investigations'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { asSessionId } from '@shared/domain/ids'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import type { StoredSession } from '../../../src/main/store/sessionStore'
import { parseLibraryState, type LibraryPatch, type LibrarySnapshot } from '@shared/libraryState'

const A = asSessionId('11111111-1111-4111-8111-111111111111')
const B = asSessionId('22222222-2222-4222-8222-222222222222')
afterEach(() => { vi.useRealTimers() })

function setup(exists: (id: string) => boolean = () => true, restarting: (id: string) => boolean = () => false) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'wiring-'))
  const investigations = new Investigations(new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') }), { env: () => Promise.resolve({}) }, { guardSettingsFile: () => '/g' })
  let listener: (s: ChatState) => void = () => {}
  let nudges: Record<string, number> = { gone: 1 }
  const snapshot = (): LibrarySnapshot => ({ state: { ...parseLibraryState({}), regentNudged: nudges }, seeded: true })
  const set = (patch: LibraryPatch): LibrarySnapshot => { nudges = patch.regentNudged ?? nudges; return snapshot() }
  investigations.mark(A, 'o1')
  investigations.mark(B, 'o2')
  let tracked: (s: Record<string, { sessionId: string }>) => void = () => {}
  const wired = wireInvestigations({
    investigations,
    chat: { onState: (l) => { listener = l; return () => {} }, isRestarting: restarting },
    tracker: { subscribe: (l) => { tracked = l; return () => {} } },
    store: { getSession: (id) => (exists(id) ? ({ sessionId: id } as StoredSession) : null) },
    library: { snapshot, set },
  })
  return { investigations, wired, hear: (s: ChatState) => { listener(s) }, track: (s: Record<string, { sessionId: string }>) => { tracked(s) }, nudges: () => nudges }
}

describe('wireInvestigations', () => {
  it('a chat that exits frees its investigation slot but keeps the session restricted', async () => {
    const { investigations, hear } = setup()
    const freed: string[] = []
    investigations.onSlotFree((offer) => { freed.push(offer) })
    hear({ ...emptyChatState(A), status: 'busy' })
    expect(freed).toEqual([])
    hear({ ...emptyChatState(A), status: 'exited' })
    expect(freed).toEqual(['o1'])
    expect(await investigations.launchPolicy(A)).not.toBeNull()
  })
  it('the exit a restart causes does not free the slot; the exit that ends the session does', () => {
    let restarting = true
    const { investigations, hear } = setup(() => true, () => restarting)
    const freed: string[] = []
    investigations.onSlotFree((offer) => { freed.push(offer) })
    hear({ ...emptyChatState(A), status: 'exited' })
    expect(freed).toEqual([])
    restarting = false
    hear({ ...emptyChatState(A), status: 'exited' })
    expect(freed).toEqual(['o1'])
  })
  it('a chat that /clear moves onto a new session id keeps the investigation restriction', async () => {
    const { investigations, hear } = setup()
    const next = asSessionId('33333333-3333-4333-8333-333333333333')
    hear({ ...emptyChatState(next), previousSessionId: A })
    expect(investigations.isInvestigation(next)).toBe(true)
    expect(await investigations.launchPolicy(next)).not.toBeNull()
  })
  it('a terminal whose session moves to a new id (/clear) marks the new id', () => {
    const { investigations, track } = setup()
    track({ [A]: { sessionId: 'cleared' } })
    expect(investigations.isInvestigation('cleared')).toBe(true)
  })
  it('a fork that fails to restart frees the slot through the exit it emits', () => {
    const { investigations, hear } = setup()
    const freed: string[] = []
    investigations.onSlotFree((offer) => { freed.push(offer) })
    hear({ ...emptyChatState(A), status: 'exited', error: 'guard file could not be written' })
    expect(freed).toEqual(['o1'])
  })
  it('a fourth investigation fits once one of three has ended', () => {
    const { investigations, hear } = setup()
    let running = 3
    investigations.onSlotFree(() => { running -= 1 })
    hear({ ...emptyChatState(B), status: 'exited' })
    expect(running).toBe(2)
  })
  it('forgets the marks of sessions that no longer exist at start', async () => {
    const { investigations } = setup((id) => id === A)
    expect(await investigations.launchPolicy(B)).toBeNull()
    expect(await investigations.launchPolicy(A)).not.toBeNull()
  })
  it('a nudge records the session and drops the entries of sessions that are gone', () => {
    vi.setSystemTime(5000)
    const { wired, nudges } = setup((id) => id !== 'gone')
    wired.nudged(A)
    expect(nudges()).toEqual({ [A]: 5000 })
  })
})
