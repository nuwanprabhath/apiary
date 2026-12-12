import { describe, expect, it, vi } from 'vitest'
import type { NewOfferInput, Offer } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ProactiveControl, ToolDeps } from '../../../src/main/residents/mcp/toolKit'

const SID = '11111111-1111-4111-8111-111111111111'
const stored: Offer = {
  id: 'o1', createdAt: 0, expiresAt: 1, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 1 },
  summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }], state: 'offered', chosen: null, answers: [], reports: [], autonomous: false,
}

function control(over: Partial<ProactiveControl> = {}) {
  return {
    gate: vi.fn((): { ok: true } | { ok: false; why: string } => ({ ok: true })),
    offer: vi.fn((i: NewOfferInput): Offer => ({ ...stored, ...i, id: 'o9' })),
    report: vi.fn((id: string) => (id === 'o1' ? 'Reported.' : `There is no offer ${id}.`)),
    list: vi.fn(() => [stored]),
    ciCard: vi.fn(async (): Promise<string | null> => 'Retried.'),
    gitlabRead: vi.fn(async () => '{}'),
    turnOrigin: vi.fn((): ReturnType<ProactiveControl['turnOrigin']> => 'proactive'),
    ...over,
  } satisfies ProactiveControl
}
function deps(c: ProactiveControl | null): ToolDeps {
  return {
    knowledge: null, session: (id) => (id === SID ? { title: 'T' } : null), openSession: () => {}, openTabs: () => [], focusedWindow: () => null,
    residents: { statusText: () => '', setAttention: () => {}, setActivity: () => {}, names: () => [], ask: () => ({ id: 'm', name: 'M' }), check: () => ({ id: 'm', name: 'M' }) },
    ...(c === null ? {} : { proactive: () => c }),
  }
}
const ALL = toolsFor(['proactive.offer', 'gitlab.read', 'gitlab.ci', 'sessions.drive', 'residents.delegate'])
const call = (name: string, args: unknown, d: ToolDeps) => {
  const t = ALL.find((x) => x.name === name)
  if (t === undefined) throw new Error(`no tool ${name}`)
  return t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, d)
}
const good = { group: 'ciWrite', importance: 'minor', subject: { type: 'job', project: 'g/p', id: 1 }, summary: 's', why: 'w', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }] }

describe('proactive tools', () => {
  it('offer validates choices and group, and returns the id', async () => {
    const c = control()
    expect(await call('offer', good, deps(c))).toEqual({ text: 'Offered o9.', isError: false })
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
  it('ci_job in a reactive turn calls ciCard and returns its result', async () => {
    const c = control({ turnOrigin: () => 'user' })
    expect(await call('ci_job', { op: 'retry', project: 'g/p', jobId: 1 }, deps(c))).toEqual({ text: 'Retried.', isError: false })
    expect(c.ciCard).toHaveBeenCalledWith('retry', 'g/p', 1, false)
  })
  it('ci_job in a proactive turn needs the gate, and skips the card when allowed', async () => {
    const refused = control({ gate: () => ({ ok: false, why: 'Make an offer first.' }) })
    expect(await call('ci_job', { op: 'retry', project: 'g/p', jobId: 1 }, deps(refused))).toEqual({ text: 'Make an offer first.', isError: true })
    const c = control()
    await call('ci_job', { op: 'cancel', project: 'g/p', jobId: 2, offerId: 'o1' }, deps(c))
    expect(c.ciCard).toHaveBeenCalledWith('cancel', 'g/p', 2, true)
  })
  it('gitlab_read allows only the listed paths and never a method', async () => {
    const c = control()
    for (const p of ['/projects/12/pipelines', '/projects/g%2Fp/pipelines/5/jobs', '/projects/12/jobs/3', '/projects/12/pipeline_schedules/4/pipelines', '/projects/12/runners', '/projects/12/merge_requests/9']) {
      expect((await call('gitlab_read', { path: p }, deps(c))).isError).toBe(false)
    }
    for (const p of ['/projects/12/jobs/3/retry', '/user', '/projects/12/pipelines/../../user', '/projects/12/repository/files/a']) {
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
})
