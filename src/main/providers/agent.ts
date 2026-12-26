/**
 * What the code of one agent implements. It speaks its program's own ids, plain text called `nativeId`, and never
 * decides what Apiary calls a conversation: `agentAdapter.ts` is the only place where the two names meet. A part it
 * does not have is `null` or left out, never a stub that does nothing.
 */
import type { ElsewhereStatus, SessionPlace } from '@shared/domain/chat'
import type { AccountId, SessionId } from '@shared/domain/ids'
import type { PtySessionInfo } from '@shared/domain/pty'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { ProcessTable } from '../exec/processTable'
import type { ChatEngine, ChatOptions, ChatRequest, ChatSink, ListedConversation, NewChatRequest, ProviderBase, TerminalIntentOf, TerminalLaunch, TerminalRequest } from './types'

export type AgentTerminalIntent = TerminalIntentOf<{ nativeId: string }>

export interface AgentTerminalRequest extends Omit<TerminalRequest, 'intent'> { intent: AgentTerminalIntent }

export interface AgentLaunch {
  /** One that has to look something up first settles by itself. A rejection's words are shown, and nothing starts. */
  terminal(request: AgentTerminalRequest): TerminalLaunch | Promise<TerminalLaunch>
  /**
   * An id for the conversation of a new terminal, picked before its program starts: the session is known at once.
   * It may come back as `resume` with nothing said yet, and its program must make it then too. Left out: the program
   * picks, and `ConversationSync` finds the conversation.
   */
  newId?(): string
  /** What of `TerminalRequest.options` its program can be told. Left out: nothing. */
  takes?: readonly (keyof ChatOptions)[]
  /** The conversation this terminal is on now, null while it is not known. `openedOn`: the one it was started on. */
  sessionOf(pty: { pid: number; account: AccountId | null; openedOn: string | null }): (Omit<PtySessionInfo, 'sessionId'> & { nativeId: string }) | null
}

/** What a chat of an agent calls its conversation, once its program has said so. */
interface Naming {
  /** What Apiary calls it: its journal, its state and `ChatEngine.sessionId` use this. The same on every call. Throws for an id that cannot be kept. */
  named: (nativeId: string) => SessionId
}

export interface AgentNewChatRequest extends Omit<NewChatRequest, 'forkOf' | 'onNamed'>, Naming {
  forkOf: string | null
}

/** `named` is for a program that goes on in another conversation (`ChatSink.moved`). */
export interface AgentChatRequest extends Omit<ChatRequest, 'forkOf'>, Naming {
  nativeId: string
  forkOf: string | null
}

export interface AgentChat {
  open(request: AgentChatRequest, sink: ChatSink): ChatEngine
  create: ((request: AgentNewChatRequest, sink: ChatSink, closing: AbortSignal) => Promise<ChatEngine>) | null
}

export interface AgentConversation extends Omit<ListedConversation, 'sessionId'> { nativeId: string }

export interface AgentConversations {
  list(): Promise<AgentConversation[]>
  load(nativeId: string, cwd: string): Promise<TranscriptMessage[]>
}

export interface RunningConversation {
  /** Null: it runs, and does not say on what. It holds back no conversation, and a person who removes one is told of it. */
  nativeId: string | null
  pid: number
  /** Apiary started it, or something Apiary runs did (`ProcessTable.isOwn`). */
  own: boolean
  /** Where it runs, when it says so. */
  where?: SessionPlace
  /** What it is doing, when it says so. */
  status?: ElsewhereStatus
}

export interface AgentProcesses {
  /** Its programs in one reading of the machine's processes. Null: this time it cannot tell. */
  scan(table: ProcessTable): Promise<RunningConversation[] | null>
}

export interface AgentHandover {
  write(nativeId: string, signal: AbortSignal): Promise<string>
}

export interface AgentProvider extends ProviderBase {
  /**
   * What every id its program makes looks like: asked of an id before it is kept and before it goes back to the
   * program, on a command line too, beside the rules every id is held to (`NativeIds`). Null: those rules are enough.
   */
  readonly nativeId: RegExp | null
  readonly launch: AgentLaunch | null
  readonly chat: AgentChat | null
  readonly conversations: AgentConversations | null
  readonly handover: AgentHandover | null
  /** Null: no process says which conversation it is on, so nobody can be told that none is running. */
  readonly processes: AgentProcesses | null
}
