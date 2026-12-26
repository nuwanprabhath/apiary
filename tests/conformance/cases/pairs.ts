/** Two agents in one folder: whose conversation is whose, over a switch, a shared id and an update. */
import { expect, vi } from 'vitest'
import type { PtyId, SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { snapshotAtQuit } from '../../../src/main/app/continuityContainer'
import { RESUME_STAGGER_MS } from '../../../src/main/continuity/continuityService'
import { must } from '../../fixtures/must'
import { sooner } from '../../fixtures/sooner'
import { chatOf, choose, erase, fileOf, ipc, nativeOf, newChat, prompts, readsOf, received, rowOf, say, sayUntil, settled, talkedTo } from '../acts'
import type { Stage } from '../gate'
import { writesItsFiles, type ProviderKit } from '../kit'
import { newTerminal, sessionIn, statusOf, terminalTurn, typeIn } from '../terminals'
import { aliveOf, starts, type ConformanceWorld } from '../world'
import type { BesideCase, Pair } from './beside'

const hasTerminal = (kit: ProviderKit): boolean => kit.declares.terminal !== null
const opensOf = ({ fake }: Stage): string[] => received(fake, 'open').map((o) => o.conversation)

/** What the popup does: asks for the draft, then confirms it, unchanged, for `to`. */
async function switchTo({ c }: ConformanceWorld, from: SessionId, to: ProviderKit) {
  const draft = await c.service.providerSwitch.handover(from)
  const result = await c.service.providerSwitch.switchProvider(from, { provider: to.id, agreedRecipient: to.id, handover: draft.text, stopOld: true })
  expect(result).toMatchObject({ unsentNote: null, error: null })
  return { draft, next: must(result.session.sessionId, 'a session') }
}

/** The id both have, for a program that takes a UUID; one with ids of its own form cannot have another's. */
const sameId = (kit: ProviderKit): string => kit.storedId ?? '5a5f1c3e-7d0b-4c5e-9a55-0c7b8f1d2e3a'
/** As that one but for its last character: the short id a person reads is the same. */
const alikeId = (kit: ProviderKit): string => `${sameId(kit).slice(0, -1)}b`

interface Had { stage: Stage; id: SessionId; native: string; title: string; text: string }

/** Conversations had in its own program and then listed: those of `natives` that are. */
async function had(stage: Stage, natives: readonly string[]): Promise<Had[]> {
  const { kit, world, fake } = stage
  const kept = natives.map((native) => ({ native, title: `Nest ${native.slice(-1)} of ${kit.name}`, text: `${kit.name} at ${native.slice(-1)}` }))
  kit.store(fake, world.home, kept.map(({ native, title, text }) => ({ id: native, cwd: world.work, title, updatedAtMs: Date.now() - 60_000, turns: [{ you: 'Whose?', agent: text }] })))
  await world.c.service.refresh()
  const found = (await ipc(world).discovered()).filter((s) => s.provider === kit.id)
  if (found.length > 0) await ipc(world).importSessions(found.map((s) => s.sessionId))
  await world.c.service.refresh()
  const rows = world.c.service['store'].allSessions().filter((s) => s.provider === kit.id)
  return kept.flatMap((c) => rows.filter((s) => nativeOf(world, s.sessionId) === c.native).map((s) => ({ stage, id: s.sessionId, ...c })))
}

/** Quits for an update and starts again, as Apiary does, with no wait between one session and the next. */
async function updated(world: ConformanceWorld): Promise<void> {
  world.c.continuity.markUpdateRestart('0.0.0', '0.0.1')
  await snapshotAtQuit(world.c.continuity)
  await world.restart()
  try {
    await sooner(RESUME_STAGGER_MS, 0, () => world.c.continuity.resumeInterrupted({ crashed: false }))
  } finally {
    world.c.continuity.stop()
  }
}

/** A chat of each in the middle of a turn, with something said in it already. */
async function bothMidTurn({ world, one, other }: Pair) {
  const chats: { stage: Stage; id: SessionId }[] = []
  for (const stage of [one, other]) {
    stage.fake.script([[{ say: `${stage.kit.name} has begun.` }, { tool: { does: 'read', subject: 'notes.txt' }, result: 'three twigs' }, { hold: 'turn' }]])
    const id = await newChat(world, stage.kit)
    await sayUntil(world, stage.fake, id, 'Build a nest', 'turn')
    await expect.poll(() => JSON.stringify(chatOf(world, id).live)).toContain('three twigs')
    chats.push({ stage, id })
  }
  await world.c.service.refresh()
  return chats
}

const NOTE = expect.stringMatching(/Apiary was updated[^]*the turn you were in the middle of/) as string

export const PAIR_CASES: readonly BesideCase[] = [
  {
    id: 'beside/one-folder', says: 'two chats at work in one folder are two sessions, and one removed takes nothing of the other',
    run: async ({ world, one, other }) => {
      const [mine, theirs] = [await newChat(world, one.kit), await newChat(world, other.kit)]
      for (const { fake, kit } of [one, other]) fake.script([[{ hold: 'turn' }, { say: `Of ${kit.name}.` }]])
      await sayUntil(world, one.fake, mine, 'Whose?', 'turn')
      await sayUntil(world, other.fake, theirs, 'Whose?', 'turn')
      other.fake.release('turn')
      await settled(world, theirs)
      expect(chatOf(world, mine).status).toBe('busy')
      one.fake.release('turn')
      await settled(world, mine)
      const text = `Whose?\nOf ${other.kit.name}.`
      expect([await readsOf(world, mine), await readsOf(world, theirs)]).toEqual([`Whose?\nOf ${one.kit.name}.`, text])
      expect([mine, theirs].map((id) => rowOf(world, id))).toMatchObject([one, other].map(({ kit }) => ({ provider: kit.id, cwd: world.work })))

      const before = fileOf(world, theirs)
      await world.c.service.removeSession(mine)
      expect(rowOf(world, theirs)).toMatchObject({ provider: other.kit.id, archived: false })
      expect(fileOf(world, theirs)).toBe(before)
      await say(world, theirs, 'Still there?')
      expect(await readsOf(world, theirs)).toBe(`${text}\nStill there?\nHeard: Still there?`)
    },
  },
  {
    id: 'beside/there-and-back', says: 'a conversation goes to the other and back, in three linked sessions',
    run: async ({ world, one: { kit: one, fake }, other: { kit: other } }) => {
      const first = await talkedTo({ kit: one, world, fake })
      const before = fileOf(world, first)
      const startedWith = (kit: ProviderKit): string => `This work was started with ${kit.name}`

      const there = await switchTo(world, first, other)
      expect(there.draft.text).toContain('Hello')
      await expect.poll(() => chatOf(world, there.next).status).toBe('idle')
      await expect.poll(() => readsOf(world, there.next)).toContain(`Heard: ${startedWith(one)}`)

      const back = await switchTo(world, there.next, one)
      expect(back.draft).toMatchObject({ from: there.next })
      // The first agent's words are still there after two switches.
      expect(back.draft.text).toContain(startedWith(other))
      expect(back.draft.text).toContain(`User: ${startedWith(one)}`)
      await expect.poll(() => readsOf(world, back.next)).toContain(`Heard: ${startedWith(other)}`)

      const row = (id: SessionId) => must(rowOf(world, id), 'a row')
      expect([first, there.next, back.next].map((id) => [row(id).provider, row(id).continuedFrom])).toEqual([[one.id, null], [other.id, first], [one.id, there.next]])
      const letters = (kit: ProviderKit): string => PROVIDERS[kit.id].badge.letters
      expect(row(there.next).title).toBe(`${letters(one)} to ${letters(other)} switch: Hello`)
      // One mark, not one for each switch.
      expect(row(back.next).title).toBe(`${letters(other)} to ${letters(one)} switch: Hello`)
      expect(fileOf(world, first)).toBe(before)
    },
  },
  {
    id: 'ids/equal-and-alike', says: 'conversations with one id, or almost one, are each read, named, opened, erased and removed as their own agent\'s',
    needs: (kit) => kit.declares.sessions.import,
    run: async ({ world, one, other }) => {
      const [mine] = await had(one, [sameId(one.kit)])
      const first = must(mine, 'its conversation')
      const theirs = await had(other, [sameId(other.kit), alikeId(other.kit)])
      // Files that are read where they lie have only their own id: one another session has already is left alone.
      const taken = sameId(one.kit) === sameId(other.kit) && !writesItsFiles(other.kit)
      expect(theirs.map((c) => c.native)).toEqual([...(taken ? [] : [sameId(other.kit)]), alikeId(other.kit)])
      const all = [first, ...theirs]
      expect(new Set(all.map((c) => c.id)).size).toBe(all.length)
      for (const { id, text } of all) expect(await readsOf(world, id)).toBe(`Whose?\n${text}`)

      await world.c.service.renameSession(first.id, 'Kingfisher')
      await world.restart()
      await world.c.service.refresh({ full: true })
      expect(all.map((c) => rowOf(world, c.id)?.title)).toEqual(['Kingfisher', ...theirs.map((c) => c.title)])

      for (const { stage, id, native, text } of all) {
        const before = opensOf(stage).length
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, `And ${text}?`)
        expect(new Set(opensOf(stage).slice(before))).toEqual(new Set([native]))
        expect(await readsOf(world, id)).toBe(`Whose?\n${text}\nAnd ${text}?\nHeard: And ${text}?`)
      }
      expect(prompts(one.fake)).toHaveLength(1)

      const files = theirs.map((c) => fileOf(world, c.id))
      await world.c.service.removeSession(first.id)
      expect(all.map((c) => rowOf(world, c.id)?.archived)).toEqual([true, ...theirs.map(() => false)])
      expect(theirs.map((c) => fileOf(world, c.id))).toEqual(files)
      expect((await erase(world)).failed).toEqual([])
      for (const { stage, id, text } of theirs) expect(fileOf(world, id).includes(text)).toBe(!writesItsFiles(stage.kit))
    },
  },
  {
    id: 'update/both-go-on', says: 'an update in the middle of a turn of each: each goes on in its own conversation, told what stopped',
    alike: true,
    run: async (pair) => {
      const { world } = pair
      const chats = await bothMidTurn(pair)
      await updated(world)
      for (const { stage: { kit, fake }, id } of chats) {
        await expect.poll(() => prompts(fake)).toEqual(['Build a nest', NOTE])
        await settled(world, id)
        expect(received(fake, 'open')).toEqual([true, false].map((fresh) => ({ kind: 'open', conversation: nativeOf(world, id), fresh })))
        await expect.poll(() => readsOf(world, id)).toMatch(new RegExp(`^Build a nest\\n${kit.name} has begun\\.\\nthree twigs\\n[^]*Heard: [^]*Apiary was updated`))
        expect(chatOf(world, id)).toMatchObject({ provider: kit.id, error: null })
      }
    },
  },
  {
    id: 'update/both-wait', says: 'where a person turned that off, neither is started by itself, and each still has what was said',
    alike: true,
    run: async (pair) => {
      const { world } = pair
      const chats = await bothMidTurn(pair)
      choose(world, { updateResumeInterrupted: false })
      await updated(world)
      for (const { stage: { kit, fake }, id } of chats) {
        expect(aliveOf(fake)).toEqual([])
        expect(await readsOf(world, id)).toBe(`Build a nest\n${kit.name} has begun.\nthree twigs`)
        expect(prompts(fake)).toEqual(['Build a nest'])
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'Go on')
        await expect.poll(() => readsOf(world, id)).toContain('Heard: Go on')
      }
    },
  },
  {
    id: 'update/both-terminals', says: 'new terminals in one folder are each on their own agent\'s conversation, and after an update in the middle of a turn each goes on with it',
    needs: hasTerminal, alike: true,
    run: async ({ world, one, other }) => {
      const terminals: { stage: Stage; ptyId: PtyId }[] = []
      for (const stage of [one, other]) terminals.push({ stage, ptyId: await newTerminal(world, stage.kit) })
      // The one opened last speaks first.
      for (const { stage, ptyId } of [...terminals].reverse()) await terminalTurn(world, stage.fake, ptyId, `To ${stage.kit.name}`)
      const sessions: { stage: Stage; id: SessionId; said: string }[] = []
      for (const { stage, ptyId } of [...terminals].reverse()) {
        const [id, said] = [await sessionIn(world, ptyId), `To ${stage.kit.name}`]
        await expect.poll(() => readsOf(world, id)).toBe(`${said}\nHeard: ${said}`)
        expect(rowOf(world, id)?.provider).toBe(stage.kit.id)
        await expect.poll(() => statusOf(world, ptyId)).toBe('idle')
        stage.fake.script([[{ hold: 'cut' }]])
        typeIn(world, ptyId, 'Build a nest')
        await expect.poll(() => received(stage.fake, 'holding')).toContainEqual({ kind: 'holding', at: 'cut' })
        await expect.poll(() => statusOf(world, ptyId)).toBe('running')
        sessions.push({ stage, id, said })
      }
      // Nothing printed for a while: what is on each screen says that its agent is at work.
      vi.spyOn(world.c.service.pty, 'lastOutputAt').mockReturnValue(0)
      await updated(world)
      for (const { stage: { fake }, id, said } of sessions) {
        await expect.poll(() => prompts(fake)).toEqual([said, 'Build a nest', NOTE])
        expect(starts(fake).filter((s) => s.surface === 'terminal')).toHaveLength(2)
        expect(new Set(received(fake, 'open').map((o) => o.conversation))).toEqual(new Set([nativeOf(world, id)]))
      }
    },
  },
]
