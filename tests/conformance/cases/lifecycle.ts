import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'vitest'
import type { SessionId } from '@shared/domain/ids'
import { must } from '../../fixtures/must'
import { chatOf, erase, fileOf, newChat, readsOf, refused, rowOf, say, sayUntil, settled, talkedTo } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import { writesItsFiles } from '../kit'
import { inTerminal } from '../terminals'
import { aliveOf } from '../world'

const BOTH = 'One\nHeard: One\nTwo\nHeard: Two'

/** Removes a session whose chat only waits; gives back what its file held before. */
async function removed({ kit, world, fake }: Stage): Promise<{ id: SessionId; before: string }> {
  const id = await newChat(world, kit)
  await say(world, id, 'A secret wombat')
  await world.c.service.refresh()
  const before = fileOf(world, id)
  expect(before).toContain('wombat')
  await world.c.service.removeSession(id)
  expect(world.c.chat.holds(id)).toBe(false)
  expect(aliveOf(fake)).toEqual([])
  expect(rowOf(world, id)?.archived).toBe(true)
  return { id, before }
}

/** A chat of two turns, stopped, whose file `damage` then changes. */
async function damaged({ kit, world }: Stage, damage: (text: string) => string): Promise<{ id: SessionId; file: string }> {
  const id = await newChat(world, kit)
  await say(world, id, 'One')
  await say(world, id, 'Two')
  await world.c.chat.stop(id)
  expect(await readsOf(world, id)).toBe(BOTH)
  const file = must(rowOf(world, id), 'a row').filePath
  writeFileSync(file, damage(readFileSync(file, 'utf8')))
  return { id, file }
}

/** An erase with one chat waiting and another at work, which then finishes. */
async function erasedInUse(stage: Stage) {
  const { kit, world, fake } = stage
  const idle = await talkedTo(stage)
  fake.script([[{ hold: 'turn' }, { say: 'There.' }]])
  const working = await newChat(world, kit)
  await sayUntil(world, fake, working, 'Finish it', 'turn')
  await world.c.service.refresh()
  const { failed } = await erase(world)
  expect(chatOf(world, working).status).toBe('busy')
  fake.release('turn')
  await settled(world, working)
  expect(await readsOf(world, working)).toContain('There.')
  return { idle, working, failed }
}

async function tornEnd(stage: Stage): Promise<SessionId> {
  const { id, file } = await damaged(stage, (text) => text)
  appendFileSync(file, '{"type":"assistant","uuid":"u9","message":{"role":"assi')
  expect(await readsOf(stage.world, id)).toBe(BOTH)
  return id
}

async function goesOn({ world }: Stage, id: SessionId, read = 'Three\nHeard: Three'): Promise<void> {
  await world.c.chat.start(id, { takeOver: false })
  await say(world, id, 'Three')
  expect(await readsOf(world, id)).toContain(read)
}

const linesOf = (text: string): string[] => text.split('\n').filter(Boolean)

export const LIFECYCLE_CASES: readonly ConformanceCase[] = [
  {
    id: 'remove/idle',
    needs: writesItsFiles,
    can: {
      says: 'removing a session ends its waiting chat and erases Apiary\'s copy of the text',
      run: async (stage) => {
        const { id } = await removed(stage)
        expect(fileOf(stage.world, id)).not.toContain('wombat')
      },
    },
    cannot: {
      says: 'removing a session ends its waiting chat and leaves the program\'s own file as it was',
      run: async (stage) => {
        const { id, before } = await removed(stage)
        expect(fileOf(stage.world, id)).toBe(before)
      },
    },
  },
  {
    id: 'remove/while-working', says: 'a session at work is not removed, and goes on',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'Nearly.' }, { hold: 'turn' }, { say: 'There.' }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'Finish it', 'turn')
      await world.c.service.refresh()
      expect(await refused(kit, fake, () => world.c.service.removeSession(id))).toContain('still working')
      fake.release('turn')
      await settled(world, id)
      expect(rowOf(world, id)?.archived).toBe(false)
      expect(await readsOf(world, id)).toContain('There.')
    },
  },
  {
    id: 'remove/in-terminal',
    needs: (kit) => kit.declares.terminal !== null && kit.declares.sessions.changeSurface,
    can: {
      says: 'a session is not removed while its terminal runs, and is once its program has been quit there',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        const ptyId = await inTerminal(world, id)
        expect(await refused(kit, fake, () => world.c.service.removeSession(id))).toContain(`Quit ${kit.name} in that terminal`)
        world.c.service.pty.write(ptyId, '\u0003')
        await expect.poll(() => world.c.service.pty.has(ptyId)).toBe(false)
        await world.c.service.removeSession(id)
        expect(rowOf(world, id)?.archived).toBe(true)
      },
    },
    cannot: {
      says: 'a chat it refused a terminal for is removed as any other',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        await refused(kit, fake, () => world.c.chat.resumeInTerminal(id))
        await world.c.service.removeSession(id)
        expect(rowOf(world, id)?.archived).toBe(true)
      },
    },
  },
  {
    id: 'erase/in-use',
    needs: writesItsFiles,
    can: {
      says: 'an erase ends a chat that only waits and takes its text, and leaves one at work, saying why',
      run: async (stage) => {
        const { idle, working, failed } = await erasedInUse(stage)
        const { kit, world } = stage
        expect(failed).toEqual([{ item: 'providerJournals', reason: expect.stringMatching(new RegExp(`^.*${kit.name} is still working on this conversation`)) as string }])
        expect(world.c.chat.holds(idle)).toBe(false)
        expect(fileOf(world, idle)).not.toContain('Hello')
        expect(fileOf(world, working)).toContain('Finish it')
      },
    },
    cannot: {
      says: 'an erase of what Apiary wrote ends none of its chats and leaves the program\'s own files as they were',
      run: async (stage) => {
        const { idle, working, failed } = await erasedInUse(stage)
        expect(failed).toEqual([])
        expect(stage.world.c.chat.holds(idle)).toBe(true)
        expect(await readsOf(stage.world, idle)).toBe('Hello\nHeard: Hello')
        expect(await readsOf(stage.world, working)).toContain('Finish it')
      },
    },
  },
  {
    id: 'damage/torn-end',
    needs: writesItsFiles,
    can: {
      says: 'a line cut off at the end costs only itself, and the next turn is kept whole',
      run: async (stage) => { await goesOn(stage, await tornEnd(stage)) },
    },
    cannot: {
      says: 'a line cut off at the end of the program\'s own file hides nothing before it, and the chat goes on',
      run: async (stage) => { await goesOn(stage, await tornEnd(stage), 'Heard: Three') },
    },
  },
  {
    id: 'damage/bad-line', says: 'a line that is not JSON costs only itself',
    run: async (stage) => {
      const { id } = await damaged(stage, (text) => `${linesOf(text).flatMap((line) => [line, 'a line of nonsense']).join('\n')}\n`)
      expect(await readsOf(stage.world, id)).toBe(BOTH)
      await goesOn(stage, id)
    },
  },
  {
    id: 'damage/half-a-turn', says: 'a turn whose answer was never written shows what was asked',
    run: async (stage) => {
      const { id } = await damaged(stage, (text) => {
        const lines = linesOf(text)
        return `${lines.slice(0, lines.map((line) => line.includes('Heard: Two')).lastIndexOf(true)).join('\n')}\n`
      })
      expect(await readsOf(stage.world, id)).toBe('One\nHeard: One\nTwo')
      await goesOn(stage, id)
    },
  },
  {
    id: 'damage/empty', says: 'an emptied file is no error, and the session is still listed',
    run: async (stage) => {
      const { id } = await damaged(stage, () => '')
      expect(await readsOf(stage.world, id)).toBe('')
      expect(rowOf(stage.world, id)).toMatchObject({ provider: stage.kit.id, archived: false })
    },
  },
]
