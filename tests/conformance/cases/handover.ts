import { expect } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { MISSING_TERMINAL_TEXT } from '../../../src/main/sessions/handover'
import { chatOf, fileOf, ipc, nativeOf, newChat, received, say, storedConversation } from '../acts'
import type { ConformanceCase } from '../gate'
import { writesNotes } from '../kit'

export const HANDOVER_CASES: readonly ConformanceCase[] = [
  {
    id: 'handover/draft', says: 'the note for another agent carries both sides of the conversation, and starts nothing',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'The heron mock is stale.' }, { tool: { does: 'edit', subject: 'heron.ts' }, result: 'changed' }]])
      const id = await newChat(world, kit)
      await say(world, id, 'Why does the kingfisher test fail?')
      await world.c.service.refresh()
      const before = fake.received().length
      const draft = await world.c.service.providerSwitch.handover(id)
      expect(draft).toMatchObject({ from: id, carried: 'whole' })
      expect(draft.text).toContain('User: Why does the kingfisher test fail?')
      expect(draft.text).toContain(`${kit.name}: The heron mock is stale.`)
      expect(fake.received().slice(before)).toEqual([])
    },
  },
  {
    id: 'handover/never-opened',
    needs: (kit) => kit.declares.sessions.import,
    can: {
      says: 'the note for a conversation nobody opened here carries its text',
      run: async (stage) => {
        const id = await storedConversation(stage)
        await ipc(stage.world).discovered()
        const { text } = await stage.world.c.service.providerSwitch.handover(id)
        expect(text).toContain('Where do herons nest?')
        expect(text).toContain('In tall trees.')
        expect(text).not.toContain(MISSING_TERMINAL_TEXT)
      },
    },
    cannot: {
      says: 'a conversation Apiary cannot know of is not handed over',
      run: async ({ world, fake }) => {
        await expect(world.c.service.providerSwitch.handover(asSessionId('5a5f1c3e-7d0b-4c5e-9a55-0c7b8f1d2e3a'))).rejects.toThrow()
        expect(fake.received()).toEqual([])
      },
    },
  },
  {
    id: 'handover/note',
    needs: writesNotes,
    can: {
      says: 'it writes the note itself, from the conversation, and leaves the session as it was',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await say(world, id, 'Hello')
        await world.c.service.refresh()
        const before = fileOf(world, id)
        const rows = world.c.service['store'].allSessions().length
        fake.script([[{ say: 'Goal: greet the heron.' }]])
        expect(await world.c.service.providerSwitch.handover(id)).toMatchObject({ writer: kit.id, noWriterReason: null })
        expect(await world.c.service.providerSwitch.note(id)).toEqual({ ok: true, text: expect.stringContaining('Goal: greet the heron.') as string })
        expect(received(fake, 'asked').map((a) => a.conversation)).toEqual([nativeOf(world, id)])
        expect(fileOf(world, id)).toBe(before)
        await world.c.service.refresh()
        expect(world.c.service['store'].allSessions()).toHaveLength(rows)
      },
    },
    cannot: {
      says: 'it writes no note: the popup keeps Apiary\'s own draft, and nothing starts',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await say(world, id, 'Hello')
        await world.c.service.refresh()
        const before = fake.received().length
        expect(await world.c.service.providerSwitch.handover(id)).toMatchObject({ writer: null, noWriterReason: 'unsupported' })
        expect(await world.c.service.providerSwitch.note(id)).toEqual({ ok: false, reason: 'unsupported' })
        expect(fake.received().slice(before)).toEqual([])
      },
    },
  },
  {
    id: 'handover/at-limit', says: 'at a usage limit the conversation can still be handed over, and the limited agent is not started for it',
    run: async ({ kit, world, fake }) => {
      fake.script([[{ say: 'Halfway there.' }], [{ limit: { resetsAtMs: Date.now() + 3_600_000 } }]])
      const id = await newChat(world, kit)
      await say(world, id, 'Count the birds')
      await say(world, id, 'And the eggs')
      expect(chatOf(world, id).ended?.reason).toBe('quota')
      await world.c.service.refresh()
      const before = fake.received().length
      const draft = await world.c.service.providerSwitch.handover(id)
      expect(draft.text).toContain('Halfway there.')
      expect(draft.writer).toBeNull()
      expect(await world.c.service.providerSwitch.note(id)).toEqual({ ok: false, reason: writesNotes(kit) ? 'limit' : 'unsupported' })
      expect(fake.received().slice(before)).toEqual([])
    },
  },
]
