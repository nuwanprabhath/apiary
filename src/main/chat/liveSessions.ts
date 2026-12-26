/** What is running: which terminals are on a session, whether they are at work, which accounts are in use. */
import type { TerminalBusy } from '@shared/domain/chat'
import { UUID_RE, asPtyId, asSessionId, type AccountId, type SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import type { ConversationSync } from '../providers/conversationSync'
import type { PtyManager } from '../pty/ptyManager'
import type { TranscriptService } from '../sessions/transcriptService'
import type { ChatManager } from './chatManager'

export interface LiveAccountsDeps {
  pty: Pick<PtyManager, 'tuiProcesses'>
  chats: Pick<ChatManager, 'accounts'>
}

/** The account of every live session: chats, and terminals whose session has an id. */
export function liveSessionAccounts({ pty, chats }: LiveAccountsDeps): Record<SessionId, AccountId> {
  const out: Record<SessionId, AccountId> = {}
  for (const [id, process] of pty.tuiProcesses()) {
    if (process.accountId !== null && UUID_RE.test(id)) out[asSessionId(id)] = process.accountId
  }
  for (const [id, account] of chats.accounts()) out[id] = account
  return out
}

/** Whether a live terminal (even one still on a `new:` id) or chat runs under `accountId`. */
export function accountInUse({ pty, chats }: LiveAccountsDeps, accountId: AccountId): boolean {
  return [...pty.tuiProcesses().values()].some((p) => p.accountId === accountId)
    || chats.accounts().some(([, account]) => account === accountId)
}

/**
 * The sessions in Apiary's own chats and terminals. Claude's new terminals are left out: its own files name their
 * session, and the pty id does not.
 */
export function ownSessions({ pty, chats, conversations }: {
  pty: Pick<PtyManager, 'tuiProcesses'>
  chats: Pick<ChatManager, 'runningStates'>
  conversations: Pick<ConversationSync, 'terminalSession'>
}): SessionId[] {
  const inTerminals = [...pty.tuiProcesses().keys()].map((id) => (UUID_RE.test(id) ? asSessionId(id) : conversations.terminalSession(asPtyId(id))))
  return [...chats.runningStates().map((s) => s.sessionId), ...inTerminals.filter((id) => id !== null)]
}

export interface TerminalsOfDeps {
  pty: Pick<PtyManager, 'has' | 'tuiProcesses'>
  conversations: Pick<ConversationSync, 'terminalSession'>
  terminalsOn: (sessionId: SessionId) => string[]
}

export interface SessionTerminalsDeps extends TerminalsOfDeps {
  pty: Pick<PtyManager, 'has' | 'tuiProcesses' | 'screen' | 'lastOutputAt' | 'startedAt' | 'providerOf'>
  transcripts: Pick<TranscriptService, 'runningBackgroundTasks'>
}

/** Every terminal on the session: the one keyed by its id, and a new session's terminal, keyed `new:…`. */
export function terminalsOfSession({ pty, conversations, terminalsOn }: TerminalsOfDeps, sessionId: SessionId): string[] {
  const ids = new Set(terminalsOn(sessionId))
  if (pty.has(sessionId)) ids.add(sessionId)
  // A new terminal whose conversation was found to be this one.
  for (const id of pty.tuiProcesses().keys()) {
    if (conversations.terminalSession(asPtyId(id)) === sessionId) ids.add(id)
  }
  return [...ids]
}

/**
 * Whether stopping the session's terminal would cost anything: its agent mid-turn (read from the
 * rendered screen, as the activity dots are), or background tasks it started that have not
 * reported back (read from the session file) — they are its children and die with it. The
 * chat takes over only a terminal with neither.
 */
export async function sessionTerminalBusy(deps: SessionTerminalsDeps, sessionId: SessionId): Promise<TerminalBusy> {
  const { pty, transcripts } = deps
  const terminals = terminalsOfSession(deps, sessionId)
  if (terminals.length === 0) return { busy: false, backgroundTasks: 0 }
  const busy = terminals.some((id) => PROVIDERS[pty.providerOf(id) ?? 'claude'].screen.explain(pty.screen(id), pty.lastOutputAt(id), Date.now(), true).status !== 'idle')
  return { busy, backgroundTasks: await transcripts.runningBackgroundTasks(sessionId, Math.min(...terminals.map((id) => pty.startedAt(id)))) }
}
