import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Signal } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { stays } from '../../fixtures/stays'
import { buildWorld, consents, EXISTING, NIGHT, PROJECT, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)
const wakesSent = (w: World): number => w.residents.history('regent').filter((m) => m.role === 'user' && m.note === true).length
const failed = (w: World, tool: string): boolean => said(w).some((t) => t.includes(`MCP FAILED: ${tool}`))

/** Each call to the engine is a session asking whether to continue, so Regent is woken. */
function wake(w: World, session: string = EXISTING): void {
  w.runtime.engine.ingest({
    id: randomUUID(), kind: 'sessionQuestion', at: NIGHT.getTime(), subject: { type: 'session', id: session }, baseImportance: 'important', facts: {},
  } satisfies Signal)
}

/** Every write group set to act, so only the mode (shadow, off) or the caps can stop a write. */
function mode(w: World, over: Partial<typeof PROACTIVE_DEFAULTS> = {}): void {
  w.settings.patch({
    proactive: {
      ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, quietHours: { start: '22:00', end: '23:00' },
      groups: { ...PROACTIVE_DEFAULTS.groups, nudgeSession: 'act', startWork: 'act', ciWrite: 'act' }, ...over,
    },
  })
}

const WRITES: [string, Record<string, unknown>][] = [
  ['send_to_session', { sessionId: EXISTING, text: 'please continue' }],
  ['start_session', { folderId: 'f', text: 'look into it' }],
  ['ci_job', { op: 'cancel', project: PROJECT, jobId: 7 }],
]

describe("shadow mode stops Regent's own writes", () => {
  it.each(WRITES)('a proactive %s runs nothing, says why, and is noted as "Would have run"', async (tool, args) => {
    world = await buildWorld({ shadow: true })
    const w = world
    mode(w, { shadow: true })
    const send = vi.spyOn(w.driver, 'send')
    const start = vi.spyOn(w.driver, 'startSession')
    w.script({ '[Proactive signals': [{ mcp: tool, args }, { text: 'Done.' }] })
    wake(w)
    await vi.waitFor(() => { expect(failed(w, tool)).toBe(true) }, SLOW)
    expect(said(w).join('\n')).toMatch(/shadow mode is on/i)
    await stays(() => send.mock.calls.length === 0 && start.mock.calls.length === 0 && w.glabCalls().every((c) => c[0] !== 'ci'), 300, 'nothing ran')
    expect(w.proactive.service.state().activity.some((a) => a.kind === 'shadow' && a.text.startsWith('Would have run:'))).toBe(true)
  }, 60_000)

  it('the same send, with shadow off and its group on act, runs: the refusal is the mode\'s', async () => {
    world = await buildWorld()
    const w = world
    mode(w)
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Proactive signals': [{ mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'please continue' } }, { text: 'Sent.' }] })
    wake(w)
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(1) }, SLOW)
  }, 60_000)

  it('with proactive mode off, a write from a proactive turn is refused too', async () => {
    world = await buildWorld()
    const w = world
    mode(w)
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Proactive signals': [{ text: 'Thinking about it first.', until: 'go' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'late' } }, { text: 'Sent.' }] })
    wake(w)
    await vi.waitFor(() => { expect(wakesSent(w)).toBe(1) }, SLOW)
    mode(w, { enabled: false })
    writeFileSync(join(w.home, 'release-go'), '')
    await vi.waitFor(() => { expect(failed(w, 'send_to_session')).toBe(true) }, SLOW)
    expect(said(w).join('\n')).toMatch(/proactive mode is off/i)
    expect(send).not.toHaveBeenCalled()
  }, 60_000)

  it('with the proactiveRegent consent withdrawn mid-turn, a write its group allows is refused', async () => {
    world = await buildWorld()
    const w = world
    mode(w)
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Proactive signals': [{ text: 'Thinking about it first.', until: 'go' }, { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'late' } }, { text: 'Sent.' }] })
    wake(w)
    await vi.waitFor(() => { expect(wakesSent(w)).toBe(1) }, SLOW)
    w.settings.patch({ privacyConsents: consents(['proactiveRegent']) })
    writeFileSync(join(w.home, 'release-go'), '')
    await vi.waitFor(() => { expect(failed(w, 'send_to_session')).toBe(true) }, SLOW)
    expect(send).not.toHaveBeenCalled()
  }, 60_000)
})

describe('ci_job on the person\'s own request', () => {
  it('with proactive mode off, a user turn shows the card, and on Allow glab ci retry runs; a proactive turn is still refused', async () => {
    world = await buildWorld()
    const w = world
    mode(w, { enabled: false })
    const offCards = w.residents.onPermissions((id, requests) => {
      for (const r of requests) if (r.tool === 'glab ci retry') w.residents.answerPermission(id, r.requestId, true)
    })
    w.script({
      'retry job 7': [{ mcp: 'ci_job', args: { op: 'retry', project: PROJECT, jobId: 7 } }, { text: 'Retried.' }],
      '[Proactive signals': [{ mcp: 'ci_job', args: { op: 'cancel', project: PROJECT, jobId: 7 } }, { text: 'Cancelled.' }],
    })
    await w.residents.send('regent', 'retry job 7')
    await vi.waitFor(() => { expect(w.glabCalls().filter((c) => c[0] === 'ci')).toEqual([['ci', 'retry', '7', '-R', PROJECT]]) }, SLOW)
    await vi.waitFor(() => { expect(said(w).join('\n')).toContain('Retried.') }, SLOW)
    expect(said(w).join('\n')).not.toMatch(/MCP FAILED/)
    await w.residents.outside.sendProactive('regent', '[Proactive signals none]\nnothing')
    await vi.waitFor(() => { expect(failed(w, 'ci_job')).toBe(true) }, SLOW)
    expect(w.glabCalls().filter((c) => c[0] === 'ci' && c[1] === 'cancel')).toEqual([])
    offCards()
  }, 60_000)
})

describe("Apiary's own notes for an open Slack task", () => {
  const RESUME = { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'please continue' } }

  it('with proactive mode off, an [Apiary memory] note for a Slack task still resumes its session', async () => {
    world = await buildWorld()
    const w = world
    mode(w, { enabled: false })
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Apiary memory]': [RESUME, { text: 'Resumed.' }] })
    w.residents.note('regent', { label: 'Apiary memory', text: '[Apiary memory] Apiary stopped; resume the task sessions.', origin: 'slack' })
    await vi.waitFor(() => { expect(send).toHaveBeenCalledTimes(1) }, SLOW)
    expect(said(w).join('\n')).not.toMatch(/MCP FAILED/)
  }, 60_000)

  it('the same note outside any Slack task is gated: with proactive mode off it writes nothing', async () => {
    world = await buildWorld()
    const w = world
    mode(w, { enabled: false })
    const send = vi.spyOn(w.driver, 'send')
    w.script({ '[Apiary memory]': [RESUME, { text: 'Resumed.' }] })
    w.residents.note('regent', { label: 'Apiary memory', text: '[Apiary memory] A chat was killed.' })
    await vi.waitFor(() => { expect(failed(w, 'send_to_session')).toBe(true) }, SLOW)
    expect(send).not.toHaveBeenCalled()
  }, 60_000)
})

describe('Regent\'s writes go through the executor', () => {
  it('a rule-allowed send counts against the daily limit, so the second is refused', async () => {
    world = await buildWorld()
    const w = world
    mode(w, { maxAutonomousPerDay: 1 })
    const send = vi.spyOn(w.driver, 'send')
    const SEND = { mcp: 'send_to_session', args: { sessionId: EXISTING, text: 'please continue' } }
    w.script({ '[Proactive signals': [SEND, SEND, { text: 'Sent.' }] })
    wake(w)
    await vi.waitFor(() => { expect(failed(w, 'send_to_session')).toBe(true) }, SLOW)
    expect(said(w).join('\n')).toMatch(/Daily limit of 1 actions/)
    expect(send).toHaveBeenCalledTimes(1)
  }, 60_000)

  it('a rule-allowed retry of a job that is still pending is stopped by the pre-flight, and no glab ci call is made', async () => {
    world = await buildWorld()
    const w = world
    mode(w)
    // Whose job it is, is known once `glab` has said who the person is.
    await vi.waitFor(() => { expect(w.runtime.executor['deps'].ownerGitlab()).toBe('owner') }, SLOW)
    w.script({ '[Proactive signals': [{ mcp: 'ci_job', args: { op: 'retry', project: PROJECT, jobId: 7 } }, { text: 'Retried.' }] })
    wake(w)
    await vi.waitFor(() => { expect(failed(w, 'ci_job')).toBe(true) }, SLOW)
    expect(said(w).join('\n')).toMatch(/retried it yourself/)
    expect(w.glabCalls().filter((c) => c[0] === 'ci')).toEqual([])
  }, 60_000)

  it('a rule-allowed cancel runs without a card, once', async () => {
    world = await buildWorld()
    const w = world
    mode(w)
    w.script({ '[Proactive signals': [{ mcp: 'ci_job', args: { op: 'cancel', project: PROJECT, jobId: 7 } }, { text: 'Cancelled.' }] })
    wake(w)
    await vi.waitFor(() => { expect(w.glabCalls().filter((c) => c[0] === 'ci')).toEqual([['ci', 'cancel', '7', '-R', PROJECT]]) }, SLOW)
    expect(said(w).join('\n')).not.toMatch(/MCP FAILED/)
  }, 60_000)
})

describe('the read-only token', () => {
  const ASK = { path: '/projects/g%2Fp/jobs/7', fromLine: null, search: null, fields: null, maxChars: null }

  it('is the environment of a gitlab_read once one is set, and nothing changes without one', async () => {
    world = await buildWorld()
    const w = world
    await w.runtime.control.gitlabRead(ASK, 'proactive')
    expect(w.glabTokens().at(-1)).toBeNull()
    await w.proactive.service.setAgentToken('glpat-readonly-token-1')
    await w.runtime.control.gitlabRead(ASK, 'proactive')
    expect(w.glabTokens().at(-1)).toBe('glpat-readonly-token-1')
    await w.proactive.service.setAgentToken(null)
    await w.runtime.control.gitlabRead(ASK, 'proactive')
    expect(w.glabTokens().at(-1)).toBeNull()
  }, 60_000)
})

describe('presence is read only while proactive mode is on', () => {
  it('reads the idle time while on, stops when switched off and resumes when switched on', async () => {
    world = await buildWorld()
    const w = world
    mode(w, { awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: true } })
    await vi.waitFor(() => { expect(w.idleReads()).toBeGreaterThan(1) }, SLOW)
    expect(w.powerListeners()).toBe(4)
    mode(w, { enabled: false, awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: true } })
    expect(w.powerListeners()).toBe(0)
    const settled = w.idleReads()
    await stays(() => w.idleReads() === settled, 400, 'no idle-time read while the mode is off')
    mode(w, { awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: true } })
    await vi.waitFor(() => { expect(w.idleReads()).toBeGreaterThan(settled) }, SLOW)
    expect(w.powerListeners()).toBe(4)
  }, 60_000)

  it('without the presence consent nothing is read and nothing is listened to, however often it is asked', async () => {
    world = await buildWorld({ revoke: ['presenceDetection'] })
    const w = world
    mode(w, { awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: true } })
    await stays(() => w.idleReads() === 0 && w.powerListeners() === 0, 600, 'no idle-time read, no listener')
  }, 60_000)
})

describe('turns Regent was woken for', () => {
  it('two wakes that claude takes into one turn are both ended, a person\'s own turn is not counted, and nothing is left in flight', async () => {
    world = await buildWorld()
    const w = world
    const ended = vi.spyOn(w.runtime.engine, 'turnEnded')
    w.script({ '[Proactive signals': [{ text: 'On it, one moment.', until: 'go' }], hello: [{ text: 'Hello.' }] }, true)
    wake(w, 'first')
    await vi.waitFor(() => { expect(wakesSent(w)).toBe(1) }, SLOW)
    wake(w, 'second')
    await vi.waitFor(() => { expect(wakesSent(w)).toBe(2) }, SLOW)
    expect(ended).not.toHaveBeenCalled()
    writeFileSync(join(w.home, 'release-go'), '')
    await vi.waitFor(() => { expect(ended).toHaveBeenCalledTimes(2) }, SLOW)

    await w.residents.send('regent', 'hello there')
    await vi.waitFor(() => { expect(said(w).some((t) => t.includes('Hello.'))).toBe(true) }, SLOW)
    await stays(() => ended.mock.calls.length === 2, 300, 'the person\'s own turn is not an engine wake')
  }, 90_000)
})
