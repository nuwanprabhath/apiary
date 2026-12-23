import type { ChatState } from '@shared/domain/chat'
import { asSessionId, UUID_RE, type AccountId, type SessionId } from '@shared/domain/ids'
import { isCutOffByStop, isReplying, type PtySessionInfo } from '@shared/domain/pty'
import { chooseAccount } from './accountSwitch'
import { peekChat, useChat } from './chatStore'
import { peekPtySessions, usePtySessions } from './ptySessionsStore'

/** Whether Claude is mid-reply in `sessionId` in a terminal's pty. */
function terminalBusyOf(ptys: Record<string, PtySessionInfo>, sessionId: SessionId): boolean {
  return Object.values(ptys).some((p) => p.sessionId === sessionId && isReplying(p.status))
}

/** Whether stopping `sessionId`'s claude would cut something off: a reply, as a chat turn or in a
 *  terminal's pty, or a background command its terminal left running, which dies with it. */
export function busyOf(chat: ChatState | null, ptys: Record<string, PtySessionInfo>, sessionId: SessionId): boolean {
  return chat?.status === 'busy' || Object.values(ptys).some((p) => p.sessionId === sessionId && isCutOffByStop(p.status))
}

/** The session a tab's key names; null for a key that is not a session id (a new session has none yet). */
export function sessionOfTabKey(key: string): SessionId | null {
  return UUID_RE.test(key) ? asSessionId(key) : null
}

/** `busyOf` for now, outside a component. A session nobody has looked at yet reads as idle. */
function isSessionBusy(sessionId: SessionId): boolean {
  return busyOf(peekChat(sessionId), peekPtySessions(), sessionId)
}

/** `busyOf`, kept up to date. */
export function useSessionBusy(sessionId: SessionId): boolean {
  return busyOf(useChat(sessionId), usePtySessions(), sessionId)
}

/** `terminalBusyOf`, kept up to date: Claude working in the session's terminal rather than as a chat. */
export function useTerminalBusy(sessionId: SessionId): boolean {
  return terminalBusyOf(usePtySessions(), sessionId)
}

/** The "pick an account" gesture of the `/` menu and the tab menu: switch, or ask when busy. */
export function pickAccount(sessionId: SessionId, accountId: AccountId): void {
  chooseAccount(sessionId, accountId, isSessionBusy(sessionId))
}
