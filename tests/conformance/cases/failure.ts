import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import { must } from '../../fixtures/must'
import { chatOf, nativeOf, newChat, readsOf, received, rowOf, say, sayUntil, talkedTo, withStubborn } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import { writesItsFiles } from '../kit'
import { isAlive, starts } from '../world'

/** What the chat tells the person went wrong, wherever it says it. */
const saysWhy = (state: ChatState): string => state.error ?? state.ended?.error ?? ''
const SOMETHING = expect.stringMatching(/\S/) as string

async function atLimit({ kit, world, fake }: Stage, resetsAtMs: number | null) {
  fake.script([[{ limit: { resetsAtMs } }]])
  const id = await newChat(world, kit)
  await say(world, id, 'One more thing')
  return id
}

/** A listed session whose chat was stopped, and which its program then no longer has. */
async function lost(stage: Stage) {
  const { kit, world, fake } = stage
  const id = await talkedTo(stage)
  await world.c.chat.stop(id)
  kit.lose(fake, nativeOf(world, id), must(rowOf(world, id), 'a row').filePath)
  return id
}

export const FAILURE_CASES: readonly ConformanceCase[] = [
  {
    id: 'failure/usage-limit', says: 'a usage limit ends the turn as one, says when it lifts, and the chat goes on after it',
    run: async (stage) => {
      const { world } = stage
      const until = Date.now() + 2 * 3_600_000
      const id = await atLimit(stage, until)
      const { ended, status } = chatOf(world, id)
      expect(ended).toMatchObject({ reason: 'quota', error: SOMETHING })
      expect(Math.abs((ended?.resetsAtMs ?? 0) - until)).toBeLessThan(120_000)
      expect(status).toBe('idle')
      await say(world, id, 'Later')
      expect(chatOf(world, id).ended?.reason).not.toBe('quota')
      expect(await readsOf(world, id)).toContain('Heard: Later')
    },
  },
  {
    id: 'failure/usage-limit-without-a-time', says: 'a usage limit that does not say when it lifts makes up no time',
    run: async (stage) => {
      const id = await atLimit(stage, null)
      expect(chatOf(stage.world, id).ended).toMatchObject({ reason: 'quota', resetsAtMs: null })
    },
  },
  {
    id: 'failure/signed-out', says: 'signed out, the chat says so instead of looking finished, and so does the provider when the sign-in is its own',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ signedOut: true }]])
      const id = await newChat(world, kit)
      world.c.chat.send(id, 'Hello?')
      await expect.poll(() => `${saysWhy(chatOf(world, id))} ${JSON.stringify(chatOf(world, id).live)}`).toMatch(/signed out|sign in|authenticate/i)
      await expect.poll(() => chatOf(world, id).status).not.toBe('busy')
      if (kit.signIn === 'program') await expect.poll(() => world.c.service.providers.state().providers.find((p) => p.id === kit.id)?.readiness).toBe('signed-out')
    },
  },
  {
    id: 'failure/unknown-output', says: 'a turn of nothing Apiary can read ends, and the chat says so',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ unknownOutput: true }]])
      const id = await newChat(world, kit)
      await say(world, id, 'Draw me a bird')
      const state = chatOf(world, id)
      expect(state.status).toBe('idle')
      // As the agent's words, or as what went wrong.
      expect(`${saysWhy(state)} ${JSON.stringify(state.live.filter((m) => m.role === 'assistant'))}`).toMatch(/cannot read/)
    },
  },
  {
    id: 'failure/unknown-end', says: 'a turn that ends for a reason Apiary does not know still ends, with its answer',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'All done.' }, { unknownEnd: true }]])
      const id = await newChat(world, kit)
      await say(world, id, 'Finish')
      expect(chatOf(world, id).status).toBe('idle')
      expect(await readsOf(world, id)).toBe('Finish\nAll done.')
      await say(world, id, 'And again')
      expect(await readsOf(world, id)).toContain('Heard: And again')
    },
  },
  {
    id: 'failure/crash-mid-turn', says: 'a crash ends the chat with a reason, keeps what was done, and the chat opens again',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'Reading.' }, { tool: { does: 'read', subject: 'notes.txt' }, result: 'three birds' }, { hold: 'before' }, { crash: 3 }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'Count the birds', 'before')
      await expect.poll(() => JSON.stringify(chatOf(world, id).live)).toContain('three birds')
      fake.release('before')
      await expect.poll(() => chatOf(world, id).status).toBe('exited')
      expect(chatOf(world, id)).toMatchObject({ error: SOMETHING, permissions: [], streaming: null, turnStartedAt: null })
      expect(await readsOf(world, id)).toBe('Count the birds\nReading.\nthree birds')
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Go on')
      expect(await readsOf(world, id)).toContain('Heard: Go on')
      expect(starts(fake).filter((s) => s.surface === 'chat').map((s) => s.beside)).toEqual([[], []])
    },
  },
  {
    id: 'failure/conversation-gone',
    needs: writesItsFiles,
    can: {
      says: 'a conversation its program has lost is said to be gone, each time it is opened, and can still be read',
      run: async (stage) => {
        const { world } = stage
        const id = await lost(stage)
        for (let opened = 0; opened < 2; opened++) {
          const before = world.states.length
          await world.c.chat.start(id, { takeOver: false })
          await expect.poll(() => world.states.slice(before).at(-1)).toMatchObject({
            status: 'exited', errorCode: 'conversation-gone', error: expect.stringContaining('no longer has this conversation') as string,
          })
        }
        expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello')
      },
    },
    cannot: {
      says: 'a session whose file is gone ends with what its program says of it, each time it is opened',
      run: async (stage) => {
        const { world } = stage
        const id = await lost(stage)
        for (let opened = 0; opened < 2; opened++) {
          const before = world.states.length
          await world.c.chat.start(id, { takeOver: false })
          await expect.poll(() => world.states.slice(before).at(-1)).toMatchObject({ status: 'exited', error: expect.stringContaining(id) as string })
        }
      },
    },
  },
  {
    id: 'failure/program-removed', says: 'its program removed with a chat open: the chat goes on, and opening it again fails once, with a reason',
    run: async ({ kit, world, fake }) => {
      const id = await newChat(world, kit)
      await expect.poll(() => received(fake, 'open')).toHaveLength(1)
      unlinkSync(fake.binary)
      await say(world, id, 'Still there?')
      expect(await readsOf(world, id)).toContain('Heard: Still there?')
      await world.c.chat.stop(id)
      const before = world.states.length
      const refusal = await world.c.chat.start(id, { takeOver: false }).then(() => null, (e: unknown) => String(e))
      if (refusal === null) await expect.poll(() => chatOf(world, id)).toMatchObject({ status: 'exited', error: SOMETHING })
      expect(world.states.slice(before).filter((s) => s.status === 'exited').length).toBeLessThanOrEqual(1)
      expect(starts(fake)).toHaveLength(1)
      expect(existsSync(rowOf(world, id)?.filePath ?? '')).toBe(true)
    },
  },
  {
    id: 'failure/unsent-message', says: 'what was sent to a chat whose program was not there goes out once, before the next message, when it is back',
    run: async (stage) => {
      const { kit, world, fake } = stage
      const id = await talkedTo(stage)
      await world.c.chat.stop(id)
      world.use(kit, join(world.home, 'gone'))
      for (const text of ['Is anyone there?', 'Anyone at all?']) {
        await world.c.chat.start(id, { takeOver: false })
        world.c.chat.send(id, text)
        await expect.poll(() => world.c.chat.state(id)?.status ?? 'forgotten').toBe('exited')
      }
      // Kept, though no window shows the chat.
      expect(chatOf(world, id).queued.map((q) => [q.text, q.left])).toEqual([['Is anyone there?', 'unsent'], ['Anyone at all?', 'unsent']])
      world.use(kit, fake.binary)
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Hello again')
      const read = await readsOf(world, id)
      for (const text of ['Is anyone there?', 'Anyone at all?', 'Hello again']) expect(read.split(`Heard: ${text}`), text).toHaveLength(2)
      expect(read.indexOf('Heard: Is anyone there?')).toBeLessThan(read.indexOf('Heard: Hello again'))
      expect(chatOf(world, id).queued).toEqual([])
    },
  },
  {
    id: 'failure/crash-with-one-waiting', says: 'a message sent mid-turn before a crash goes out again only if the program never got it; else the chat says nobody knows',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ hold: 'before' }, { crash: 3 }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'Count the birds', 'before')
      world.c.chat.send(id, 'And the nests')
      fake.release('before')
      await expect.poll(() => chatOf(world, id).status).toBe('exited')
      const [waited] = chatOf(world, id).queued
      expect(waited === undefined || waited.left !== undefined, 'the chat says what became of it').toBe(true)
      await world.c.service.refresh()
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Go on')
      const read = await readsOf(world, id)
      const now = { sentByApiary: read.includes('Heard: And the nests'), doubted: chatOf(world, id).queued.map((q) => q.left) }
      // Handed over at once, it joined the turn, and is in the conversation as said.
      if (waited === undefined) expect(read).toContain('And the nests')
      expect(now).toEqual({ sentByApiary: waited?.left === 'unsent', doubted: waited?.left === 'unsure' ? ['unsure'] : [] })
      // Sent again by the person, it is in doubt no more.
      await say(world, id, 'And the nests')
      expect(chatOf(world, id).queued).toEqual([])
    },
  },
  {
    id: 'failure/stubborn-program', says: 'a program that will not stop is ended, and the conversation is opened again only once it has gone',
    run: withStubborn(async ({ kit, world, fake }) => {
      fake.behave({ ignoresStop: true })
      const id = await newChat(world, kit)
      await say(world, id, 'Hello')
      await world.c.service.refresh()
      // Only the one that is running already.
      fake.behave({ ignoresStop: false })
      const stopped = world.c.chat.stop(id)
      // Asked while it is still ending: this waits for it, or gives back the chat that is ending. Never a second one beside it.
      await world.c.chat.start(id, { takeOver: false })
      await stopped
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Again')
      const [first, second] = starts(fake).filter((s) => s.surface === 'chat')
      expect(second?.beside).toEqual([])
      expect(isAlive(first?.pid ?? 0)).toBe(false)
    }),
  },
]
