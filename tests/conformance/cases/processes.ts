import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { newChat, received, refused, say, sayUntil, settled, talkedTo, withStubborn } from '../acts'
import type { SessionId } from '@shared/domain/ids'
import type { ConformanceCase, Stage } from '../gate'
import { writesNotes, type ProviderKit } from '../kit'
import { newTerminal } from '../terminals'
import { must } from '../../fixtures/must'
import { aliveOf, starts } from '../world'

/** A chat whose program will take its time to end; those started later will not. */
async function stubborn(stage: Stage): Promise<SessionId> {
  stage.fake.behave({ ignoresStop: true })
  const id = await talkedTo(stage)
  stage.fake.behave({ ignoresStop: false })
  return id
}

const asksForOneAnswer = (kit: ProviderKit): boolean => kit.nullParts.close === undefined

/** Everything Apiary asks its program for one answer, with no chat, but a note (`process/note-at-quit`). */
function oneAnswers({ kit, world }: Stage, id: SessionId): (() => Promise<unknown>)[] {
  const adapter = world.c.service.providers.get(kit.id)
  const { conversations, usage } = adapter
  return [
    ...(conversations === null ? [] : [() => conversations.list(), () => conversations.load(id, world.work)]),
    () => adapter.probe(),
    ...(usage === null ? [] : [() => usage()]),
  ]
}

export const PROCESS_CASES: readonly ConformanceCase[] = [
  {
    id: 'process/none-left-at-quit', says: 'quitting mid-turn leaves none of its processes',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'Busy.' }, { hold: 'forever' }]])
      await sayUntil(world, fake, await newChat(world, kit), 'Start', 'forever')
      expect(aliveOf(fake)).toHaveLength(1)
      await world.quit()
      expect(aliveOf(fake)).toEqual([])
    },
  },
  {
    id: 'process/starting-at-quit', says: 'quitting ends a chat whose program has not answered yet',
    run: async ({ kit, world, fake }) => {
      fake.behave({ silent: true })
      const starting = world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'chat' }).then(() => null, () => null)
      await expect.poll(() => starts(fake).filter((s) => s.surface === 'chat')).toHaveLength(1)
      await world.quit()
      expect(aliveOf(fake)).toEqual([])
      await starting
    },
  },
  {
    id: 'process/ending-at-quit', says: 'quitting waits for a program that is slow to end, and starts nothing after it',
    run: withStubborn(async (stage) => {
      const { kit, world, fake } = stage
      const id = await stubborn(stage)
      const { chat, service } = world.c
      void chat.stop(id)
      // Whatever it is told, no second program comes.
      const reopened = chat.start(id, { takeOver: false }).then(() => null, () => null)
      const before = starts(fake).length
      await chat.stopAll()
      // Asked before the reopening is waited for: that waits for the old program too.
      expect(aliveOf(fake)).toEqual([])
      await reopened
      await expect(service.newSessionInFolder(world.work, { provider: kit.id, surface: 'chat' })).rejects.toThrow('closing')
      expect(starts(fake)).toHaveLength(before)
    }),
  },
  {
    id: 'process/one-answer-at-quit',
    needs: asksForOneAnswer,
    can: {
      says: 'quitting ends a program that was asked for one answer and has not given it',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        fake.behave({ silent: true })
        const { length } = oneAnswers(stage, id)
        for (let i = 0; i < length; i++) {
          const asked = Promise.allSettled([must(oneAnswers(stage, id)[i], 'a question')()])
          await expect.poll(() => aliveOf(fake)).toHaveLength(1)
          await world.quit()
          expect(aliveOf(fake)).toEqual([])
          await asked
          await world.restart()
        }
      },
    },
    cannot: {
      says: 'nothing it was asked for one answer is still running at quit',
      run: async ({ kit, world, fake }) => {
        await world.c.service.providers.get(kit.id).probe()
        await world.quit()
        expect(aliveOf(fake)).toEqual([])
      },
    },
  },
  {
    id: 'process/note-at-quit',
    needs: writesNotes,
    can: {
      says: 'quitting ends a note it is writing for another agent',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        fake.script([[{ hold: 'forever' }]])
        await world.c.service.providerSwitch.handover(id)
        const note = Promise.allSettled([world.c.service.providerSwitch.note(id)])
        await expect.poll(() => aliveOf(fake)).toHaveLength(1)
        await world.quit()
        expect(aliveOf(fake)).toEqual([])
        await note
      },
    },
    cannot: {
      says: 'a note asked for starts no program',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        const before = starts(fake).length
        await world.c.service.providerSwitch.note(id)
        expect(starts(fake)).toHaveLength(before)
      },
    },
  },
  {
    id: 'process/terminal-at-quit',
    needs: (kit) => kit.declares.terminal !== null,
    can: {
      says: 'quitting ends a program in a terminal, and starts none to ask about it',
      run: async ({ kit, world, fake }) => {
        await newTerminal(world, kit)
        const before = starts(fake).length
        await world.quit()
        expect(aliveOf(fake)).toEqual([])
        expect(starts(fake)).toHaveLength(before)
      },
    },
    cannot: {
      says: 'a refused terminal leaves nothing to end at quit',
      run: async ({ kit, world, fake }) => {
        await refused(kit, fake, () => world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' }))
        await world.quit()
        expect(starts(fake)).toEqual([])
      },
    },
  },
  {
    id: 'process/one-of-two',
    needs: (kit) => kit.declares.terminal !== null && kit.declares.sessions.changeSurface,
    can: {
      says: 'a terminal and a chat asked for while the last chat ends: one gets the conversation, once that program has gone',
      run: withStubborn(async (stage) => {
        const { world, fake } = stage
        const id = await stubborn(stage)
        const terminal = world.c.chat.resumeInTerminal(id)
        await expect.poll(() => world.c.chat.state(id)?.status ?? 'exited').toBe('exited')
        const chat = world.c.chat.start(id, { takeOver: false })
        const answers = await Promise.allSettled([terminal, chat])
        expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected'])
        const own = () => starts(fake).filter((s) => s.surface !== 'other')
        await expect.poll(own).toHaveLength(2)
        expect(own().flatMap((s) => s.beside)).toEqual([])
      }),
    },
    cannot: {
      says: 'a terminal asked for while its chat ends is refused, and the chat opens again alone',
      run: withStubborn(async (stage) => {
        const { kit, world, fake } = stage
        const id = await stubborn(stage)
        const stopped = world.c.chat.stop(id)
        await refused(kit, fake, () => world.c.chat.resumeInTerminal(id))
        await stopped
        await world.c.chat.start(id, { takeOver: false })
        await settled(world, id)
        expect(starts(fake).flatMap((s) => s.beside)).toEqual([])
      }),
    },
  },
  {
    id: 'env/only-its-own', says: 'no program of its own is given what belongs to another agent, or to another session',
    run: async ({ kit, world, fake }) => {
      for (const [name, value] of Object.entries(kit.strangers)) vi.stubEnv(name, value)
      const adapter = world.c.service.providers.get(kit.id)
      // The person's shell profile exports them too, after Apiary's own environment was cleaned.
      const removed = Object.entries(kit.strangers).filter(([name]) => adapter.env.strip.some((rule) => rule.test(name)))
      writeFileSync(join(world.home, '.profile'), ['export PROFILE_WAS_READ=1', ...removed.map(([name, value]) => `export ${name}=${value}`), ''].join('\n'))
      await say(world, await newChat(world, kit), 'Hello')
      await adapter.probe()
      if (kit.usage !== null) await adapter.usage?.()
      if (kit.declares.terminal !== null) await world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' })
      const surfaces = kit.declares.terminal === null ? ['chat'] : ['chat', 'terminal']
      await expect.poll(() => starts(fake).map((s) => s.surface)).toEqual(expect.arrayContaining(surfaces))
      for (const { surface, env } of starts(fake)) {
        // Apiary's own environment is passed on, so a stranger that is missing was removed.
        expect(env.HOME, surface).toBe(world.home)
        expect(env.PROFILE_WAS_READ, surface).toBe('1')
        expect(Object.keys(env).filter((name) => name in kit.strangers), surface).toEqual([])
      }
      expect(received(fake, 'open').length).toBeGreaterThan(0)
    },
  },
]
