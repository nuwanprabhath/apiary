import { expect, vi } from 'vitest'
import type { ProviderInfo } from '@shared/domain/provider'
import { must } from '../../fixtures/must'
import { ipc, nativeOf, newChat, readsOf, received, refused, rowOf, say, sayUntil, settled, storedConversation } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import type { AdapterPart } from '../kit'
import { aliveOf, starts } from '../world'

const adapterOf = ({ kit, world }: Stage) => world.c.service.providers.get(kit.id)
const infoOf = ({ kit, world }: Stage): ProviderInfo => must(world.c.service.providers.state().providers.find((p) => p.id === kit.id), 'the provider')

const switchOff = ({ kit, world }: Stage): void => {
  const { providers } = world.c.settingsService.get()
  world.c.settingsService.patch({ providers: { ...providers, [kit.id]: { ...providers[kit.id], enabled: false } } })
}

/** Longer than any wait but the one for a program to answer a look. */
const LOOK_LIMIT_AT_LEAST_MS = 5000

/** Holds the limit a look puts on its program; `pass` is that time going by. */
function heldLimit(): { pass: () => void } {
  const real = globalThis.setTimeout
  const held: (() => void)[] = []
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) => {
    if ((ms ?? 0) < LOOK_LIMIT_AT_LEAST_MS) return real(run, ms, ...rest)
    held.push(run)
    return real(() => {}, 0)
  }) as typeof setTimeout)
  return { pass: () => { spy.mockRestore(); for (const run of held) run() } }
}

const PARTS: Record<AdapterPart, true> = {
  source: true, journal: true, launch: true, chat: true, conversations: true, accounts: true, ownStartMode: true, oneShot: true, handover: true, usage: true, close: true,
}

export const PROBE_CASES: readonly ConformanceCase[] = [
  {
    id: 'probe/ready', says: 'its program is found and its version read, with no conversation opened',
    run: async (stage) => {
      expect(await adapterOf(stage).probe()).toEqual({ readiness: 'ready', version: stage.kit.versions.current })
      expect(starts(stage.fake).filter((s) => s.surface !== 'other')).toEqual([])
      expect(received(stage.fake, 'open')).toEqual([])
    },
  },
  {
    id: 'probe/not-found',
    needs: (kit) => kit.versions.current !== null,
    can: {
      says: 'a program that is not there is not found, and none is searched for',
      run: async (stage) => {
        for (const binary of [null, '/no/such/program']) {
          stage.world.use(stage.kit, binary)
          expect(await adapterOf(stage).probe()).toEqual({ readiness: 'not-found', version: null })
        }
        expect(stage.fake.received()).toEqual([])
      },
    },
    cannot: {
      says: 'asking after its program starts nothing',
      run: async (stage) => {
        await adapterOf(stage).probe()
        expect(stage.fake.received()).toEqual([])
      },
    },
  },
  {
    id: 'probe/too-old',
    needs: (kit) => kit.versions.tooOld !== null,
    can: {
      says: 'a version Apiary cannot work with is told apart',
      run: async (stage) => {
        const version = must(stage.kit.versions.tooOld, 'a version')
        stage.fake.behave({ version })
        expect(await adapterOf(stage).probe()).toEqual({ readiness: 'too-old', version })
      },
    },
    cannot: {
      says: 'any version will do',
      run: async (stage) => {
        stage.fake.behave({ version: '0.0.1' })
        expect((await adapterOf(stage).probe()).readiness).toBe('ready')
      },
    },
  },
  {
    id: 'probe/measured',
    says: 'a look always ends in an answer: a program that hangs or fails may start, with no version, and one that is not there is not found',
    run: async (stage) => {
      const { kit, world, fake } = stage
      const { providers } = world.c.service
      const seen = () => { const { readiness, version } = infoOf(stage); return { readiness, version } }
      expect(seen()).toEqual({ readiness: 'checking', version: null })

      fake.behave({ silent: true })
      const limit = heldLimit()
      const look = providers.probe(kit.id)
      await expect.poll(() => aliveOf(fake)).toHaveLength(1)
      expect(seen()).toEqual({ readiness: 'checking', version: null })
      limit.pass()
      let ended = false
      void look.then(() => { ended = true })
      await expect.poll(() => ended, { message: 'the look ends' }).toBe(true)
      expect(seen()).toEqual({ readiness: 'ready', version: null })
      await expect.poll(() => aliveOf(fake)).toEqual([])

      world.use(kit, '/no/such/program')
      await providers.probe(kit.id)
      expect(seen()).toEqual({ readiness: 'not-found', version: null })

      fake.behave({ silent: false, broken: true })
      world.use(kit, fake.binary)
      await providers.probe(kit.id)
      expect(seen()).toEqual({ readiness: 'ready', version: null })
    },
  },
  {
    id: 'parts/match', says: 'it has the parts its capabilities promise, and says why each other one is missing',
    proves: ['terminal', 'chat', 'accounts.customConfigDir', 'sessions.import'],
    run: async (stage) => {
      const adapter = adapterOf(stage)
      const { declares, nullParts } = stage.kit
      expect(infoOf(stage).capabilities).toEqual(declares)
      expect(adapter.launch !== null).toBe(declares.terminal !== null)
      expect(adapter.chat !== null).toBe(declares.chat !== null)
      expect(adapter.accounts !== null).toBe(declares.accounts.customConfigDir)
      if (declares.sessions.import) expect(adapter.source).not.toBeNull()
      const missing = (Object.keys(PARTS) as AdapterPart[]).filter((part) => adapter[part] === null)
      expect(missing.sort()).toEqual(Object.keys(nullParts).sort())
    },
  },
  {
    id: 'discovery/import', proves: ['sessions.import'],
    needs: (kit) => kit.declares.sessions.import,
    can: {
      says: 'a conversation it already had is offered with its title, and once imported can be read, found and carried on',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await storedConversation(stage)
        expect(await ipc(world).discovered()).toContainEqual(expect.objectContaining({ sessionId: id, provider: kit.id, title: 'Nest plans', imported: false }))
        await ipc(world).importSessions([id])
        expect(await readsOf(world, id)).toBe('Where do herons nest?\nIn tall trees.')
        // A session's index is brought up to date at most every 5 s, so text loaded right after a pass waits for the next.
        await expect.poll(() => world.c.service.searchSessions('tall trees'), { timeout: 12_000 }).toEqual([id])
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'And owls?')
        expect(received(fake, 'open').at(-1)).toEqual({ kind: 'open', conversation: nativeOf(world, id), fresh: false })
        expect(await readsOf(world, id)).toBe('Where do herons nest?\nIn tall trees.\nAnd owls?\nHeard: And owls?')
      },
    },
    cannot: {
      says: 'nothing of its own is offered for import, and its program is not asked',
      run: async ({ kit, world, fake }) => {
        expect((await ipc(world).discovered()).filter((s) => s.provider === kit.id)).toEqual([])
        expect(fake.received()).toEqual([])
      },
    },
  },
  {
    id: 'off/still-listed',
    needs: (kit) => !kit.alwaysOn,
    can: {
      says: 'switched off, its sessions stay listed and readable, and starting one is refused',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await newChat(world, kit)
        await say(world, id, 'Keep this')
        await world.c.chat.stop(id)
        switchOff(stage)
        expect(infoOf(stage).readiness).toBe('off')
        expect(await refused(kit, fake, () => world.c.chat.start(id, { takeOver: false }))).toContain('switched off')
        expect(await refused(kit, fake, () => newChat(world, kit))).toContain('switched off')
        expect(await readsOf(world, id)).toContain('Heard: Keep this')
        expect(rowOf(world, id)).toMatchObject({ provider: kit.id, archived: false })
      },
    },
    cannot: {
      says: 'it cannot be switched off',
      run: async (stage) => {
        switchOff(stage)
        // Still not looked for: nothing here has loaded a window.
        expect(infoOf(stage)).toMatchObject({ enabled: true, readiness: 'checking' })
      },
    },
  },
  {
    id: 'off/while-open',
    needs: (kit) => !kit.alwaysOn,
    can: {
      says: 'switched off with a chat at work, the turn is finished, and nothing more is sent to it or started',
      run: async (stage) => {
        const { kit, world, fake } = stage
        fake.script([[{ hold: 'turn' }, { say: 'Done.' }]])
        const id = await newChat(world, kit)
        await sayUntil(world, fake, id, 'One last thing', 'turn')
        switchOff(stage)
        fake.release('turn')
        await settled(world, id)
        expect(await readsOf(world, id)).toBe('One last thing\nDone.')
        expect(await refused(kit, fake, () => { world.c.chat.send(id, 'Still there?') })).toContain('switched off')
        await world.c.chat.stop(id)
        expect(await refused(kit, fake, () => world.c.chat.start(id, { takeOver: false }))).toContain('switched off')
      },
    },
    cannot: {
      says: 'its chat goes on whatever the setting says',
      run: async (stage) => {
        const id = await newChat(stage.world, stage.kit)
        switchOff(stage)
        await say(stage.world, id, 'Still there?')
        expect(await readsOf(stage.world, id)).toContain('Heard: Still there?')
      },
    },
  },
]
