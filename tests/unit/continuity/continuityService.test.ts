import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { ContinuityService, RESUME_STAGGER_MS, SNAPSHOT_INTERVAL_MS, type ContinuityDeps } from '../../../src/main/continuity/continuityService'
import { workLogStore, writeRestartReason } from '../../../src/main/continuity/continuityFiles'
import type { InterruptedEntry } from '../../../src/main/continuity/interruptedWork'
import { log } from '../../../src/main/log/logger'

const NOW = 1_800_000_000_000

function world(over: Partial<ContinuityDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-'))
  const files = { workLog: join(dir, 'interrupted-work.json'), restartReason: join(dir, 'restart-reason.json') }
  let clock = NOW
  let tick: (() => void) | null = null
  const slept: number[] = []
  const calls: string[] = []
  let busy = true
  const deps: ContinuityDeps = {
    files, currentVersion: '1.118.0',
    pty: { ids: () => ['s1', 'shell-1'], has: () => true, screen: () => 'working', lastOutputAt: () => (busy ? clock : clock - 60_000) },
    isSession: (id) => id === 's1',
    stillThere: () => true,
    backgroundTasks: async () => [],
    chats: () => [],
    residents: () => [],
    settings: () => ({ resumeInterrupted: true, resumeAfterCrash: false }),
    resume: {
      terminal: async (id, note) => { calls.push(`terminal ${id} at ${String(clock)}: ${note.split('\n')[0] ?? ''}`) },
      chat: async (id) => { calls.push(`chat ${id} at ${String(clock)}`) },
      resident: (id, _text, label) => { calls.push(`resident ${id} at ${String(clock)} ${label}`) },
    },
    now: () => clock,
    timers: {
      setInterval: (fn) => { tick = fn; return 1 },
      clearInterval: () => { tick = null },
      sleep: async (ms) => { slept.push(ms); clock += ms },
    },
    ...over,
  }
  return {
    deps, files, calls, slept,
    service: new ContinuityService(deps),
    tick: () => tick,
    setBusy: (b: boolean) => { busy = b },
    advance: (ms: number) => { clock += ms },
  }
}

const entry = (over: Partial<InterruptedEntry>): InterruptedEntry => ({ id: 's1', kind: 'terminal', residentId: null, midTurn: true, tasks: [], question: null, ...over })

afterEach(() => { vi.restoreAllMocks() })

describe('ContinuityService', () => {
  it('the timer writes only when the log changed', async () => {
    const w = world()
    w.service.startTimer()
    await w.service.snapshotNow()
    const first = statSync(w.files.workLog).mtimeMs
    const save = vi.spyOn(Object.getPrototypeOf(workLogStore(w.files.workLog)) as { save: () => void }, 'save')
    w.advance(SNAPSHOT_INTERVAL_MS)
    w.tick()?.()
    await w.service.snapshotNow()
    expect(save).not.toHaveBeenCalled()
    expect(statSync(w.files.workLog).mtimeMs).toBe(first)
    w.setBusy(false)
    await w.service.snapshotNow()
    expect(save).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(w.files.workLog, 'utf8'))).toMatchObject({ log: { entries: [] } })
  })

  it('snapshotNow after stop is the last write', async () => {
    const w = world()
    w.service.startTimer()
    w.service.stop()
    expect(w.tick()).toBeNull()
    await w.service.snapshotNow()
    const saved = JSON.parse(readFileSync(w.files.workLog, 'utf8')) as { log: { entries: InterruptedEntry[] } }
    expect(saved.log.entries.map((e) => e.id)).toEqual(['s1'])
  })

  it('sessions are resumed 3 s apart, each the way it ran', async () => {
    const w = world()
    workLogStore(w.files.workLog).save({ log: { takenAt: NOW - 1000, entries: [
      entry({ id: 's1' }), entry({ id: 'c1', kind: 'chat' }), entry({ id: 'r1', kind: 'resident', residentId: 'r1' }),
    ] } })
    writeRestartReason(w.files.restartReason, { reason: 'update', from: '1.117.5', to: '1.118.0', at: NOW - 1000 })
    await w.service.resumeInterrupted({ crashed: false })
    expect(w.slept).toEqual([RESUME_STAGGER_MS, RESUME_STAGGER_MS])
    expect(w.calls).toEqual([
      expect.stringMatching(/^terminal s1 at \d+: \[Apiary update\] Apiary was updated from 1\.117\.5 to 1\.118\.0/),
      `chat c1 at ${String(NOW + 3000)}`,
      `resident r1 at ${String(NOW + 6000)} Apiary update`,
    ])
    expect(w.tick()).not.toBeNull()
    // The reason is read once.
    const again = world({ files: w.files })
    expect((await again.service.resumeInterrupted({ crashed: false })).cause).toBe('quit')
  })

  it('a failure resuming one session does not stop the next', async () => {
    const v = world({ settings: () => ({ resumeInterrupted: false, resumeAfterCrash: true }) })
    workLogStore(v.files.workLog).save({ log: { takenAt: NOW, entries: [entry({ id: 's1' }), entry({ id: 'c1', kind: 'chat' })] } })
    v.deps.resume.terminal = async () => { throw new Error('no folder') }
    await v.service.resumeInterrupted({ crashed: true })
    expect(v.calls).toEqual([`chat c1 at ${String(NOW + 3000)}`])
  })

  it('the start-time decision is logged with counts and no conversation text', async () => {
    const info = vi.spyOn(log, 'info')
    const w = world({
      chats: () => [{ sessionId: asSessionId('c1'), status: 'busy', permissions: [], backgroundTasks: [] }],
    })
    workLogStore(w.files.workLog).save({ log: { takenAt: NOW, entries: [
      entry({ id: 's1', tasks: [{ kind: 'shell', description: 'SECRET-DESC', command: 'SECRET-CMD' }], question: 'SECRET-Q' }),
    ] } })
    writeRestartReason(w.files.restartReason, { reason: 'update', from: '1', to: '2', at: NOW })
    await w.service.resumeInterrupted({ crashed: false })
    const decision = info.mock.calls.find((c) => c[1] === 'start decision')
    expect(decision?.[0]).toBe('continuity')
    expect(decision?.[2]).toMatchObject({ cause: 'update', resumeOn: true, kept: 1, midTurn: 1, tasks: 1, waiting: 1 })
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/SECRET/)
  })
})
