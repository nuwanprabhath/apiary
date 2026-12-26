/** Whose usage and sign-in a provider's program runs on, and what its limit does. */
import { expect } from 'vitest'
import { AUTO_CONTINUE_AFTER_RESET_MS, AUTO_CONTINUE_TEXT } from '@shared/autoContinue'
import { must } from '../../fixtures/must'
import { nativeOf, newChat, prompts, readsOf, received, refused, say, settled, talkedTo } from '../acts'
import type { ConformanceCase } from '../gate'
import { starts } from '../world'

const TOKEN = `sk-ant-oat01-${'x'.repeat(24)}`

export const ACCOUNT_CASES: readonly ConformanceCase[] = [
  {
    id: 'account/switch', proves: ['accounts.customConfigDir'],
    needs: (kit) => kit.declares.accounts.customConfigDir,
    can: {
      says: 'switched to another account, the same conversation goes on under it',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const accounts = must(kit.accounts, 'the kit says how an account is added')
        const id = await talkedTo(stage)
        const second = await accounts.add(world)
        await world.c.chat.switchAccount(id, second)
        await settled(world, id)
        await say(world, id, 'Still you?')
        const chats = starts(fake).filter((s) => s.surface === 'chat')
        expect(chats.map((s) => accounts.of(s, world))).toEqual([world.c.accounts.defaultId(), second])
        expect(chats.map((s) => s.beside)).toEqual([[], []])
        expect(world.c.chat.liveSessionAccounts()).toEqual({ [id]: second })
        expect(received(fake, 'open').map((o) => [o.conversation, o.fresh])).toEqual([[nativeOf(world, id), true], [nativeOf(world, id), false]])
        expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello\nStill you?\nHeard: Still you?')
      },
    },
    cannot: {
      says: 'it has no accounts: switching one is refused',
      run: async (stage) => {
        const id = await talkedTo(stage)
        const { accounts } = stage.world.c
        expect(await refused(stage.kit, stage.fake, () => stage.world.c.chat.switchAccount(id, accounts.defaultId()))).toContain('has no accounts')
        expect(stage.world.c.chat.liveSessionAccounts()).toEqual({})
      },
    },
  },
  {
    id: 'account/sign-in-token', proves: ['accounts.signInToken'],
    needs: (kit) => kit.declares.accounts.signInToken,
    can: {
      says: 'a sign-in token is given to its program in the environment, never on the command line, until it is taken away',
      run: async (stage) => {
        const { world, fake } = stage
        const { accounts } = world.c
        await accounts.setSignIn(accounts.defaultId(), TOKEN)
        const id = await talkedTo(stage)
        await accounts.setSignIn(accounts.defaultId(), null)
        await world.c.chat.stop(id)
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'And now?')
        const chats = starts(fake).filter((s) => s.surface === 'chat')
        expect(chats.map((s) => Object.values(s.env).includes(TOKEN))).toEqual([true, false])
        expect(JSON.stringify(chats.map((s) => s.argv))).not.toContain(TOKEN)
      },
    },
    cannot: {
      says: 'a sign-in token kept for another agent never reaches its program',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const { accounts } = world.c
        await accounts.setSignIn(accounts.defaultId(), TOKEN)
        expect(Object.values(accounts.launchEnv(accounts.defaultId()))).toContain(TOKEN)
        await talkedTo(stage)
        await world.c.service.providers.get(kit.id).probe()
        for (const { surface, env, argv } of starts(fake)) expect(JSON.stringify([env, argv]), surface).not.toContain(TOKEN)
      },
    },
  },
  {
    id: 'account/usage', proves: ['accounts.usageMeter'],
    needs: (kit) => kit.declares.accounts.usageMeter,
    can: {
      says: 'its usage is read as it reports it, with no conversation opened for it',
      run: async ({ kit, world, fake }) => {
        const usage = must(kit.usage, 'the kit says what is reported')
        expect(await usage.read(world)).toEqual(usage.windows)
        expect(starts(fake).filter((s) => s.surface !== 'other')).toEqual([])
        expect(received(fake, 'open')).toEqual([])
      },
    },
    cannot: {
      says: 'it reports no usage, so nothing can ask it',
      run: ({ kit, world }) => {
        expect(world.c.service.providers.get(kit.id).usage).toBeNull()
        return Promise.resolve()
      },
    },
  },
  {
    id: 'account/auto-continue', proves: ['accounts.limitReset'],
    needs: (kit) => kit.declares.accounts.limitReset,
    can: {
      says: 'at a usage limit it is set to go on by itself once that lifts, with Auto continue on',
      run: async ({ kit, world, fake }) => {
        const until = Date.now() + 3_600_000
        world.c.settingsService.patch({ autoContinue: true })
        fake.script([[{ limit: { resetsAtMs: until } }]])
        const id = await newChat(world, kit)
        await say(world, id, 'One more thing')
        await world.c.service.refresh()
        const { service } = world.c.schedules
        await expect.poll(() => service.state().messages).toMatchObject([{ sessionId: id, auto: true }])
        const [message] = service.state().messages
        expect(Math.abs((message?.at ?? 0) - until - AUTO_CONTINUE_AFTER_RESET_MS)).toBeLessThan(120_000)
        await service.sendNow(must(message, 'a message').id)
        await settled(world, id)
        expect(prompts(fake)).toEqual(['One more thing', AUTO_CONTINUE_TEXT])
      },
    },
    cannot: {
      says: 'at a usage limit it is not set to go on by itself, even with Auto continue on',
      run: async ({ kit, world, fake }) => {
        const until = Date.now() + 3_600_000
        world.c.settingsService.patch({ autoContinue: true })
        fake.script([[{ limit: { resetsAtMs: until } }]])
        const id = await newChat(world, kit)
        await say(world, id, 'One more thing')
        await world.c.service.refresh()
        const { service } = world.c.schedules
        expect(await service.setAuto(id, 'continue', until)).toBeNull()
        expect(service.state().messages).toEqual([])
      },
    },
  },
]
