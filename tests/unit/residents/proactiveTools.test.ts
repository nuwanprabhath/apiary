import { describe, expect, it, vi } from 'vitest'
import type { NewOfferInput, Offer } from '@shared/domain/proactive'
import { asSessionId } from '@shared/domain/ids'
import type { GitlabReadRequest } from '@shared/gitlabReads'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'

const warn = vi.hoisted(() => vi.fn())
vi.mock('../../../src/main/log/logger', () => ({ log: { warn, info: () => {}, debug: () => {}, error: () => {} } }))

const SID = '11111111-1111-4111-8111-111111111111'
const stored: Offer = {
  id: 'o1', createdAt: 0, expiresAt: 1, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 1 },
  summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }], state: 'offered', chosen: null, answers: [], reports: [], autonomous: false,
}

function control(over: Partial<ProactiveControl> = {}) {
  return {
    gate: vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: true, offerId: null })),
    guard: vi.fn(async () => ({ ok: true as const, release: () => {}, slotId: 'slot-1' })),
    investigate: vi.fn(async (a: { slotId: string | null }) => ({ sessionId: 'inv-1', text: `Started an investigation (slot ${a.slotId ?? 'none'}).` })),
    offer: vi.fn((i: NewOfferInput): ReturnType<ProactiveControl['offer']> => ({ offer: { ...stored, ...i, id: 'o9' }, outcome: 'waiting' })),
    report: vi.fn((id: string) => (id === 'o1' ? 'Reported.' : `There is no offer ${id}.`)),
    list: vi.fn(() => [stored]),
    recent: vi.fn(() => [stored]),
    ciCard: vi.fn(async (): Promise<string | null> => 'Retried.'),
    gitlabRead: vi.fn(async () => '{}'),
    statusCommand: vi.fn(async () => ({ text: 'ran', isError: false })),
    goals: { all: () => [], track: vi.fn(), update: vi.fn(), watch: vi.fn() },
    remindAt: vi.fn(),
    routines: () => [],
    setRoutine: () => 'unexpected',
    reach: () => 'none' as const,
    logNotice: () => {},
    brief: vi.fn(() => Promise.resolve('')),
    ...over,
  } satisfies ProactiveControl
}
/** `origin` is what Regent's own turn started from; any other resident is on a person's request. */
function deps(c: ProactiveControl | null, driveOver: Partial<DeskControls['drive']> = {}, origin: ResidentTurnOrigin = 'proactive', kinds: Record<string, string> = { regent: 'regent', 'res-1': 'mr-desk' }, slackOver: Partial<DeskControls['slack']> = {}): ToolDeps {
  return {
    knowledge: null, session: (id) => (id === SID ? { title: 'T' } : null), openSession: () => {}, openTabs: () => [], focusedWindow: () => null,
    residents: { statusText: () => '', setAttention: () => {}, setActivity: () => {}, names: () => [{ id: 'regent', name: 'Regent', kindId: 'regent', state: 'idle', setupNeeded: null }, { id: 'res-1', name: 'MR desk', kindId: 'mr-desk', state: 'idle', setupNeeded: null }], ask: () => ({ id: 'res-1', name: 'MR desk' }), check: () => ({ id: 'res-1', name: 'MR desk' }), kindOf: (id) => kinds[id] ?? null, currentOrigin: (id) => (id === 'regent' ? origin : 'user') },
    ...(c === null ? {} : { proactive: () => c }),
    desk: () => ({
      drive: {
        folders: () => [], send: async () => 'sent' as const, sendToFork: async () => asSessionId(SID), isWatched: () => false, start: async () => ({ sessionId: asSessionId(SID), folderName: 'f' }),
        interrupt: () => {}, watch: () => {}, unwatch: () => {}, watching: () => [], unreceived: () => [], answerPrompt: async () => '', ...driveOver,
      },
      slack: { post: async () => {}, newThread: async () => '1700000001.000001', offerAntLogin: async () => true, finish: async () => {}, openTasks: () => [], addResident: () => {}, servesOpenTask: () => false, servesTask: () => false, servesSession: () => false, ...slackOver },
    }),
  }
}
const ALL = toolsFor(['proactive.offer', 'gitlab.read', 'gitlab.ci', 'sessions.drive', 'residents.delegate', 'slack.post'])
const call = (name: string, args: unknown, d: ToolDeps) => {
  const t = ALL.find((x) => x.name === name)
  if (t === undefined) throw new Error(`no tool ${name}`)
  return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, d)
}
const good = { group: 'ciWrite', importance: 'minor', subject: { type: 'job', project: 'g/p', id: 1 }, summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }] }

describe('proactive tools', () => {
  it('offer validates choices and group, and returns the id', async () => {
    const c = control()
    expect(await call('offer', good, deps(c))).toEqual({ text: "Offered o9. It is waiting for the owner's answer.", isError: false })
    expect((await call('offer', { ...good, choices: [] }, deps(c))).isError).toBe(true)
    expect((await call('offer', { ...good, choices: Array(4).fill(good.choices[0]) }, deps(c))).isError).toBe(true)
    expect((await call('offer', { ...good, group: 'nope' }, deps(c))).isError).toBe(true)
    expect(c.offer).toHaveBeenCalledTimes(1)
  })
  it('report_offer on an unknown id is an error', async () => {
    const c = control()
    expect((await call('report_offer', { offerId: 'zz', text: 'x' }, deps(c))).isError).toBe(true)
    expect((await call('report_offer', { offerId: 'o1', text: 'x' }, deps(c))).isError).toBe(false)
  })
  it('list_offers lists a line per offer', async () => {
    expect((await call('list_offers', {}, deps(control()))).text).toContain('o1')
  })
  it('ci_job with no proactive dep says proactive mode is off', async () => {
    const r = await call('ci_job', { op: 'retry', project: 'g/p', jobId: 1 }, deps(null))
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/proactive mode is off/i)
  })
  it('ci_job in the person\'s own turn shows the card through ciJobs, whether proactive mode is on or off, and never the gate', async () => {
    const c = control()
    for (const control of [c, null]) {
      const run = vi.fn(async (_id: string, _op: string, _project: string, _jobId: number): Promise<string | null> => 'Retried.')
      for (const origin of ['user', 'slack'] as const) {
        const d: ToolDeps = { ...deps(control, {}, origin), ciJobs: () => ({ run }) }
        expect(await call('ci_job', { op: 'retry', project: 'g/p', jobId: 1 }, d)).toEqual({ text: 'Retried.', isError: false })
      }
      expect(run.mock.calls).toEqual([['regent', 'retry', 'g/p', 1], ['regent', 'retry', 'g/p', 1]])
    }
    expect(c.gate).not.toHaveBeenCalled()
    expect(c.ciCard).not.toHaveBeenCalled()
  })
  it('ci_job in the person\'s own turn: a no on the card runs nothing and says so; with no CI wiring it says so', async () => {
    const d: ToolDeps = { ...deps(null, {}, 'user'), ciJobs: () => ({ run: async () => null }) }
    expect(await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 1 }, d)).toEqual({ text: 'The user said no. Nothing was done.', isError: false })
    expect((await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 1 }, deps(null, {}, 'user'))).isError).toBe(true)
  })
  it('ci_job in a proactive turn needs the gate, and skips the card when allowed', async () => {
    const refused = control({ gate: () => ({ ok: false, why: 'Make an offer first.' }) })
    expect(await call('ci_job', { op: 'retry', project: 'g/p', jobId: 1 }, deps(refused))).toEqual({ text: 'Make an offer first.', isError: true })
    const spent = control({ gate: () => ({ ok: true, offerId: 'o1' }) })
    await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 2, offerId: 'o1' }, deps(spent))
    expect(spent.ciCard).toHaveBeenCalledWith('cancel', 'g/p', 2, true)
    const byRule = control()
    await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 2 }, deps(byRule))
    expect(byRule.ciCard).toHaveBeenCalledWith('cancel', 'g/p', 2, true)
    expect(byRule.guard).toHaveBeenCalledWith({ kind: 'ciJob', op: 'cancel', project: 'g/p', jobId: 2 }, null)
  })
  it('gitlab_read tells the control which turn asks, so it can hold a proactive read to the watching consent', async () => {
    const read = vi.fn(async (_ask: GitlabReadRequest, _origin: ResidentTurnOrigin) => '{}')
    const c = control({ gitlabRead: read })
    await call('gitlab_read', { path: '/projects/12/runners' }, deps(c))
    await call('gitlab_read', { path: '/projects/12/runners' }, deps(c, {}, 'user'))
    const ask = { path: '/projects/12/runners', fromLine: null, search: null, fields: null, maxChars: null }
    expect(read.mock.calls).toEqual([[ask, 'proactive'], [ask, 'user']])
  })

  it('slack_post and finish_task are refused in a proactive turn, and still work on the person\'s request', async () => {
    const post = vi.fn(async () => {})
    const withPost = (origin: ResidentTurnOrigin): ToolDeps => {
      const d = deps(control(), {}, origin)
      const desk = d.desk?.()
      return { ...d, desk: () => (desk === undefined || desk === null ? null : { ...desk, slack: { ...desk.slack, post, finish: post } }) }
    }
    const slackTools = toolsFor(['slack.post'])
    const run = (name: string, args: unknown, d: ToolDeps) => slackTools.find((t) => t.name === name)?.call(args, { residentId: 'regent', space: {} as ResidentSpace }, d)
    for (const [name, args] of [['slack_post', { taskId: '1700000000.123456', text: 'hi' }], ['finish_task', { taskId: '1700000000.123456', summary: 'done' }]] as const) {
      expect(await run(name, args, withPost('proactive'))).toMatchObject({ isError: true })
      expect(post).not.toHaveBeenCalled()
      expect(await run(name, args, withPost('slack'))).toMatchObject({ isError: false })
      post.mockClear()
    }
  })

  it('gitlab_read allows only the listed paths and never a method', async () => {
    const c = control()
    for (const p of ['/projects/12/pipelines', '/projects/g%2Fp/pipelines/5/jobs', '/projects/g%2Fsub%2Fp/runners', '/projects/g%2fp/jobs/3','/projects/12/jobs/3', '/projects/12/pipeline_schedules/4/pipelines', '/projects/12/runners', '/projects/12/merge_requests/9']) {
      expect((await call('gitlab_read', { path: p }, deps(c))).isError).toBe(false)
    }
    for (const p of ['/projects/12/jobs/3/retry', '/user', '/projects/12/pipelines/../../user', '/projects/12/variables', '/projects/12/repository/files/..%2F..%2Fx/raw']) {
      expect((await call('gitlab_read', { path: p }, deps(c))).isError).toBe(true)
    }
    expect((await call('gitlab_read', { path: '/projects/12/runners', method: 'POST' }, deps(c))).isError).toBe(true)
    expect((await call('gitlab_read', { path: '/projects/12/runners', '-X': 'DELETE' }, deps(c))).isError).toBe(true)
  })
  it('send_to_session in a proactive turn without an approved offer returns the gate sentence', async () => {
    const c = control({ gate: () => ({ ok: false, why: 'Not allowed without a yes.' }) })
    const r = await call('send_to_session', { sessionId: SID, text: 'go' }, deps(c))
    expect(r).toEqual({ text: 'Not allowed without a yes.', isError: true })
  })
  const WRITES: [string, Record<string, unknown>, unknown][] = [
    ['send_to_session', { sessionId: SID, text: 'go' }, { kind: 'sendToSession', sessionId: SID, message: 'go' }],
    ['start_session', { folderId: 'f', text: 'look', investigate: true }, { kind: 'startSession', folderId: 'f', message: 'look', investigate: true }],
    ['interrupt_session', { sessionId: SID }, { kind: 'sendToSession', sessionId: SID, message: '<interrupt>' }],
    ['ask_resident', { name: 'mr desk', text: 'hi' }, { kind: 'askResident', residentId: 'res-1', message: 'hi' }],
    ['run_resident_check', { name: 'MR desk' }, { kind: 'askResident', residentId: 'res-1', message: '<run check>' }],
  ]
  it.each(WRITES)('%s is refused with the gate sentence and allowed when the gate says yes', async (name, args, action) => {
    const refused = control({ gate: vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: false, why: 'No yes yet.' })) })
    expect(await call(name, { ...args, offerId: 'o1' }, deps(refused))).toEqual({ text: 'No yes yet.', isError: true })
    expect(refused.gate).toHaveBeenCalledWith({ action, offerId: 'o1', origin: 'proactive' })
    const allowed = control()
    expect((await call(name, args, deps(allowed))).isError).toBe(false)
    expect(allowed.gate).toHaveBeenCalledWith({ action, offerId: null, origin: 'proactive' })
  })
  it('a spent approval is reported when the body fails or throws, and on success', async () => {
    const spent = (over: Partial<ProactiveControl> = {}) => control({ gate: () => ({ ok: true, offerId: 'o1' }), ...over })
    const unknown = spent()
    expect((await call('send_to_session', { sessionId: 'nope', text: 'go', offerId: 'o1' }, deps(unknown))).isError).toBe(true)
    expect(unknown.report).toHaveBeenCalledWith('o1', expect.stringMatching(/^Could not act: .*Unknown session/))
    const throwing = spent()
    const r = await call('start_session', { folderId: 'f', text: 'x', offerId: 'o1' }, deps(throwing, { start: async () => { throw new Error('no folder') } }))
    expect(r.isError).toBe(true)
    expect(throwing.report).toHaveBeenCalledWith('o1', 'Could not act: no folder')
    const fine = spent()
    expect((await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, deps(fine))).isError).toBe(false)
    expect(fine.report).toHaveBeenCalledWith('o1', expect.stringMatching(/^Done: /))
    const ungated = control()
    await call('send_to_session', { sessionId: 'nope', text: 'go' }, deps(ungated))
    expect(ungated.report).not.toHaveBeenCalled()
  })
  it('a write the guard refuses never runs, and the spent offer hears why', async () => {
    const send = vi.fn(async () => 'sent' as const)
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }), guard: vi.fn(async () => ({ ok: false as const, why: 'Daily limit of 1 actions without asking reached.', settled: false })) })
    const r = await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, deps(c, { send }))
    expect(r).toEqual({ text: 'Daily limit of 1 actions without asking reached.', isError: true })
    expect(send).not.toHaveBeenCalled()
    expect(c.report).toHaveBeenCalledWith('o1', 'Could not act: Daily limit of 1 actions without asking reached.')
  })
  it('the guard gets the action and the spent offer, and gives its caps back when the write fails', async () => {
    const release = vi.fn()
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }), guard: vi.fn(async () => ({ ok: true as const, release, slotId: 'o1' })) })
    await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, deps(c))
    expect(c.guard).toHaveBeenCalledWith({ kind: 'sendToSession', sessionId: SID, message: 'go' }, 'o1')
    expect(release).not.toHaveBeenCalled()
    await call('send_to_session', { sessionId: 'nope', text: 'go', offerId: 'o1' }, deps(c))
    expect(release).toHaveBeenCalledTimes(1)
  })
  it('start_session with investigate: true goes only through the investigation start, under the guard\'s slot', async () => {
    const start = vi.fn(async () => ({ sessionId: asSessionId(SID), folderName: 'f' }))
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }), guard: vi.fn(async () => ({ ok: true as const, release: () => {}, slotId: 'o1' })) })
    const r = await call('start_session', { folderId: 'f', text: 'look', investigate: true, offerId: 'o1' }, deps(c, { start }))
    expect(r).toEqual({ text: 'Started an investigation (slot o1).', isError: false })
    expect(c.investigate).toHaveBeenCalledWith({ folderId: 'f', message: 'look', worktree: null, slotId: 'o1' })
    expect(start).not.toHaveBeenCalled()
    // A person's own request takes no slot, and still starts restricted.
    const own = control()
    await call('start_session', { folderId: 'f', text: 'look', investigate: true }, deps(own, { start }, 'user'))
    expect(own.investigate).toHaveBeenCalledWith(expect.objectContaining({ slotId: null }))
    expect(start).not.toHaveBeenCalled()
  })
  it('start_session with investigate: true is refused, never started plainly, when investigations cannot start', async () => {
    const start = vi.fn(async () => ({ sessionId: asSessionId(SID), folderName: 'f' }))
    const none = control({ investigate: vi.fn(async () => { throw new Error('Investigations are not available here, so no session was started.') }) })
    const r = await call('start_session', { folderId: 'f', text: 'look', investigate: true }, deps(none, { start }))
    expect(r).toEqual({ text: 'Investigations are not available here, so no session was started.', isError: true })
    const off = await call('start_session', { folderId: 'f', text: 'look', investigate: true }, deps(null, { start }, 'user'))
    expect(off.isError).toBe(true)
    expect(start).not.toHaveBeenCalled()
    expect((await call('start_session', { folderId: 'f', text: 'look', investigate: true, taskId: '1700000000.123456' }, deps(control(), { start }, 'user'))).text).toMatch(/not tied to a Slack task/)
  })
  it('a person\'s own request is not held to the executor\'s caps', async () => {
    const c = control()
    expect((await call('send_to_session', { sessionId: SID, text: 'go' }, deps(c, {}, 'user'))).isError).toBe(false)
    expect(c.guard).not.toHaveBeenCalled()
  })
  it.each(['proactive', 'own', 'cycle', 'note'] as const)('with proactive mode off, a write from a %s turn is refused', async (origin) => {
    const base = deps(null)
    const off: ToolDeps = { ...base, residents: { ...base.residents, currentOrigin: () => origin } }
    expect(await call('send_to_session', { sessionId: SID, text: 'go' }, off)).toEqual({ text: expect.stringMatching(/proactive mode is off/i) as string, isError: true })
  })
  it.each(['user', 'slack'] as const)('with proactive mode off, a write from a %s turn still runs', async (origin) => {
    const base = deps(null)
    const off: ToolDeps = { ...base, residents: { ...base.residents, currentOrigin: () => origin } }
    expect((await call('send_to_session', { sessionId: SID, text: 'go' }, off)).isError).toBe(false)
  })
  it('a refusal that already settled the offer is not reported again', async () => {
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }), guard: vi.fn(async () => ({ ok: false as const, why: 'The job is gone.', settled: true })) })
    expect(await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, deps(c))).toEqual({ text: 'The job is gone.', isError: true })
    expect(c.report).not.toHaveBeenCalled()
  })
  it('a data resident\'s write is not held by Regent\'s proactive turn, and Regent\'s own still is', async () => {
    const c = control({ gate: vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: false, why: 'Make an offer first.' })) })
    const t = ALL.find((x) => x.name === 'send_to_session')
    if (t === undefined) throw new Error('no send_to_session')
    const asMrDesk = await t.call({ sessionId: SID, text: 'go' }, { residentId: 'res-1', space: {} as ResidentSpace }, deps(c))
    expect(asMrDesk.isError).toBe(false)
    expect(c.gate).not.toHaveBeenCalled()
    expect(await call('send_to_session', { sessionId: SID, text: 'go' }, deps(c))).toEqual({ text: 'Make an offer first.', isError: true })
    expect(c.gate).toHaveBeenCalledWith(expect.objectContaining({ origin: 'proactive' }))
  })
  it('a Regent turned off mid-turn (no longer listed) is still gated, and a caller nobody knows is refused', async () => {
    const send = vi.fn(async () => 'sent' as const)
    const c = control({ gate: vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: false, why: 'Shadow mode is on.' })) })
    const base = deps(c, { send })
    const disabled: ToolDeps = { ...base, residents: { ...base.residents, names: () => [] } }
    expect(await call('send_to_session', { sessionId: SID, text: 'go' }, disabled)).toEqual({ text: 'Shadow mode is on.', isError: true })
    expect(await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 2 }, disabled)).toEqual({ text: 'Shadow mode is on.', isError: true })
    expect(send).not.toHaveBeenCalled()
    const stranger = deps(c, { send }, 'proactive', {})
    expect(await call('send_to_session', { sessionId: SID, text: 'go' }, stranger)).toEqual({ text: expect.stringMatching(/could not be tied to a resident/) as string, isError: true })
    expect((await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 2 }, stranger)).isError).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })
  it('caps the report text at 500 characters', async () => {
    const report = vi.fn((_id: string, _text: string) => 'Reported.')
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }), report })
    await call('start_session', { folderId: 'f', text: 'x', offerId: 'o1' }, deps(c, { start: async () => ({ sessionId: asSessionId(SID), folderName: 'n'.repeat(900) }) }))
    const text = report.mock.calls[0]?.[1] ?? ''
    expect(text.length).toBe(500)
    expect(text.endsWith('…')).toBe(true)
  })
  it('a throw reading the desk is reported, and a failing report never turns success into failure', async () => {
    const c = control({ gate: () => ({ ok: true, offerId: 'o1' }) })
    const brokenDesk: ToolDeps = { ...deps(c), desk: () => { throw new Error('desk down') } }
    expect((await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, brokenDesk)).isError).toBe(true)
    expect(c.report).toHaveBeenCalledWith('o1', 'Could not act: desk down')
    const failing = control({ gate: () => ({ ok: true, offerId: 'o1' }), report: vi.fn((): string => { throw new Error('store full') }) })
    expect(await call('send_to_session', { sessionId: SID, text: 'go', offerId: 'o1' }, deps(failing))).toMatchObject({ isError: false })
    expect(failing.report).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('proactive', expect.any(String), expect.objectContaining({ error: 'store full' }))
  })
  it('start_session gates on the worktree it will create', async () => {
    const c = control()
    await call('start_session', { folderId: 'f', text: 'x', worktree: { name: 'w', branch: 'b', newBranch: false } }, deps(c))
    expect(c.gate).toHaveBeenCalledWith({
      action: { kind: 'startSession', folderId: 'f', message: 'x', investigate: false, worktree: { name: 'w', branch: 'b' } }, offerId: null, origin: 'proactive',
    })
  })
  it('gitlab_read refuses encoded dots and a percent in the project segment', async () => {
    const c = control()
    for (const p of ['/projects/g%2F../runners', '/projects/g%2Fp%2F/runners', '/projects/g%20p/runners', '/projects/%252e%252e/runners', '/projects/%2e%2e/runners', '/projects/12%2E/runners', '/projects/g%2Fp/jobs/%2e', '/projects/12/runners%']) {
      expect((await call('gitlab_read', { path: p }, deps(c))).isError).toBe(true)
    }
    expect(c.gitlabRead).not.toHaveBeenCalled()
  })

  describe('a Slack task\'s own outputs, whatever the turn origin', () => {
    const TASK = '1700000000.123456'
    const kinds = { regent: 'regent' }
    const serving = { servesTask: (t: string) => t === TASK, servesSession: (s: string) => s === SID }
    const posted = vi.fn(async () => {})
    it('slack_post and finish_task for an open served task run in a proactive turn', async () => {
      const d = deps(control(), {}, 'proactive', kinds, { ...serving, post: posted, finish: posted })
      expect(await call('slack_post', { taskId: TASK, text: 'hi' }, d)).toEqual({ text: 'Posted.', isError: false })
      expect((await call('finish_task', { taskId: TASK, summary: 'done' }, d)).text).toBe('Task finished. A reply in the thread reopens it.')
    })
    it('slack_post for a task not open or not served is still refused as a proactive turn', async () => {
      const r = await call('slack_post', { taskId: '1700000000.999999', text: 'hi' }, deps(control(), {}, 'proactive', kinds, serving))
      expect(r).toEqual({ text: 'A proactive turn does not post to Slack: offer, and Apiary reaches the owner with it.', isError: true })
    })
    it('send_to_session and interrupt_session on a served task\'s session skip the gate, in a note turn too', async () => {
      const gate = vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: false, why: 'Shadow mode is on.' }))
      const send = vi.fn(async () => 'sent' as const)
      const d = deps(control({ gate }), { send }, 'note', kinds, serving)
      expect((await call('send_to_session', { sessionId: SID, text: 'go' }, d)).isError).toBe(false)
      expect((await call('interrupt_session', { sessionId: SID }, d)).isError).toBe(false)
      expect(send).toHaveBeenCalled()
      expect(gate).not.toHaveBeenCalled()
    })
    it('a session with no open task is still gated', async () => {
      const gate = vi.fn((): ReturnType<ProactiveControl['gate']> => ({ ok: false, why: 'Shadow mode is on.' }))
      const r = await call('send_to_session', { sessionId: SID, text: 'go' }, deps(control({ gate }), {}, 'note', kinds))
      expect(r).toEqual({ text: 'Shadow mode is on.', isError: true })
    })
  })
})
