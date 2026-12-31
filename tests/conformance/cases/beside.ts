/** Two agents at work in one Apiary and one folder: what happens to the one is nothing to the other. */
import { expect } from 'vitest'
import type { ProviderInfo } from '@shared/domain/provider'
import type { SessionId } from '@shared/domain/ids'
import { must } from '../../fixtures/must'
import { chatOf, choose, newChat, prompts, readsOf, received, refused, say, sayUntil, sayUntilAsked, settled, talkedTo } from '../acts'
import type { Stage } from '../gate'
import type { ProviderKit, Step } from '../kit'
import { starts, type ConformanceWorld } from '../world'

/** `one` is what the case happens to; `other` is there beside it. */
export interface Pair { world: ConformanceWorld; one: Stage; other: Stage }

export interface BesideCase {
  id: string
  says: string
  /** Only for agents that can do this; the ring is then made of those. */
  needs?: (kit: ProviderKit) => boolean
  /** The same happens to both, so two kits stand beside each other once. */
  alike?: true
  run: (pair: Pair) => Promise<void>
}

const MAKE = { does: 'run', subject: 'touch nest.txt' } as const
const ASKS: Step[] = [
  { say: 'I need a file.' },
  { askPermission: MAKE, onAllow: [{ tool: MAKE, result: 'made it' }, { say: 'The file is there.' }], onDeny: [{ say: 'I left it alone.' }] },
]
const SOMETHING = expect.stringMatching(/\S/) as string

export const infoOf = ({ kit, world }: Stage): ProviderInfo => must(world.c.service.providers.state().providers.find((p) => p.id === kit.id), 'the provider')

const canSchedule = (kit: ProviderKit): boolean => kit.declares.sessions.schedule !== 'never'

/** Kept for later in the session, for an agent that can: what is waiting there. */
async function scheduled({ kit, world }: Stage, sessionId: SessionId): Promise<void> {
  if (canSchedule(kit)) await world.c.schedules.service.set({ id: null, sessionId, text: 'Good morning', at: Date.now() + 3_600_000 })
}

/** A session in the middle of everything: a turn, its card open, a message waiting behind it and one for tomorrow. */
async function atWork(stage: Stage) {
  const { kit, world, fake } = stage
  await world.c.service.providers.probe(kit.id)
  const id = await talkedTo(stage)
  await scheduled(stage, id)
  fake.script([ASKS])
  const card = await sayUntilAsked(world, id, 'Build a nest')
  world.c.chat.send(id, 'And then rest')
  // Behind it in Apiary, or in the program itself.
  await expect.poll(() => JSON.stringify([chatOf(world, id).queued, chatOf(world, id).live])).toContain('And then rest')
  // `seq` counts what the program said, and it may still be answering what Apiary asked as the chat began.
  const seen = () => ({ chat: { ...chatOf(world, id), seq: null }, info: infoOf(stage), later: world.c.schedules.service.state(id).messages, started: starts(fake).length })
  const before = structuredClone(seen())
  return {
    id,
    /** As it was, to the last field a person sees; then its card is answered and all of it is done. */
    goesOn: async (): Promise<void> => {
      expect(seen()).toEqual(before)
      world.c.chat.respond(id, card.requestId, { behavior: 'allow' })
      await expect.poll(() => prompts(fake)).toContain('And then rest')
      await settled(world, id)
      await expect.poll(() => readsOf(world, id)).toMatch(/Build a nest[^]*made it[^]*The file is there\.[^]*Heard: And then rest$/)
      expect(received(fake, 'permission')).toEqual([{ kind: 'permission', answer: 'allow' }])
      expect(seen()).toMatchObject({ info: before.info, later: before.later, started: before.started, chat: { error: null } })
    },
  }
}

const setEnabled = ({ kit, world }: Stage, enabled: boolean): void => {
  const { providers } = world.c.settingsService.get()
  choose(world, { providers: { ...providers, [kit.id]: { ...providers[kit.id], enabled } } })
}

/** A chat of one whose next turn is `steps`, beside another at work. */
async function trouble({ world, one, other }: Pair, steps: Step[]) {
  const beside = await atWork(other)
  const id = await newChat(world, one.kit)
  one.fake.script([steps])
  return { beside, id }
}

export const BESIDE_CASES: readonly BesideCase[] = [
  {
    id: 'beside/limit', says: 'a usage limit of the one is not the other\'s, on its meter either',
    run: async (pair) => {
      const { world, one, other: { kit } } = pair
      const { beside, id } = await trouble(pair, [{ limit: { resetsAtMs: Date.now() + 3_600_000 } }])
      await say(world, id, 'One more thing')
      expect(chatOf(world, id).ended?.reason).toBe('quota')
      await beside.goesOn()
      for (const meter of [kit.usage, one.kit.usage]) if (meter !== null) expect(await meter.read(world)).toEqual(meter.windows)
    },
  },
  {
    id: 'beside/crash', says: 'a crash of the one ends its chat only',
    run: async (pair) => {
      const { world } = pair
      const { beside, id } = await trouble(pair, [{ say: 'Oh.' }, { crash: 3 }])
      world.c.chat.send(id, 'Fly')
      await expect.poll(() => chatOf(world, id)).toMatchObject({ status: 'exited', error: SOMETHING })
      await beside.goesOn()
    },
  },
  {
    id: 'beside/signed-out', says: 'the one signed out leaves the other signed in',
    run: async (pair) => {
      const { world, one } = pair
      const { beside, id } = await trouble(pair, [{ signedOut: true }])
      const before = world.states.length
      world.c.chat.send(id, 'Hello?')
      await expect.poll(() => JSON.stringify(world.states.slice(before))).toMatch(/signed out|sign in|authenticate/i)
      if (one.kit.signIn === 'program') await expect.poll(() => infoOf(one).readiness).toBe('signed-out')
      await beside.goesOn()
    },
  },
  {
    id: 'beside/missing-program', says: 'the one with its program gone is not found, and the other works on',
    run: async (pair) => {
      const { world, one, other } = pair
      const beside = await atWork(other)
      world.use(one.kit, '/no/such/program')
      await world.c.service.providers.probe(one.kit.id)
      expect(infoOf(one).readiness).toBe('not-found')
      const before = world.states.length
      const said = await world.c.service.newSessionInFolder(world.work, { provider: one.kit.id, surface: 'chat' }).then(() => '', String)
      // Refused by name, or a chat that ends with the code its window has the sentence for.
      await expect.poll(() => said.includes(one.kit.name) || world.states.slice(before).some((s) => s.errorCode === 'program-not-found')).toBe(true)
      expect(starts(one.fake).filter(({ surface }) => surface !== 'other')).toEqual([])
      await beside.goesOn()
      await say(world, await newChat(world, other.kit), 'Still here?')
    },
  },
  {
    id: 'beside/stopped', says: 'the chat of the one closed in the middle of a turn closes only that',
    run: async (pair) => {
      const { world, one } = pair
      const { beside, id } = await trouble(pair, [{ hold: 'long' }, { say: 'Never said.' }])
      await sayUntil(world, one.fake, id, 'Take your time', 'long')
      await world.c.chat.stop(id)
      expect(world.c.chat.holds(id)).toBe(false)
      await beside.goesOn()
    },
  },
  {
    id: 'beside/refused-card', says: 'with a card of each open, an answer goes to the one that asked',
    run: async (pair) => {
      const { world, one, other } = pair
      const { beside, id } = await trouble(pair, ASKS)
      const card = await sayUntilAsked(world, id, 'Build a nest too')
      world.c.chat.respond(id, card.requestId, { behavior: 'deny' })
      await settled(world, id)
      expect(received(one.fake, 'permission')).toEqual([{ kind: 'permission', answer: 'deny' }])
      expect(received(other.fake, 'permission')).toEqual([])
      await beside.goesOn()
      expect(received(one.fake, 'permission')).toHaveLength(1)
    },
  },
  {
    id: 'beside/switched-off', says: 'the one switched off with its session open and a message of its due sends nothing, says why, and stops only itself',
    needs: (kit) => !kit.alwaysOn,
    run: async (pair) => {
      const { world, one, other } = pair
      const beside = await atWork(other)
      const id = await talkedTo(one)
      await scheduled(one, id)
      setEnabled(one, false)
      await refused(one.kit, one.fake, () => { world.c.chat.send(id, 'Still there?') })
      const { service } = world.c.schedules
      for (const message of service.state(id).messages) {
        await service.sendNow(message.id)
        expect(service.state(id).notices).toMatchObject([{ ok: false, detail: expect.stringContaining(`${one.kit.name} is switched off`) as string }])
      }
      expect(prompts(one.fake)).toEqual(['Hello'])
      await beside.goesOn()
      setEnabled(one, true)
      await say(world, id, 'And now?')
      expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello\nAnd now?\nHeard: And now?')
    },
  },
  {
    id: 'beside/hidden', says: 'the one hidden from the start menus goes on where it is open, its message due goes out, and new sessions start in the other',
    run: async (pair) => {
      const { world, one, other } = pair
      choose(world, { defaultProvider: one.kit.id })
      const beside = await atWork(other)
      const id = await talkedTo(one)
      await scheduled(one, id)
      choose(world, { providerOptions: { [one.kit.id]: { showInStartMenus: false } } })
      expect(world.c.service.providers.state().defaultProvider).not.toBe(one.kit.id)
      expect(infoOf(one).enabled).toBe(true)
      await say(world, id, 'Still there?')
      const { service } = world.c.schedules
      for (const message of service.state(id).messages) await service.sendNow(message.id)
      const sent = canSchedule(one.kit) ? ['Good morning'] : []
      await expect.poll(() => prompts(one.fake)).toEqual(['Hello', 'Still there?', ...sent])
      expect(service.state(id)).toMatchObject({ messages: [], notices: [] })
      await settled(world, id)
      await beside.goesOn()
    },
  },
]
