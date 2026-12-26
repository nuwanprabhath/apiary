/** A conversation whose program calls it something else than Apiary does. What holds after every case is in `world.ts`. */
import { randomUUID } from 'node:crypto'
import { ECHO } from '../fixtures/echoProvider'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { asPtyId, UUID_RE, type SessionId } from '@shared/domain/ids'
import { log } from '../../src/main/log/logger'
import { must } from '../fixtures/must'
import { antigravityKit } from '../providers/antigravity/kit'
import { echoInTerminal } from '../providers/echo/terminalKit'
import { chatOf, ipc, nativeOf, newChat, readsOf, received, rowOf, say, settled } from './acts'
import { inTerminal, newTerminal, sessionIn, shown, terminalTurn } from './terminals'
import { inWorld, starts, type ConformanceWorld } from './world'

// New in every run: the process list is the whole computer's, so a second run of this file would find this one's programs.
const SHARED = randomUUID()

let logged: MockInstance[]
beforeEach(() => { logged = (['info', 'warn', 'error'] as const).map((level) => vi.spyOn(log, level)) })
afterEach(() => { vi.restoreAllMocks() })
const wholeLog = (): string => JSON.stringify(logged.flatMap((level) => level.mock.calls))

const terminalFlags = (world: ConformanceWorld): string[][] =>
  starts(world.fakeOf(ECHO)).filter((s) => s.surface === 'terminal').map((s) => s.argv)

describe('a conversation with an id of its program\'s own', () => {
  const kit = echoInTerminal(false)

  it('goes on after a restart, in its terminal and in the chat', async () => {
    await inWorld([kit], async (world) => {
      const fake = world.fakeOf(ECHO)
      const id = await newChat(world, kit)
      await say(world, id, 'One')
      const native = nativeOf(world, id)
      expect(native).toBe('ses:nest/0001')
      expect(id).toMatch(UUID_RE)

      await world.restart()
      await terminalTurn(world, fake, await inTerminal(world, id), 'Two')
      expect(terminalFlags(world)).toEqual([['terminal', '--open', native]])
      expect(await sessionIn(world, asPtyId(id))).toBe(id)
      // Quitting ends the terminal, which may still be writing its answer down.
      await expect.poll(() => readsOf(world, id)).toContain('Heard: Two')

      await world.restart()
      await world.c.chat.start(id, { takeOver: false })
      await say(world, id, 'Three')
      expect(received(fake, 'open')).toEqual([true, false, false].map((fresh) => ({ kind: 'open', conversation: native, fresh })))
      expect(await readsOf(world, id)).toBe('One\nHeard: One\nTwo\nHeard: Two\nThree\nHeard: Three')
      expect(wholeLog()).not.toContain(native)
    })
  })

  it('begun in a terminal is one session, however and whenever it is opened again', async () => {
    await inWorld([kit], async (world) => {
      const fake = world.fakeOf(ECHO)
      const ptyId = await newTerminal(world, kit)
      await terminalTurn(world, fake, ptyId, 'One')
      const id = await sessionIn(world, ptyId)
      await world.restart()
      expect(await world.c.service.conversations.discover()).toBe(false)
      await terminalTurn(world, fake, await inTerminal(world, id), 'Two')
      expect(terminalFlags(world)).toEqual([['terminal'], ['terminal', '--open', nativeOf(world, id)]])
      expect(world.c.service['store'].allSessions().map((s) => s.sessionId)).toEqual([id])
    })
  })

  it('and one of another agent with the same id are never taken for each other', async () => {
    await inWorld([antigravityKit, kit], async (world) => {
      for (const agent of [antigravityKit, kit]) {
        agent.store(world.fakeOf(agent.id), world.home, [{ id: SHARED, cwd: world.work, title: `Of ${agent.id}`, updatedAtMs: Date.now() - 60_000, turns: [{ you: 'Whose?', agent: agent.id }] }])
      }
      const found = await ipc(world).discovered()
      const idOf = (provider: string): SessionId => must(found.find((s) => s.provider === provider), provider).sessionId
      const both = [antigravityKit, kit].map((k) => ({ kit: k, id: idOf(k.id) }))
      expect(new Set(both.map((b) => b.id)).size).toBe(2)
      await ipc(world).importSessions(both.map((b) => b.id))
      await world.restart()

      for (const { kit: { id: agent }, id } of both) {
        await world.c.chat.start(id, { takeOver: false })
        await settled(world, id)
        expect(chatOf(world, id)).toMatchObject({ error: null, status: 'idle' })
        await world.c.chat.resumeInTerminal(id)
        await expect.poll(() => received(world.fakeOf(agent), 'open').map((o) => o.conversation)).toEqual([SHARED, SHARED])
      }
      await world.restart()
      const [first, second] = both.map((b) => b.id) as [SessionId, SessionId]
      await world.c.service.removeSession(first)
      expect([rowOf(world, first)?.archived, rowOf(world, second)?.archived]).toEqual([true, false])
      expect(await readsOf(world, second)).toBe(`Whose?\n${ECHO}`)
    })
  })
})

describe('a terminal whose conversation Apiary names before its program starts', () => {
  const kit = echoInTerminal(true)
  const start = (world: ConformanceWorld) => world.c.service.newSessionInFolder(world.work, { provider: ECHO, surface: 'terminal' })

  it('is a session at once, and keeps to it beside others of the folder', async () => {
    await inWorld([kit], async (world) => {
      const fake = world.fakeOf(ECHO)
      const infos = [await start(world), await start(world)]
      const ids = infos.map((info) => must(info.sessionId, 'a session'))
      expect(infos.map((info) => info.ptyId)).toEqual(ids)
      for (const id of ids) expect(rowOf(world, id)).toMatchObject({ provider: ECHO, cwd: world.work })
      // Two programs started together: either may be first.
      await expect.poll(() => terminalFlags(world).map((f) => f.join(' ')).sort()).toEqual(ids.map((id) => `terminal --begin ${nativeOf(world, id)}`).sort())
      // The window that opens its tab asks for it too.
      for (const id of ids) await world.c.service.resume(id)

      for (const [i, id] of [...ids.entries()].reverse()) {
        await terminalTurn(world, fake, await shown(world, asPtyId(id)), `Nest ${String(i)}`)
      }
      expect(starts(fake).filter((s) => s.surface === 'terminal')).toHaveLength(2)
      for (const [i, id] of ids.entries()) await expect.poll(() => readsOf(world, id)).toBe(`Nest ${String(i)}\nHeard: Nest ${String(i)}`)
      expect(world.c.service['store'].allSessions()).toHaveLength(2)
    })
  })

  it('opens again after a restart when nothing was said in it', async () => {
    await inWorld([kit], async (world) => {
      const fake = world.fakeOf(ECHO)
      const id = must((await start(world)).sessionId, 'a session')
      await expect.poll(() => terminalFlags(world)).toHaveLength(1)
      await world.restart()
      await terminalTurn(world, fake, await inTerminal(world, id), 'At last')
      expect(received(fake, 'open')).toEqual([{ kind: 'open', conversation: nativeOf(world, id), fresh: true }])
      await expect.poll(() => readsOf(world, id)).toBe('At last\nHeard: At last')
    })
  })
})

describe('what a terminal is started with', () => {
  it('reaches the program: a permission mode, a model and an effort', async () => {
    await inWorld([echoInTerminal(false)], async (world) => {
      const adapter = world.c.service.providers.get(ECHO)
      const launch = must(adapter.launch, 'a terminal')
      const { command, env } = await launch.terminal({
        intent: { kind: 'new' }, cwd: world.work, account: null, policy: null, extra: null,
        options: { permissionMode: 'plan', model: 'wren/2:large', effort: 'high' },
      })
      world.c.service.pty.spawn({ id: `new:${SHARED}`, cwd: world.work, tui: true, provider: ECHO, envRules: adapter.env, command, env })
      const heard = () => [...received(world.fakeOf(ECHO), 'mode'), ...received(world.fakeOf(ECHO), 'model'), ...received(world.fakeOf(ECHO), 'effort')]
      await expect.poll(heard).toEqual([{ kind: 'mode', mode: 'plan' }, { kind: 'model', model: 'wren/2:large' }, { kind: 'effort', effort: 'high' }])
    })
  })
})
