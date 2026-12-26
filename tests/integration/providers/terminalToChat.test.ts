/**
 * A new Antigravity terminal finds its conversation by the path the app uses (the Active section
 * reads the screen, `ConversationSync` matches, the session tracker tells the windows), and the chat
 * then takes it over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asPtyId, type PtyId } from '@shared/domain/ids'
import type { PtySessionInfo } from '@shared/api'
import { MISSING_TERMINAL_TEXT } from '../../../src/main/sessions/handover'
import { createWorld, ipc, keeps, latest, RECORDED_ID, rowOf, sid, textOf, waitStatus, type World } from './world'

const SESSION = sid(RECORDED_ID)

let world: World

beforeEach(() => { world = createWorld() })
afterEach(async () => { await world.dispose() })

/** A new terminal whose agy, after one turn, lists a conversation of its folder. */
async function terminalAfterOneTurn(): Promise<PtyId> {
  const { c, work } = world
  const updatedAt = new Date(Date.now() + 60_000).toISOString()
  world.record('terminal', keeps(
    [{ you: 'Typed in the terminal', agy: 'Answered in the terminal.' }],
    [{ sessionId: RECORDED_ID, cwd: work, title: 'From the terminal', updatedAt }],
  ))
  vi.stubEnv('FAKE_AGY_SAMPLE', 'terminal')
  const started = await c.service.newSessionInFolder(work, { provider: 'antigravity', surface: 'terminal' })
  const ptyId = asPtyId(started.ptyId)
  c.tabRegistry.report(1, [{ windowNumber: 1, key: ptyId, view: 'terminal', ptyId, label: started.label }])
  const status = async (): Promise<string | undefined> => (await c.activeTabs.list())[0]?.status
  await expect.poll(() => c.service.pty.screen(ptyId), { timeout: 15_000 }).toContain('Antigravity CLI')
  await expect.poll(status, { timeout: 15_000 }).toBe('idle')
  c.service.pty.write(ptyId, '\r')
  await expect.poll(status, { timeout: 15_000 }).toBe('waiting')
  c.service.pty.write(ptyId, '\r')
  await expect.poll(status, { timeout: 15_000 }).toBe('idle')
  return ptyId
}

/** What the windows would be told about the terminals' sessions. */
async function trackedSessions(): Promise<Record<string, PtySessionInfo>> {
  let heard: Record<string, PtySessionInfo> = {}
  const off = world.c.ipcState.sessionTracker.subscribe((sessions) => { heard = sessions })
  await expect.poll(async () => { await world.c.ipcState.sessionTracker.poll(); return Object.keys(heard).length }, { timeout: 15_000 }).toBeGreaterThan(0)
  off()
  return heard
}

describe('from a new terminal to its chat', () => {
  it('gets the new terminal its session, and its chat shows the text', async () => {
    const ptyId = await terminalAfterOneTurn()
    expect((await trackedSessions())[ptyId]?.sessionId).toBe(SESSION)
    // The provider itself cannot say: agy does not name the conversation a new terminal is on.
    const launch = world.c.service.providers.get('antigravity').launch
    expect(launch?.sessionOf({ ptyId, pid: world.c.service.pty.tuiProcesses().get(ptyId)?.pid ?? 0, account: null })).toBeNull()
    expect(rowOf(world, SESSION)?.provider).toBe('antigravity')

    await world.c.chat.start(SESSION, { takeOver: true })
    await waitStatus(world, SESSION, 'idle')
    await expect.poll(async () => textOf((await ipc(world).transcript(SESSION)).messages)).toBe('Typed in the terminal\nAnswered in the terminal.')
  })

  it('a session still in its terminal shows what was said there, and hands it over', async () => {
    const ptyId = await terminalAfterOneTurn()
    await trackedSessions()
    expect(textOf((await ipc(world).transcript(SESSION)).messages)).toBe('Typed in the terminal\nAnswered in the terminal.')
    const draft = await world.c.service.providerSwitch.handover(SESSION)
    expect(draft.text).toContain('User: Typed in the terminal\n\nAntigravity: Answered in the terminal.')
    expect(draft.text).not.toContain(MISSING_TERMINAL_TEXT)
    expect(world.c.service.pty.has(ptyId)).toBe(true)
  })

  it('ends the terminal before the chat opens', async () => {
    const ptyId = await terminalAfterOneTurn()
    await trackedSessions()

    await expect(world.c.chat.start(SESSION, { takeOver: false })).rejects.toThrow('running in its terminal')
    expect(world.c.service.pty.has(ptyId)).toBe(true)

    const order: string[] = []
    world.c.service.pty.onExit((id) => { if (id === ptyId) order.push('terminal ended') })
    world.c.chat.onState(() => { if (order.at(-1) !== 'chat state') order.push('chat state') })
    await world.c.chat.start(SESSION, { takeOver: true })
    await waitStatus(world, SESSION, 'idle')

    expect(order).toEqual(['terminal ended', 'chat state'])
    expect(world.c.service.pty.has(ptyId)).toBe(false)
    expect(latest(world, SESSION)?.error).toBeNull()
  })
})
