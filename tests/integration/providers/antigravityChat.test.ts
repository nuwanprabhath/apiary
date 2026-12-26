/** An Antigravity chat through `ChatService`, against `fake-agy`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/api'
import { BrowserWindow } from 'electron'
import { createWorld, ipc, journalText, keeps, latest, newChat, rowOf, say, textOf, waitStatus, type World } from './world'

let world: World

beforeEach(() => { world = createWorld() })
afterEach(async () => { await world.dispose() })

/** A chat whose agy dies in the middle of its first answer, "I was about to". */
async function crashedMidTurn() {
  vi.stubEnv('FAKE_AGY_SAMPLE', 'by-hand-crash')
  const id = await newChat(world)
  await waitStatus(world, id, 'idle')
  world.c.chat.send(id, 'Do the thing')
  await waitStatus(world, id, 'exited')
  await expect.poll(() => journalText(world, id)).toContain('I was about to')
  return id
}

describe('an Antigravity chat', () => {
  it('streams, asks, is allowed, and finishes through ChatService', async () => {
    // A pause between recorded messages, so the answer is seen arriving.
    vi.stubEnv('FAKE_AGY_PACE', '30')
    const id = await newChat(world)
    await waitStatus(world, id, 'idle')
    await say(world, id, '/usage')

    world.c.chat.send(id, 'Create file hello.txt containing hi')
    await expect.poll(() => latest(world, id)?.permissions.length, { timeout: 15_000 }).toBe(1)
    const asked = latest(world, id)
    expect(asked?.status).toBe('busy')
    world.c.chat.respond(id, asked?.permissions[0]?.requestId ?? '', { behavior: 'allow' })
    await waitStatus(world, id, 'idle')

    const done = latest(world, id)
    expect(done?.ended).toMatchObject({ reason: 'done', error: null })
    expect(done?.permissions).toEqual([])
    const streamed = world.states.map((s) => s.streaming?.text ?? '').filter((t) => t !== '')
    expect(new Set(streamed).size).toBeGreaterThan(1)

    await expect.poll(async () => textOf((await ipc(world).transcript(id)).messages)).toContain('hello.txt')
    const page = await ipc(world).transcript(id)
    expect(textOf(page.messages)).toContain('Create file hello.txt containing hi')
    expect(page.messages.some((m) => m.blocks.some((b) => b.type === 'tool_result' && !b.isError))).toBe(true)
    expect(rowOf(world, id)?.provider).toBe('antigravity')
  })

  it('is heard as its own agent\'s when it cannot be started again', async () => {
    const id = await newChat(world)
    await waitStatus(world, id, 'idle')
    vi.spyOn(world.c.chat['deps'].chats, 'start').mockImplementation(() => { throw new Error('No room') })
    await expect(world.c.chat.reload(id, null)).rejects.toThrow('No room')
    expect(latest(world, id)).toMatchObject({ status: 'exited', error: 'No room', provider: 'antigravity' })
  })

  it('fills in a turn a crash cut off on the next open', async () => {
    const id = await crashedMidTurn()

    world.record('whole', keeps([{ you: 'Do the thing', agy: 'I was about to do the whole thing, and did.' }]))
    vi.stubEnv('FAKE_AGY_SAMPLE', 'whole')
    await world.c.chat.start(id, { takeOver: false })
    await waitStatus(world, id, 'idle')

    await expect.poll(() => journalText(world, id)).toContain('do the whole thing, and did.')
    const page = await ipc(world).transcript(id)
    expect(page.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(textOf(page.messages)).toBe('Do the thing\nI was about to do the whole thing, and did.')
  })

  it('tells the windows to read a transcript again when its journal is rewritten', async () => {
    const id = await crashedMidTurn()
    await expect.poll(() => rowOf(world, id)).not.toBeNull()
    const open = await ipc(world).transcript(id)
    expect(textOf(open.messages)).toContain('I was about to')

    const told: unknown[] = []
    vi.spyOn(BrowserWindow, 'getAllWindows').mockReturnValue([
      { isDestroyed: () => false, webContents: { isDestroyed: () => false, isCrashed: () => false, send: (channel: string, change: unknown) => { if (channel === IPC.treeChanged.channel) told.push(change) } } },
    ] as unknown as ReturnType<typeof BrowserWindow.getAllWindows>)
    world.record('whole', keeps([{ you: 'Do the thing', agy: 'I was about to do the whole thing, and did.' }]))
    vi.stubEnv('FAKE_AGY_SAMPLE', 'whole')
    await world.c.chat.start(id, { takeOver: false })
    await waitStatus(world, id, 'idle')
    await expect.poll(() => journalText(world, id)).toContain('did.')
    await expect.poll(() => told).toContainEqual({ sessions: [id], rewritten: true })
    expect(textOf((await ipc(world).transcript(id)).messages)).toContain('did.')
  })

  it('keeps a turn agy lost when the transcript is only read, and says so when the chat opens', async () => {
    const id = await crashedMidTurn()
    world.record('lost', keeps([{ you: 'Something older', agy: 'An older answer.' }]))
    vi.stubEnv('FAKE_AGY_SAMPLE', 'lost')
    // The crash left the journal marked as lacking text, so opening the transcript loads it from agy.
    await expect.poll(() => rowOf(world, id)).not.toBeNull()
    expect(world.c.service['store'].providers.engine(id)?.needsLoad).toBe(true)
    await ipc(world).transcript(id)
    await expect.poll(() => world.c.service['store'].providers.engine(id)?.needsLoad).toBe(false)
    const whole = 'Do the thing\nI was about to\nSomething older\nAn older answer.'
    expect(textOf((await ipc(world).transcript(id)).messages)).toBe(whole)

    await world.c.chat.start(id, { takeOver: false })
    await waitStatus(world, id, 'idle')
    await expect.poll(() => JSON.stringify(latest(world, id))).toContain('agy has no record of the last messages')
    expect(textOf((await ipc(world).transcript(id)).messages)).toBe(whole)
  })
})
