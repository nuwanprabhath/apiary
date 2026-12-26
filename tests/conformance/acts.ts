/** What a person does, and what they then see, for the cases. */
import { existsSync, readFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
import type { ChatPermissionRequest, ChatState } from '@shared/domain/chat'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { AppSettingsPayload } from '@shared/domain/settings'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { sessionsHandlers } from '../../src/main/ipc/handlers/sessions'
import { must } from '../fixtures/must'
import type { InstalledFake, ProviderKit, Received } from './kit'
import type { Stage } from './gate'
import type { ConformanceWorld } from './world'

/** The handlers the windows call. */
export function ipc(world: ConformanceWorld) {
  const handlers = sessionsHandlers({ service: world.c.service, renameDeps: () => { throw new Error('not used') }, pickFolder: null })
  const event = {} as Parameters<typeof handlers.discovered>[0]
  return {
    discovered: () => handlers.discovered(event),
    importSessions: (ids: SessionId[]) => handlers.importSessions(event, ids, []),
    /** What opening a session asks for. */
    transcript: (id: SessionId) => handlers.transcript(event, id, undefined, true),
    /** What a tab showing it asks for when its file was rewritten. */
    readAgain: (id: SessionId) => handlers.transcript(event, id),
  }
}

export const chatOf = (world: ConformanceWorld, id: SessionId): ChatState => must(world.c.chat.state(id) ?? world.states.filter((s) => s.sessionId === id).at(-1), 'no chat')

/** Runs `run` with every wait of `ms` cut to `to`: a wait of the app's own that no case is about. */
export async function sooner<T>(ms: number, to: number, run: () => Promise<T>): Promise<T> {
  const real = globalThis.setTimeout
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((then: () => void, wait?: number, ...rest: unknown[]) =>
    real(then, wait === ms ? to : wait, ...rest)) as typeof setTimeout)
  try { return await run() } finally { spy.mockRestore() }
}

/** How long a program that was told to end gets before it is made to (`spawnLoginShell.ts`). */
const STOP_GRACE_MS = 3000
/** A case with a program that will not end by itself: long enough for a second one to be started beside it by mistake. */
export const withStubborn = (run: (stage: Stage) => Promise<void>) => (stage: Stage): Promise<void> => sooner(STOP_GRACE_MS, 500, () => run(stage))

/** What Settings does with a choice. */
export const choose = (world: ConformanceWorld, settings: Partial<AppSettingsPayload>) => world.c.settingsService.applyPayload(settings, new Set())

/** A new chat, as the "+" menu starts one, ready for a message. */
export async function newChat(world: ConformanceWorld, kit: ProviderKit): Promise<SessionId> {
  const started = await world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'chat' })
  const id = must(started.sessionId, 'no session')
  await expect.poll(() => chatOf(world, id).status).toBe('idle')
  return id
}

/** Every turn that ended in the chat, by the time it did. */
export const endsOf = (world: ConformanceWorld, id: SessionId): number =>
  new Set(world.states.filter((s) => s.sessionId === id && s.lastTurn !== null).map((s) => s.lastTurn?.endedAt)).size

/** Waits until the chat has nothing left to do. */
export async function settled(world: ConformanceWorld, id: SessionId): Promise<void> {
  await expect.poll(() => { const s = chatOf(world, id); return s.status !== 'busy' && s.queued.every((q) => q.left === 'unsure') && s.status !== 'starting' }).toBe(true)
}

/** What the program calls the session's conversation. */
export const nativeOf = (world: ConformanceWorld, id: SessionId): string => world.c.service['store'].nativeIds.nativeIdOf(id)

/** Sends a message and waits for its turn to end. */
export async function say(world: ConformanceWorld, id: SessionId, text: string): Promise<void> {
  const before = world.states.length
  world.c.chat.send(id, text)
  await expect.poll(() => world.states.slice(before).some((s) => s.sessionId === id && s.status === 'busy')).toBe(true)
  await settled(world, id)
}

/** Sends a message and waits until the program is at `hold`. */
export async function sayUntil(world: ConformanceWorld, fake: InstalledFake, id: SessionId, text: string, hold: string): Promise<void> {
  world.c.chat.send(id, text)
  await expect.poll(() => fake.received()).toContainEqual({ kind: 'holding', at: hold })
}

/** Sends a message and waits for the card it brings. */
export async function sayUntilAsked(world: ConformanceWorld, id: SessionId, text: string): Promise<ChatPermissionRequest> {
  world.c.chat.send(id, text)
  await expect.poll(() => chatOf(world, id).permissions.length).toBe(1)
  return must(chatOf(world, id).permissions[0], 'no card')
}

/** A conversation its program had before Apiary knew of it. */
export async function storedConversation({ kit, world, fake }: Stage): Promise<SessionId> {
  const nativeId = kit.storedId ?? '5a5f1c3e-7d0b-4c5e-9a55-0c7b8f1d2e3a'
  kit.store(fake, world.home, [{ id: nativeId, cwd: world.work, title: 'Nest plans', updatedAtMs: Date.now() - 60_000, turns: [{ you: 'Where do herons nest?', agent: 'In tall trees.' }] }])
  await world.c.service.refresh()
  // What listing it will call it.
  return kit.storedId === undefined ? asSessionId(nativeId) : world.c.service['store'].nativeIds.sessionIdFor(kit.id, nativeId)
}

/** Erases the text Apiary wrote of every agent's chats, as the person can ask for. */
export const erase = (world: ConformanceWorld) => world.c.privacy.service.purge({
  searchIndex: false, digests: false, logs: false, residentHistory: false, slackMessages: false, pastedImages: false,
  scheduledLogs: false, sessionMetadata: false, proactiveData: false, providerJournals: true,
})

/** A chat of one turn, listed. */
export async function talkedTo({ kit, world }: Stage): Promise<SessionId> {
  const id = await newChat(world, kit)
  await say(world, id, 'Hello')
  await world.c.service.refresh()
  return id
}

export const received = <K extends Received['kind']>(fake: InstalledFake, kind: K): Extract<Received, { kind: K }>[] =>
  fake.received().filter((r): r is Extract<Received, { kind: K }> => r.kind === kind)

export const prompts = (fake: InstalledFake): string[] => received(fake, 'prompt').map((r) => r.text)

export const textOf = (messages: readonly TranscriptMessage[]): string =>
  messages.flatMap((m) => m.blocks.map((b) => (b.type === 'tool_result' ? b.content : 'text' in b ? b.text : ''))).filter((t) => t !== '').join('\n')

/** What a person who opens the session reads. */
export async function readsOf(world: ConformanceWorld, id: SessionId): Promise<string> {
  await world.c.service.refresh()
  return textOf((await ipc(world).transcript(id)).messages)
}

export const rowOf = (world: ConformanceWorld, id: SessionId) => world.c.service['store'].getSession(id)

/** Everything Apiary keeps of the session, as it is on disk. */
export function fileOf(world: ConformanceWorld, id: SessionId): string {
  const path = rowOf(world, id)?.filePath ?? ''
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/** Asks for something the provider cannot do: it is refused with a sentence that names it, and nothing reaches the program. */
export async function refused(kit: ProviderKit, fake: InstalledFake, ask: () => unknown): Promise<string> {
  const before = fake.received().length
  let said = ''
  try { await ask() } catch (e) { said = e instanceof Error ? e.message : String(e) }
  expect(said, 'refused, naming the agent').toContain(kit.name)
  expect(fake.received().slice(before), 'nothing reached the program').toEqual([])
  return said
}
