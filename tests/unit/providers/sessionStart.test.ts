/**
 * Starting a session with and without a provider: Claude's command is what it always was, every
 * provider's comes from its adapter, and one conversation has one live surface.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_IDS, asSessionId, type ProviderId } from '@shared/domain/ids'
import type { SessionStart } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import type { ProviderAdapter, TerminalRequest } from '../../../src/main/providers/types'
import { TerminalService, type TerminalServiceDeps } from '../../../src/main/terminals/terminalService'
import { ChatService, type ChatServiceDeps } from '../../../src/main/chat/chatService'
import { WorktreeResolver } from '../../../src/main/git/worktreeResolver'
import { SessionResolver } from '../../../src/main/sessions/sessionResolver'
import type { PtyManager, SpawnOptions } from '../../../src/main/pty/ptyManager'
import type { SessionStore } from '../../../src/main/store/sessionStore'
import { stubAccounts } from '../../fixtures/launchAccounts'
import { claudeAdapterStub } from '../../fixtures/claudeAdapterStub'

const SID = '11111111-1111-4111-8111-111111111111'
const FORKED = asSessionId('22222222-2222-4222-8222-222222222222')
const worktrees = new WorktreeResolver({ exec: async () => { throw new Error('not a git repository') } })

let dir = ''
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-sessionstart-'))) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function registry(sessionsAre: ProviderId = 'claude', on: ProviderId[] = ['antigravity']) {
  const launched = vi.fn<(id: ProviderId, request: TerminalRequest) => void>()
  const adapters = Object.fromEntries(PROVIDER_IDS.map((id) => [id, {
    id,
    capabilities: PROVIDERS[id].capabilities,
    accounts: id === 'claude' ? {} : null,
    launch: {
      namesSession: id === 'opencode',
      newSession: () => (id === 'opencode' ? asSessionId(SID) : null),
      terminal: (request: TerminalRequest) => {
        launched(id, request)
        if (id === 'claude') return claudeAdapterStub().launch?.terminal(request)
        return { command: { bin: `the-${id}-program`, flags: [], positional: [] }, env: { FROM_ADAPTER: id } }
      },
    },
  } as unknown as ProviderAdapter])) as Record<ProviderId, ProviderAdapter>
  const prefs = { ...DEFAULT_PROVIDER_PREFS, antigravity: { enabled: on.includes('antigravity'), binary: null, defaultModel: null }, opencode: { enabled: on.includes('opencode'), binary: null, defaultModel: null } }
  const providers = new ProviderRegistry({
    adapters,
    settings: () => ({ providers: prefs, providerOptions: {}, defaultProvider: 'claude' }),
    selectable: new Set(PROVIDER_IDS),
    providerOf: () => sessionsAre,
    changed: () => {},
  })
  return { providers, launched }
}

function terminals(sessionsAre: ProviderId = 'claude', over: { on?: ProviderId[]; inUse?: boolean; opensInChat?: boolean } = {}) {
  const spawned: SpawnOptions[] = []
  const killed: string[] = []
  const titles: [string, string][] = []
  const pty = {
    has: () => false,
    tuiProcesses: () => new Map(),
    spawn: (options: SpawnOptions) => { spawned.push(options) },
    killAndWait: async (id: string) => { killed.push(id) },
    sizeOf: () => ({ cols: 80, rows: 24 }),
  } as unknown as PtyManager
  const session: Record<string, unknown> = { sessionId: SID, cwd: dir, title: 'A title', firstPrompt: null }
  const store = {
    getSession: () => session,
    getProject: () => null,
    setAutoImport: () => {},
    setCustomTitle: (id: string, title: string) => { titles.push([id, title]) },
    syncProject: () => {},
    isRepoRootOfWorktree: () => false,
  } as unknown as SessionStore
  const conversations = {
    terminalStarting: vi.fn(),
    terminalNamed: vi.fn(async () => {}),
    requireFree: vi.fn(async () => { if (over.inUse === true) throw new Error('open in another terminal') }),
    markUsedInTerminal: vi.fn(),
    terminalSession: () => null,
  }
  const startChat = vi.fn<TerminalServiceDeps['startChat']>(async (cwd, provider) => ({ ptyId: 'new:x' as never, cwd, label: 'chat', provider, sessionId: asSessionId(SID) }))
  const forkChat = vi.fn<TerminalServiceDeps['forkChat']>(async () => FORKED)
  const { providers, launched } = registry(sessionsAre, over.on)
  const service = new TerminalService({
    pty, store, worktrees, resolver: new SessionResolver({ store, pty }), accounts: stubAccounts(), homeDir: dir,
    playbooks: { prepare: async () => ({ mcpConfigPath: '/playbooks.json', playbooks: true }) },
    providers, conversations, opensInChat: () => over.opensInChat === true, startChat, forkChat, chatOpening: () => false,
  })
  return { service, spawned, killed, launched, conversations, startChat, forkChat, titles, providers, session }
}

/** What reaches the pty, without the fresh pty id each start mints. */
const started = (options: SpawnOptions | undefined) => ({ ...options, id: undefined })

describe('starting a Claude session', () => {
  it('starts the same command and environment with and without a start argument', async () => {
    const without = terminals()
    await without.service.newSessionInFolder(dir)
    const asked: SessionStart[] = [{}, { provider: 'claude' }, { surface: 'terminal' }]
    for (const start of asked) {
      const withStart = terminals()
      const info = await withStart.service.newSessionInFolder(dir, start)
      expect(info.provider).toBe('claude')
      expect(started(withStart.spawned[0])).toEqual(started(without.spawned[0]))
      expect(withStart.launched).toHaveBeenCalledWith('claude', expect.objectContaining({ intent: { kind: 'new' }, cwd: dir }))
    }
    expect(without.spawned[0]).toMatchObject({ cwd: dir, tui: true })
    expect(without.spawned[0]?.command).toMatch(/^exec claude .*\/playbooks\.json/)
    expect(without.spawned[0]).toMatchObject({ provider: 'claude' })
  })

  it('resumes and forks with the command it always had', async () => {
    const { service, spawned } = terminals()
    await service.resume(SID)
    await service.forkSession(SID)
    expect(spawned[0]?.command).toMatch(new RegExp(`^exec claude .*--resume '?${SID}`))
    expect(spawned[1]?.command).toContain('--fork-session')
  })
})

describe('starting another provider\'s session', () => {
  it('starts a new one through its adapter and remembers the terminal', async () => {
    const { service, spawned, conversations } = terminals()
    const info = await service.newSessionInFolder(dir, { provider: 'antigravity' })
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).toMatchObject({ id: info.ptyId, cwd: dir, provider: 'antigravity', command: { bin: 'the-antigravity-program' } })
    expect(info.provider).toBe('antigravity')
    expect(conversations.terminalStarting).toHaveBeenCalledWith(info.ptyId, dir, 'antigravity')
  })

  it('starts nothing for a provider that is off', async () => {
    const { service, spawned } = terminals('claude', { on: [] })
    await expect(service.newSessionInFolder(dir, { provider: 'antigravity' })).rejects.toThrow('switched off')
    await expect(terminals('antigravity', { on: [] }).service.resume(SID)).rejects.toThrow('switched off')
    expect(spawned).toHaveLength(0)
  })

  it('says a program is not there rather than open a terminal that closes at once', async () => {
    const { service, spawned, providers } = terminals()
    providers.report('antigravity', { readiness: 'not-found' })
    vi.spyOn(providers, 'probe').mockResolvedValue()
    await expect(service.newSessionInFolder(dir, { provider: 'antigravity' })).rejects.toThrow('Antigravity was not found')
    expect(spawned).toHaveLength(0)
  })

  it('starts a chat when asked for one, and no terminal', async () => {
    const { service, spawned, startChat } = terminals()
    await service.newSessionInFolder(dir, { surface: 'chat' })
    expect(startChat).toHaveBeenCalledWith(dir, 'claude')
    expect(spawned).toHaveLength(0)
  })

  it('starts a chat with no surface named, where Settings say so and no tab waits for a first message', async () => {
    const start = async (provider: ProviderId, opensInChat: boolean, surface?: 'terminal') => {
      const { service, spawned, startChat } = terminals('claude', { on: ['opencode', 'antigravity'], opensInChat })
      await service.newSessionInFolder(dir, { provider, ...(surface === undefined ? {} : { surface }) })
      return { chats: startChat.mock.calls.length, terminals: spawned.length }
    }
    expect(await start('opencode', true)).toEqual({ chats: 1, terminals: 0 })
    expect(await start('opencode', false)).toEqual({ chats: 0, terminals: 1 })
    expect(await start('opencode', true, 'terminal')).toEqual({ chats: 0, terminals: 1 })
    expect(await start('antigravity', true)).toEqual({ chats: 0, terminals: 1 })
  })

  it('resumes through its adapter once the conversation is free', async () => {
    const { service, spawned, conversations } = terminals('antigravity')
    await service.resume(SID)
    expect(spawned[0]).toMatchObject({ id: SID, provider: 'antigravity' })
    expect(conversations.markUsedInTerminal).toHaveBeenCalledWith(SID)
  })

  it('does not resume a conversation another surface may hold', async () => {
    const { service, spawned, conversations } = terminals('antigravity', { inUse: true })
    await expect(service.resume(SID)).rejects.toThrow('open in another terminal')
    expect(spawned).toHaveLength(0)
    expect(conversations.markUsedInTerminal).not.toHaveBeenCalled()
  })

  it('is opening while it is asked whether another terminal may hold it', async () => {
    const { service, conversations } = terminals('antigravity')
    const id = asSessionId(SID)
    const seen: boolean[] = []
    conversations.requireFree.mockImplementation(async () => { await Promise.resolve(); seen.push(service.isOpening(id)) })
    await service.resume(SID)
    expect([...seen, service.isOpening(id)]).toEqual([true, false])
  })

  it('refuses to fork it, before anything is stopped', async () => {
    const { service, spawned, killed } = terminals('antigravity')
    await expect(service.forkSession(SID)).rejects.toThrow('cannot fork')
    expect(spawned).toHaveLength(0)
    expect(killed).toHaveLength(0)
  })

  it('forks one whose agent forks only in a chat as a chat, under a name of its own', async () => {
    const { service, spawned, forkChat, titles } = terminals('opencode', { on: ['opencode'] })
    await expect(service.forkSession(SID)).resolves.toMatchObject({ cwd: dir, provider: 'opencode', sessionId: FORKED, label: 'fork: A title' })
    expect(forkChat).toHaveBeenCalledWith(SID)
    expect(titles).toEqual([[FORKED, 'fork: A title']])
    expect(spawned).toHaveLength(0)
  })

  it('names the fork of a session nobody named by what it was asked first', async () => {
    const { service, session } = terminals('opencode', { on: ['opencode'] })
    Object.assign(session, { title: null, firstPrompt: 'Check the CSV export' })
    await expect(service.forkSession(SID)).resolves.toMatchObject({ label: 'fork: Check the CSV export' })
  })

  it('reloads it through its adapter', async () => {
    const { service, spawned, killed, launched } = terminals('antigravity')
    await service.respawn(asSessionId(SID))
    expect(killed).toEqual([SID])
    expect(launched).toHaveBeenCalledWith('antigravity', expect.objectContaining({ intent: { kind: 'resume', sessionId: SID } }))
    expect(spawned[0]).toMatchObject({ id: SID, provider: 'antigravity' })
  })
})

describe('chats', () => {
  function chat(sessionsAre: ProviderId, inUse = false) {
    const start = vi.fn()
    const requireFree = vi.fn(async () => { if (inUse) throw new Error('open in another terminal') })
    const service = new ChatService({
      chats: { state: () => null, occupies: () => false, start }, providers: registry(sessionsAre).providers, conversations: { requireFree },
    } as unknown as ChatServiceDeps)
    return { service, start, requireFree }
  }

  it('is only opening, not made by a chat, while it is asked whether a terminal may hold it', async () => {
    const { service, requireFree } = chat('antigravity')
    const id = asSessionId(SID)
    requireFree.mockImplementation(async () => {
      expect([service.isOpening(id), service.holds(id), service.madeByChat(id)]).toEqual([true, true, false])
      throw new Error('open in another terminal')
    })
    await expect(service.start(id, { takeOver: false })).rejects.toThrow('open in another terminal')
    expect(requireFree).toHaveBeenCalledTimes(1)
    expect([service.isOpening(id), service.madeByChat(id)]).toEqual([false, false])
  })

  it('does not open a chat on a conversation a terminal may hold', async () => {
    const { service, start } = chat('antigravity', true)
    await expect(service.start(asSessionId(SID), { takeOver: false })).rejects.toThrow('open in another terminal')
    await expect(service.startFork(asSessionId(SID))).rejects.toThrow('open in another terminal')
    expect(start).not.toHaveBeenCalled()
    expect(service.holds(asSessionId(SID))).toBe(false)
  })

  it('starts another provider\'s chat in a folder with that provider', async () => {
    const { service } = chat('claude')
    const startNew = vi.spyOn(service, 'startNew').mockResolvedValue({ sessionId: asSessionId(SID) } as never)
    await expect(service.startIn(dir, 'antigravity')).resolves.toMatchObject({ cwd: dir, provider: 'antigravity', sessionId: SID })
    expect(startNew).toHaveBeenCalledWith(dir, { provider: 'antigravity' })
  })

  it('starts a Claude chat in a folder as a new chat', async () => {
    const { service } = chat('claude')
    const startNew = vi.spyOn(service, 'startNew').mockResolvedValue({ sessionId: asSessionId(SID) } as never)
    await expect(service.startIn(dir, 'claude')).resolves.toMatchObject({ cwd: dir, provider: 'claude', sessionId: SID })
    expect(startNew).toHaveBeenCalledWith(dir, { provider: 'claude' })
  })
})
