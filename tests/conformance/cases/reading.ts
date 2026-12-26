/** The text Apiary keeps of a conversation, and what its program still has of it. */
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import { expect, vi } from 'vitest'
import { IPC } from '@shared/api'
import type { SessionId } from '@shared/domain/ids'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { must } from '../../fixtures/must'
import { chatOf, erase, ipc, nativeOf, newChat, readsOf, rowOf, sayUntil, settled, storedConversation, talkedTo, textOf, withStubborn } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import { loadsText, writesItsFiles } from '../kit'
import { starts, type ConformanceWorld } from '../world'

/** What a window showing the session reads again, which asks its program for nothing. */
const shownText = async (world: ConformanceWorld, id: SessionId): Promise<string> => textOf((await ipc(world).readAgain(id)).messages)

/** A chat whose program died in the middle of its first answer, "I was about to". */
async function cutOff({ kit, world, fake }: Stage): Promise<SessionId> {
  fake.script([[{ say: 'I was about to' }, { hold: 'crash' }, { crash: 3 }]])
  const id = await newChat(world, kit)
  await sayUntil(world, fake, id, 'Do the thing', 'crash')
  await expect.poll(() => chatOf(world, id).streaming?.text).toBe('I was about to')
  fake.release('crash')
  await expect.poll(() => chatOf(world, id).status).toBe('exited')
  await world.c.service.refresh()
  await expect.poll(() => shownText(world, id)).toContain('Do the thing')
  return id
}

/** What the program has of the session, from now on: one turn. */
function programHas({ kit, world, fake }: Stage, id: SessionId, you: string, agent: string): void {
  kit.store(fake, world.home, [{ id: nativeOf(world, id), cwd: world.work, title: 'Nest plans', updatedAtMs: Date.now(), turns: [{ you, agent }] }])
}

/** A conversation of its program's, picked in the import dialog, with its text read in. */
async function imported(stage: Stage): Promise<SessionId> {
  const { world } = stage
  const id = await storedConversation(stage)
  await ipc(world).discovered()
  await ipc(world).importSessions([id])
  await expect.poll(() => shownText(world, id)).toContain('In tall trees.')
  return id
}

/** Its program's answer to the next question for a conversation's text, kept back until it `arrives`. */
function heldText({ kit, world }: Stage): { has: () => boolean; arrives: () => void } {
  const conversations = must(world.c.service.providers.get(kit.id).conversations, 'its conversations')
  const load = conversations.load.bind(conversations)
  let answered = false
  let arrives = (): void => {}
  const kept = new Promise<void>((resolve) => { arrives = resolve })
  vi.spyOn(conversations, 'load').mockImplementationOnce(async (...of) => {
    const messages = await load(...of)
    answered = true
    await kept
    return messages
  })
  return { has: () => answered, arrives }
}

async function opened({ world }: Stage, id: SessionId): Promise<void> {
  await world.c.chat.start(id, { takeOver: false })
  await settled(world, id)
}

/** What every window is told of changed sessions from now on. */
function windowsHear(): unknown[] {
  const told: unknown[] = []
  const send = (channel: string, change: unknown): void => { if (channel === IPC.treeChanged.channel) told.push(change) }
  const window = { isDestroyed: () => false, webContents: { isDestroyed: () => false, isCrashed: () => false, send } }
  vi.spyOn(BrowserWindow, 'getAllWindows').mockReturnValue([window] as unknown as ReturnType<typeof BrowserWindow.getAllWindows>)
  return told
}

/** Regent's `find_sessions`, with the tool dependencies the residents have. */
async function regentFinds(world: ConformanceWorld, query: string): Promise<string> {
  const { tools, knowledge } = world.c.residents['deps']
  const tool = must(toolsFor(['sessions.read']).find((t) => t.name === 'find_sessions'), 'find_sessions')
  const space = new ResidentSpace(join(world.home, 'residents'), 'regent')
  return JSON.stringify(await tool.call({ query }, { residentId: 'regent', space }, { ...tools, knowledge } as ToolDeps))
}

export const READING_CASES: readonly ConformanceCase[] = [
  {
    id: 'search/found', says: 'what was said is found by search, and by Apiary\'s own helpers only as far as its owner agreed',
    run: async (stage) => {
      const { kit, world, fake } = stage
      fake.script([[{ say: 'The heron mock is stale.' }]])
      const id = await talkedTo(stage)
      await expect.poll(() => world.c.service.searchSessions('heron')).toEqual([id])
      const helpers = (): Promise<string> => regentFinds(world, 'heron')
      const shown = id.slice(0, 8)
      if (kit.helpersRead === 'free') { await expect.poll(helpers).toContain(shown); return }
      expect(await helpers()).not.toContain(shown)
      if (kit.helpersRead === null) return
      const { gate } = world.c.privacy
      await gate.grant(kit.helpersRead)
      await expect.poll(helpers).toContain(shown)
      await gate.revoke(kit.helpersRead)
      expect(await helpers()).not.toContain(shown)
    },
  },
  {
    id: 'text/cut-off',
    needs: loadsText,
    can: {
      says: 'a turn a crash cut off is made whole when the chat opens again, and the windows are told to read it again',
      run: async (stage) => {
        const { world } = stage
        const id = await cutOff(stage)
        await expect.poll(() => shownText(world, id)).toBe('Do the thing\nI was about to')
        const told = windowsHear()
        programHas(stage, id, 'Do the thing', 'I was about to do the whole thing, and did.')
        await opened(stage, id)
        await expect.poll(() => shownText(world, id)).toBe('Do the thing\nI was about to do the whole thing, and did.')
        await expect.poll(() => told).toContainEqual({ sessions: [id], rewritten: true })
      },
    },
    cannot: {
      says: 'a turn a crash cut off stays as it was when the chat opens again',
      run: async (stage) => {
        const id = await cutOff(stage)
        const before = await readsOf(stage.world, id)
        await opened(stage, id)
        expect(await readsOf(stage.world, id)).toBe(before)
      },
    },
  },
  {
    id: 'text/lost',
    needs: loadsText,
    can: {
      says: 'a turn its program has lost is kept, read or opened, and the chat says so',
      run: async (stage) => {
        const { world } = stage
        const id = await cutOff(stage)
        programHas(stage, id, 'Something older', 'An older answer.')
        const both = 'Do the thing\nI was about to\nSomething older\nAn older answer.'
        expect(await readsOf(world, id)).toBe(both)
        await opened(stage, id)
        await expect.poll(() => JSON.stringify(chatOf(world, id).live)).toContain('has no record of the last messages')
        expect(await readsOf(world, id)).toBe(both)
      },
    },
    cannot: {
      says: 'opening a session takes nothing from it, adds nothing to it and has nothing to say of it',
      run: async (stage) => {
        const { world } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        await opened(stage, id)
        expect(chatOf(world, id)).toMatchObject({ error: null, ended: null })
        expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello')
      },
    },
  },
  {
    id: 'text/not-beside-its-own',
    needs: loadsText,
    can: {
      says: 'a session is read from its program only once the one its chat ran has gone',
      run: withStubborn(async (stage) => {
        const { world, fake } = stage
        fake.behave({ ignoresStop: true })
        const id = await talkedTo(stage)
        fake.behave({ ignoresStop: false })
        world.c.service['store'].providers.updateEngine(id, { needsLoad: true })
        const stopped = world.c.chat.stop(id)
        await ipc(world).transcript(id)
        await stopped
        expect(starts(fake).flatMap((s) => s.beside)).toEqual([])
      }),
    },
    cannot: {
      says: 'reading a session starts none of its programs',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        const before = starts(fake).length
        expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello')
        expect(starts(fake)).toHaveLength(before)
      },
    },
  },
  {
    id: 'text/second-import',
    needs: loadsText,
    can: {
      says: 'the name a person gave, and words its program has lost, are kept through another load and another import',
      run: async (stage) => {
        const { world } = stage
        const id = await imported(stage)
        await world.c.service.renameSession(id, 'Flaky kingfisher')
        programHas(stage, id, 'And the egret?', 'Its fixture is stale.')
        await opened(stage, id)
        await expect.poll(() => shownText(world, id)).toContain('Its fixture is stale.')
        await world.c.chat.stop(id)
        await ipc(world).discovered()
        await ipc(world).importSessions([id])
        await world.c.service.refresh({ full: true })
        expect(rowOf(world, id)?.title).toBe('Flaky kingfisher')
        expect(await readsOf(world, id)).toContain('In tall trees.')
        await expect.poll(() => world.c.service.searchSessions('egret')).toEqual([id])
      },
    },
    cannot: {
      says: 'the name a person gave is kept through a restart and a scan of everything',
      run: async (stage) => {
        const { world } = stage
        const id = await talkedTo(stage)
        await world.c.service.renameSession(id, 'Flaky kingfisher')
        await world.restart()
        await world.c.service.refresh({ full: true })
        expect(rowOf(world, id)?.title).toBe('Flaky kingfisher')
      },
    },
  },
  {
    id: 'erase/opened-again',
    needs: loadsText,
    can: {
      says: 'erased text stays away, also when it was just being read in, until a person opens the session again',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await imported(stage)
        expect((await erase(world)).failed).toEqual([])
        const before = starts(fake).length
        expect(await shownText(world, id)).toBe('')
        expect(starts(fake)).toHaveLength(before)

        const text = heldText(stage)
        const opening = ipc(world).transcript(id)
        await expect.poll(() => text.has()).toBe(true)
        const trimmed = vi.spyOn(world.c.service.conversations, 'trim')
        const erased = erase(world)
        await expect.poll(() => trimmed.mock.calls.map(([of]) => of)).toContain(id)
        text.arrives()
        expect((await erased).failed).toEqual([])
        expect(textOf((await opening).messages)).toBe('')
        expect(starts(fake).length).toBeGreaterThan(before)
        expect(await shownText(world, id)).toBe('')
        expect(rowOf(world, id)?.title).toBe('Nest plans')
        expect(await readsOf(world, id)).toContain('In tall trees.')
      },
    },
    cannot: {
      says: 'an erase takes only what Apiary wrote, and no opening brings that back',
      run: async (stage) => {
        const { kit, world } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        expect((await erase(world)).failed).toEqual([])
        const left = writesItsFiles(kit) ? '' : 'Hello\nHeard: Hello'
        expect(await readsOf(world, id)).toBe(left)
        await opened(stage, id)
        expect(await readsOf(world, id)).toBe(left)
      },
    },
  },
]
