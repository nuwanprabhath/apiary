import { expect } from 'vitest'
import type { PtyId, SessionId } from '@shared/domain/ids'
import { treeChangeOfPaths } from '@shared/domain/session'
import { screenProfile } from '@shared/providers'
import { flattenTree } from '@shared/treeWalk'
import { sessionOfFile } from '../../../src/main/app/scheduleContainer'
import { renameInClaude } from '../../../src/main/claude/claudeRename'
import { MISSING_TERMINAL_TEXT } from '../../../src/main/sessions/handover'
import { renderScreen } from '../../../src/main/pty/screen'
import { must } from '../../fixtures/must'
import { chatOf, choose, nativeOf, newChat, prompts, readsOf, received, refused, rowOf, say, settled } from '../acts'
import type { ConformanceCase, Stage } from '../gate'
import { inTerminal, newTerminal, sessionIn, statusOf, terminalTurn, typeIn, unable, withTerminalHandlers } from '../terminals'
import { starts } from '../world'

/** Renames the session a terminal is on, as the sidebar does. */
async function rename({ world, fake }: Stage, ptyId: PtyId): Promise<string> {
  await terminalTurn(world, fake, ptyId, 'Hello')
  const id = await sessionIn(world, ptyId)
  return withTerminalHandlers(world, (handlers) => renameInClaude(handlers.renameDeps(), id, 'Kingfisher', 10_000, 50))
}

/** Whether the session list shows it as running. */
async function isRunning({ world }: Stage, id: SessionId): Promise<boolean> {
  await world.c.service.refresh()
  return must(flattenTree(await world.c.service.tree()).get(id), 'a row').isLive
}

const MAKE = { does: 'run', subject: 'touch nest.txt' } as const

export const SURFACE_CASES: readonly ConformanceCase[] = [
  {
    id: 'terminal/new', proves: ['terminal'],
    needs: (kit) => kit.declares.terminal !== null,
    can: {
      says: 'a new terminal shows what it is doing, and its conversation is found and read',
      run: async ({ kit, world, fake }) => {
        fake.script([[{ hold: 'turn' }, { askPermission: MAKE, onAllow: [{ tool: MAKE, result: 'made it' }, { say: 'The file is there.' }], onDeny: [] }]])
        const ptyId = await newTerminal(world, kit)
        await expect.poll(() => statusOf(world, ptyId)).toBe('idle')
        typeIn(world, ptyId, 'Build a nest')
        await expect.poll(() => received(fake, 'holding')).toHaveLength(1)
        await expect.poll(() => statusOf(world, ptyId)).toBe('running')
        fake.release('turn')
        await expect.poll(() => statusOf(world, ptyId)).toBe('waiting')
        typeIn(world, ptyId, '')
        const id = await sessionIn(world, ptyId)
        await expect.poll(() => statusOf(world, ptyId)).toBe('idle')
        expect(await readsOf(world, id)).toBe('Build a nest\nmade it\nThe file is there.')
        expect(rowOf(world, id)).toMatchObject({ provider: kit.id, cwd: world.work })
        expect(prompts(fake)).toEqual(['Build a nest'])
        expect(starts(fake).filter((s) => s.surface === 'terminal').map((s) => s.cwd)).toEqual([world.work])
      },
    },
    cannot: {
      says: 'a new terminal is refused',
      run: async ({ kit, world, fake }) => {
        expect(await refused(kit, fake, () => world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' }))).toContain('has no terminal')
        expect([...world.c.service.pty.tuiProcesses().keys()]).toEqual([])
      },
    },
  },
  {
    id: 'terminal/new-in-the-chat', proves: ['terminal'],
    needs: (kit) => kit.declares.terminal !== null && kit.declares.chat !== null,
    can: {
      says: 'where Settings open new sessions in the chat, one starts as a chat unless its tab waits for a first message',
      run: async ({ kit, world }) => {
        choose(world, { transcriptChat: true, newSessionsInChat: true })
        const { ptyId, sessionId } = await world.c.service.newSessionInFolder(world.work, { provider: kit.id })
        const terminals = [...world.c.service.pty.tuiProcesses().keys()]
        // With no session yet, the window opens the tab in its chat and hands the first message over.
        if (sessionId === null) expect(terminals).toEqual([ptyId])
        else {
          expect(terminals).toEqual([])
          expect(chatOf(world, sessionId).status).not.toBe('exited')
        }
        await newTerminal(world, kit)
        expect([...world.c.service.pty.tuiProcesses().keys()]).toHaveLength(terminals.length + 1)
      },
    },
    cannot: {
      says: 'there is no choice to make: it starts on the one surface it has',
      run: async ({ kit, world, fake }) => {
        choose(world, { transcriptChat: true, newSessionsInChat: true })
        if (kit.declares.chat === null) await newTerminal(world, kit)
        else expect(await refused(kit, fake, () => world.c.service.newSessionInFolder(world.work, { provider: kit.id }))).toContain('has no terminal')
      },
    },
  },
  {
    id: 'terminal/screens', proves: ['terminal'],
    needs: (kit) => kit.declares.terminal !== null,
    can: {
      says: 'its recorded screens are read for what they show: at rest, at work, and asking',
      run: async ({ kit }) => {
        const screens = must(kit.screens, 'recorded screens')
        const now = Date.now()
        for (const { name, printed, reads } of screens) {
          // Drawn long ago, so what is read is on the screen.
          expect(screenProfile(kit.id).explain(await renderScreen(printed, 120, 40), 0, now, true).status, name).toBe(reads)
        }
        expect(new Set(screens.map((s) => s.reads))).toEqual(new Set(['idle', 'running', 'waiting']))
      },
    },
    cannot: {
      says: 'no text on a screen is taken for a question of its own',
      run: ({ kit }) => {
        expect(screenProfile(kit.id).explain('Do you want to proceed?\n❯ 1. Yes\nEsc to cancel', 0, Date.now(), true).status).toBe('idle')
        return Promise.resolve()
      },
    },
  },
  {
    id: 'terminal/rename', proves: ['terminal.renameCommand'],
    needs: (kit) => kit.declares.terminal?.renameCommand === true,
    can: {
      says: 'a new name is given to the program in its terminal, once it is safe to type',
      run: async (stage) => {
        expect(await rename(stage, await newTerminal(stage.world, stage.kit))).toBe('renamed')
        await expect.poll(() => prompts(stage.fake)).toEqual(['Hello', '/rename Kingfisher'])
      },
    },
    cannot: {
      says: 'no name is typed into a terminal',
      run: (stage) => unable(stage, async (ptyId) => {
        expect(await rename(stage, ptyId)).toBe('unsupported')
        expect(prompts(stage.fake)).toEqual(['Hello'])
      }),
    },
  },
  {
    id: 'terminal/typed-input', proves: ['terminal.readsTypedInput'],
    needs: (kit) => kit.declares.terminal?.readsTypedInput === true,
    can: {
      says: 'what is typed in its terminal and not sent can be read, and stays unsent',
      run: async ({ kit, world, fake }) => {
        const { pty } = world.c.service
        const ptyId = await newTerminal(world, kit)
        expect(world.c.service.typedInput(ptyId)).toBeNull()
        pty.write(ptyId, 'Half a thought')
        await expect.poll(() => world.c.service.typedInput(ptyId)).toBe('Half a thought')
        expect(prompts(fake)).toEqual([])
      },
    },
    cannot: {
      says: 'what is typed in its terminal and not sent is not read, and goes nowhere when the chat takes over',
      run: (stage) => unable(stage, async (ptyId) => {
        const { world, fake } = stage
        await terminalTurn(world, fake, ptyId, 'Hello')
        const id = await sessionIn(world, ptyId)
        world.c.service.pty.write(ptyId, 'Half a thought')
        await expect.poll(() => world.c.service.pty.screen(ptyId)).toContain('Half a thought')
        await refused(stage.kit, fake, () => world.c.service.typedInput(ptyId))
        await world.c.chat.start(id, { takeOver: true })
        await say(world, id, 'In the chat')
        expect(prompts(fake)).toEqual(['Hello', 'In the chat'])
      }),
    },
  },
  {
    id: 'terminal/model', proves: ['terminal.modelCommand'],
    needs: (kit) => (kit.declares.terminal?.modelCommand ?? null) !== null,
    can: {
      says: 'each model offered beside its terminal is one its program takes',
      run: async ({ kit, world, fake }) => {
        const models = must(kit.declares.terminal?.modelCommand, 'models')
        const ptyId = await newTerminal(world, kit)
        for (const model of models) await world.c.service.sendPrompt(ptyId, `/model ${model}`)
        await expect.poll(() => received(fake, 'model')).toEqual(models.map((model) => ({ kind: 'model', model })))
      },
    },
    cannot: {
      says: 'no model is typed into a terminal',
      run: (stage) => unable(stage, async (ptyId) => {
        await terminalTurn(stage.world, stage.fake, ptyId, 'Hello')
        await refused(stage.kit, stage.fake, () => stage.world.c.service.sendPrompt(ptyId, '/model opus'))
        expect(prompts(stage.fake)).toEqual(['Hello'])
        expect(received(stage.fake, 'model')).toEqual([])
      }),
    },
  },
  {
    id: 'terminal/playbooks', proves: ['terminal.playbooks'],
    needs: (kit) => kit.declares.terminal?.playbooks === true,
    can: {
      says: 'a terminal is started with the person\'s playbooks',
      run: async ({ kit, world, fake }) => {
        await newTerminal(world, kit)
        expect(JSON.stringify(starts(fake).find((s) => s.surface === 'terminal')?.argv)).toMatch(/playbook/i)
      },
    },
    cannot: {
      says: 'no terminal is started with playbooks',
      run: (stage) => unable(stage, () => {
        for (const { argv, env } of starts(stage.fake)) expect(JSON.stringify([argv, env])).not.toMatch(/playbook/i)
      }),
    },
  },
  {
    id: 'terminal/suspended', proves: ['terminal.suspendGuard'],
    needs: (kit) => kit.declares.terminal?.suspendGuard === true,
    can: {
      says: 'a terminal that suspended itself is told to go on',
      run: async ({ kit, world, fake }) => {
        world.c.service.continueSuspended(await newTerminal(world, kit))
        await expect.poll(() => received(fake, 'continued')).toHaveLength(1)
      },
    },
    cannot: {
      says: 'no terminal is told to go on after Ctrl+Z',
      run: (stage) => unable(stage, async (ptyId) => {
        stage.world.c.service.continueSuspended(ptyId)
        // Heard after it, so it would have been heard by now.
        await terminalTurn(stage.world, stage.fake, ptyId, 'Hello')
        expect(received(stage.fake, 'continued')).toEqual([])
      }),
    },
  },
  {
    id: 'session/known-by-its-file', says: 'a change to its file is known to be of that session',
    run: async ({ kit, world }) => {
      const id = await newChat(world, kit)
      await say(world, id, 'Hello')
      await world.c.service.refresh()
      const { filePath } = must(rowOf(world, id), 'a row')
      expect(treeChangeOfPaths([filePath])).toEqual({ sessions: [id] })
      expect(sessionOfFile(filePath)).toBe(id)
    },
  },
  {
    id: 'surface/new-terminal-to-chat',
    needs: (kit) => kit.declares.terminal !== null && kit.declares.sessions.changeSurface,
    can: {
      says: 'a conversation begun in a terminal is read and handed over from there, and goes to a chat only once the terminal has ended',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const ptyId = await newTerminal(world, kit)
        await terminalTurn(world, fake, ptyId, 'In the terminal')
        const id = await sessionIn(world, ptyId)
        expect(await isRunning(stage, id)).toBe(true)
        const said = 'In the terminal\nHeard: In the terminal'
        await expect.poll(() => readsOf(world, id)).toBe(said)
        const { text } = await world.c.service.providerSwitch.handover(id)
        expect(text).toContain(`User: In the terminal\n\n${kit.name}: Heard: In the terminal`)
        expect(text).not.toContain(MISSING_TERMINAL_TEXT)
        await expect(world.c.chat.start(id, { takeOver: false })).rejects.toThrow('running in its terminal')
        expect(world.c.service.pty.has(ptyId)).toBe(true)

        const order: string[] = []
        world.c.service.pty.onExit((ended) => { if (ended === ptyId) order.push('terminal ended') })
        world.c.chat.onState(() => { if (order.at(-1) !== 'chat') order.push('chat') })
        await world.c.chat.start(id, { takeOver: true })
        await settled(world, id)
        expect(order).toEqual(['terminal ended', 'chat'])
        expect(chatOf(world, id).error).toBeNull()
        expect(await readsOf(world, id)).toBe(said)
      },
    },
    cannot: {
      says: 'a new session goes to a chat when it is asked for one, and a terminal is refused',
      run: async (stage) => {
        const { kit, world, fake } = stage
        await refused(kit, fake, () => world.c.service.newSessionInFolder(world.work, { provider: kit.id, surface: 'terminal' }))
        await newChat(world, kit)
        expect(starts(fake).filter((s) => s.surface !== 'other').map((s) => s.surface)).toEqual(['chat'])
      },
    },
  },
  {
    id: 'surface/change', proves: ['sessions.changeSurface'],
    needs: (kit) => kit.declares.sessions.changeSurface,
    can: {
      says: 'one conversation goes from the chat to a terminal and back, never in both at once',
      run: async (stage) => {
        const { kit, world, fake } = stage
        const id = await newChat(world, kit)
        await say(world, id, 'In the chat')
        await world.c.service.refresh()
        const ptyId = await inTerminal(world, id)
        await terminalTurn(world, fake, ptyId, 'In the terminal')
        expect(await isRunning(stage, id)).toBe(true)
        await expect.poll(() => readsOf(world, id)).toBe('In the chat\nHeard: In the chat\nIn the terminal\nHeard: In the terminal')
        await expect(world.c.chat.start(id, { takeOver: false })).rejects.toThrow('running in its terminal')
        await world.c.chat.start(id, { takeOver: true })
        await say(world, id, 'Back again')
        expect(world.c.service.pty.has(ptyId)).toBe(false)
        expect(await readsOf(world, id)).toContain('In the terminal\nHeard: In the terminal\nBack again\nHeard: Back again')
        const native = nativeOf(world, id)
        expect(received(fake, 'open').map((o) => o.conversation)).toEqual([native, native, native])
        const own = starts(fake).filter((s) => s.surface !== 'other')
        expect(own.map((s) => s.surface)).toEqual(['chat', 'terminal', 'chat'])
        expect(own.flatMap((s) => s.beside).filter((pid) => own.some((s) => s.pid === pid))).toEqual([])
      },
    },
    cannot: {
      says: 'a chat stays a chat: opening it in a terminal is refused, and the chat goes on',
      run: async ({ kit, world, fake }) => {
        const id = await newChat(world, kit)
        await say(world, id, 'Hello')
        await world.c.service.refresh()
        await refused(kit, fake, () => world.c.chat.resumeInTerminal(id))
        await say(world, id, 'Still here?')
        expect(chatOf(world, id).status).toBe('idle')
      },
    },
  },
]
