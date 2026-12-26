/** What only some providers can do. One that cannot is refused by name, before anything starts. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest, McpServer } from '@shared/domain/mcp'
import { must } from '../../fixtures/must'
import { fileOf, nativeOf, newChat, prompts, readsOf, received, refused, rowOf, say, sayUntil, settled, talkedTo } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import { forkedTerminal, sessionIn, terminalTurn } from '../terminals'
import { starts, type ConformanceWorld } from '../world'

function elsewhereIn({ home }: ConformanceWorld): string {
  const folder = join(home, 'elsewhere')
  mkdirSync(folder)
  return folder
}

/** Both sessions after the fork has taken a turn: its own text on top of the first one's, which nothing was added to. */
async function forked({ kit, world }: Stage, id: SessionId, fork: SessionId, before: string): Promise<void> {
  expect(fork).not.toBe(id)
  expect(await readsOf(world, fork)).toBe('Hello\nHeard: Hello\nAnd then?\nHeard: And then?')
  expect(rowOf(world, fork)).toMatchObject({ provider: kit.id, cwd: world.work })
  expect(fileOf(world, id)).toBe(before)
}

export const REFUSAL_CASES: readonly ConformanceCase[] = [
  {
    id: 'fork/chat', proves: ['chat.fork'],
    needs: (kit) => kit.declares.chat?.fork === true,
    can: {
      says: 'a fork in a chat is a session of its own that goes on from there, and the first is left as it was',
      run: async (stage) => {
        const { world } = stage
        const id = await talkedTo(stage)
        const before = fileOf(world, id)
        // As a person asks for it: in a chat only where its terminal has none.
        const fork = stage.kit.declares.terminal?.fork === true ? (await world.c.chat.startFork(id)).sessionId : must((await world.c.service.forkSession(id)).sessionId, 'the fork')
        await settled(world, fork)
        await say(world, fork, 'And then?')
        await forked(stage, id, fork, before)
      },
    },
    cannot: {
      says: 'a fork in a chat is refused',
      run: async (stage) => {
        const id = await talkedTo(stage)
        expect(await refused(stage.kit, stage.fake, () => stage.world.c.chat.startFork(id))).toContain('cannot fork')
      },
    },
  },
  {
    id: 'fork/terminal', proves: ['terminal.fork'],
    needs: (kit) => kit.declares.terminal?.fork === true,
    can: {
      says: 'a fork in a terminal is a session of its own that goes on from there, and the first is left as it was',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        const before = fileOf(world, id)
        const ptyId = await forkedTerminal(world, id)
        await terminalTurn(world, fake, ptyId, 'And then?')
        const fork = await sessionIn(world, ptyId)
        await expect.poll(() => readsOf(world, fork)).toContain('Heard: And then?')
        await forked(stage, id, fork, before)
      },
    },
    cannot: {
      says: 'a fork in a terminal is refused, and is a chat where its agent forks in one',
      run: async (stage) => {
        const id = await talkedTo(stage)
        if (stage.kit.declares.chat?.fork === true) {
          const fork = await stage.world.c.service.forkSession(id)
          expect(rowOf(stage.world, must(fork.sessionId, 'the fork'))?.title).toBe(fork.label)
          return
        }
        expect(await refused(stage.kit, stage.fake, () => stage.world.c.service.forkSession(id))).toContain('cannot fork')
      },
    },
  },
  {
    id: 'session/move', proves: ['sessions.move'],
    needs: (kit) => kit.declares.sessions.move,
    can: {
      says: 'a stopped session moves to another folder with its text, and goes on there',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        const elsewhere = elsewhereIn(world)
        const other = await world.c.service.newSessionInFolder(elsewhere, { provider: kit.id, surface: 'chat' })
        await world.c.chat.stop(must(other.sessionId, 'a session'))
        await world.c.chat.stop(id)
        await world.c.service.refresh()
        await world.c.service.moveSession(id, elsewhere)
        await world.c.service.refresh()
        expect(rowOf(world, id)?.cwd).toBe(elsewhere)
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'Here now?')
        expect(starts(fake).filter((s) => s.surface === 'chat').at(-1)?.cwd).toBe(elsewhere)
        expect(await readsOf(world, id)).toBe('Hello\nHeard: Hello\nHere now?\nHeard: Here now?')
      },
    },
    cannot: {
      says: 'moving a session to another folder is refused, and it stays where it was',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        const elsewhere = elsewhereIn(world)
        expect(await refused(kit, fake, () => world.c.service.moveSession(id, elsewhere))).toContain('cannot be moved')
        expect(rowOf(world, id)?.cwd).toBe(world.work)
      },
    },
  },
  {
    id: 'session/schedule', proves: ['sessions.schedule'],
    needs: (kit) => kit.declares.sessions.schedule !== 'never',
    can: {
      says: 'a scheduled message is kept over a restart, and goes out once, to a chat started for it',
      run: async (stage) => {
        const { world, fake } = stage
        const sessionId = await talkedTo(stage)
        await world.c.schedules.service.set({ id: null, sessionId, text: 'Good morning', at: Date.now() + 3_600_000 })
        await world.restart()
        const { service } = world.c.schedules
        const { messages } = service.state(sessionId)
        expect(messages).toMatchObject([{ text: 'Good morning' }])
        expect(prompts(fake)).toEqual(['Hello'])
        await service.sendNow(must(messages[0], 'a message').id)
        // One that could not go is a notice that says why, not an error here.
        expect(service.state().notices).toEqual([])
        // A wait for each step: one for the start, the turn and the text together runs out on a busy machine. The chat is busy before its program is up.
        await expect.poll(() => prompts(fake)).toEqual(['Hello', 'Good morning'])
        await settled(world, sessionId)
        await expect.poll(() => readsOf(world, sessionId)).toContain('Good morning\nHeard: Good morning')
        expect(service.state()).toMatchObject({ messages: [], notices: [] })
        expect(prompts(fake)).toEqual(['Hello', 'Good morning'])
      },
    },
    cannot: {
      says: 'a scheduled message is refused, and none is kept',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const sessionId = await talkedTo(stage)
        const { service } = world.c.schedules
        await refused(kit, fake, () => service.set({ id: null, sessionId, text: 'Good morning', at: Date.now() + 3_600_000 }))
        expect(service.state().messages).toEqual([])
      },
    },
  },
  {
    id: 'chat/playbooks', proves: ['chat.playbooks'],
    needs: (kit) => kit.declares.chat?.playbooks === true,
    can: {
      says: 'its chat is started with the person\'s playbooks',
      run: async (stage) => {
        await talkedTo(stage)
        expect(JSON.stringify(starts(stage.fake).find((s) => s.surface === 'chat')?.argv)).toMatch(/playbook/i)
      },
    },
    cannot: {
      says: 'its chat is started without playbooks',
      run: async (stage) => {
        await talkedTo(stage)
        for (const { argv, env } of starts(stage.fake)) expect(JSON.stringify([argv, env])).not.toMatch(/playbook/i)
      },
    },
  },
  {
    id: 'chat/side-question', proves: ['chat.aside'],
    needs: (kit) => kit.declares.chat?.aside === true,
    can: {
      says: 'a side question is answered while it works, and leaves no trace in the session',
      run: async ({ kit, world, fake }) => {
        fake.script([[{ say: 'Counting.' }, { hold: 'turn' }, { say: ' Three.' }], [{ say: 'A wren.' }]])
        const id = await newChat(world, kit)
        await sayUntil(world, fake, id, 'Count the birds', 'turn')
        const before = fileOf(world, id)
        expect(await world.c.chat.answerAside(id, 'What was that?')).toBe('A wren.')
        expect(received(fake, 'asked')).toEqual([{ kind: 'asked', conversation: nativeOf(world, id), text: expect.stringContaining('What was that?') as string }])
        expect(fileOf(world, id)).toBe(before)
        fake.release('turn')
        await settled(world, id)
        expect(prompts(fake)).toEqual(['Count the birds'])
        expect(await readsOf(world, id)).toBe('Count the birds\nCounting. Three.')
      },
    },
    cannot: {
      says: 'a side question is refused, asked either way',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        await refused(kit, fake, () => world.c.chat.answerAside(id, 'What was that?'))
        await refused(kit, fake, () => { world.c.chat.send(id, '/btw what was that?') })
      },
    },
  },
  {
    id: 'chat/login', proves: ['chat.login'],
    needs: (kit) => kit.declares.chat?.login === true,
    can: {
      says: 'signing in opens its own program in a terminal, in the home folder',
      run: async ({ world, fake }) => {
        const { ptyId, cwd } = world.c.service.loginToAccount(world.c.accounts.defaultId())
        await expect.poll(() => starts(fake).map((s) => [s.surface, s.cwd])).toEqual([['terminal', world.home]])
        expect(cwd).toBe(world.home)
        world.c.service.pty.kill(ptyId)
      },
    },
    cannot: {
      says: '/login is refused with where to sign in instead',
      run: async (stage) => {
        const id = await talkedTo(stage)
        expect(await refused(stage.kit, stage.fake, () => { stage.world.c.chat.send(id, '/login') })).toContain('sign in with its own program')
      },
    },
  },
  {
    id: 'chat/mcp-card', proves: ['chat.mcpCard'],
    needs: (kit) => kit.declares.chat?.mcpCard === true,
    can: {
      says: 'the MCP card shows its servers, switches one off and on, and says where to sign in to another',
      run: async (stage) => {
        const { world } = stage
        const id = await talkedTo(stage)
        const named = (status: McpServer['status'], { servers }: McpAnswer): string => must(servers.find((s) => s.status === status), `a server that is ${status}`).name
        const mcp = (request: McpRequest): Promise<McpAnswer> => world.c.chat.mcp(id, request)
        const first = await mcp({ kind: 'status' })
        const server = named('connected', first)
        expect(named('disabled', await mcp({ kind: 'toggle', server, enabled: false }))).toBe(server)
        await expect(mcp({ kind: 'reconnect', server })).rejects.toThrow('disabled')
        expect(named('connected', await mcp({ kind: 'toggle', server, enabled: true }))).toBe(server)
        const locked = named('needs-auth', first)
        expect((await mcp({ kind: 'authenticate', server: locked })).signIn).toMatchObject({ server: locked, url: expect.stringMatching(/^https:/) as string })
      },
    },
    cannot: {
      says: 'the MCP card is refused, asked either way',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        await refused(kit, fake, () => world.c.chat.mcp(id, { kind: 'status' }))
        await refused(kit, fake, () => { world.c.chat.send(id, '/mcp') })
      },
    },
  },
  {
    id: 'restricted/session', proves: ['policy'],
    needs: (kit) => kit.declares.policy === 'enforced',
    can: {
      says: 'a session given restrictions is opened again with them',
      run: async (stage) => {
        const { world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        world.c.proactive.investigations.mark(id, 'an-offer')
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'Look into it')
        expect(received(fake, 'restricted')).toEqual([{ kind: 'restricted', conversation: nativeOf(world, id) }])
      },
    },
    cannot: {
      says: 'a session with restrictions is not opened again without them',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await talkedTo(stage)
        await world.c.chat.stop(id)
        world.c.proactive.investigations.mark(id, 'an-offer')
        expect(await refused(kit, fake, () => world.c.chat.start(id, { takeOver: false }))).toContain('cannot be held')
      },
    },
  },
  {
    id: 'restricted/investigation', proves: ['residents'],
    needs: (kit) => kit.declares.residents,
    can: {
      says: 'an investigation may change nothing, from its first start and every one after',
      run: async ({ kit, world, fake }) => {
        // A folder Apiary knows.
        await newChat(world, kit)
        const { investigations } = world.c.proactive
        const { sessionId: id } = await world.c.chat.startNew(world.work, { provider: kit.id, investigate: true, onSessionId: (made) => { investigations.mark(made, 'an-offer') } })
        await settled(world, id)
        await say(world, id, 'Look into it')
        expect(received(fake, 'restricted')).toEqual([{ kind: 'restricted', conversation: nativeOf(world, id) }])
        await world.c.chat.stop(id)
        await world.c.service.refresh()
        await world.c.chat.start(id, { takeOver: false })
        await say(world, id, 'And again')
        expect(received(fake, 'restricted')).toHaveLength(2)
      },
    },
    cannot: {
      says: 'a session that must be held to restrictions is refused, not started without them',
      run: async (stage) => {
        const { kit, world, fake } = stage
        await talkedTo(stage)
        await refused(kit, fake, () => world.c.chat.startNew(world.work, { provider: kit.id, investigate: true }))
        expect(received(fake, 'open')).toHaveLength(1)
      },
    },
  },
]
