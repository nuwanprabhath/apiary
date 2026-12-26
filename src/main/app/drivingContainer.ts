import { basename } from 'node:path'
import type { VirtualContentsRegistry } from '../remote/virtualContents'
import { frontWindow, sendOpenSession } from './residentsContainer'
import type { PtySessionInfo } from '@shared/api'
import { INTERRUPTED } from '@shared/chatTimeline'
import type { SessionId } from '@shared/domain/ids'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { sessionTitle } from '@shared/sessionTitle'
import type { TranscriptPage } from '@shared/types'
import type { ChatService } from '../chat/chatService'
import { ptyInfoOf, sessionFilesIn } from '../claude/claudeSessionFile'
import { MAX_EVENT_TEXT } from '../driving/driverText'
import { SessionDriver, type FolderSource, type SessionDriverDeps } from '../driving/sessionDriver'
import { turnStatusOf, type TurnStatus } from '../driving/terminalTurns'
import { isAlive } from '../exec/processAlive'
import type { GitService } from '../git/gitService'
import { readLastAnswer } from '../knowledge/lastAnswer'
import type { SessionCatalog } from '../sessions/sessionCatalog'
import type { SessionStore } from '../store/sessionStore'

export interface TerminalTurnSources {
  /** Each terminal's session and status (`ClaudeSessionTracker.current`). */
  tracker: { current(): Record<string, PtySessionInfo> }
  /** Every account's config root, whose session files say what a claude Apiary does not own is doing. */
  configRoots: () => string[]
  backgroundTasks: (sessionId: string) => Promise<readonly unknown[]>
  transcript: (sessionId: string) => Promise<TranscriptPage>
}

/** The statuses and ended turns of sessions no chat runs: Apiary's terminals from its tracker, any other claude from its own session file. */
function terminalTurnsOf(store: Pick<SessionStore, 'getSession'>, o: TerminalTurnSources): NonNullable<SessionDriverDeps['terminalTurns']> {
  return {
    statuses: async (ids) => {
      const out = new Map<SessionId, TurnStatus>()
      const take = (info: PtySessionInfo): void => {
        const id = ids.find((i) => i === info.sessionId)
        if (id !== undefined && !out.has(id)) out.set(id, turnStatusOf(info.status))
      }
      Object.values(o.tracker.current()).forEach(take)
      if (ids.some((id) => !out.has(id))) (await sessionFilesIn(o.configRoots(), isAlive)).map(ptyInfoOf).forEach(take)
      return out
    },
    endedTurn: async (id) => {
      const file = store.getSession(id)?.filePath
      const [text, tasks, page] = await Promise.all([
        file === undefined ? null : ignoreErrorsAsync(() => readLastAnswer(file, 0, MAX_EVENT_TEXT), 'a transcript that is gone has no last answer'),
        o.backgroundTasks(id),
        ignoreErrorsAsync(() => o.transcript(id), 'without the transcript nothing says the turn was stopped'),
      ])
      const last = page?.messages.filter((m) => !m.isSidechain).at(-1)
      const interrupted = last?.role === 'user' && last.blocks.some((b) => b.type === 'text' && INTERRUPTED.test(b.text.trim()))
      return { text: text ?? '', backgroundTasks: tasks.length, interrupted }
    },
  }
}

/**
 * The session driver over this machine's store, chats and git: what Regent acts through. Built by
 * `createContainer`; `openSession` shows a session's tab (the one residents use).
 */
export function createDriving(o: {
  store: SessionStore
  chat: ChatService
  git: Pick<GitService, 'createWorktree'>
  catalog: Pick<SessionCatalog, 'refresh'>
  tabMover: { recentFirst(): readonly number[] }
  /** The remote windows showing this machine: where "open this session" goes first. */
  virtualContents: Pick<VirtualContentsRegistry, 'list'>
  nudged?: (sessionId: SessionId) => void
  /** Hears how each message went (`SentMessages.record`). */
  sent?: SessionDriverDeps['sent']
  /** `TerminalService.sendPrompt`: what the chat box of a terminal tab sends through. */
  sendPrompt: (ptyId: string, text: string) => Promise<void>
  /** `PtyManager.screen` and `PtyManager.write`: a terminal's rendered screen, and keys typed into it. */
  pty?: { screen: (ptyId: string) => string; write: (ptyId: string, data: string) => boolean }
  turns?: TerminalTurnSources
}): SessionDriver {
  const nameOf = (path: string): string => basename(path)
  return new SessionDriver({
    chat: o.chat,
    typeIntoTerminal: async (id, text) => {
      const terminal = o.chat.terminalsOf(id)[0]
      if (terminal === undefined) throw new Error('The session has no terminal running.')
      await o.sendPrompt(terminal, text)
    },
    terminalScreen: (id) => {
      const terminal = o.chat.terminalsOf(id)[0]
      return terminal === undefined || o.pty === undefined ? null : o.pty.screen(terminal)
    },
    typeKey: (id, keys) => {
      const terminal = o.chat.terminalsOf(id)[0]
      if (terminal === undefined || o.pty === undefined) throw new Error('The session has no terminal running.')
      o.pty.write(terminal, keys)
    },
    providerOf: (id) => o.store.providers.providerOf(id),
    requireEnabled: (id) => { o.chat.requireEnabled(id) },
    session: (id) => {
      const found = o.store.getSession(id)
      return found === null || found.archived ? null : { title: sessionTitle(found) }
    },
    folders: (): FolderSource[] => o.store.allProjects().filter((p) => p.exists).map((p) => ({
      path: p.path, name: nameOf(p.path), branch: p.branch, isRepo: p.repoRoot !== null,
      worktreeOf: p.isWorktree && p.repoRoot !== null ? nameOf(p.repoRoot) : null,
    })),
    createWorktree: (path, request) => o.git.createWorktree(path, request),
    describeFolder: (path, repoName) => ({ path, name: nameOf(path), branch: null, isRepo: true, worktreeOf: repoName }),
    openSession: (id) => { sendOpenSession(o.virtualContents.list(), frontWindow(o.tabMover), id) },
    setTitle: (id, title) => { o.store.setCustomTitle(id, title) },
    refresh: () => o.catalog.refresh({ paths: [] }),
    ...(o.nudged !== undefined ? { nudged: o.nudged } : {}),
    ...(o.sent !== undefined ? { sent: o.sent } : {}),
    ...(o.turns !== undefined ? { terminalTurns: terminalTurnsOf(o.store, o.turns) } : {}),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }),
  })
}
