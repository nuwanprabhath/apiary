import { basename } from 'node:path'
import type { VirtualContentsRegistry } from '../remote/virtualContents'
import { frontWindow, sendOpenSession } from './residentsContainer'
import type { SessionId } from '@shared/domain/ids'
import type { ChatService } from '../chat/chatService'
import { SessionDriver, type FolderSource } from '../driving/sessionDriver'
import type { GitService } from '../git/gitService'
import type { SessionCatalog } from '../sessions/sessionCatalog'
import type { SessionStore } from '../store/sessionStore'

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
  /** `TerminalService.sendPrompt`: what the chat box of a terminal tab sends through. */
  sendPrompt: (ptyId: string, text: string) => Promise<void>
  /** `PtyManager.screen` and `PtyManager.write`: a terminal's rendered screen, and keys typed into it. */
  pty?: { screen: (ptyId: string) => string; write: (ptyId: string, data: string) => boolean }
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
    session: (id) => {
      const found = o.store.getSession(id)
      return found === null || found.archived ? null : { title: found.title ?? found.firstPrompt ?? 'Untitled session' }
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
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }),
  })
}
