import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CodeCipher } from '../../../src/main/fs/codeCipher'
import { log } from '../../../src/main/log/logger'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { asSessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import { REGENT_KIND } from '@shared/domain/residents'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { actionRunner, NO_INVESTIGATIONS } from '../../../src/main/app/proactiveAdapters'
import { frontTabOf } from '../../../src/main/app/proactiveProbes'
import { anOffer } from './offerFixture'
import { SessionFeed, sessionSignals } from '../../../src/main/app/proactiveSessions'
import { WakeTurns } from '../../../src/main/app/proactiveTurns'
import { stopInOrder } from '../../../src/main/app/stopOrder'
import { builtinKinds, newResident } from '../../../src/main/residents/kinds'
import { UNWIRED_KIND_DEPS } from '../../../src/main/residents/kinds/kindDeps'

describe('the front tab', () => {
  it('is the tab the first pane showing one has in front, not the window\'s first tab', () => {
    expect(frontTabOf({ panes: [{ activeTab: null }, { activeTab: 'second' }, { activeTab: 'third' }] })).toBe('second')
  })
  it('is null with no window record or no tab in front', () => {
    expect(frontTabOf(undefined)).toBeNull()
    expect(frontTabOf({ panes: [{ activeTab: null }] })).toBeNull()
  })
})

describe('the action runner', () => {
  it('refuses an investigation when no investigation starter exists, and never starts an unrestricted session in its place', async () => {
    const driver = { send: vi.fn(), startSession: vi.fn() }
    const runner = actionRunner({ driver, residents: { note: vi.fn() }, queue: { ciJob: vi.fn() }, investigations: null })
    const action = { kind: 'startSession', folderId: 'f', message: 'look', investigate: true } as const
    const offer = anOffer({ group: 'investigate', choices: [action], chosen: 0, state: 'approved' })
    await expect(runner.run(action, offer)).rejects.toThrow(NO_INVESTIGATIONS)
    expect(driver.startSession).not.toHaveBeenCalled()
  })

  it('an approved send to a session open elsewhere fails with that reason, and one held behind a prompt says so', async () => {
    const send = vi.fn().mockResolvedValueOnce({ elsewhere: { where: 'VS Code', status: null } }).mockResolvedValueOnce({ blocked: 'Proceed?' })
    const runner = actionRunner({ driver: { send, startSession: vi.fn() }, residents: { note: vi.fn() }, queue: { ciJob: vi.fn() }, investigations: null })
    const action = { kind: 'sendToSession', sessionId: '11111111-1111-4111-8111-111111111111', message: 'go' } as const
    const offer = anOffer({ choices: [action], chosen: 0, state: 'approved' })
    await expect(runner.run(action, offer)).rejects.toThrow('open in VS Code')
    expect(await runner.run(action, offer)).toBe('Queued behind a waiting prompt: Proceed?.')
  })
})

describe('the turns the engine woke Regent for', () => {
  it('ends one turn for each wake the turn carried, however many claude took into it', async () => {
    const end = vi.fn()
    const t = new WakeTurns(end)
    await t.wake(() => Promise.resolve())
    await t.wake(() => Promise.resolve())
    t.ended('proactive')
    expect(end).toHaveBeenCalledTimes(2)
    t.ended('proactive')
    expect(end).toHaveBeenCalledTimes(2)
  })
  it('ends nothing for a person\'s own or a Slack turn, and keeps the wake for the turn that answers it', async () => {
    const end = vi.fn()
    const t = new WakeTurns(end)
    await t.wake(() => Promise.resolve())
    t.ended('user')
    t.ended('slack')
    t.ended('cycle')
    expect(end).not.toHaveBeenCalled()
    t.ended('proactive')
    expect(end).toHaveBeenCalledTimes(1)
  })
  it('does not count a wake still held behind a running turn as carried by that turn', async () => {
    const end = vi.fn()
    const t = new WakeTurns(end)
    let give = (): void => undefined
    const asked = t.wake(() => new Promise<void>((resolve) => { give = resolve }))
    t.ended('proactive')
    expect(end).not.toHaveBeenCalled()
    give()
    await asked
    t.ended('proactive')
    expect(end).toHaveBeenCalledTimes(1)
  })
  it('ends nothing for a proactive turn claude opened itself, and does not count a wake that failed to send', async () => {
    const end = vi.fn()
    const t = new WakeTurns(end)
    t.ended('proactive')
    await expect(t.wake(() => Promise.reject(new Error('stopped')))).rejects.toThrow('stopped')
    t.ended('proactive')
    expect(end).not.toHaveBeenCalled()
  })
})

describe('quit', () => {
  it('stops proactive mode before the residents, and the residents before the rest', async () => {
    const order: string[] = []
    await stopInOrder({
      proactive: () => { order.push('proactive') },
      residents: async () => { await Promise.resolve(); order.push('residents') },
      rest: async () => { await Promise.resolve(); order.push('rest') },
    })
    expect(order).toEqual(['proactive', 'residents', 'rest'])
  })
})

describe("Regent's shells", () => {
  const regent = (deps = UNWIRED_KIND_DEPS) => {
    const kind = builtinKinds(deps).find((k) => k.id === REGENT_KIND)
    if (kind === undefined) throw new Error('no Regent kind')
    return kind
  }
  const config = () => newResident(regent(), new Set())

  it('get the read-only GitLab token as GITLAB_TOKEN when one is set', async () => {
    const kind = regent({ ...UNWIRED_KIND_DEPS, agentEnv: () => Promise.resolve({ GITLAB_TOKEN: 'glpat-readonly' }) })
    expect(await kind.env?.(config(), '/space')).toEqual({ GITLAB_TOKEN: 'glpat-readonly' })
  })
  it('still start, without the token, when the keychain cannot open it', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const store = new ProactiveStore({ main: join(mkdtempSync(join(tmpdir(), 'regent-env-')), 'p.json'), actions: join(tmpdir(), 'unused-actions.json') })
    const cipher: CodeCipher = { ready: async () => true, available: async () => true, encrypt: async (t) => t, decrypt: async () => { throw new Error('sealed by another build') } }
    const token = new AgentToken(store, cipher)
    await token.set('glpat-readonly-1234')
    const kind = regent({ ...UNWIRED_KIND_DEPS, agentEnv: () => token.env() })
    expect(await kind.env?.(config(), '/space')).toEqual({})
    expect(token.isSet()).toBe(true)
    warn.mockRestore()
  })
  it('get nothing extra with no token', async () => {
    expect(await regent().env?.(config(), '/space')).toEqual({})
    const none = regent({ ...UNWIRED_KIND_DEPS, agentEnv: () => Promise.resolve({}) })
    expect(await none.env?.(config(), '/space')).toEqual({})
  })
  it('are the only ones that get it', () => {
    const others = builtinKinds({ ...UNWIRED_KIND_DEPS, agentEnv: () => Promise.resolve({ GITLAB_TOKEN: 'x' }) }).filter((k) => k.id !== REGENT_KIND)
    for (const k of others) expect(k.env?.(newResident(k, new Set()), '/space') ?? {}).not.toHaveProperty('GITLAB_TOKEN')
  })
})

describe('session signals', () => {
  const SID = asSessionId('22222222-2222-4222-8222-222222222222')
  const asking: TranscriptMessage = {
    uuid: 'm', role: 'assistant', timestampMs: null, isSidechain: false,
    blocks: [{ type: 'text', text: 'See https://gitlab.example.com/g/p/-/pipelines/77\n\nThe job failed on a flaky test. Shall I retry it?' }],
  }
  const chat = (o: Partial<ChatState>): ChatState => ({ sessionId: SID, seq: 1, status: 'busy', live: [], turnStartedAt: null, ...o }) as ChatState

  it('a turn that ends asking for a go-ahead reaches the engine as a sessionQuestion, and a pipeline it names is watched', () => {
    const sink = vi.fn()
    const watch = vi.fn()
    const s = sessionSignals({ sink, now: () => 1, watch, timers: { setTimer: () => 1, clearTimer: () => {} } })
    s.hear(chat({ turnStartedAt: 1 }))
    s.hear(chat({ status: 'idle', live: [asking] }))
    expect(sink).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sessionQuestion', subject: { type: 'session', id: SID } }))
    expect(watch).toHaveBeenCalledWith({ type: 'pipeline', project: 'g/p', id: 77 })
  })
  it('the stall check runs only between start and stop', () => {
    const timers = { setTimer: vi.fn((_fn: () => void, _ms: number) => 7), clearTimer: vi.fn() }
    const s = sessionSignals({ sink: vi.fn(), now: () => 1, watch: vi.fn(), timers })
    expect(timers.setTimer).not.toHaveBeenCalled()
    s.start()
    expect(timers.setTimer).toHaveBeenCalledTimes(1)
    s.stop()
    expect(timers.clearTimer).toHaveBeenCalledWith(7)
  })
})

describe('what chat sessions do, as the engine hears it', () => {
  const SID = asSessionId('11111111-1111-4111-8111-111111111111')
  const message = (role: 'user' | 'assistant', text: string, toolInput?: unknown): TranscriptMessage => ({
    uuid: text, role, timestampMs: null, isSidechain: false,
    blocks: [{ type: 'text', text }, ...(toolInput === undefined ? [] : [{ type: 'tool_use' as const, id: 't', name: 'Bash', input: toolInput }])],
  })
  const state = (o: Partial<ChatState>): ChatState => ({ sessionId: SID, seq: 1, status: 'busy', live: [], turnStartedAt: null, ...o }) as ChatState
  function feed() {
    let t = 1_000
    const watcher = { onTurnEnded: vi.fn(), onDied: vi.fn(), onTurnRunning: vi.fn() }
    const f = new SessionFeed({ watcher, now: () => t })
    return { f, watcher, at: (ms: number) => { t = ms } }
  }

  it('reports a turn that ended with the words it ended on and what its tools ran', () => {
    const { f, watcher, at } = feed()
    f.hear(state({ turnStartedAt: 1_000 }))
    at(5_000)
    f.hear(state({ turnStartedAt: null, status: 'idle', seq: 4, live: [message('assistant', 'Shall I continue?', { command: 'glab ci run' })] }))
    expect(watcher.onTurnEnded).toHaveBeenCalledWith({ sessionId: SID, at: 5_000, text: 'Shall I continue?', toolInputs: ['{"command":"glab ci run"}'], durationMs: 4_000 })
  })
  it('reports a session that exited mid-turn, once', () => {
    const { f, watcher } = feed()
    f.hear(state({ turnStartedAt: 1_000 }))
    f.hear(state({ turnStartedAt: 1_000, status: 'exited' }))
    f.hear(state({ turnStartedAt: null, status: 'exited' }))
    expect(watcher.onDied).toHaveBeenCalledTimes(1)
    expect(watcher.onTurnEnded).not.toHaveBeenCalled()
  })
  it('says nothing for a session that was idle all along, and asks about a running turn when checked', () => {
    const { f, watcher, at } = feed()
    f.hear(state({ status: 'idle' }))
    expect(watcher.onTurnEnded).not.toHaveBeenCalled()
    f.hear(state({ turnStartedAt: 1_000 }))
    at(9_000)
    f.check()
    expect(watcher.onTurnRunning).toHaveBeenCalledWith({ sessionId: SID, startedAt: 1_000, lastOutputAt: 1_000, now: 9_000, usualMs: null })
  })
  it('counts new output as the turn still being alive', () => {
    const { f, watcher, at } = feed()
    f.hear(state({ turnStartedAt: 1_000, seq: 1 }))
    at(4_000)
    f.hear(state({ turnStartedAt: 1_000, seq: 2 }))
    at(5_000)
    f.check()
    expect(watcher.onTurnRunning).toHaveBeenCalledWith(expect.objectContaining({ lastOutputAt: 4_000 }))
  })
})
