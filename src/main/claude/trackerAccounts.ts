import { join } from 'node:path'
import type { PtySessionInfo } from '@shared/api'
import { asPtyId, asSessionId, type ProviderId, type PtyId, type SessionId } from '@shared/domain/ids'
import { SCREEN_PROFILES } from '@shared/screenProfiles'
import type { AccountService } from '../accounts/accountService'
import type { PtyManager } from '../pty/ptyManager'
import { readClaudeSession } from './claudeSessionTracker'

/** What the tracker needs of the accounts: where each one's pid files are, and a session's account to record. */
export type TrackerAccounts = Pick<AccountService, 'configRootFor' | 'setAccountOf'>

type TrackedPty = Pick<PtyManager, 'tuiProcesses'> & Partial<Pick<PtyManager, 'providerOf'>>

/** Every live `claude` pty with its pid and the `sessions` folder of the account it runs under. */
export function trackedProcesses(
  pty: TrackedPty, mainRoot: string, accounts: TrackerAccounts,
): Map<string, { pid: number; sessionsDir: string }> {
  const out = new Map<string, { pid: number; sessionsDir: string }>()
  for (const [id, { pid, accountId }] of pty.tuiProcesses()) {
    // Another provider's program writes no pid file, and its pid could name a stale one of Claude's.
    if ((pty.providerOf?.(id) ?? 'claude') !== 'claude') continue
    const root = accountId === null ? mainRoot : accounts.configRootFor(accountId)
    out.set(id, { pid, sessionsDir: join(root, 'sessions') })
  }
  return out
}

/** What says which conversation another provider's terminal is on. */
export interface OtherSessions {
  /** The provider's own answer (`ProviderLaunch.sessionOf`). */
  sessionOf: (provider: ProviderId, pty: { ptyId: PtyId; pid: number; account: null }) => PtySessionInfo | null
  /** The conversation Apiary matched the terminal to (`ConversationSync.terminalSession`). */
  matched: (ptyId: PtyId) => SessionId | null
}

/** What a terminal is doing as its screen shows it, for a provider whose program does not say. */
function statusOnScreen(pty: Pick<PtyManager, 'screen' | 'lastOutputAt'>, provider: ProviderId, id: string): PtySessionInfo['status'] {
  const { status } = SCREEN_PROFILES[provider].explain(pty.screen(id), pty.lastOutputAt(id), Date.now(), true)
  return status === 'running' ? 'busy' : status === 'waiting' ? 'waiting' : 'idle'
}

/** The session of each running terminal that is not Claude's, where it is known. */
export function otherProviderSessions(
  pty: Pick<PtyManager, 'tuiProcesses' | 'providerOf' | 'screen' | 'lastOutputAt'>, sessions: OtherSessions,
): Record<string, PtySessionInfo> {
  const out: Record<string, PtySessionInfo> = {}
  for (const [id, { pid }] of pty.tuiProcesses()) {
    const provider = pty.providerOf(id)
    if (provider === null || provider === 'claude') continue
    const ptyId = asPtyId(id)
    const own = sessions.sessionOf(provider, { ptyId, pid, account: null })
    const matched = own?.sessionId ?? sessions.matched(ptyId)
    if (matched === null) continue
    out[id] = {
      sessionId: matched, name: own?.name ?? null, nameIsUser: own?.nameIsUser ?? false,
      status: own?.status ?? statusOnScreen(pty, provider, id),
    }
  }
  return out
}

/**
 * The live `claude` ptys on `sessionId` now, read from each one's pid file rather than the tracker's
 * last poll. A new session's terminal keeps its `new:…` pty id, so its id never says which session
 * it is on.
 */
export function ptysOnSession(
  pty: TrackedPty, mainRoot: string, accounts: TrackerAccounts, sessionId: string,
): string[] {
  return [...trackedProcesses(pty, mainRoot, accounts)]
    .filter(([, p]) => readClaudeSession(p.sessionsDir, p.pid)?.sessionId === sessionId)
    .map(([id]) => id)
}

/**
 * Every session a `claude` pty is on belongs to the account the process runs under: a new session
 * remembers the default it started in, a fork its parent's, and the conversation `/clear` starts
 * inside a running terminal (same pty id, new session id) the account of that terminal.
 */
export function rememberAccounts(
  sessions: Record<string, PtySessionInfo>, pty: Pick<PtyManager, 'accountOf'>, accounts: TrackerAccounts,
): void {
  for (const [ptyId, info] of Object.entries(sessions)) {
    const account = pty.accountOf(ptyId)
    if (account !== null) accounts.setAccountOf(asSessionId(info.sessionId), account)
  }
}
