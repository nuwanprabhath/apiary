import { describe, expect, it, vi } from 'vitest'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT, type ProviderInfo, type ProviderSwitch } from '@shared/domain/provider'
import type { NewSessionInfo } from '@shared/types'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { sessionOf, skipOnRemote, type Ctx } from '../support'
import { AGY_VERSION, THIS_WINDOW } from '../world'

/** A program is started through a login shell and then speaks: seconds on a loaded machine. */
const STARTUP_MS = 20_000
const OFF = 'Antigravity is switched off in Settings → Antigravity'

export function defineProvidersOnClauses(ctx: Ctx): void {
  /** As Settings → Antigravity saves it: to the machine the window shows. */
  const set = async (enabled: boolean, asDefault?: ProviderId): Promise<void> => {
    const { providers } = await ctx.api.machineSettingsGet()
    if (providers === undefined) throw new Error('The machine settings name no providers')
    await ctx.api.machineSettingsSet({
      providers: { ...providers, antigravity: { ...providers.antigravity, enabled } },
      ...(asDefault !== undefined ? { defaultProvider: asDefault } : {}),
    })
  }
  const antigravity = async (): Promise<ProviderInfo | undefined> =>
    (await ctx.api.providersState()).providers.find((p) => p.id === 'antigravity')
  const start = (provider: ProviderId | undefined, surface: 'chat' | 'terminal'): Promise<NewSessionInfo> =>
    ctx.api.newSessionInProject(ctx.bridge.folders.workA, { ...(provider !== undefined ? { provider } : {}), surface })
  const idOf = (info: NewSessionInfo): SessionId => {
    if (info.sessionId === null) throw new Error('The new chat has no session')
    return info.sessionId
  }
  const status = async (id: SessionId): Promise<string | undefined> => (await ctx.api.chatState(id))?.status
  const settled = (id: SessionId): Promise<void> => expect.poll(() => status(id), { timeout: STARTUP_MS }).toBe('idle')
  const newAgyChat = async (): Promise<SessionId> => {
    const id = idOf(await start('antigravity', 'chat'))
    await settled(id)
    return id
  }
  const row = async (id: SessionId) => sessionOf(await ctx.api.tree(), id)?.session
  const handTo = (provider: ProviderId, handover: string | null): ProviderSwitch => ({ provider, agreedRecipient: provider, handover, stopOld: false })

  describe('a second provider', () => {
    it('is switched on for every window to hear, and says its version once looked for', async () => {
      await set(true)
      await vi.waitFor(() => { expect(ctx.heard.count('providersChanged')).toBeGreaterThan(0) })
      expect(await antigravity()).toMatchObject({ enabled: true, readiness: 'checking' })
      const looked = await ctx.api.providersProbe('antigravity')
      expect(looked.providers.find((p) => p.id === 'antigravity')).toMatchObject({ readiness: 'ready', version: AGY_VERSION })
    })

    it('starts a chat and a terminal of its own, each saying whose it is', async () => {
      await set(true)
      const chat = await start('antigravity', 'chat')
      expect(chat).toMatchObject({ provider: 'antigravity', cwd: ctx.bridge.folders.workA })
      await settled(idOf(chat))
      expect(await ctx.api.chatState(idOf(chat))).toMatchObject({ sessionId: chat.sessionId, provider: 'antigravity' })
      expect(await start('antigravity', 'terminal')).toMatchObject({ provider: 'antigravity', sessionId: null })
    })

    it('starts what names no provider with the default one', async () => {
      await set(true, 'antigravity')
      expect((await ctx.api.providersState()).defaultProvider).toBe('antigravity')
      expect((await start(undefined, 'terminal')).provider).toBe('antigravity')
    })

    it('left as the only one in the start menus, is what a start with no name uses', async () => {
      await set(true)
      await ctx.api.machineSettingsSet({ providerOptions: { claude: { showInStartMenus: false } } })
      expect((await ctx.api.machineSettingsGet()).defaultProvider).toBe('antigravity')
      expect((await ctx.api.providersState()).defaultProvider).toBe('antigravity')
      // Its helper work and its sessions go on: it is hidden, not off.
      expect((await ctx.api.providersState()).providers.find((p) => p.id === 'claude')).toMatchObject({ enabled: true })
    })

    it('lists its sessions with Claude\'s, each under its own agent', async () => {
      await set(true)
      const id = await newAgyChat()
      await ctx.api.refresh()
      expect((await row(id))?.provider).toBe('antigravity')
      expect((await row(STD.csv.id))?.provider).toBe('claude')
      const found = new Map((await ctx.api.discovered()).map((d) => [d.sessionId, d.provider]))
      expect([found.get(id), found.get(STD.csv.id)]).toEqual(['antigravity', 'claude'])
    })

    it('reads each open tab, a new terminal too, as its own agent\'s', async (t) => {
      skipOnRemote(t, ctx.bridge, 'the remote window has no window number on the work machine')
      await set(true)
      const terminal = await start('antigravity', 'terminal')
      ctx.api.reportTabs([
        { key: STD.csv.id, view: 'transcript', ptyId: null, label: null },
        { key: terminal.ptyId, view: 'terminal', ptyId: terminal.ptyId, label: terminal.label },
      ])
      await expect.poll(async () => (await ctx.api.activeTabs()).map((tab) => [tab.windowNumber, tab.key, tab.provider]))
        .toEqual([[THIS_WINDOW.number, STD.csv.id, 'claude'], [THIS_WINDOW.number, terminal.ptyId, 'antigravity']])
    })

    it('takes a session over from Claude and hands it back, each new one linked to the last', async () => {
      await set(true)
      const draft = await ctx.api.sessionHandover(STD.csv.id)
      const there = await ctx.api.sessionSwitchProvider(STD.csv.id, handTo('antigravity', draft.text))
      expect(there).toMatchObject({ session: { provider: 'antigravity' }, unsentNote: null, error: null })
      const second = idOf(there.session)
      await settled(second)
      // Antigravity is never asked to write the note: the draft Apiary made is what there is.
      expect(await ctx.api.sessionHandover(second)).toMatchObject({ from: second, writer: null, noWriterReason: 'unsupported' })
      const back = await ctx.api.sessionSwitchProvider(second, handTo('claude', 'Carry on from here.'))
      expect(back).toMatchObject({ session: { provider: 'claude' }, unsentNote: null, error: null })
      const third = idOf(back.session)
      await settled(third)
      await expect.poll(async () => {
        await ctx.api.refresh()
        return [await row(second), await row(third)].map((s) => [s?.provider, s?.continuedFrom, s?.title])
      }, { timeout: STARTUP_MS }).toEqual([
        ['antigravity', STD.csv.id, `CC to AG switch: ${STD.csv.title}`],
        ['claude', second, `AG to CC switch: ${STD.csv.title}`],
      ])
    })

    it('refuses a fork and a move of its session, each naming it', async () => {
      await set(true)
      const id = await newAgyChat()
      await ctx.api.refresh()
      await expect(ctx.api.forkSession(id)).rejects.toThrow('Antigravity cannot fork a session')
      await expect(ctx.api.moveSession(id, ctx.bridge.folders.workB)).rejects.toThrow('Antigravity sessions cannot be moved to another folder.')
      expect(sessionOf(await ctx.api.tree(), id)?.session.cwd).toBe(ctx.bridge.folders.workA)
    })

    it('is not sent another agent\'s model or effort, and says so', async () => {
      await set(true)
      const id = await newAgyChat()
      await expect(ctx.api.chatSetModel(id, 'haiku')).rejects.toThrow('Antigravity does not have the model “haiku”.')
      await expect(ctx.api.chatSetEffort(id, 'max')).rejects.toThrow('Antigravity does not have the effort “max”.')
      await ctx.api.chatSetEffort(id, 'low')
      expect(await status(id)).toBe('idle')
    })

    it('switched off with a chat of it open, keeps that chat and its session, and sends and starts nothing more', async () => {
      await set(true, 'antigravity')
      const id = await newAgyChat()
      await ctx.api.refresh()
      ctx.heard.reset()
      await set(false)
      await vi.waitFor(() => { expect(ctx.heard.count('providersChanged')).toBeGreaterThan(0) })
      const state = await ctx.api.providersState()
      expect(state.defaultProvider).toBe('claude')
      expect(await antigravity()).toMatchObject({ enabled: false, readiness: 'off' })
      expect(await status(id)).toBe('idle')
      expect((await row(id))?.provider).toBe('antigravity')
      await expect(ctx.api.chatSend(id, 'Still there?')).rejects.toThrow(OFF)
      await expect(start('antigravity', 'chat')).rejects.toThrow(OFF)
      await expect(start('antigravity', 'terminal')).rejects.toThrow(OFF)
      await expect(ctx.api.sessionSwitchProvider(STD.csv.id, handTo('antigravity', null))).rejects.toThrow(OFF)
      await ctx.api.chatStop(id)
      await expect(ctx.api.chatStart(id, { takeOver: false })).rejects.toThrow(OFF)
      await expect(ctx.api.resume(id, null)).rejects.toThrow(OFF)
    })

    it('of an agent this build does not know keeps its session listed, and refuses each way to start it', async () => {
      await ctx.bridge.outside.recordAsUnknownAgent(STD.csv.id)
      const id = STD.csv.id
      const ways = [
        () => ctx.api.chatStart(id, { takeOver: false }),
        () => ctx.api.resume(id, null),
        () => ctx.api.forkSession(id),
        () => ctx.api.moveSession(id, ctx.bridge.folders.workB),
        () => ctx.api.sessionHandover(id),
        () => ctx.api.sessionSwitchProvider(id, handTo('claude', null)),
        () => ctx.api.scheduleSet({ id: null, sessionId: id, text: 'continue', at: Date.now() + 60_000 }),
      ]
      // One at a time, or one start under way would refuse the next for its own reason.
      for (const way of ways) await expect(way()).rejects.toThrow(UNKNOWN_AGENT_TEXT)
      expect(await ctx.api.sessionHandoverNote(id)).toEqual({ ok: false, reason: 'failed' })
      expect((await row(id))?.provider).toBe('unknown')
      expect((await ctx.api.discovered()).find((d) => d.sessionId === id)?.provider).toBe('unknown')
    })

    it('uninstalled from the machine the window shows, is not found there and is refused by name', async () => {
      await set(true)
      const old = await newAgyChat()
      await ctx.api.chatStop(old)
      await ctx.bridge.outside.removeProgram('antigravity')
      const looked = await ctx.api.providersProbe('antigravity')
      expect(looked.providers.find((p) => p.id === 'antigravity')).toMatchObject({ enabled: true, readiness: 'not-found', version: null })
      expect(await antigravity()).toMatchObject({ readiness: 'not-found' })
      await expect(ctx.api.sessionSwitchProvider(STD.csv.id, handTo('antigravity', null))).rejects.toThrow('Antigravity was not found')
      await expect(start('antigravity', 'chat')).rejects.toThrow('Antigravity was not found')
      ctx.api.chatAttach(old)
      // Opened twice: the code is there again after the first failure was read.
      for (let opened = 0; opened < 2; opened++) {
        await ctx.api.chatStart(old, { takeOver: false })
        await expect.poll(() => ctx.api.chatState(old), { timeout: STARTUP_MS })
          .toMatchObject({ status: 'exited', error: 'Antigravity was not found', errorCode: 'program-not-found' })
      }
      // A remote window asked the work machine; none of that was answered from here.
      const remote = ctx.bridge.remote
      if (remote !== undefined) {
        expect(remote.askedOfWorkMachine()).toEqual(expect.arrayContaining(['machineSettingsSet', 'providersProbe', 'providersState', 'sessionSwitchProvider']))
      }
    })
  })
}
