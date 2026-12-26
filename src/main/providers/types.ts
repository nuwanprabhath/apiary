/**
 * What an agent is to the rest of main. Everything here is named by Apiary's own session ids. What an agent's
 * code implements, in its program's ids, is `agent.ts`; `agentAdapter.ts` makes the one from the other.
 */
import type { ChatDecision, ChatElicitationAnswer, ChatModel, ChatPermissionMode, ChatState, EffortId, OpenElsewhere } from '@shared/domain/chat'
import type { AccountId, ProviderId, PtyId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import type { HandoverFailure, ProviderCapabilities, ProviderInfo, ProviderUsage } from '@shared/domain/provider'
import type { PtySessionInfo } from '@shared/domain/pty'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { ScreenProfile } from '@shared/screenProfiles'
import type { EnvRules } from '../exec/envRules'
import type { LoginShellCommand } from '../exec/loginShell'
import type { ProcessIsolation } from '../exec/processIsolation'
import type { ProcessTable } from '../exec/processTable'
import type { SessionSource } from '../sources/sessionSource'
import type { EngineStates, SessionJournal } from './journal/types'

/**
 * What a session must be held to at every start, whoever starts it. Its terms belong to the agent that can enforce
 * them; all anybody else may do is pass it on, or refuse the start.
 */
export interface LaunchPolicy { readonly env: Readonly<Record<string, string>> }

/** What `playbooks.prepare` gives a start: the 0600 MCP config Apiary wrote, and whether the project has playbooks. */
export interface LaunchExtra { mcpConfigPath: string; playbooks: boolean }

/**
 * `Id` is what a conversation is called on this side of the adapter. A new one has it only when it was picked before
 * the start (`ProviderLaunch.newSession`); its program makes that conversation with the first message.
 */
export type TerminalIntentOf<Id> = ({ kind: 'new' } & Partial<Id>) | ({ kind: 'resume' | 'fork' } & Id)
export type TerminalIntent = TerminalIntentOf<{ sessionId: SessionId }>

export interface TerminalRequest {
  intent: TerminalIntent
  cwd: string
  /** Null for an agent without accounts. */
  account: AccountId | null
  /** Refused for an agent that cannot enforce one. */
  policy: LaunchPolicy | null
  /** Null for an agent without playbooks. */
  extra: LaunchExtra | null
  /** Left out, or without one of them: the program's own choice. One it cannot be told is refused in words. */
  options?: ChatOptions
}

/** What `PtyManager.spawn` gets on top of the id, folder and size. */
export interface TerminalLaunch {
  command: LoginShellCommand
  env: Record<string, string>
}

export interface ProviderLaunch {
  terminal(request: TerminalRequest): TerminalLaunch | Promise<TerminalLaunch>
  /** A new terminal has its session from the start: none waits for a first message to say which it is. */
  readonly namesSession: boolean
  /** The session a new terminal will be on, for `terminal`'s `new`; null for an agent whose program picks, and is asked later. */
  newSession(): SessionId | null
  /** The session this terminal is on now; null while it is not known. */
  sessionOf(pty: { ptyId: PtyId; pid: number; account: AccountId | null }): PtySessionInfo | null
}

/** A program that has a session open. */
export interface RunningSession extends OpenElsewhere {
  sessionId: SessionId
  pid: number
  /** Apiary started it, or something Apiary runs did. */
  own: boolean
}

export interface RunningPrograms {
  sessions: readonly RunningSession[]
  /** One that Apiary did not start does not say which conversation it has open. */
  unnamed: boolean
}

/** What a chat, or a terminal, is started with. */
export interface ChatOptions {
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: EffortId
}

export interface ChatEngine {
  readonly sessionId: SessionId
  readonly current: ChatState
  readonly running: boolean
  readonly pid: number | null
  send(text: string): void
  /** Puts a waiting message first. Left out, like `stopTask` and `mcp`, by an agent that has no such thing: it is then refused in words. */
  sendNow?(queuedId: string): void
  interrupt(): void
  /**
   * For a card with `options`: one it had, or a plain `deny` when none of them is the one plain refusal. For any
   * other: a plain answer. Only what was allowed is allowed, never more. No two cards of a session ever have the same
   * `requestId`, whichever run of its program asked: a late answer would allow something else.
   */
  respond(requestId: string, decision: ChatDecision): void
  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void
  setPermissionMode(mode: ChatPermissionMode): void
  setModel(model: ChatModel): void
  setEffort(effort: EffortId): void
  stopTask?(taskId: string): Promise<void>
  mcp?(request: McpRequest): Promise<McpAnswer>
  /** Resolves once the process has gone, also when the chat has already said `exited`. */
  stop(): Promise<void>
}

export interface ChatSink {
  changed(state: ChatState): void
  /** The chat went on in another session (`/clear`). */
  moved(from: SessionId, to: SessionId): void
}

/** What every chat starts with, whichever way its conversation is found. */
export interface ChatStart {
  cwd: string
  account: AccountId | null
  /** Refused for an agent that cannot enforce one. */
  policy: LaunchPolicy | null
  extra: LaunchExtra | null
  options: ChatOptions
}

export interface ChatRequest extends ChatStart {
  sessionId: SessionId
  /** The session does not exist yet and gets this id. */
  fresh: boolean
  forkOf: SessionId | null
}

/** For an agent that picks its own ids: a new conversation, or one that goes on from `forkOf`. */
export interface NewChatRequest extends ChatStart {
  forkOf: SessionId | null
  /** Hears the id the moment it is known, before anyone else can open the session: what must hold for it is written down here. */
  onNamed: ((sessionId: SessionId) => void) | null
}

export interface ProviderChat {
  /** Synchronous: the chat is registered before anything else can see the session as free. */
  open(request: ChatRequest, sink: ChatSink): ChatEngine
  /**
   * The one way a chat of an agent that picks its own ids begins, a fork too: resolves with the id, before the
   * first turn. Null: `open` with `fresh`. An abort of `closing` rejects it, once its process has gone.
   */
  create: ((request: NewChatRequest, sink: ChatSink, closing: AbortSignal) => Promise<ChatEngine>) | null
}

export interface ListedConversation {
  sessionId: SessionId
  cwd: string
  title: string | null
  updatedAtMs: number
}

/** What a provider with its own store of conversations can tell. `ConversationSync` is the only caller. */
export interface ProviderConversations {
  /** Without those whose id cannot be kept. */
  list(): Promise<ListedConversation[]>
  /** The whole conversation, oldest first; a message whose time is not known has `timestampMs: null`. */
  load(sessionId: SessionId, cwd: string): Promise<TranscriptMessage[]>
}

export interface OneShotAsk {
  prompt: string
  model?: string
  /** The environment to run under, over the runner's own: a session's account. */
  env?: Record<string, string>
  /** When given, the answer is structured output matching it. */
  jsonSchema?: object
  timeoutMs: number
  maxStdout?: number
  /** Short words for the errors: "a theme", "a pet". */
  what: string
  /** Prefix for its temporary folder. */
  tag: string
}

/** Runs a prompt with no tools and leaves no session. Only a provider with `noTools` and `noTrace` has one. */
export interface OneShot {
  readonly busy: boolean
  cancel(): void
  run(ask: OneShotAsk): Promise<string>
}

/** Asks the provider to sum up one of its own sessions, leaving that session as it was. */
export interface HandoverWriter {
  /** Rejects with `HandoverError`. */
  write(sessionId: SessionId, signal: AbortSignal): Promise<string>
}

export class HandoverError extends Error {
  constructor(readonly reason: HandoverFailure) { super(`no handover note: ${reason}`) }
}

/** Its accounts, for an agent whose sessions each run under one. */
export interface ProviderAccounts {
  launchEnv(account: AccountId): Record<string, string>
}

/** The parts that name no conversation, the same on both sides. A `null` part does not exist for the agent. */
export interface ProviderBase {
  readonly id: ProviderId
  /** What it can do at most. The rest of main asks `registry.capabilities(id)`, which knows what its program said. */
  readonly capabilities: ProviderCapabilities
  /** The variables of other programs its own may not see, however it is started. */
  readonly env: EnvRules
  readonly source: SessionSource | null
  /** Apiary's own copy of its conversations, which `source` then reads; null when `source` is the program's own files. */
  readonly journal: SessionJournal | null
  readonly screen: ScreenProfile
  readonly accounts: ProviderAccounts | null
  /** The mode a new chat in `cwd` starts in when nobody picked one; undefined, or left out: the program decides. */
  readonly ownStartMode?: (cwd: string) => ChatPermissionMode | undefined
  /** A fresh runner on each call: one run at a time per runner. */
  readonly oneShot: (() => OneShot) | null
  /** The limits its official command reports; null when it has none Apiary may use. Claude keeps its own plugin. */
  readonly usage: (() => Promise<ProviderUsage>) | null
  /** Finds the program and its version. Starts no session and spends nothing. */
  probe(): Promise<Pick<ProviderInfo, 'readiness' | 'version'>>
  /** Apiary closes: ends the processes it started for one answer, and starts none after. Null: it keeps none. */
  readonly close: (() => Promise<void>) | null
}

export interface ProviderAdapter extends ProviderBase {
  readonly launch: ProviderLaunch | null
  readonly chat: ProviderChat | null
  /** Null for Claude, whose files are read directly. */
  readonly conversations: ProviderConversations | null
  /** Null: the popup keeps Apiary's own draft. */
  readonly handover: HandoverWriter | null
  /** False: nothing on the machine says which conversation its programs are on, so `runningIn` never can. */
  readonly seesProcesses: boolean
  /** Its programs in one reading of the processes; null when it cannot tell. Asked through `RunningSessions` only. */
  runningIn(table: ProcessTable): Promise<RunningPrograms | null>
}

export type ProviderReport = Partial<Pick<ProviderInfo, 'readiness' | 'version' | 'capabilities' | 'models'>>

/** What Apiary gives a provider to build its adapter from. */
export interface ProviderContext {
  /** The program's path the person set; null to look for it. */
  binary: () => string | null
  /** Whether the program may be looked for on `PATH` when no path is set; no test may reach a real one. */
  searchPath: boolean
  journal: SessionJournal
  /** Reads the sessions `journal` writes. */
  source: SessionSource
  engine: EngineStates
  isolation: ProcessIsolation | null
  isOn: () => boolean
  /** What the program said about itself: `signed-out`, its models, what it cannot do. */
  report: (seen: ProviderReport) => void
  now: () => number
}
