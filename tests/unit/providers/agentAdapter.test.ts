/** What holds for every agent, whatever its own code does or forgets. */
import { describe, expect, it, vi } from 'vitest'
import { emptyChatState } from '@shared/domain/chat'
import { asPtyId, asSessionId, UUID_RE, type SessionId } from '@shared/domain/ids'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { parseProcessTable } from '../../../src/main/exec/processTable'
import type { AgentChatRequest, AgentLaunch, AgentNewChatRequest, AgentProvider, AgentTerminalRequest, RunningConversation } from '../../../src/main/providers/agent'
import { agentAdapter, type SessionIds } from '../../../src/main/providers/agentAdapter'
import { createAntigravityAdapter, type AntigravityAdapterDeps } from '../../../src/main/providers/antigravity'
import { createClaudeAdapter, type ClaudeAdapterDeps } from '../../../src/main/providers/claude/claudeAdapter'
import { createCodexAdapter } from '../../../src/main/providers/codex'
import type { ChatEngine, ChatOptions, ChatStart, ProviderContext } from '../../../src/main/providers/types'
import { bareAgent } from '../../fixtures/bareAgent'
import { must } from '../../fixtures/must'

const SID = asSessionId('aaaaaaaa-0000-4000-8000-000000000001')
const PARENT = asSessionId('aaaaaaaa-0000-4000-8000-000000000002')
const UNMAPPED = asSessionId('aaaaaaaa-0000-4000-8000-000000000003')
const NATIVE = new Map<SessionId, string>([[SID, 'ses_one'], [PARENT, 'ses_two']])
const NEW = { onNamed: null }
const START: ChatStart = { cwd: '/w', account: null, policy: null, extra: null, options: {} }
const POLICY = { env: {} }
const FORKS = { chat: { ...must(PROVIDERS.codex.capabilities.chat, 'a chat'), fork: true } }
const sink = { changed: () => {}, moved: () => {} }

function world(over: Partial<AgentProvider> = {}, launching: Partial<AgentLaunch> = {}, narrowed: Partial<ProviderCapabilities> = {}) {
  const asked: (AgentChatRequest | AgentNewChatRequest | AgentTerminalRequest)[] = []
  const kept = vi.fn((_provider: string, id: string): SessionId => {
    const known = [...NATIVE].find(([, native]) => native === id)
    if (known === undefined) throw new Error('This conversation cannot be kept')
    return known[0]
  })
  const ids: SessionIds = {
    sessionIdFor: kept,
    knownSession: (_provider, id) => [...NATIVE].find(([, native]) => native === id)?.[0] ?? null,
    nativeIdOf: (id) => NATIVE.get(id) ?? id,
  }
  const engine = (sessionId: SessionId) => ({ sessionId, current: emptyChatState(sessionId, 'codex') }) as ChatEngine
  const agent: AgentProvider = {
    ...bareAgent(),
    nativeId: /^ses_\w+$/,
    chat: {
      open: (request) => { asked.push(request); return engine(request.sessionId) },
      create: async (request) => { asked.push(request); return engine(request.named('ses_one')) },
    },
    launch: {
      terminal: (request) => { asked.push(request); return { command: { bin: 'x', flags: [] }, env: {} } },
      sessionOf: ({ openedOn }) => (openedOn === null ? null : { nativeId: openedOn, name: null, nameIsUser: false, status: null }),
      ...launching,
    },
    conversations: {
      list: async () => ['ses_one', '--bad', 'ses_new'].map((nativeId) => ({ nativeId, cwd: '/w', title: null, updatedAtMs: 1 })),
      load: async (nativeId) => [{ uuid: nativeId, role: 'user', timestampMs: null, isSidechain: false, blocks: [] }],
    },
    handover: { write: async (nativeId) => `note on ${nativeId}` },
    ...over,
  }
  const adapter = agentAdapter(agent, { ids, capabilities: () => ({ ...agent.capabilities, ...narrowed }) })
  return { adapter, asked, kept, chat: must(adapter.chat, 'a chat'), launch: must(adapter.launch, 'a terminal') }
}

describe('a session\'s restrictions', () => {
  it('stop every kind of start of an agent that cannot be held to them, before its code is asked', async () => {
    const { chat, launch, asked } = world()
    const message = 'Codex cannot be held to this session\'s restrictions'
    expect(() => chat.open({ ...START, policy: POLICY, sessionId: SID, fresh: false, forkOf: null }, sink)).toThrow(message)
    await expect(chat.create?.({ ...START, ...NEW, policy: POLICY, forkOf: null }, sink, new AbortController().signal)).rejects.toThrow(message)
    for (const intent of [{ kind: 'new' }, { kind: 'resume', sessionId: SID }, { kind: 'fork', sessionId: SID }] as const) {
      expect(() => launch.terminal({ intent, cwd: '/w', account: null, policy: POLICY, extra: null })).toThrow(message)
    }
    expect(asked).toEqual([])
  })

  it('reach the code of one that enforces them', () => {
    const { chat, asked } = world({ capabilities: { ...PROVIDERS.codex.capabilities, policy: 'enforced' } })
    chat.open({ ...START, policy: POLICY, sessionId: SID, fresh: false, forkOf: null }, sink)
    expect(asked[0]?.policy).toBe(POLICY)
  })

  it('stop one whose running program says it cannot enforce them after all', () => {
    const { chat, asked } = world({ capabilities: { ...PROVIDERS.codex.capabilities, policy: 'enforced' } }, {}, { policy: 'none' })
    expect(() => chat.open({ ...START, policy: POLICY, sessionId: SID, fresh: false, forkOf: null }, sink)).toThrow('cannot be held')
    expect(asked).toEqual([])
  })
})

describe('a fork', () => {
  it('stops at an agent that cannot make one, before its code is asked', async () => {
    const { chat, asked } = world()
    await expect(chat.create?.({ ...START, ...NEW, forkOf: PARENT }, sink, new AbortController().signal)).rejects.toThrow('Codex cannot fork a conversation')
    expect(() => chat.open({ ...START, sessionId: SID, fresh: false, forkOf: PARENT }, sink)).toThrow('Codex cannot fork a conversation')
    expect(asked).toEqual([])
  })
})

describe('a conversation\'s two names', () => {
  it('an agent hears its own, and the rest of main Apiary\'s', async () => {
    const { adapter, chat, launch, asked } = world({}, {}, FORKS)
    expect(chat.open({ ...START, sessionId: SID, fresh: false, forkOf: PARENT }, sink).sessionId).toBe(SID)
    expect((await chat.create?.({ ...START, ...NEW, forkOf: PARENT }, sink, new AbortController().signal))?.sessionId).toBe(SID)
    await launch.terminal({ intent: { kind: 'resume', sessionId: SID }, cwd: '/w', account: null, policy: null, extra: null })
    expect(asked).toMatchObject([{ nativeId: 'ses_one', sessionId: SID, forkOf: 'ses_two' }, { forkOf: 'ses_two' }, { intent: { kind: 'resume', nativeId: 'ses_one' } }])
    expect((await adapter.conversations?.load(SID, '/w'))?.[0]?.uuid).toBe('ses_one')
    expect(await adapter.handover?.write(PARENT, new AbortController().signal)).toBe('note on ses_two')
    expect(launch.sessionOf({ ptyId: asPtyId(SID), pid: 1, account: null })?.sessionId).toBe(SID)
    expect(launch.sessionOf({ ptyId: asPtyId(`new:${SID}`), pid: 1, account: null })).toBeNull()
  })

  it('a new one is written down before its agent goes on', async () => {
    const order: string[] = []
    const { chat } = world({ chat: { open: () => { throw new Error('not used') }, create: async (request) => {
      const sessionId = request.named('ses_one')
      order.push('goes on')
      return { sessionId } as ChatEngine
    } } })
    await chat.create?.({ ...START, forkOf: null, onNamed: (id) => { order.push(id) } }, sink, new AbortController().signal)
    expect(order).toEqual([SID, 'goes on'])
  })

  it('one its program could not have made is neither kept nor given back to it, and is not repeated', async () => {
    const { adapter, chat, launch, asked, kept } = world({ nativeId: /^ses_one$/ })
    expect(await adapter.conversations?.list()).toEqual([{ sessionId: SID, cwd: '/w', title: null, updatedAtMs: 1 }])
    expect(kept.mock.calls).toEqual([['codex', 'ses_one']])
    const refused = [
      () => chat.open({ ...START, sessionId: UNMAPPED, fresh: false, forkOf: null }, sink),
      () => chat.open({ ...START, sessionId: SID, fresh: false, forkOf: PARENT }, sink),
      () => launch.terminal({ intent: { kind: 'resume', sessionId: UNMAPPED }, cwd: '/w', account: null, policy: null, extra: null }),
    ]
    for (const start of refused) expect(start).toThrow('Codex has no conversation for this session')
    expect(asked).toEqual([])
    // Asked on a timer: no answer, and no error.
    expect(launch.sessionOf({ ptyId: asPtyId(UNMAPPED), pid: 1, account: null })).toBeNull()
  })

  it('one Apiary picks for a new terminal is written down first, and one its program could not have is not', async () => {
    expect(world().launch.newSession()).toBeNull()
    const picking = (id: string) => world({}, { newId: () => id })
    const { launch, asked, kept } = picking('ses_one')
    expect(launch.newSession()).toBe(SID)
    expect(kept.mock.calls).toEqual([['codex', 'ses_one']])
    await launch.terminal({ intent: { kind: 'new', sessionId: SID }, cwd: '/w', account: null, policy: null, extra: null })
    await launch.terminal({ intent: { kind: 'new' }, cwd: '/w', account: null, policy: null, extra: null })
    expect(asked.map((a) => 'intent' in a && a.intent)).toEqual([{ kind: 'new', nativeId: 'ses_one' }, { kind: 'new' }])
    expect(() => picking('--bad').launch.newSession()).toThrow('This is not an id Codex gives a conversation')
  })

  it('each agent says what its ids look like', () => {
    const agents = [createClaudeAdapter({ launch: {} } as ClaudeAdapterDeps), createAntigravityAdapter({} as AntigravityAdapterDeps), createCodexAdapter({} as ProviderContext)]
    expect(agents.map(({ id, nativeId }) => [id, nativeId])).toEqual([['claude', UUID_RE], ['antigravity', UUID_RE], ['codex', UUID_RE]])
  })
})

describe('what a terminal is started with', () => {
  const start = (launch: ReturnType<typeof world>['launch'], options: ChatOptions) =>
    launch.terminal({ intent: { kind: 'new' }, cwd: '/w', account: null, policy: null, extra: null, options })

  it('is refused in words by an agent whose terminal cannot be told it, before its code is asked', async () => {
    const { launch, asked } = world()
    expect(() => start(launch, { permissionMode: 'plan' })).toThrow('Codex\'s terminal cannot be started with a permission mode')
    expect(() => start(launch, { model: 'gpt' })).toThrow('Codex\'s terminal cannot be started with a model')
    expect(() => start(launch, { effort: 'high' })).toThrow('Codex\'s terminal cannot be started with an effort')
    expect(asked).toEqual([])
    await start(launch, {})
    expect(asked).toHaveLength(1)
  })

  it('reaches the code of one that takes it', async () => {
    const { launch, asked } = world({}, { takes: ['model'] })
    expect(() => start(launch, { model: 'gpt', effort: 'high' })).toThrow('an effort')
    await start(launch, { model: 'gpt' })
    expect(asked).toMatchObject([{ options: { model: 'gpt' } }])
  })
})

describe('the programs it has running', () => {
  const TABLE = parseProcessTable('10 1 01:00 zsh\n11 10 01:00 x', { shellTabs: new Set([10]) })
  const scanning = (running: RunningConversation[] | null) => ({ scan: async () => running })
  const seen = (processes: AgentProvider['processes']) => world({ processes }).adapter.runningIn(TABLE)

  it('are named by Apiary\'s ids, with where they run and what they do when that is known', async () => {
    expect(await seen(scanning([
      { nativeId: 'ses_one', pid: 1, own: false, where: 'VS Code', status: 'busy' }, { nativeId: 'ses_two', pid: 2, own: true },
      // Whatever it says of itself.
      { nativeId: 'ses_two', pid: 11, own: false, where: 'another terminal' },
    ]))).toEqual({ unnamed: false, sessions: [
      { sessionId: SID, pid: 1, own: false, where: 'VS Code', status: 'busy' },
      { sessionId: PARENT, pid: 2, own: true, where: 'another program', status: null },
      { sessionId: PARENT, pid: 11, own: false, where: 'a shell tab in Apiary', status: null },
    ] })
  })

  it('one that does not say what it has open counts for no conversation, and is told of unless it is Apiary\'s', async () => {
    expect(await seen(scanning([{ nativeId: null, pid: 1, own: false }]))).toEqual({ sessions: [], unnamed: true })
    expect(await seen(scanning([{ nativeId: null, pid: 1, own: true }]))).toEqual({ sessions: [], unnamed: false })
  })

  it('cannot be told, which is not none, when the agent does not say', async () => {
    expect([await seen(scanning(null)), await seen(null)]).toEqual([null, null])
    expect([world({ processes: null }), world({ processes: scanning(null) })].map((w) => w.adapter.seesProcesses)).toEqual([false, true])
  })

  it('leave nothing kept of what a command line says', async () => {
    const { adapter, kept } = world({ processes: scanning([{ nativeId: 'ses_never_seen', pid: 1, own: false }, { nativeId: '--x', pid: 2, own: false }]) })
    expect(await adapter.runningIn(TABLE)).toEqual({ sessions: [], unnamed: false })
    expect(kept).not.toHaveBeenCalled()
  })
})
