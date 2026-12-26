import { must } from './support/must'
import { asPtyId, asSessionId } from '@shared/domain/ids'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubAccounts, WORK } from '../fixtures/launchAccounts'
import type { NewSessionInfo } from '@shared/types'
import { capabilitiesOf } from '@shared/providers'
import { TerminalService, type TerminalServiceDeps } from '../../src/main/terminals/terminalService'
import { stays } from '../fixtures/stays'
import { claudeAdapterStub } from '../fixtures/claudeAdapterStub'
import { WorktreeResolver } from '../../src/main/git/worktreeResolver'
import { SessionResolver } from '../../src/main/sessions/sessionResolver'
import type { PtyManager, SpawnOptions } from '../../src/main/pty/ptyManager'
import type { SessionStore, StoredSession } from '../../src/main/store/sessionStore'

/** A resolver whose `git` never answers: every folder is "not a repository", and nothing spawns. */
const worktrees = new WorktreeResolver({ exec: async () => { throw new Error('not a git repository') } })

const SID = '11111111-1111-1111-1111-111111111111'
const NO_PLAYBOOKS = { prepare: () => Promise.resolve(null) }

/** Every session and start here is Claude's. */
function claudeOnly(claudeBin?: () => string | null): Pick<TerminalServiceDeps, 'providers' | 'conversations' | 'startChat' | 'forkChat' | 'chatOpening'> {
  const claude = claudeAdapterStub(claudeBin)
  return {
    providers: { capabilities: capabilitiesOf, forStart: () => claude, ofSession: () => claude, requireEnabled: () => {}, requireFound: async () => {} },
    conversations: { terminalStarting: () => {}, terminalNamed: async () => {}, requireFree: async () => {}, markUsedInTerminal: () => {}, terminalSession: () => null },
    startChat: async () => { throw new Error('no chat here') },
    forkChat: async () => { throw new Error('no chat here') },
    chatOpening: () => false,
  }
}

/** A narrow fake of just the `PtyManager` surface `TerminalService` calls. `write` is returned
 *  alongside rather than left on the `PtyManager`-typed object, so a caller that wants to assert
 *  on it does not trigger eslint's `unbound-method` check for pulling a method off a typed value. */
function fakePty(running: Set<string> = new Set()): { pty: PtyManager; spawned: SpawnOptions[]; killed: string[]; write: ReturnType<typeof vi.fn> } {
  const spawned: SpawnOptions[] = []
  const killed: string[] = []
  const write = vi.fn(() => true)
  const pty = {
    has: (id: string) => running.has(id),
    getCwd: () => undefined,
    tuiProcesses: () => new Map(),
    spawn: (opts: SpawnOptions) => { spawned.push(opts); running.add(opts.id) },
    killAndWait: async (id: string) => { running.delete(id); killed.push(id) },
    sizeOf: () => ({ cols: 132, rows: 40 }),
    whenQuiet: async () => {},
    outputCount: () => 0,
    snapshot: async () => null,
    providerOf: () => 'claude',
    write,
  } as unknown as PtyManager
  return { pty, spawned, killed, write }
}

function fakeStore(opts: {
  sessions?: Record<string, StoredSession | null>
  projects?: Record<string, { path: string } | null>
}): SessionStore {
  return {
    getSession: (id: string) => opts.sessions?.[id] ?? null,
    getProject: (path: string) => opts.projects?.[path] ?? null,
    isRepoRootOfWorktree: () => false,
    setAutoImport: () => {},
    syncProject: () => {},
  } as unknown as SessionStore
}

describe('TerminalService', () => {
  let realDir: string
  beforeEach(() => {
    realDir = mkdtempSync(join(tmpdir(), 'apiary-terminalservice-'))
  })
  afterEach(() => {
    rmSync(realDir, { recursive: true, force: true })
  })

  describe('resume', () => {
    it('attaches instead of spawning when the pty is already live', async () => {
      const { pty, spawned } = fakePty(new Set([SID]))
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.resume(SID)
      expect(spawned).toHaveLength(0)
    })

    it('spawns claude --resume in the session cwd when not already running', async () => {
      const { pty, spawned } = fakePty()
      const session = { sessionId: SID, cwd: realDir } as StoredSession
      const store = fakeStore({ sessions: { [SID]: session } })
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.resume(SID)
      expect(spawned).toHaveLength(1)
      expect(spawned[0]).toMatchObject({ id: SID, cwd: realDir, tui: true })
      expect(must(spawned[0]).command).toContain('--resume')
    })

    it('resumes a session started from "+" under the new-session pty its tabs still show, and refuses any other id', async () => {
      const { pty, spawned } = fakePty()
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      const pending = asPtyId('new:22222222-2222-2222-2222-222222222222')
      await terminals.resume(SID, pending)
      expect(spawned).toHaveLength(1)
      expect(spawned[0]).toMatchObject({ id: pending, cwd: realDir, tui: true })
      expect(must(spawned[0]).command).toContain(`--resume ${SID}`)
      await expect(terminals.resume(SID, asPtyId(`shell:${SID}:1`))).rejects.toThrow('Not a new-session pty id')
      await expect(terminals.resume(SID, asPtyId(SID))).rejects.toThrow('Not a new-session pty id')
    })

    it('throws when the session cwd no longer exists', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: '/not/a/real/path' } as StoredSession } })
      const { pty } = fakePty()
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await expect(terminals.resume(SID)).rejects.toThrow('no longer exists')
    })
  })

  describe('openShell / openShellForPty', () => {
    it('attaches instead of spawning when the shell pty already exists', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const { pty, spawned } = fakePty(new Set([`shell:${SID}:1`]))
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.openShell(asSessionId(SID), '1')
      expect(spawned).toHaveLength(0)
    })

    it('spawns a login shell in the resolved cwd', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const { pty, spawned } = fakePty()
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.openShell(asSessionId(SID), '1')
      expect(spawned[0]).toMatchObject({ id: `shell:${SID}:1`, cwd: realDir, command: 'exec "$SHELL" -l' })
    })
  })

  describe('forkSession', () => {
    it('spawns a fork under a new pending pty id, labelled from the original', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir, title: 'My Session' } as StoredSession } })
      const { pty, spawned } = fakePty()
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      const info = await terminals.forkSession(SID)
      expect(info.cwd).toBe(realDir)
      expect(info.ptyId.startsWith('new:')).toBe(true)
      expect(must(spawned[0]).command).toContain('--fork-session')
    })

    it('throws when the original session cwd no longer exists', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: '/gone' } as StoredSession } })
      const { pty } = fakePty()
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await expect(terminals.forkSession(SID)).rejects.toThrow('no longer exists')
    })
  })

  describe('accounts', () => {
    const build = (running: Set<string>, accounts = stubAccounts(), playbooks: { prepare: (cwd: string, key: string) => Promise<{ mcpConfigPath: string; playbooks: boolean } | null> } = NO_PLAYBOOKS) => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const fake = fakePty(running)
      const terminals = new TerminalService({
        pty: fake.pty, resolver: new SessionResolver({ store, pty: fake.pty }), store, worktrees, accounts, homeDir: realDir, playbooks, ...claudeOnly(),
      })
      return { terminals, accounts, ...fake }
    }

    it('switching a running terminal respawns the resume command on the same pty id with the new env', async () => {
      const accounts = stubAccounts()
      const { terminals, spawned, killed } = build(new Set([SID]), accounts)
      accounts.stored.set(SID, WORK)
      await terminals.respawn(asSessionId(SID))
      expect(killed).toEqual([SID])
      expect(spawned).toHaveLength(1)
      expect(spawned[0]).toMatchObject({ id: SID, cwd: realDir, tui: true, account: WORK, cols: 132, rows: 40 })
      expect(must(spawned[0]).command).toContain(`--resume ${SID}`)
      expect(must(spawned[0]).env).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/work' })
    })

    it('every start of a restricted session carries its policy: respawn, resume and fork', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const fake = fakePty(new Set())
      const launchPolicy = vi.fn((id: string) => Promise.resolve(id === SID ? { disallowedTools: ['Edit'], env: { GITLAB_TOKEN: 't' }, settingsFile: '/g/s.json' } : null))
      const forked = vi.fn()
      const terminals = new TerminalService({
        pty: fake.pty, resolver: new SessionResolver({ store, pty: fake.pty }), store, worktrees, accounts: stubAccounts(), homeDir: realDir,
        playbooks: NO_PLAYBOOKS, launchPolicy: (id) => launchPolicy(id), forked, ...claudeOnly(),
      })
      await terminals.resume(SID)
      await terminals.respawn(asSessionId(SID))
      await terminals.forkSession(SID)
      expect(fake.spawned).toHaveLength(3)
      expect(forked).toHaveBeenCalledTimes(1)
      expect(forked).toHaveBeenCalledWith(must(fake.spawned[2]).id, SID)
      for (const s of fake.spawned) {
        expect(must(s).command).toContain("--disallowedTools 'Edit'")
        expect(must(s).command).toContain("--settings '/g/s.json'")
        expect(must(s).env).toMatchObject({ GITLAB_TOKEN: 't' })
      }
    })

    it('resumes under the session\'s account, and a main session gets no config folder', async () => {
      const accounts = stubAccounts()
      accounts.stored.set(SID, WORK)
      const work = build(new Set(), accounts)
      await work.terminals.resume(SID)
      expect(work.spawned[0]).toMatchObject({ account: WORK, env: { CLAUDE_CONFIG_DIR: '/accounts/work' } })
      const main = build(new Set())
      await main.terminals.resume(SID)
      expect(must(main.spawned[0]).env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    })

    it('a fork starts in its parent\'s account, a new session in the default one', async () => {
      const accounts = stubAccounts()
      accounts.stored.set(SID, WORK)
      const fork = build(new Set(), accounts)
      await fork.terminals.forkSession(SID)
      expect(fork.spawned[0]).toMatchObject({ account: WORK, env: { CLAUDE_CONFIG_DIR: '/accounts/work' } })
      const fresh = build(new Set(), stubAccounts(WORK))
      await fresh.terminals.newSessionInFolder(realDir)
      expect(fresh.spawned[0]).toMatchObject({ account: WORK, env: { CLAUDE_CONFIG_DIR: '/accounts/work' } })
    })

    it('a login is a pending terminal under that account, in the home folder', () => {
      const { terminals, spawned } = build(new Set())
      const info = terminals.login(WORK)
      expect(info.ptyId.startsWith('new:')).toBe(true)
      expect(spawned[0]).toMatchObject({ cwd: realDir, account: WORK, env: { CLAUDE_CONFIG_DIR: '/accounts/work' } })
    })
  })

  describe('playbooks', () => {
    type Prepare = (cwd: string, key: string) => Promise<{ mcpConfigPath: string; playbooks: boolean } | null>
    const asked = () => {
      const keys: string[] = []
      const prepare = vi.fn<Prepare>((_cwd, key) => { keys.push(key); return Promise.resolve({ mcpConfigPath: '/u/playbooks/sessions/x.json', playbooks: true }) })
      return { prepare, keys }
    }
    const build = (running: Set<string>, playbooks: { prepare: Prepare }) => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const fake = fakePty(running)
      const terminals = new TerminalService({
        pty: fake.pty, resolver: new SessionResolver({ store, pty: fake.pty }), store, worktrees, accounts: stubAccounts(), homeDir: realDir,
        playbooks: { prepare: (cwd, key) => playbooks.prepare(cwd, key) }, ...claudeOnly(),
      })
      return { terminals, ...fake }
    }

    it('a resume, a respawn, a fork and a new session each carry the flags, keyed by their pty id', async () => {
      const pb = asked()
      const { terminals, spawned } = build(new Set(), pb)
      await terminals.resume(SID)
      await terminals.respawn(asSessionId(SID))
      const fork = await terminals.forkSession(SID)
      const fresh = await terminals.newSessionInFolder(realDir)
      expect(spawned).toHaveLength(4)
      for (const s of spawned) expect(s.command).toContain("--mcp-config '/u/playbooks/sessions/x.json'")
      expect(pb.keys).toEqual([SID, SID, fork.ptyId, fresh.ptyId])
      expect(pb.prepare).toHaveBeenCalledWith(realDir, SID)
    })

    it('new sessions start, and answer, in the order they were asked for, however long each lookup takes', async () => {
      const releases: Array<() => void> = []
      const slow = { prepare: vi.fn<Prepare>(() => new Promise((resolve) => { releases.push(() => { resolve(null) }) })) }
      const { terminals, spawned } = build(new Set(), slow)
      const answered: string[] = []
      const first = terminals.newSessionInFolder(realDir).then((info) => { answered.push(info.ptyId) })
      const second = terminals.newSessionInFolder(realDir).then((info) => { answered.push(info.ptyId) })
      await vi.waitFor(() => { expect(releases.length).toBeGreaterThan(0) })
      // The second's lookup has not even begun: it waits its turn behind the first.
      expect(releases).toHaveLength(1)
      releases[0]?.()
      await vi.waitFor(() => { expect(releases).toHaveLength(2) })
      releases[1]?.()
      await Promise.all([first, second])
      expect(spawned.map((s) => s.id)).toEqual(answered)
    })

    it('a login gets none: nothing is asked', () => {
      const pb = asked()
      const { terminals, spawned } = build(new Set(), pb)
      terminals.login(WORK)
      expect(pb.prepare).not.toHaveBeenCalled()
      expect(must(spawned[0]).command).not.toContain('--mcp-config')
    })

    it('two windows resuming at once start one claude', async () => {
      const pb = asked()
      const { terminals, spawned } = build(new Set(), pb)
      await Promise.all([terminals.resume(SID), terminals.resume(SID)])
      expect(spawned).toHaveLength(1)
      expect(pb.prepare).toHaveBeenCalledTimes(1)
    })
  })

  describe('newSessionInFolder', () => {
    it('throws when the folder does not exist', async () => {
      const store = fakeStore({})
      const { pty } = fakePty()
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await expect(terminals.newSessionInFolder('/definitely/not/real')).rejects.toThrow('does not exist')
    })
  })

  describe('claudeBin', () => {
    it('defaults to null, and setClaudeBin changes what resume() spawns', async () => {
      const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: realDir } as StoredSession } })
      const { pty, spawned } = fakePty()
      const terminals: TerminalService = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly(() => terminals.getClaudeBin()) })
      expect(terminals.getClaudeBin()).toBeNull()
      terminals.setClaudeBin('/opt/claude')
      expect(terminals.getClaudeBin()).toBe('/opt/claude')
      await terminals.resume(SID)
      expect(must(spawned[0]).command).toContain('/opt/claude')
    })
  })

  describe('sendPrompt', () => {
    it('throws when the pty is not running', async () => {
      const { pty } = fakePty()
      const store = fakeStore({})
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await expect(terminals.sendPrompt('nope', 'hello')).rejects.toThrow('not running')
    })

    it('writes a bracketed paste followed by a carriage return', async () => {
      const { pty, write } = fakePty(new Set(['p1']))
      const store = fakeStore({})
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.sendPrompt('p1', 'hello world')
      expect(write).toHaveBeenCalledWith('p1', '\x1b[200~hello world\x1b[201~')
      expect(write).toHaveBeenCalledWith('p1', '\r')
    })

    it('does nothing for an empty (whitespace-only) prompt', async () => {
      const { pty, write } = fakePty(new Set(['p1']))
      const store = fakeStore({})
      const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
      await terminals.sendPrompt('p1', '   \n  ')
      expect(write).not.toHaveBeenCalled()
    })

    it.each([['claude', 1], [null, 1], ['antigravity', 0]] as const)('after Ctrl+Z, %s is told to go on %d times: only a program that waits for it is', (provider, times) => {
      const { pty } = fakePty(new Set(['p1']))
      const resume = vi.fn()
      Object.assign(pty, { providerOf: () => provider, resume })
      const store = fakeStore({})
      new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() }).continueSuspended('p1')
      expect(resume).toHaveBeenCalledTimes(times)
    })

    describe('over a question', () => {
      const agyScreens = ['terminal-idle-working-permission', 'terminal-trust']
        .flatMap((file) => readFileSync(new URL(`../fixtures/agy/${file}.txt`, import.meta.url), 'utf8').split(/^=== /m))
      const agy = (name: string): string => must(agyScreens.find((s) => s.startsWith(`work/${name} `))).split('\n').slice(1).join('\r\n')
      const claude = (name: string): string => readFileSync(new URL(`../fixtures/activity/${name}.txt`, import.meta.url), 'utf8')
      const RULE = '─'.repeat(60)
      const composer = (typed: string): string => ['● Done.', RULE, `❯ ${typed}`, RULE, '  ? for shortcuts'].join('\r\n')
      /** A choice so long that its cursor is out of the lines the tab's status reads. */
      const longChoice = [
        RULE, 'Which colour should the button be?', '', '❯ 1. Red',
        ...Array.from({ length: 16 }, (_, i) => `     line ${String(i)} of what red means`),
        '  2. Blue', '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
      ].join('\r\n')
      /** Written by hand from the words in Claude Code 2.1.358; with no cancel footer, the reading that must still hold. */
      const planApproval = [
        RULE, 'Ready to code?', '', 'Here is the plan:', '1. Rename the file', RULE, 'Would you like to proceed?', '',
        '❯ 1. Yes, and auto-accept edits', '  2. Yes, manually approve edits', '  3. No, keep planning',
      ].join('\r\n')
      const quoted = ['● Pick one:', '  1. Red', '  2. Blue', '  then press Esc to cancel', RULE, '❯ ', RULE].join('\r\n')

      /** Sends `text`; the screen moves on to the next of `screens` each time it is looked at. */
      function sending(screens: (string | null)[], provider: 'claude' | 'antigravity' | null = 'claude', printed = 5) {
        const { pty, write } = fakePty(new Set(['p1']))
        let looks = 0
        Object.assign(pty, {
          snapshot: async () => {
            const data = screens[Math.min(looks++, screens.length - 1)] ?? null
            return data === null ? null : { data, cols: 120, rows: 40 }
          },
          providerOf: () => provider,
          outputCount: () => printed,
        })
        const store = fakeStore({})
        const terminals = new TerminalService({ pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: '/home', playbooks: NO_PLAYBOOKS, ...claudeOnly() })
        const keys = (): unknown[] => write.mock.calls.map((c: unknown[]) => c[1])
        return { keys, send: (text = 'carry on') => terminals.sendPrompt('p1', text) }
      }
      const PASTE = '\x1b[200~carry on\x1b[201~'

      it.each([
        ['Claude permission box', 'claude', claude('permission-prompt'), 'Claude is waiting for an answer'],
        ['Claude question', 'claude', claude('question-prompt'), 'Claude is waiting for an answer'],
        ['folder-trust prompt', 'claude', claude('trust-prompt'), 'Claude is waiting for an answer'],
        ['folder-trust prompt with a lower-case footer', 'claude', claude('trust-prompt-lower-case'), 'Claude is waiting for an answer'],
        ['Claude plan approval', 'claude', planApproval, 'Claude is waiting for an answer'],
        ['Antigravity trust question', 'antigravity', agy('trust'), 'Antigravity is waiting for an answer'],
        ['long Claude choice', 'claude', longChoice, 'Claude is waiting for an answer'],
        ['Antigravity permission box', 'antigravity', agy('permission'), 'Antigravity is waiting for an answer'],
        ['claude started by hand in a shell', null, claude('permission-prompt'), 'The program in this terminal is waiting for an answer'],
      ] as const)('types nothing over an open %s', async (_name, provider, screen, why) => {
        const s = sending([screen], provider)
        await expect(s.send()).rejects.toMatchObject({ message: expect.stringContaining(why) as string, typed: false })
        expect(s.keys()).toEqual([])
      })

      it('does not press Enter when a box opens after the paste, and says the text may still be there', async () => {
        const s = sending([composer(''), claude('permission-prompt')])
        await expect(s.send()).rejects.toMatchObject({ message: expect.stringContaining('may still be in the terminal') as string, typed: true })
        expect(s.keys()).toEqual([PASTE])
      })

      it('types nothing into a terminal whose screen cannot be read', async () => {
        const s = sending([null])
        await expect(s.send()).rejects.toMatchObject({ message: expect.stringContaining('cannot read this terminal') as string, typed: false })
        expect(s.keys()).toEqual([])
      })

      it.each([
        ['idle', 'claude', composer('')], ['working', 'claude', claude('working')], ['idle after prose with a question', 'claude', claude('idle-after-question-prose')],
        ['quoting a choice above its message box', 'claude', quoted], ['idle', 'antigravity', agy('idle')], ['working', 'antigravity', agy('working-1')],
      ] as const)('sends to one that is %s (%s)', async (_name, provider, screen) => {
        const s = sending([screen], provider)
        await s.send()
        expect(s.keys()).toEqual([PASTE, '\r'])
      })

      it('a message that quotes a question is sent', async () => {
        const text = 'Why did it ask "Do you want to proceed?"'
        const s = sending([composer(''), composer(text)])
        await s.send(text)
        expect(s.keys().at(-1)).toBe('\r')
      })
    })
  })
})

describe('one live surface', () => {
  let folder: string
  beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'apiary-surface-')) })
  afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

  function service(over: Partial<TerminalServiceDeps>) {
    const { pty, spawned, killed } = fakePty()
    const store = fakeStore({ sessions: { [SID]: { sessionId: SID, cwd: folder } as StoredSession } })
    const terminals = new TerminalService({
      pty, resolver: new SessionResolver({ store, pty }), store, worktrees, accounts: stubAccounts(), homeDir: folder, playbooks: NO_PLAYBOOKS,
      ...claudeOnly(), ...over,
    })
    return { terminals, spawned, killed }
  }

  it('no terminal starts on a session whose chat is opening', async () => {
    const { terminals, spawned, killed } = service({ chatOpening: (id) => id === SID })
    await expect(terminals.resume(SID)).rejects.toThrow('chat is being opened')
    await expect(terminals.respawn(asSessionId(SID))).rejects.toThrow('chat is being opened')
    expect([spawned, killed]).toEqual([[], []])
  })

  it('a new chat waits for the starts asked for before it, and holds up none after it', async () => {
    const lookups: Array<() => void> = []
    const answered: string[] = []
    const startChat = vi.fn(() => new Promise<NewSessionInfo>(() => {}))
    const inOrder = Object.assign(Object.create(worktrees) as WorktreeResolver, {
      resolveProject: async () => ({ path: folder, repoRoot: null, isWorktree: false, branch: null, exists: true }),
    })
    const { terminals } = service({
      worktrees: inOrder, startChat, playbooks: { prepare: () => new Promise((resolve) => { lookups.push(() => { resolve(null) }) }) },
    })
    const first = terminals.newSessionInFolder(folder).then(() => { answered.push('first') })
    void terminals.newSessionInFolder(folder, { surface: 'chat' })
    const last = terminals.newSessionInFolder(folder).then(() => { answered.push('last') })
    await vi.waitFor(() => { expect(lookups).toHaveLength(1) })
    expect(startChat).not.toHaveBeenCalled()
    lookups[0]?.()
    await vi.waitFor(() => { expect(lookups).toHaveLength(2) })
    expect(startChat).toHaveBeenCalledTimes(1)
    lookups[1]?.()
    await Promise.all([first, last])
    expect(answered).toEqual(['first', 'last'])
  })

  it('a session Apiary names first is listed before its program starts, and a window that sees it then starts no second one', async () => {
    const claude = claudeAdapterStub()
    const adapter = { ...claude, launch: { ...must(claude.launch), newSession: () => asSessionId(SID) } }
    const asked: Promise<void>[] = []
    const order: string[] = []
    const { terminals, spawned } = service({
      providers: { ...claudeOnly().providers, forStart: () => adapter },
      conversations: { ...claudeOnly().conversations, terminalNamed: async (id) => {
        order.push(`${id} listed with ${String(spawned.length)} running, ${terminals.isOpening(id) ? 'opening' : 'free'}`)
        asked.push(terminals.resume(id))
        await stays(() => spawned.length === 0, 20, 'no second start')
      } },
    })
    expect(await terminals.newSessionInFolder(folder)).toMatchObject({ ptyId: SID, sessionId: SID })
    await Promise.all(asked)
    expect(order).toEqual([`${SID} listed with 0 running, opening`])
    expect(spawned.map((s) => s.id)).toEqual([SID])
    expect(must(spawned[0]).command).not.toContain('--resume')
  })

  it('known conversations are noted before the process starts', async () => {
    const order: string[] = []
    let running = (): number => 0
    const conversations = { ...claudeOnly().conversations, terminalStarting: () => { order.push(`noted with ${String(running())} running`) } }
    const { terminals, spawned } = service({ conversations })
    running = () => spawned.length
    await terminals.newSessionInFolder(folder)
    expect(order).toEqual(['noted with 0 running'])
    expect(spawned).toHaveLength(1)
  })
})
