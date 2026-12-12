import { describe, expect, it, vi } from 'vitest'
import type { Signal } from '@shared/domain/proactive'
import { SessionsWatcher, type SessionsWatcherDeps } from '../../../src/main/proactive/watchers/sessions'

type FollowUp = Awaited<ReturnType<SessionsWatcherDeps['mrFollowUp']>>
function setup(followUp: FollowUp = { descriptionHasPipeline: true, draftsMentionPipeline: true, reviewerAskedForPipeline: false }) {
  const signals: Signal[] = []
  const watchPipeline = vi.fn()
  const mrFollowUp = vi.fn(() => Promise.resolve(followUp))
  const w = new SessionsWatcher({ sink: (s) => signals.push(s), now: () => 1000, watchPipeline, mrFollowUp })
  return { w, signals, watchPipeline, mrFollowUp }
}
const turn = (text: string, toolInputs: string[] = []) => ({ sessionId: 's1', at: 5, text, toolInputs, durationMs: 10 })

describe('SessionsWatcher', () => {
  it('emits one sessionQuestion with the last paragraph as untrusted text', () => {
    const { w, signals } = setup()
    w.onTurnEnded(turn(`Earlier paragraph about the plan.\n\n${'x'.repeat(2000)} Should I fix it?`))
    expect(signals).toHaveLength(1)
    expect(signals[0]?.untrustedText?.startsWith('xxxx')).toBe(true)
    expect(signals[0]?.untrustedText).not.toContain('Earlier paragraph')
    expect(signals[0]).toMatchObject({ kind: 'sessionQuestion', subject: { type: 'session', id: 's1' }, facts: { asks: true } })
    expect(signals[0]?.untrustedText?.length).toBeLessThanOrEqual(1200)
  })
  it('stays silent for a finished turn and watches a named pipeline', () => {
    const { w, signals, watchPipeline } = setup()
    w.onTurnEnded(turn('Done. See https://gitlab.com/g/p/-/pipelines/42'))
    expect(signals).toEqual([])
    expect(watchPipeline).toHaveBeenCalledWith('s1', { project: 'g/p', id: 42 })
  })
  it('passes a pipeline named without a project through with a null project', () => {
    const { w, watchPipeline } = setup()
    w.onTurnEnded(turn('Started it.', ['Created pipeline (id: 987654)']))
    expect(watchPipeline).toHaveBeenCalledWith('s1', { project: null, id: 987654 })
  })
  it('emits pipelineNotFollowedUp only when a follow-up is missing', async () => {
    const missing = setup({ descriptionHasPipeline: false, draftsMentionPipeline: true, reviewerAskedForPipeline: false })
    await missing.w.onPipelineFinished({ sessionId: 's1', project: 'g/p', pipelineId: 42, mrIid: 7 })
    expect(missing.signals).toHaveLength(1)
    expect(missing.signals[0]).toMatchObject({ kind: 'pipelineNotFollowedUp', facts: { descriptionHasPipeline: false, draftsMentionPipeline: true, reviewerAskedForPipeline: false } })
    const done = setup()
    await done.w.onPipelineFinished({ sessionId: 's1', project: 'g/p', pipelineId: 42, mrIid: 7 })
    expect(done.signals).toEqual([])
    const none = setup()
    await none.w.onPipelineFinished({ sessionId: 's1', project: 'g/p', pipelineId: 42, mrIid: null })
    expect(none.mrFollowUp).not.toHaveBeenCalled()
  })
  it('emits sessionDied only mid-turn', () => {
    const { w, signals } = setup()
    w.onDied({ sessionId: 's1', at: 1, midTurn: false })
    expect(signals).toEqual([])
    w.onDied({ sessionId: 's1', at: 1, midTurn: true })
    expect(signals[0]).toMatchObject({ kind: 'sessionDied' })
  })
  it('emits sessionStalled once per turn past max(2 x usual, 10 min)', () => {
    const { w, signals } = setup()
    const min = 60_000
    const base = { sessionId: 's1', startedAt: 0, lastOutputAt: 0, usualMs: 3 * min }
    w.onTurnRunning({ ...base, now: 9 * min })
    expect(signals).toEqual([])
    w.onTurnRunning({ ...base, now: 11 * min })
    w.onTurnRunning({ ...base, now: 12 * min })
    expect(signals).toHaveLength(1)
    expect(signals[0]?.kind).toBe('sessionStalled')
    w.onTurnRunning({ ...base, startedAt: 5, now: 30 * min })
    expect(signals).toHaveLength(2)
    const long = setup()
    long.w.onTurnRunning({ ...base, usualMs: 8 * min, now: 15 * min })
    expect(long.signals).toEqual([])
  })
})
