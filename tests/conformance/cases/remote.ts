/** One agent on a work machine, used from a window of a Mac that has no program of any. */
import { expect } from 'vitest'
import type { SessionId } from '@shared/domain/ids'
import { must } from '../../fixtures/must'
import { choose, nativeOf, prompts, received, rowOf, textOf } from '../acts'
import type { Stage } from '../gate'
import type { ProviderKit, Step } from '../kit'
import { inRemoteWindow, type RemoteWindow } from '../remoteWindow'
import { aliveOf, starts } from '../world'
import { infoOf, type BesideCase, type Pair } from './beside'

type InWindow = Pair & RemoteWindow

const MAKE = { does: 'run', subject: 'touch nest.txt' } as const
const ASKS: Step[] = [
  { askPermission: MAKE, onAllow: [{ tool: MAKE, result: 'made it' }, { say: 'The file is there.' }], onDeny: [{ say: 'I left it alone.' }] },
]

/** Picks the work machine's folder and an agent, as the "+" menu of the window does. */
async function started({ api }: InWindow, kit: ProviderKit): Promise<SessionId> {
  const { id } = await api.folderBrowseOpen()
  await api.folderBrowseEnter(id, 'work')
  const sessionId = must((await api.newSessionInBrowsedFolder(id, { provider: kit.id, surface: 'chat' })).sessionId, 'a session')
  api.chatAttach(sessionId)
  await expect.poll(async () => (await api.chatState(sessionId))?.status).toBe('idle')
  return sessionId
}

async function read({ api, world }: InWindow, id: SessionId): Promise<string> {
  await world.c.service.refresh()
  return textOf((await api.transcript(id, undefined, true)).messages)
}

/** Sends from the window and waits for the card it brings, there. */
async function asked(w: InWindow, id: SessionId, text: string) {
  const { api, pushes } = w
  const before = pushes.length
  await api.chatSend(id, text)
  const cards = () => pushes.slice(before).flatMap((p) => (p.kind === 'full' ? p.state : p.changes).permissions ?? [])
  await expect.poll(cards).not.toEqual([])
  return must(cards()[0], 'a card')
}

const idle = ({ api }: InWindow, id: SessionId) => expect.poll(async () => (await api.chatState(id))?.status).toBe('idle')
const windowInfo = async ({ api }: InWindow, { kit }: Stage) => must((await api.providersState()).providers.find((p) => p.id === kit.id), 'the provider')

const windowed = (run: (w: InWindow) => Promise<void>): BesideCase['run'] => (pair) => inRemoteWindow(pair.world, (window) => run({ ...pair, ...window }))

export const REMOTE_CASES: readonly BesideCase[] = [
  {
    id: 'remote/offered', says: 'the window offers what the agent can do on the work machine, not what this Mac has',
    run: windowed(async (w) => {
      const { world, one, home, api } = w
      await api.providersProbe(one.kit.id)
      expect(await api.providersState()).toEqual(structuredClone(world.c.service.providers.state()))
      expect(await windowInfo(w, one)).toMatchObject({ enabled: true, readiness: 'ready', version: one.kit.versions.current })
      await home.service.providers.probe(one.kit.id)
      expect(infoOf({ ...one, world: { ...world, c: home } }).readiness).not.toBe('ready')
    }),
  },
  {
    id: 'remote/not-there', says: 'an agent only this Mac has switched on is refused by the work machine, and starts on neither',
    needs: (kit) => !kit.alwaysOn,
    run: windowed(async (w) => {
      const { world, one, home } = w
      const { providers } = world.c.settingsService.get()
      home.settingsService.patch({ providers })
      choose(world, { providers: { ...providers, [one.kit.id]: { ...providers[one.kit.id], enabled: false } } })
      expect((await windowInfo(w, one)).enabled).toBe(false)
      await expect(started(w, one.kit)).rejects.toThrow(`${one.kit.name} is switched off`)
      expect(starts(one.fake).filter((s) => s.surface !== 'other')).toEqual([])
    }),
  },
  {
    id: 'remote/chat', says: 'a chat is started, a card answered and the chat stopped from the window, all of it on the work machine',
    run: windowed(async (w) => {
      const { world, one: { kit, fake }, home, api } = w
      fake.script([ASKS, ASKS])
      const id = await started(w, kit)
      await expect.poll(() => starts(fake).filter((s) => s.surface === 'chat').map((s) => s.cwd)).toEqual([world.work])

      const card = await asked(w, id, 'Build a nest')
      expect(JSON.stringify(card.input)).toContain(MAKE.subject)
      expect(card.options !== undefined).toBe(kit.ownChoices === true)
      await expect(api.chatRespond(id, card.requestId, { behavior: 'choose', optionId: 'never offered' })).rejects.toThrow('not offered')
      expect(received(fake, 'permission')).toEqual([])
      const yes = card.options?.find((o) => o.kind === 'allow-once')
      await api.chatRespond(id, card.requestId, yes === undefined ? { behavior: 'allow' } : { behavior: 'choose', optionId: yes.id })
      await idle(w, id)
      expect(await read(w, id)).toBe('Build a nest\nmade it\nThe file is there.')

      const again = await asked(w, id, 'And another')
      const no = again.options?.find((o) => o.kind === 'reject-once')
      await api.chatRespond(id, again.requestId, no === undefined ? { behavior: 'deny' } : { behavior: 'choose', optionId: no.id })
      await idle(w, id)
      expect(received(fake, 'permission').map((r) => r.answer)).toEqual(['allow', 'deny'])

      await api.chatStop(id)
      expect(aliveOf(fake)).toEqual([])
      expect(rowOf(world, id)?.provider).toBe(kit.id)
      expect(home.service['store'].allSessions()).toEqual([])
    }),
  },
  {
    id: 'remote/handover', says: 'a conversation is handed from the one to the other on the work machine',
    run: windowed(async (w) => {
      const { world, one, other, api } = w
      const id = await started(w, one.kit)
      await api.chatSend(id, 'Hello')
      await expect.poll(() => prompts(one.fake)).toEqual(['Hello'])
      await idle(w, id)
      await world.c.service.refresh()
      const draft = await api.sessionHandover(id)
      expect(draft.text).toContain('Hello')
      const { session, error } = await api.sessionSwitchProvider(id, { provider: other.kit.id, agreedRecipient: other.kit.id, handover: draft.text, stopOld: true })
      expect(error).toBeNull()
      const next = must(session.sessionId, 'a session')
      await expect.poll(() => read(w, next)).toContain(`Heard: This work was started with ${one.kit.name}`)
      expect(rowOf(world, next)).toMatchObject({ provider: other.kit.id, continuedFrom: id })
      expect(received(other.fake, 'open').map((o) => o.conversation)).toEqual([nativeOf(world, next)])
      expect(aliveOf(one.fake)).toEqual([])
    }),
  },
  {
    id: 'remote/settings', says: 'a setting of the agent changed in the window is the work machine\'s, and a chat takes only what the agent can do',
    run: windowed(async (w) => {
      const { world, one: { kit, fake }, home, api } = w
      const before = structuredClone(home.settingsService.get().providerOptions)
      await api.machineSettingsSet({ providerOptions: { [kit.id]: { showInStartMenus: false } } })
      expect(world.c.settingsService.get().providerOptions[kit.id]?.showInStartMenus).toBe(false)
      expect(home.settingsService.get().providerOptions).toEqual(before)
      expect((await api.providersState()).defaultProvider).not.toBe(kit.id)

      const id = await started(w, kit)
      const mode = kit.declares.chat?.permissionModes.at(-1)
      if (mode === undefined) { await expect(api.chatSetPermissionMode(id, 'plan')).rejects.toThrow(kit.name); return }
      await api.chatSetPermissionMode(id, mode)
      await expect.poll(async () => (await api.chatState(id))?.permissionMode).toBe(mode)
      if (kit.settingsGoWithAMessage === true) await api.chatSend(id, 'Go on')
      await expect.poll(() => received(fake, 'mode').at(-1)).toEqual({ kind: 'mode', mode })
    }),
  },
]
