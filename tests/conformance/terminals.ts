/** What a person does in a session's terminal, and what Apiary then knows of it. */
import { expect, vi } from 'vitest'
import { RUNNING_WINDOW_MS, type ActivityStatus } from '@shared/activity'
import { asPtyId, asSessionId, type PtyId, type SessionId } from '@shared/domain/ids'
import { terminalsHandlers } from '../../src/main/ipc/handlers/terminals'
import { must } from '../fixtures/must'
import { prompts, received, refused } from './acts'
import type { Stage } from './gate'
import type { InstalledFake, ProviderKit } from './kit'
import type { ConformanceWorld } from './world'

/** Enough for a poll to see output as news. */
const NEWS_MS = 300

const aged = new WeakSet<ConformanceWorld['c']['service']['pty']>()
/** Output counts as work for `RUNNING_WINDOW_MS`: here it is that much older, so no case waits the window out. */
function outputAges({ pty }: ConformanceWorld['c']['service']): void {
  if (aged.has(pty)) return
  aged.add(pty)
  const real = pty.lastOutputAt.bind(pty)
  vi.spyOn(pty, 'lastOutputAt').mockImplementation((id) => real(id) - (RUNNING_WINDOW_MS - NEWS_MS))
}

/** Its tab, beside those the window has, at the size the screens were recorded at, and its program ready to be typed into. */
export async function shown(world: ConformanceWorld, ptyId: PtyId): Promise<PtyId> {
  outputAges(world.c.service)
  world.c.tabRegistry.handOver(1, { windowNumber: 1, key: ptyId, view: 'terminal', ptyId, label: 'work' })
  world.c.service.pty.resize(ptyId, 120, 40)
  await expect.poll(() => world.c.service.pty.screen(ptyId).trim()).not.toBe('')
  return ptyId
}

/** A new terminal, as the "+" menu starts one. */
export async function newTerminal(world: ConformanceWorld, kit: ProviderKit): Promise<PtyId> {
  const started = await world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' })
  return shown(world, asPtyId(started.ptyId))
}

/** A new terminal that cannot do what `then` checks; a provider with no terminal at all is only refused one. */
export async function unable({ kit, world, fake }: Stage, then: (ptyId: PtyId) => Promise<void> | void): Promise<void> {
  if (kit.declares.terminal === null) await refused(kit, fake, () => world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' }))
  else await then(await newTerminal(world, kit))
}

export const forkedTerminal = async (world: ConformanceWorld, id: SessionId): Promise<PtyId> => shown(world, asPtyId((await world.c.service.forkSession(id)).ptyId))

/** The session goes on in a terminal, which is known by its id. */
export async function inTerminal(world: ConformanceWorld, id: SessionId): Promise<PtyId> {
  await world.c.chat.resumeInTerminal(id)
  return shown(world, asPtyId(id))
}

/** What its row in the sidebar says it is doing. */
export async function statusOf(world: ConformanceWorld, ptyId: PtyId): Promise<ActivityStatus> {
  return must((await world.c.activeTabs.list()).find((tab) => tab.key === ptyId), 'no such tab').status
}

export function typeIn(world: ConformanceWorld, ptyId: PtyId, text: string): void {
  world.c.service.pty.write(ptyId, text)
  world.c.service.pty.write(ptyId, '\r')
}

/** The session a terminal is on, once Apiary has found out. */
export async function sessionIn(world: ConformanceWorld, ptyId: PtyId): Promise<SessionId> {
  const { sessionTracker } = world.c.ipcState
  await expect.poll(async () => {
    await statusOf(world, ptyId)
    await sessionTracker.poll()
    return sessionTracker.current()[ptyId]?.sessionId
  }).toBeDefined()
  return asSessionId(must(sessionTracker.current()[ptyId], 'its session').sessionId)
}

/** One turn typed into it, seen at work before it is answered: its end is how Apiary knows there is something to read. */
export async function terminalTurn(world: ConformanceWorld, fake: InstalledFake, ptyId: PtyId, text: string): Promise<void> {
  const hold = `terminal-${String(prompts(fake).length)}`
  fake.script([[{ hold }, { say: `Heard: ${text}` }]])
  typeIn(world, ptyId, text)
  await expect.poll(() => received(fake, 'holding')).toContainEqual({ kind: 'holding', at: hold })
  await expect.poll(() => statusOf(world, ptyId)).toBe('running')
  fake.release(hold)
}

/** `run` with what the windows call to rename a terminal, which follows the terminals' sessions meanwhile. */
export async function withTerminalHandlers<T>(world: ConformanceWorld, run: (handlers: ReturnType<typeof terminalsHandlers>) => Promise<T>): Promise<T> {
  const handlers = terminalsHandlers({ service: world.c.service, state: world.c.ipcState })
  try { return await run(handlers) } finally { handlers.dispose() }
}
