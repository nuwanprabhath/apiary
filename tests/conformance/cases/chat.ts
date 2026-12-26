import { expect, vi } from 'vitest'
import { chatOf, endsOf, ipc, nativeOf, newChat, prompts, readsOf, received, refused, rowOf, say, sayUntil, settled } from '../acts'
import type { ConformanceCase } from '../gate'
import { starts } from '../world'

export const CHAT_CASES: readonly ConformanceCase[] = [
  {
    id: 'chat/new', says: 'a new chat has its id at once, takes a message and is listed with its text', proves: ['chat'],
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'The login redirect is fixed.' }]])
      const id = await newChat(world, kit)
      await say(world, id, 'Fix the login redirect')
      expect(prompts(fake)).toEqual(['Fix the login redirect'])
      expect(received(fake, 'open')).toEqual([{ kind: 'open', conversation: nativeOf(world, id), fresh: true }])
      expect(starts(fake).filter((s) => s.surface === 'chat').map((s) => s.cwd)).toEqual([world.work])
      expect(await readsOf(world, id)).toBe('Fix the login redirect\nThe login redirect is fixed.')
      expect(rowOf(world, id)).toMatchObject({ provider: kit.id, cwd: world.work })
      expect(chatOf(world, id)).toMatchObject({ provider: kit.id, status: 'idle', error: null })
    },
  },
  {
    id: 'chat/streams-in-order', says: 'the answer is seen arriving, and only grows',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'First this. ' }, { hold: 'half' }, { say: 'Then that.' }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'Go', 'half')
      await expect.poll(() => chatOf(world, id).streaming?.text).toBe('First this. ')
      expect(chatOf(world, id).status).toBe('busy')
      fake.release('half')
      await settled(world, id)
      const seen = world.states.flatMap((s) => (s.streaming === null || s.streaming.text === '' ? [] : [s.streaming.text]))
      for (const [i, text] of seen.entries()) expect(text.startsWith(seen[i - 1] ?? '')).toBe(true)
      expect(await readsOf(world, id)).toBe('Go\nFirst this. Then that.')
      expect(endsOf(world, id)).toBe(1)
    },
  },
  {
    id: 'chat/tool-rows', says: 'what it thinks and runs is kept, each call with its own result',
    run: async ({ kit, world, fake }) => {
      fake.script([[
        { think: 'I should look first.' }, { say: 'Looking.' },
        { tool: { does: 'read', subject: 'notes.txt' }, result: 'three birds' },
        { tool: { does: 'run', subject: 'make nest' }, result: 'no rule to make nest', failed: true },
        { say: 'It has no such rule.' },
      ]])
      const id = await newChat(world, kit)
      await say(world, id, 'Make the nest')
      await world.c.service.refresh()
      const blocks = (await ipc(world).transcript(id)).messages.flatMap((m) => m.blocks)
      const calls = blocks.filter((b) => b.type === 'tool_use')
      const results = blocks.filter((b) => b.type === 'tool_result')
      expect(calls.map((c) => c.name)).toEqual(['Read', 'Bash'])
      expect(calls.map((c) => JSON.stringify(c.input))).toEqual([expect.stringContaining('notes.txt'), expect.stringContaining('make nest')])
      expect(results.map((r) => [r.toolUseId, r.content, r.isError])).toEqual([[calls[0]?.id, 'three birds', false], [calls[1]?.id, 'no rule to make nest', true]])
      expect(blocks.filter((b) => b.type === 'text').map((b) => b.text)).toEqual(['Make the nest', 'Looking.', 'It has no such rule.'])
      expect(blocks.filter((b) => b.type === 'thinking').map((b) => b.text)).toEqual(['I should look first.'])
    },
  },
  {
    id: 'chat/resume-after-restart', says: 'after Apiary restarts the same conversation goes on, with nothing lost or said twice',
    run: async ({ kit, world, fake }) => {
      const id = await newChat(world, kit)
      await say(world, id, 'One')
      await world.restart()
      expect(await readsOf(world, id)).toBe('One\nHeard: One')
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Two')
      expect(received(fake, 'open').filter((o) => !o.fresh).map((o) => o.conversation)).toEqual([nativeOf(world, id)])
      expect(await readsOf(world, id)).toBe('One\nHeard: One\nTwo\nHeard: Two')
    },
  },
  {
    id: 'chat/reload', proves: ['chat.reload'],
    needs: (kit) => kit.declares.chat?.reload === true,
    can: {
      says: 'a reload starts its program again on the same conversation, never two at once, not mid-turn, and says so when it cannot',
      run: async ({ kit, world, fake }) => {
        fake.script([[{ say: 'One.' }], [{ hold: 'busy' }, { say: 'Two.' }]])
        const id = await newChat(world, kit)
        await say(world, id, 'First')
        expect(await world.c.chat.reload(id, null)).toBe('chat')
        await expect.poll(() => received(fake, 'open')).toHaveLength(2)
        await settled(world, id)
        await sayUntil(world, fake, id, 'Second', 'busy')
        expect(await refused(kit, fake, () => world.c.chat.reload(id, null))).toContain('still replying')
        fake.release('busy')
        await settled(world, id)
        expect(starts(fake).filter((s) => s.surface === 'chat').map((s) => s.beside)).toEqual([[], []])
        expect(await readsOf(world, id)).toBe('First\nOne.\nSecond\nTwo.')
        vi.spyOn(world.c.chat['deps'].chats, 'start').mockImplementation(() => { throw new Error('No room') })
        await expect(world.c.chat.reload(id, null)).rejects.toThrow('No room')
        expect(chatOf(world, id)).toMatchObject({ provider: kit.id, status: 'exited', error: 'No room' })
      },
    },
    cannot: {
      says: 'a reload is refused',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await refused(kit, fake, () => world.c.chat.reload(id, null))
      },
    },
  },
  {
    id: 'chat/stop', says: 'Stop ends the turn once, and the chat takes the next message',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'Working on it.' }, { hold: 'forever' }, { say: 'Never said.' }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'Start', 'forever')
      world.c.chat.interrupt(id)
      await settled(world, id)
      expect(received(fake, 'stop')).toHaveLength(1)
      expect(endsOf(world, id)).toBe(1)
      await say(world, id, 'Something else')
      const read = await readsOf(world, id)
      expect(read).toContain('Heard: Something else')
      expect(read).not.toContain('Never said.')
      expect(starts(fake).filter((s) => s.surface === 'chat')).toHaveLength(1)
    },
  },
  {
    id: 'chat/message-mid-turn', says: 'a message sent while it answers is read after it, once, and answered',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'One moment.' }, { hold: 'turn' }]])
      const id = await newChat(world, kit)
      await sayUntil(world, fake, id, 'First', 'turn')
      // The program is there before Apiary has read what it said on the way.
      await expect.poll(() => JSON.stringify(chatOf(world, id))).toContain('One moment.')
      world.c.chat.send(id, 'And second')
      await expect.poll(() => JSON.stringify([chatOf(world, id).queued, chatOf(world, id).live])).toContain('And second')
      expect(chatOf(world, id).status).toBe('busy')
      fake.release('turn')
      await expect.poll(() => readsOf(world, id)).toContain('Heard: And second')
      await settled(world, id)
      expect(prompts(fake)).toEqual(['First', 'And second'])
      expect(await readsOf(world, id)).toBe('First\nOne moment.\nAnd second\nHeard: And second')
    },
  },
]
