import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { ContinuityService, LOG_REFRESH_MS, RESUME_STAGGER_MS, SNAPSHOT_INTERVAL_MS, type ContinuityDeps } from '../../../src/main/continuity/continuityService'
import { cliContinuity, readWorkLog, workLogStore, writeRestartReason } from '../../../src/main/continuity/continuityFiles'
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
    sessionOf: () => null,
    isSession: (id) => id === 's1',
    stillThere: () => true,
    backgroundTasks: async () => [],
    scheduledJobs: { read: async () => [], lastKnown: () => [] },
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

const entry = (over: Partial<InterruptedEntry>): InterruptedEntry => ({ id: 's1', kind: 'terminal', residentId: null, midTurn: true, tasks: [], question: null, jobs: [], ...over })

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

  it('the take at quit stops the timer and is the last write', async () => {
    const w = world()
    w.service.startTimer()
    await w.service.lastSnapshot()
    expect(w.tick()).toBeNull()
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
      entry({ id: 's1', tasks: [{ kind: 'shell', description: 'SECRET-DESC', command: 'SECRET-CMD' }], question: 'SECRET-Q', jobs: [{ id: 'j1', schedule: 'hourly', prompt: 'SECRET-PROMPT' }] }),
    ] } })
    writeRestartReason(w.files.restartReason, { reason: 'update', from: '1', to: '2', at: NOW })
    await w.service.resumeInterrupted({ crashed: false })
    const decision = info.mock.calls.find((c) => c[1] === 'start decision')
    expect(decision?.[0]).toBe('continuity')
    expect(decision?.[2]).toMatchObject({ cause: 'update', resumeOn: true, kept: 1, midTurn: 1, tasks: 1, waiting: 1, jobs: 1 })
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/SECRET/)
  })

  const JOB = { id: 'j1', schedule: 'Every hour at :17', prompt: 'check' }

  it('an idle session with a scheduled job is logged, then resumed once after an update', async () => {
    const w = world({ scheduledJobs: { read: async () => [JOB], lastKnown: () => [] } })
    w.setBusy(false)
    await w.service.snapshotNow()
    expect(readWorkLog(w.files.workLog)?.entries).toEqual([entry({ midTurn: false, jobs: [JOB] })])
    writeRestartReason(w.files.restartReason, { reason: 'update', from: '1', to: '2', at: NOW })
    const next = world({ files: w.files })
    expect((await next.service.resumeInterrupted({ crashed: false })).counts.jobs).toBe(1)
    expect(next.calls).toHaveLength(1)
  })

  it('the take at quit uses the last known jobs and does not wait for a read still running, whose late answer is not written', async () => {
    let finish: (jobs: typeof JOB[]) => void = () => {}
    const read = vi.fn(() => new Promise<typeof JOB[]>((resolve) => { finish = resolve }))
    const w = world({ scheduledJobs: { read, lastKnown: () => [JOB] } })
    w.setBusy(false)
    const running = w.service.snapshotNow()
    await vi.waitFor(() => { expect(read).toHaveBeenCalledTimes(1) })
    await w.service.lastSnapshot()
    expect(read).toHaveBeenCalledTimes(1)
    expect(readWorkLog(w.files.workLog)?.entries.map((e) => e.jobs)).toEqual([[JOB]])
    finish([])
    await running
    expect(readWorkLog(w.files.workLog)?.entries).toHaveLength(1)
  })

  it('a session whose transcript cannot be read keeps its last known jobs and does not stop the others being logged', async () => {
    const w = world({ scheduledJobs: { read: async () => { throw new Error('ENOENT') }, lastKnown: () => [JOB] } })
    await w.service.snapshotNow()
    expect(readWorkLog(w.files.workLog)?.entries).toEqual([entry({ jobs: [JOB] })])
  })

  it('an unchanged log stays fresh: stamped again now and then, and always at quit, so an idle session with jobs is not dropped as stale', async () => {
    const w = world({ scheduledJobs: { read: async () => [JOB], lastKnown: () => [JOB] } })
    w.setBusy(false)
    await w.service.snapshotNow()
    w.advance(LOG_REFRESH_MS)
    await w.service.snapshotNow()
    expect(readWorkLog(w.files.workLog)?.takenAt).toBe(NOW + LOG_REFRESH_MS)
    w.advance(1000)
    await w.service.lastSnapshot()
    expect(readWorkLog(w.files.workLog)?.takenAt).toBe(NOW + LOG_REFRESH_MS + 1000)
  })

  it('a log written without jobs still reads, and the command-line update does not count an idle session with jobs as working', () => {
    const w = world()
    const old = { id: 's1', kind: 'terminal', residentId: null, midTurn: true, tasks: [], question: null }
    writeFileSync(w.files.workLog, JSON.stringify({ version: 1, log: { takenAt: NOW, entries: [old, { ...old, id: 's2', midTurn: false, jobs: [JOB] }] } }))
    expect(readWorkLog(w.files.workLog)?.entries).toEqual([entry({}), entry({ id: 's2', midTurn: false, jobs: [JOB] })])
    expect(cliContinuity(join(w.files.workLog, '..')).interruptedCount()).toBe(1)
  })

  describe('a terminal whose pty id is not its session', () => {
    const NEW = 'new:7d1f6a52-0000-4000-8000-000000000001'
    const ptys = (sessions: Record<string, string>, screens: Record<string, string> = {}): Partial<ContinuityDeps> => ({
      pty: {
        ids: () => Object.keys(sessions), has: (id) => id in sessions,
        screen: (id) => screens[id] ?? '', lastOutputAt: (id) => (screens[id] === 'working' ? NOW : NOW - 60_000),
      },
      sessionOf: (id) => sessions[id] ?? null,
    })
    const logged = async (over: Partial<ContinuityDeps>): Promise<InterruptedEntry[] | undefined> => {
      const w = world(over)
      await w.service.lastSnapshot()
      return readWorkLog(w.files.workLog)?.entries
    }

    it('one started from "+" is logged under its session id, read from its own pty, and resumed by that id', async () => {
      const w = world({ ...ptys({ [NEW]: 's1' }, { [NEW]: 'working' }) })
      await w.service.lastSnapshot()
      expect(readWorkLog(w.files.workLog)?.entries).toEqual([entry({ id: 's1' })])
      writeRestartReason(w.files.restartReason, { reason: 'update', from: '1', to: '2', at: NOW })
      const next = world({ files: w.files })
      await next.service.resumeInterrupted({ crashed: false })
      expect(next.calls).toEqual([expect.stringMatching(/^terminal s1 /)])
    })

    it('its tasks and jobs are asked for by session id', async () => {
      const asked: string[] = []
      await logged({
        ...ptys({ [NEW]: 's1' }),
        backgroundTasks: async (id) => { asked.push(id); return [] },
        scheduledJobs: { read: async () => [], lastKnown: (id) => { asked.push(id); return [] } },
      })
      expect(asked).toEqual(['s1', 's1'])
    })

    it('two ptys on one session make one entry, with what either was doing', async () => {
      const both = await logged({ ...ptys({ s1: 's1', [NEW]: 's1' }, { [NEW]: 'working' }), scheduledJobs: { read: async () => [], lastKnown: () => [JOB] } })
      expect(both).toEqual([entry({ id: 's1', midTurn: true, jobs: [JOB] })])
    })

    it('a session claude has not written yet is skipped, also when /clear moved a known session\'s terminal to it', async () => {
      expect(await logged(ptys({ [NEW]: 'unwritten', s1: 'unwritten' }, { [NEW]: 'working', s1: 'working' }))).toEqual([])
    })
  })
})
