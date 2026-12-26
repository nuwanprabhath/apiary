/** Which `agy` processes are alive at the same time, and what is left of them, through the app's own graph. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorld, ipc, isAlive, newChat, RECORDED_ID, rowOf, sid, waitStatus, type World } from './world'

let world: World

beforeEach(() => { world = createWorld() })
afterEach(async () => { await world.dispose() })

/** The pids still alive. */
const left = (): number[] => world.runs().map((r) => r.pid).filter(isAlive)

/** The pids another agy was started beside. */
const overlaps = (): number[] => world.runs().flatMap((r) => r.beside)

/** A chat with a row, on an agy that SIGTERM does not end. */
async function stubbornChat() {
  vi.stubEnv('FAKE_AGY_STAYS', '1')
  const id = await newChat(world)
  await waitStatus(world, id, 'idle')
  await expect.poll(() => rowOf(world, id)).not.toBeNull()
  return id
}

describe('a conversation whose agy is still ending', () => {
  it('is opened again only once that agy has gone', async () => {
    const id = await stubbornChat()
    const stopped = world.c.chat.stop(id)
    expect(world.c.chat.state(id)?.status ?? 'exited').toBe('exited')
    await world.c.chat.start(id, { takeOver: false })
    await stopped
    await expect.poll(() => world.runs().length, { timeout: 15_000 }).toBe(2)
    expect(overlaps()).toEqual([])
  })

  it('gets its terminal only once that agy has gone', async () => {
    const id = await stubbornChat()
    const stopped = world.c.chat.stop(id)
    await world.c.chat.resumeInTerminal(id)
    await stopped
    await expect.poll(() => world.runs().length, { timeout: 15_000 }).toBe(2)
    expect(overlaps()).toEqual([])
  })

  it('goes to only one of a terminal and a chat asked for while it ends', async () => {
    const id = await stubbornChat()
    const waits = vi.spyOn(world.c.chat['deps'].chats, 'ended')
    const terminal = world.c.chat.resumeInTerminal(id)
    await expect.poll(() => world.c.chat.state(id)?.status ?? 'exited').toBe('exited')
    const chat = world.c.chat.start(id, { takeOver: false })
    await vi.waitFor(() => { expect(waits).toHaveBeenCalled() })
    const answers = await Promise.allSettled([terminal, chat])
    expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(overlaps()).toEqual([])
  })

  it('is not read by another agy meanwhile', async () => {
    const id = await stubbornChat()
    world.c.service['store'].providers.updateEngine(id, { needsLoad: true })
    const stopped = world.c.chat.stop(id)
    await ipc(world).transcript(id)
    await stopped
    expect(overlaps()).toEqual([])
  })

  it('is waited for at quit', async () => {
    const id = await stubbornChat()
    void world.c.chat.stop(id)
    await world.c.chat.stopAll()
    expect(left()).toEqual([])
  })
})

describe('quitting', () => {
  it('ends a new chat that is still starting', async () => {
    vi.stubEnv('FAKE_AGY_MUTE', '1')
    const starting = newChat(world).then(() => 'started', () => 'refused')
    await expect.poll(() => left().length, { timeout: 15_000 }).toBe(1)
    await world.c.service.dispose()
    expect(await starting).toBe('refused')
    expect(left()).toEqual([])
  })

  it.each(['list', 'load', 'usage', 'probe'] as const)('ends an agy asked for one answer: %s', async (what) => {
    vi.stubEnv('FAKE_AGY_MUTE', '1')
    const agy = world.c.service.providers.get('antigravity')
    const ask = {
      list: () => agy.conversations?.list(), load: () => agy.conversations?.load(sid(RECORDED_ID), world.work), usage: () => agy.usage?.(), probe: () => agy.probe(),
    }
    const asked = Promise.allSettled([ask[what]()])
    await expect.poll(() => left().length, { timeout: 15_000 }).toBe(1)
    await world.c.service.dispose()
    expect(left()).toEqual([])
    await asked
  })

  it('asks agy nothing about a terminal that ends with Apiary', async () => {
    await world.c.service.newSessionInFolder(world.work, { provider: 'antigravity', surface: 'terminal' })
    await expect.poll(() => world.runs().length, { timeout: 15_000 }).toBe(1)
    const list = vi.spyOn(world.c.service.providers.get('antigravity').conversations ?? { list: () => Promise.resolve([]) }, 'list')
    await world.c.service.dispose()
    await Promise.allSettled(list.mock.results.map((r): unknown => r.value))
    expect(list).toHaveBeenCalled()
    expect(world.runs()).toHaveLength(1)
  })

  it('starts no chat afterwards', async () => {
    const id = await stubbornChat()
    void world.c.chat.stop(id)
    const reopened = world.c.chat.start(id, { takeOver: false }).then(() => 'started', () => 'refused')
    await world.c.chat.stopAll()
    expect(await reopened).toBe('refused')
    await expect(newChat(world)).rejects.toThrow('closing')
    expect(world.runs()).toHaveLength(1)
  })
})
