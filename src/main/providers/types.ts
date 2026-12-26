/** What a provider is to the rest of main: the parts its adapter offers. A `null` part does not exist for it. */
import type { ChatDecision, ChatEffort, ChatElicitationAnswer, ChatModel, ChatPermissionMode, ChatState } from '@shared/domain/chat'
import type { AccountId, ProviderId, PtyId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import type { HandoverFailure, ProviderCapabilities, ProviderInfo, ProviderUsage } from '@shared/domain/provider'
import type { PtySessionInfo } from '@shared/domain/pty'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { ScreenProfile } from '@shared/screenProfiles'
import type { LaunchAccounts } from '../accounts/accountService'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import type { LoginShellCommand } from '../exec/loginShell'
import type { LaunchExtra, LaunchPolicy } from '../pty/resumeCommand'
import type { SessionSource } from '../sources/sessionSource'

export type TerminalIntent =
  | { kind: 'new' }
  | { kind: 'resume'; sessionId: SessionId }
  | { kind: 'fork'; sessionId: SessionId }

export interface TerminalRequest {
  intent: TerminalIntent
  cwd: string
  /** A Claude account; null for a provider without accounts. */
  account: AccountId | null
  /** Restrictions the session must run under. A provider that cannot enforce them throws. */
  policy: LaunchPolicy | null
  /** What the caller's `playbooks.prepare` gave; null when the provider has no playbooks. */
  extra: LaunchExtra | null
}

/** What `PtyManager.spawn` gets on top of the id, folder and size. */
export interface TerminalLaunch {
  command: LoginShellCommand
  env: Record<string, string>
}

export interface ProviderLaunch {
  terminal(request: TerminalRequest): TerminalLaunch
  /** The session this terminal is on now; null while it is not known. */
  sessionOf(pty: { ptyId: PtyId; pid: number; account: AccountId | null }): PtySessionInfo | null
  /** A program Apiary did not start has it open, as far as that can be seen. */
  heldElsewhere(sessionId: SessionId): Promise<boolean>
}

export interface ChatOptions {
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: ChatEffort
}

/** The public surface of `ChatSession`, which implements it unchanged. */
export interface ChatEngine {
  readonly sessionId: SessionId
  readonly current: ChatState
  readonly running: boolean
  readonly pid: number | null
  send(text: string): void
  sendNow(queuedId: string): void
  interrupt(): void
  respond(requestId: string, decision: ChatDecision): void
  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void
  setPermissionMode(mode: ChatPermissionMode): void
  setModel(model: ChatModel): void
  setEffort(effort: ChatEffort): void
  stopTask(taskId: string): Promise<void>
  mcp(request: McpRequest): Promise<McpAnswer>
  /** Resolves once the process has gone, also when the chat has already said `exited`. */
  stop(): Promise<void>
}

export interface ChatSink {
  changed(state: ChatState): void
  /** The chat went on in another session (`/clear`). */
  moved(from: SessionId, to: SessionId): void
}

export interface ChatRequest {
  sessionId: SessionId
  /** The session does not exist yet and gets this id. */
  fresh: boolean
  forkOf: SessionId | null
  cwd: string
  account: AccountId | null
  policy: LaunchPolicy | null
  extra: LaunchExtra | null
  options: ChatOptions
}

export interface ProviderChat {
  /** Synchronous: the chat is registered before anything else can see the session as free. */
  open(request: ChatRequest, sink: ChatSink): ChatEngine
  /** For a provider that picks its own ids: resolves with the id, before the first turn. Null: `open` with `fresh`.
   *  An abort of `closing` rejects it, once its process has gone. */
  create: ((request: Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'>, sink: ChatSink, closing: AbortSignal) => Promise<ChatEngine>) | null
}

export interface ListedConversation {
  sessionId: SessionId
  cwd: string
  title: string | null
  updatedAtMs: number
}

/** What a provider with its own store of conversations can tell. `ConversationSync` is the only caller. */
export interface ProviderConversations {
  list(): Promise<ListedConversation[]>
  /** The whole conversation, oldest first; a message whose time is not known has `timestampMs: null`. */
  load(sessionId: SessionId, cwd: string): Promise<TranscriptMessage[]>
}

/** Runs a prompt with no tools and leaves no session. Only a provider with `noTools` and `noTrace` has one. */
export type OneShot = Pick<ClaudeOneShot, 'busy' | 'cancel' | 'run'>

/** Asks the provider to sum up one of its own sessions, leaving that session as it was. */
export interface HandoverWriter {
  /** Rejects with `HandoverError`. */
  write(sessionId: SessionId, signal: AbortSignal): Promise<string>
}

export class HandoverError extends Error {
  constructor(readonly reason: HandoverFailure) { super(`no handover note: ${reason}`) }
}

export interface ProviderAdapter {
  readonly id: ProviderId
  readonly capabilities: ProviderCapabilities
  readonly source: SessionSource | null
  readonly screen: ScreenProfile
  readonly launch: ProviderLaunch | null
  readonly chat: ProviderChat | null
  /** Null for Claude, whose files are read directly. */
  readonly conversations: ProviderConversations | null
  readonly accounts: LaunchAccounts | null
  /** A fresh runner on each call: one run at a time per runner. */
  readonly oneShot: (() => OneShot) | null
  /** Null: the popup keeps Apiary's own draft. */
  readonly handover: HandoverWriter | null
  /** The limits its official command reports; null when it has none Apiary may use. Claude keeps its own plugin. */
  readonly usage: (() => Promise<ProviderUsage>) | null
  /** Finds the program and its version. Starts no session and spends nothing. */
  probe(): Promise<Pick<ProviderInfo, 'readiness' | 'version'>>
  /** Apiary closes: ends the processes it started for one answer, and starts none after. Null: it keeps none. */
  readonly close: (() => Promise<void>) | null
}
