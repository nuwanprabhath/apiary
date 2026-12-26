/** What a person chooses for a running chat. */
import { expect } from 'vitest'
import type { EffortId } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { must } from '../../fixtures/must'
import { chatOf, newChat, prompts, readsOf, received, refused, say, sayUntil, settled, talkedTo } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import type { ProviderKit } from '../kit'

/** Has the program hear of what was just chosen. */
async function passedOn({ kit, world }: Stage, id: SessionId): Promise<void> {
  if (kit.settingsGoWithAMessage === true) await say(world, id, 'Go on')
}

/** Loads the program again, where that can be done: what was chosen holds. */
async function again({ kit, world }: Stage, id: SessionId, chosen: () => void): Promise<void> {
  await say(world, id, 'Hello')
  chosen()
  if (kit.declares.chat?.reload !== true) return
  await world.c.service.refresh()
  await world.c.chat.reload(id, null)
  await settled(world, id)
  await say(world, id, 'Still so?')
  await expect.poll(chosen).toBeUndefined()
}

const effortsOf = (kit: ProviderKit): EffortId[] => [...kit.declares.chat?.efforts.map((e) => e.id) ?? [], ...kit.modelEfforts ?? []]

export const SETTINGS_CASES: readonly ConformanceCase[] = [
  {
    id: 'chat/send-now', proves: ['chat.sendNow'],
    needs: (kit) => kit.declares.chat?.sendNow === true,
    can: {
      says: 'a waiting message sent now stops the turn, and is answered next, once',
      run: async ({ kit, world, fake }) => {
        fake.script([[{ say: 'One moment.' }, { hold: 'forever' }, { say: 'Never said.' }]])
        const id = await newChat(world, kit)
        await sayUntil(world, fake, id, 'First', 'forever')
        world.c.chat.send(id, 'Second')
        await expect.poll(() => chatOf(world, id).queued.map((q) => q.text)).toEqual(['Second'])
        world.c.chat.sendNow(id, must(chatOf(world, id).queued[0], 'a waiting message').id)
        await expect.poll(() => readsOf(world, id)).toContain('Heard: Second')
        await settled(world, id)
        expect(received(fake, 'stop')).toHaveLength(1)
        expect(prompts(fake)).toEqual(['First', 'Second'])
        expect(await readsOf(world, id)).not.toContain('Never said.')
      },
    },
    cannot: {
      says: 'a waiting message cannot be put first, and is still answered in its turn',
      run: async ({ kit, world, fake }) => {
        fake.script([[{ hold: 'turn' }, { say: 'Done.' }]])
        const id = await newChat(world, kit)
        await sayUntil(world, fake, id, 'First', 'turn')
        world.c.chat.send(id, 'Second')
        await expect.poll(() => JSON.stringify([chatOf(world, id).queued, chatOf(world, id).live])).toContain('Second')
        await refused(kit, fake, () => { world.c.chat.sendNow(id, chatOf(world, id).queued[0]?.id ?? 'read-already') })
        fake.release('turn')
        await expect.poll(() => readsOf(world, id)).toContain('Heard: Second')
        expect(received(fake, 'stop')).toEqual([])
      },
    },
  },
  {
    id: 'chat/mode', proves: ['chat.permissionModes'],
    needs: (kit) => (kit.declares.chat?.permissionModes.length ?? 0) > 0,
    can: {
      says: 'each mode it offers is passed on and shown, and the last one holds',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await newChat(world, kit)
        const modes = kit.declares.chat?.permissionModes ?? []
        for (const mode of modes) {
          world.c.chat.setPermissionMode(id, mode)
          await passedOn(stage, id)
          await expect.poll(() => received(fake, 'mode').at(-1)?.mode).toBe(mode)
          await expect.poll(() => chatOf(world, id).permissionMode).toBe(mode)
        }
        await again(stage, id, () => {
          expect(received(fake, 'mode').at(-1)?.mode).toBe(modes.at(-1))
          expect(chatOf(world, id).permissionMode).toBe(modes.at(-1))
        })
      },
    },
    cannot: {
      says: 'it has no permission modes: choosing one is refused',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await refused(kit, fake, () => { world.c.chat.setPermissionMode(id, 'plan') })
        expect(chatOf(world, id).permissionMode).toBeNull()
      },
    },
  },
  {
    id: 'chat/model', proves: ['chat.models'],
    needs: (kit) => kit.declares.chat?.models === true,
    can: {
      says: 'it says which models it has, and the chosen one is used and holds',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await newChat(world, kit)
        await expect.poll(() => chatOf(world, id).models?.length ?? 0).toBeGreaterThan(1)
        const { models, model } = chatOf(world, id)
        const names = (m: { value: string; resolvedModel?: string }): string[] => [m.value, m.resolvedModel ?? m.value]
        const other = must(models?.filter((m) => model === null || !names(m).includes(model)).at(-1), 'another model')
        world.c.chat.setModel(id, other.value)
        await passedOn(stage, id)
        await expect.poll(() => received(fake, 'model').at(-1)?.model).toBe(other.value)
        await expect.poll(() => chatOf(world, id).model).toSatisfy((now: string | null) => now !== null && names(other).includes(now))
        await again(stage, id, () => { expect(names(other)).toContain(chatOf(world, id).model) })
      },
    },
    cannot: {
      says: 'it has one model: choosing one is refused',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await refused(kit, fake, () => { world.c.chat.setModel(id, 'another-model') })
        expect(chatOf(world, id).model).toBeNull()
      },
    },
  },
  {
    id: 'chat/effort', proves: ['chat.efforts'],
    needs: (kit) => effortsOf(kit).length > 0,
    can: {
      says: 'each effort level it offers is passed on and shown, and the last one holds',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await newChat(world, kit)
        const efforts = effortsOf(kit)
        for (const effort of efforts) {
          world.c.chat.setEffort(id, effort)
          await passedOn(stage, id)
          await expect.poll(() => received(fake, 'effort').at(-1)?.effort).toBe(effort)
          await expect.poll(() => chatOf(world, id).effort).toBe(effort)
        }
        await again(stage, id, () => { expect(chatOf(world, id).effort).toBe(efforts.at(-1)) })
      },
    },
    cannot: {
      says: 'it has no effort levels: choosing one is refused',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await refused(kit, fake, () => { world.c.chat.setEffort(id, 'high') })
        expect(chatOf(world, id).effort).toBeNull()
      },
    },
  },
  {
    id: 'chat/not-its-own', says: 'a model or an effort it does not have is refused by name, in a running chat, a new one and one opened again',
    run: async (stage) => {
      const { kit, world, fake } = stage
      const { chat } = world.c
      const id = await talkedTo(stage)
      const { model, effort } = chatOf(world, id)
      const picks = [{ model: kit.notItsModel }, { effort: 'no-such-effort' }]
      await refused(kit, fake, () => { chat.setModel(id, kit.notItsModel) })
      await refused(kit, fake, () => { chat.setEffort(id, 'no-such-effort') })
      for (const pick of picks) await refused(kit, fake, () => chat.startNew(world.work, { provider: kit.id, ...pick }))
      expect(chatOf(world, id)).toMatchObject({ status: 'idle', model, effort })
      await chat.stop(id)
      for (const pick of picks) await refused(kit, fake, () => chat.start(id, { takeOver: false, ...pick }))
      expect(chat.holds(id)).toBe(false)
    },
  },
]
