import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { SendResult } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'

/** What the session-driving tools reach. Declared here so `residents/` never imports `driving`; `desk/` implements it. */
export interface DriveControl {
  folders(): { id: string; name: string; branch: string | null; isRepo: boolean; worktreeOf: string | null }[]
  /** `task` makes the session watched for that task. */
  send(sessionId: SessionId, text: string, task: string | null): Promise<SendResult>
  /** Sends to a chat on a new fork of the session, which stays untouched; the fork's id. `task` tracks the fork. */
  sendToFork(sessionId: SessionId, text: string, task: string | null): Promise<SessionId>
  isWatched(sessionId: SessionId): boolean
  /** `title`: the session's name in the sidebar and in tool answers, instead of its first message. */
  /** `provider`: who runs it; absent is Claude. */
  start(folderId: string, text: string, worktree: WorktreeCreateRequest | null, task: string | null, title?: string | null, provider?: ProviderId): Promise<{ sessionId: SessionId; folderName: string }>
  interrupt(sessionId: SessionId): void
  /** `quietWhen`: a turn whose final answer starts with it (any case) is not reported; null reports every turn. */
  watch(sessionId: SessionId, task: string | null, quietWhen?: string | null): void
  unwatch(sessionId: SessionId): void
  /** Answers the prompt a session waits on (a terminal's menu or box, or a chat's permission request); says what happened, throws when there is none. */
  answerPrompt(sessionId: SessionId, answer: { choice?: number; text?: string; requestId?: string; allow?: boolean }): Promise<string>
  /** What the session waits on the owner for (a permission request, a form, a terminal's prompt), or null. */
  waitingOn?(sessionId: SessionId): string | null
  /** One line per watched session: title, id, status, since, and its task or that it has none. */
  watching(): string[]
  /** One line per message to a session that its claude has not taken in. */
  unreceived(): string[]
}

/** What the Slack tools reach. Declared here so `residents/` never imports `slack`; `desk/` implements it. */
export interface SlackControl {
  /** Posts to the task's thread (Markdown in). Throws for an unknown or finished task. */
  post(task: string, text: string): Promise<void>
  /** Posts a new top-level message in the channel and opens it as a task the resident owns; resolves with the task id. */
  newThread(text: string, residentId: string): Promise<string>
  /** Posts Apiary's own offer to sign in to Anthropic's `ant` in the task's thread; false when it did within the last hour. Starts nothing. */
  offerAntLogin(task: string): Promise<boolean>
  /** Posts the summary, then marks the task done: its sessions are unwatched and its `allow all` ends. */
  finish(task: string, summary: string): Promise<void>
  /** One line per open task: id, first 80 characters of its text, its sessions. */
  openTasks(): string[]
  /** The resident works for the task: its turns and permission requests belong to it. */
  addResident(task: string, residentId: string): void
  /** Whether the resident works for an open task, so Apiary's notes about it continue the owner's request. */
  servesOpenTask(residentId: string): boolean
  servesTask(task: string, residentId: string): boolean
  /** Whether the session belongs to an open task the resident works for. */
  servesSession(sessionId: string, residentId: string): boolean
}

export interface DeskControls {
  drive: DriveControl
  slack: SlackControl
}
