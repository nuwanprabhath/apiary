import { describe, expect, it } from 'vitest'
import {
  ACTION_GROUPS, FAILURE_KINDS, FINAL_OFFER_STATES, IMPORTANCES, isActionGroup, isFailureKind, isOfferAction, isOfferAnswer, isSubjectRef, subjectKey,
  type Decision, type GatedCall, type NewOfferInput, type Presence, type Signal, type SubjectRef,
} from '@shared/domain/proactive'
import { MORNING_TRIAGE_TEMPLATE, PROACTIVE_DEFAULTS, isProactiveSettings } from '@shared/settings/proactiveSettings'
import type {
  ActionRunner, CheckBacks, GlabRunner, GoalBoard, PipelineReads, PresenceSource, SessionReads, SignalSink,
} from '../../../src/main/proactive/ports'

describe('proactive ports', () => {
  it('each port can be filled by a plain object, so a later part is built against these shapes', async () => {
    const heard: string[] = []
    const sink: SignalSink = (s) => { heard.push(s.id) }
    const glab: GlabRunner = { graphql: async () => ({}), get: async () => ({}), ciJob: async (op, project, id) => `${op} ${project} ${String(id)}` }
    const reads: PipelineReads = { job: async () => null }
    const sessions: SessionReads = { exists: () => false, lastTurnAt: () => null }
    const runner: ActionRunner = { run: async (a) => a.kind }
    const checkBacks: CheckBacks = { add: (at, about) => ({ id: 'c1', at, about }), list: () => [] }
    const board: GoalBoard = { all: () => [], watched: () => [] }
    sink({ id: 's1', kind: 'reviewDue', at: 1, subject: { type: 'routine', id: 'r' }, baseImportance: 'minor', facts: {} })
    expect(heard).toEqual(['s1'])
    expect(await glab.ciJob('retry', 'g/p', 3)).toBe('retry g/p 3')
    expect(await reads.job('g/p', 1)).toBeNull()
    expect(sessions.exists('x')).toBe(false)
    expect(await runner.run({ kind: 'askResident', residentId: 'r', message: 'm' }, {} as never)).toBe('askResident')
    expect(checkBacks.add(5, 'later').id).toBe('c1')
    expect(board.all()).toEqual([])
  })
})

describe('proactive domain', () => {
  it('subjectKey is distinct for every subject type', () => {
    const subjects: SubjectRef[] = [
      { type: 'session', id: '1' }, { type: 'pipeline', project: 'g/p', id: 1 }, { type: 'job', project: 'g/p', id: 1 },
      { type: 'schedule', project: 'g/p', id: 1 }, { type: 'mr', project: 'g/p', iid: 1 }, { type: 'routine', id: '1' }, { type: 'checkBack', id: '1' },
    ]
    expect(new Set(subjects.map(subjectKey)).size).toBe(subjects.length)
  })
  it('an answer accepts choice 2 and refuses choice 3', () => {
    expect(isOfferAnswer({ kind: 'choice', index: 2 })).toBe(true)
    expect(isOfferAnswer({ kind: 'choice', index: 3 })).toBe(false)
    expect(isOfferAnswer({ kind: 'edit', text: '' })).toBe(false)
  })
  it('the defaults are valid and a bad wait is not', () => {
    expect(isProactiveSettings(PROACTIVE_DEFAULTS)).toBe(true)
    expect(isProactiveSettings({ ...PROACTIVE_DEFAULTS, unseenWaitMinutes: 0 })).toBe(false)
  })
  it('element guards accept what the types describe and refuse the rest', () => {
    expect(isSubjectRef({ type: 'mr', project: 'g/p', iid: 4 })).toBe(true)
    expect(isSubjectRef({ type: 'mr', project: 'g/p' })).toBe(false)
    expect(isOfferAction({ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 })).toBe(true)
    expect(isOfferAction({ kind: 'ciJob', op: 'delete', project: 'g/p', jobId: 7 })).toBe(false)
    expect(IMPORTANCES).toEqual(['minor', 'important', 'urgent'])
    expect(ACTION_GROUPS.every(isActionGroup)).toBe(true)
    expect(isActionGroup('merge')).toBe(false)
    expect(FAILURE_KINDS.every(isFailureKind)).toBe(true)
    expect(isFailureKind('flaky')).toBe(false)
  })
  it('a final offer state is never open', () => {
    expect(FINAL_OFFER_STATES).not.toContain('offered')
    expect(FINAL_OFFER_STATES).not.toContain('approved')
  })
  it('a signal carries facts, and its text is optional and separate', () => {
    const signal: Signal = { id: 's1', kind: 'pipelineFailed', at: 1, subject: { type: 'pipeline', project: 'g/p', id: 9 }, baseImportance: 'important', facts: { failed: 2 } }
    const call: GatedCall = { action: { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }, offerId: null, origin: 'proactive' }
    const input: NewOfferInput = { group: 'ciWrite', importance: 'minor', subject: signal.subject, summary: 's', why: 'w', choices: [call.action], signalIds: [signal.id] }
    const decision: Decision = { route: 'wake', reach: 'slack', why: 'away' }
    const presence: Presence = { kind: 'away', sinceMs: 5, reason: 'idle' }
    const source: PresenceSource = () => presence
    expect(signal.untrustedText).toBeUndefined()
    expect([input.choices.length, decision.route, source().kind]).toEqual([1, 'wake', 'away'])
  })
  it('the morning triage template is what the routine starts from', () => {
    const triage = PROACTIVE_DEFAULTS.routines.find((r) => r.builtin === 'morningTriage')
    expect(triage?.instructions).toBe(MORNING_TRIAGE_TEMPLATE)
    expect(triage?.enabled).toBe(false)
  })
  it('proactive is off and shadow on by default, every group asking', () => {
    expect(PROACTIVE_DEFAULTS.enabled).toBe(false)
    expect(PROACTIVE_DEFAULTS.shadow).toBe(true)
    expect(Object.values(PROACTIVE_DEFAULTS.groups).every((m) => m === 'ask')).toBe(true)
  })
})
