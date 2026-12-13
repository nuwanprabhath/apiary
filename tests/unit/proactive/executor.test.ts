import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Offer, OfferAction } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { gateAndConsume } from '../../../src/main/proactive/gateKeeper'
import { Executor } from '../../../src/main/proactive/executor'
import type { PipelineReads } from '../../../src/main/proactive/ports'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const retry: OfferAction = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 }
const mk = (id: string, action: OfferAction = retry, extra: Partial<Offer> = {}): Offer => ({
  id, createdAt: 1000, expiresAt: 1e12, group: 'ciWrite', importance: 'minor', signalIds: [], subject: { type: 'job', project: 'g/p', id: 1 },
  summary: 's', why: 'w', choices: [action], state: 'approved', chosen: 0, answers: [], reports: [], autonomous: false, ...extra,
})
const other = (id: string, jobId: number, extra: Partial<Offer> = {}): Offer =>
  mk(id, { kind: 'ciJob', op: 'retry', project: 'g/p', jobId }, { subject: { type: 'job', project: 'g/p', id: jobId }, ...extra })

type Job = Awaited<ReturnType<PipelineReads['job']>>
interface Opts { settings?: Partial<ProactiveSettings>; run?: () => Promise<string>; job?: Job; lastTurnAt?: number | null; owner?: string | null; ownRetry?: boolean; duringPreflight?: (s: ProactiveService) => Promise<void> | void }

function build(opts: Opts = {}) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'proactive-exec-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  const settings = { ...PROACTIVE_DEFAULTS, ...opts.settings }
  const service = new ProactiveService({ store, settings: () => settings, saveSettings: () => {}, now: () => 5000, emit: () => {}, agentToken: { set: async () => {}, clear: () => {}, isSet: () => false } })
  const run = vi.fn(opts.run ?? (async () => 'done'))
  const onUserSuperseded = vi.fn()
  const job: Job = opts.job === undefined ? { id: 1, name: 'j', status: 'failed', userName: null, pipelineId: 1 } : opts.job
  const executor = new Executor({
    service, settings: () => settings, runner: { run }, pipelines: { job: async () => { await opts.duringPreflight?.(service); return job } },
    sessions: { exists: () => true, lastTurnAt: () => opts.lastTurnAt ?? null }, ownerGitlab: () => opts.owner ?? null, isOwnRetry: () => opts.ownRetry ?? false,
    now: () => 5000, onUserSuperseded,
  })
  return { service, executor, run, onUserSuperseded }
}
afterEach(() => { vi.useRealTimers() })

describe('Executor', () => {
  it('two parallel executes run the action once', async () => {
    const { service, executor, run } = build()
    service.addOffer(mk('o1'))
    const results = await Promise.all([executor.execute('o1'), executor.execute('o1')])
    expect(run).toHaveBeenCalledTimes(1)
    expect(results).toContain('Already running.')
  })

  it('caps autonomous actions per day and a released slot can be taken again', () => {
    const { executor } = build({ settings: { maxAutonomousPerDay: 1 } })
    const first = executor.reserve(other('a', 2, { autonomous: true }))
    expect(typeof first).not.toBe('string')
    expect(executor.reserve(other('b', 3, { autonomous: true }))).toMatch(/limit/i)
    if (typeof first !== 'string') first.release()
    expect(typeof executor.reserve(other('c', 4, { autonomous: true }))).not.toBe('string')
  })

  it('a failed autonomous run returns its slot', async () => {
    const { service, executor } = build({ settings: { maxAutonomousPerDay: 1 }, run: async () => { throw new Error('boom') } })
    service.addOffer(mk('o1', retry, { autonomous: true }))
    await executor.execute('o1')
    expect(typeof executor.reserve(other('o2', 9, { autonomous: true }))).not.toBe('string')
  })

  it('refuses a second investigation while the first is open', () => {
    const { executor } = build({ settings: { maxInvestigations: 1 } })
    const inv = (id: string): Offer => mk(id, { kind: 'startSession', folderId: 'f', message: 'm', investigate: true })
    expect(typeof executor.reserve(inv('a'))).not.toBe('string')
    expect(executor.reserve(inv('b'))).toMatch(/investigations/)
    executor.investigationEnded('a')
    expect(typeof executor.reserve(inv('b'))).not.toBe('string')
  })

  it('allows one retry per job per pipeline', () => {
    const { executor } = build()
    expect(typeof executor.reserve(mk('a'))).not.toBe('string')
    expect(executor.reserve(mk('b'))).toMatch(/already retried/)
  })

  it('the retry cap keys on the action, not on the subject the agent wrote', () => {
    const { executor } = build()
    expect(typeof executor.reserve(mk('a', retry, { subject: { type: 'job', project: 'g/p', id: 100 } }))).not.toBe('string')
    expect(executor.reserve(mk('b', retry, { subject: { type: 'job', project: 'g/p', id: 200 } }))).toMatch(/already retried/)
  })

  it('refuses at run time when the group was switched off since the approval', async () => {
    const { service, executor, run } = build({ settings: { groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'off' } } })
    service.addOffer(mk('o1'))
    expect(await executor.execute('o1')).toMatch(/switched off/)
    expect(run).not.toHaveBeenCalled()
  })

  it('a tool call that races the pre-flight is refused and the action runs once', async () => {
    let raced: ReturnType<typeof gateAndConsume> | null = null
    const { service, executor, run } = build({
      duringPreflight: (s) => { raced = gateAndConsume({ action: retry, offerId: 'o1', origin: 'proactive' }, s, [], PROACTIVE_DEFAULTS.groups, { routineAllowsInvestigate: false, now: 0 }) },
    })
    service.addOffer(mk('o1'))
    await executor.execute('o1')
    expect(raced).toMatchObject({ ok: false })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('stops when the offer was spent before it could be delegated', async () => {
    const { service, executor, run } = build()
    service.addOffer(mk('o1'))
    vi.spyOn(service, 'apply').mockImplementationOnce((id) => ({ found: true, offer: service.offers.get(id) as Offer, effect: 'none' }))
    expect(await executor.execute('o1')).toMatch(/already/i)
    expect(run).not.toHaveBeenCalled()
  })

  it('a job that is running by now supersedes the offer', async () => {
    const { service, executor, run } = build({ job: { id: 1, name: 'j', status: 'running', userName: null, pipelineId: 1 } })
    service.addOffer(mk('o1'))
    expect(await executor.execute('o1')).toMatch(/already running/)
    expect(service.offers.get('o1')).toMatchObject({ state: 'superseded', reports: [{ text: expect.stringMatching(/already running/) as string }] })
    expect(run).not.toHaveBeenCalled()
  })

  it('a retry by the owner says so and tells the engine', async () => {
    const { service, executor, onUserSuperseded } = build({ job: { id: 9, name: 'j', status: 'running', userName: 'me', pipelineId: 1 }, owner: 'me' })
    service.addOffer(mk('o1'))
    expect(await executor.execute('o1')).toMatch(/You retried it yourself at \d\d:\d\d/)
    expect(onUserSuperseded).toHaveBeenCalledTimes(1)
  })

  it('a retry Apiary made itself is not reported as the owner\'s', async () => {
    const { service, executor, onUserSuperseded } = build({ job: { id: 9, name: 'j', status: 'running', userName: 'me', pipelineId: 1 }, owner: 'me', ownRetry: true })
    service.addOffer(mk('o1'))
    expect(await executor.execute('o1')).toBe('The job is already running.')
    expect(onUserSuperseded).not.toHaveBeenCalled()
  })

  it('a session that moved on since the offer supersedes a send', async () => {
    const { service, executor, run } = build({ lastTurnAt: 2000 })
    service.addOffer(mk('o1', { kind: 'sendToSession', sessionId: 's', message: 'hi' }))
    await executor.execute('o1')
    expect(service.offers.get('o1')?.state).toBe('superseded')
    expect(run).not.toHaveBeenCalled()
  })

  it('an action that throws is reported with the error and not retried', async () => {
    const { service, executor, run } = build({ run: async () => { throw new Error('boom') } })
    service.addOffer(mk('o1'))
    expect(await executor.execute('o1')).toBe('Failed: boom')
    expect(service.offers.get('o1')).toMatchObject({ state: 'reported' })
    expect(await executor.execute('o1')).toBe('Nothing to run.')
    expect(run).toHaveBeenCalledTimes(1)
  })
})
