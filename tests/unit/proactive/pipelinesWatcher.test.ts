import { describe, expect, it, vi } from 'vitest'
import type { ActionEvent, Signal } from '@shared/domain/proactive'
import { Baselines } from '../../../src/main/proactive/baselines'
import type { PipelineNow } from '../../../src/main/proactive/glabQueries'
import { DUE_TODAY_MS, OTHER_MS, PipelinesWatcher } from '../../../src/main/proactive/watchers/pipelines'
import { firstJob, loadPipeline } from './gitlabFixtures'

const P = 'ternandsparrow/paratoo-fdcp'
const sub = (id: number) => ({ type: 'pipeline' as const, project: P, id })

function setup(opts: { owner?: string } = {}) {
  let t = 1_000_000
  const signals: Signal[] = []
  const actions: ActionEvent[] = []
  let current: PipelineNow[] | null = []
  let fail = false
  const pipelines = vi.fn((_project: string, _ids: number[]) => (fail ? Promise.reject(new Error('glab down')) : Promise.resolve(current)))
  const get = vi.fn((_path: string): Promise<unknown> => Promise.resolve([]))
  const w = new PipelinesWatcher({
    queue: { pipelines, get },
    baselines: new Baselines(() => Promise.resolve([[], []]), () => t),
    sink: (s) => signals.push(s),
    onUserAction: (e) => actions.push(e),
    owner: () => opts.owner ?? null,
    now: () => t,
    setTimer: () => 1,
    clearTimer: () => undefined,
    allowed: () => true,
  })
  return {
    w, signals, actions, pipelines, get,
    advance: (ms: number) => { t += ms },
    set: (p: PipelineNow[] | null) => { current = p },
    setFail: (f: boolean) => { fail = f },
  }
}

const argOf = (m: { mock: { calls: unknown[][] } }, i: number): unknown => m.mock.calls[0]?.[i]
const idsOf = (m: { mock: { calls: unknown[][] } }): unknown => argOf(m, 1)
const running = (): PipelineNow => ({ ...loadPipeline('release-board-failed'), status: 'running', finishedAt: null })
const failedNow = (): PipelineNow => loadPipeline('release-board-failed')

describe('PipelinesWatcher', () => {
  it('polls an item due today every 2 minutes, others every 10', async () => {
    const h = setup()
    const p = running()
    h.set([p])
    h.w.watch(sub(p.id), true)
    await h.w.tick()
    expect(h.pipelines).toHaveBeenCalledTimes(1)
    h.advance(DUE_TODAY_MS - 1)
    await h.w.tick()
    expect(h.pipelines).toHaveBeenCalledTimes(1)
    h.advance(1)
    await h.w.tick()
    expect(h.pipelines).toHaveBeenCalledTimes(2)

    const o = setup()
    o.set([p])
    o.w.watch(sub(p.id), false)
    await o.w.tick()
    o.advance(OTHER_MS - 1)
    await o.w.tick()
    expect(o.pipelines).toHaveBeenCalledTimes(1)
    o.advance(1)
    await o.w.tick()
    expect(o.pipelines).toHaveBeenCalledTimes(2)
  })
  it('unwatch stops polling', async () => {
    const h = setup()
    const p = running()
    h.set([p])
    h.w.watch(sub(p.id), true)
    h.w.unwatch(sub(p.id))
    await h.w.tick()
    expect(h.pipelines).not.toHaveBeenCalled()
  })
  it('one call per project however many pipelines it watches', async () => {
    const h = setup()
    const p = running()
    h.set([p, { ...p, id: p.id + 1 }])
    h.w.watch(sub(p.id), true)
    h.w.watch(sub(p.id + 1), true)
    await h.w.tick()
    expect(h.pipelines).toHaveBeenCalledTimes(1)
    expect(idsOf(h.pipelines)).toEqual([p.id, p.id + 1])
  })
  it('a schedule watches the latest pipeline of that schedule', async () => {
    const h = setup()
    const p = running()
    h.get.mockResolvedValueOnce([{ id: p.id }])
    h.set([p])
    h.w.watch({ type: 'schedule', project: P, id: 7 }, true)
    await h.w.tick()
    expect(argOf(h.get, 0)).toContain('/pipeline_schedules/7/pipelines?per_page=1&sort=desc')
    expect(idsOf(h.pipelines)).toEqual([p.id])
  })
  it('emits the failure once, on the change', async () => {
    const h = setup()
    const p = running()
    h.set([p])
    h.w.watch(sub(p.id), true)
    await h.w.tick()
    expect(h.signals).toEqual([])
    h.set([failedNow()])
    h.advance(DUE_TODAY_MS)
    await h.w.tick()
    expect(h.signals.map((s) => s.kind).sort()).toEqual(['pipelineFailed', 'pipelineFinished'])
    h.advance(DUE_TODAY_MS)
    await h.w.tick()
    expect(h.signals).toHaveLength(2)
  })
  it('a failing glab backs off from 60 s, doubling to 10 min, and says unknown once when due today', async () => {
    const h = setup()
    const p = running()
    h.setFail(true)
    h.w.watch(sub(p.id), true)
    await h.w.tick()
    expect(h.signals).toHaveLength(1)
    expect(h.signals[0]).toMatchObject({ kind: 'goalItemChanged', baseImportance: 'important', facts: { unknown: true } })
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      const before = h.pipelines.mock.calls.length
      let waited = 0
      while (h.pipelines.mock.calls.length === before) {
        h.advance(30_000)
        waited += 30_000
        await h.w.tick()
      }
      waits.push(waited)
    }
    expect(waits).toEqual([60_000, 120_000, 240_000, 480_000, 600_000, 600_000])
    expect(h.signals).toHaveLength(1)
  })
  it('an item not due today fails quietly', async () => {
    const h = setup()
    h.setFail(true)
    h.w.watch(sub(1), false)
    await h.w.tick()
    expect(h.signals).toEqual([])
  })
  it('settle polls every project once and emits only changes from the state before', async () => {
    const h = setup()
    const p = running()
    h.set([p])
    h.w.watch(sub(p.id), false)
    await h.w.tick()
    h.set([failedNow()])
    await h.w.settle()
    expect(h.pipelines).toHaveBeenCalledTimes(2)
    expect(h.signals.map((s) => s.kind).sort()).toEqual(['pipelineFailed', 'pipelineFinished'])
    await h.w.settle()
    expect(h.signals).toHaveLength(2)
  })
  it('a job the owner retried is reported as the owner\'s action', async () => {
    const h = setup({ owner: 'me' })
    const p = failedNow()
    h.set([p])
    h.w.watch(sub(p.id), true)
    await h.w.tick()
    const old = firstJob(p)
    h.set([{ ...p, status: 'running', finishedAt: null, jobs: [{ ...old, retried: true }, { ...old, id: old.id + 100, status: 'running', userName: 'me', retried: false }] }])
    h.advance(DUE_TODAY_MS)
    await h.w.tick()
    expect(h.actions).toEqual([expect.objectContaining({ kind: 'jobRetried', subject: { type: 'job', project: P, id: old.id + 100 } })])
  })
  it('does nothing while not allowed', async () => {
    let allowed = false
    const h = setup()
    const w = new PipelinesWatcher({ queue: { pipelines: h.pipelines, get: h.get }, baselines: new Baselines(() => Promise.resolve([[], []]), () => 0), sink: () => undefined, onUserAction: () => undefined, owner: () => null, now: () => 0, setTimer: () => 1, clearTimer: () => undefined, allowed: () => allowed })
    w.watch(sub(1), true)
    await w.tick()
    expect(h.pipelines).not.toHaveBeenCalled()
    allowed = true
    await w.tick()
    expect(h.pipelines).toHaveBeenCalled()
  })
})
