/** What the shared ACP engine has to be told about one agent. Everything that differs between two of them is here. */
import type { ChatDecision, ChatElicitation, ChatElicitationAnswer, ChatPermissionMode, ChatPermissionRequest, ChatRetry, TurnEnd } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderInfo } from '@shared/domain/provider'
import type { EnvRules } from '../../exec/envRules'
import type { TerminalLaunch } from '../types'
import type { AcpError } from './acpTypes'

export interface AcpReaderDeps {
  /** A load: user messages are the agent's only record of them, and no message has a time. */
  replay: boolean
  /** The agent's own id for the conversation; '' until it has given one, when all it says is this chat's. */
  nativeId: () => string
  newId: () => string
  now: () => number
}

/** Turns what the agent says during one turn, or one load, into events. */
export interface AcpReader {
  readonly toolRunning: boolean
  /** The agent's wait before it tries a failed step again, the turn going on; null for none. */
  readonly retry: ChatRetry | null
  /** What the chat has to say of what was heard since the last call: something that could not be shown, for one. */
  takeNotes(): string[]
  /** The `params` of a `session/update`. */
  hear(params: Record<string, unknown>): NormalizedChatEvent[]
  /** The title the agent gave since the last call. */
  takeTitle(): string | null
  /** The turn (or the load) is over: what was still being said is whole. */
  flush(): NormalizedChatEvent[]
  /** A failure the agent has told in words while its turn goes on; null for none. */
  failure(): TurnEnd | null
  /** How a turn ended that the agent answered with `result`. Asked before `flush`. `note`: what the chat says beside it. */
  endOf(result: unknown, about: { denied: boolean; version: string | null }): { end: TurnEnd; note: string | null }
}

/** What goes back to the agent, or why nothing can: the card then stays. */
export type AcpReply = { result: unknown } | { problem: string }

interface AcpCard {
  /** The agent's answer when nobody gave one. */
  cancelled: unknown
  /** Asked by work that goes on when the turn has ended: its card stays, and a no is not the turn's. */
  background?: boolean
  /** It only wants to read a file. */
  reads?: boolean
  /** Said in the chat beside the card. */
  note?: string | null
}

/** A question of the agent's, as a card. */
export type AcpAsk =
  | (AcpCard & { kind: 'permission'; request: Omit<ChatPermissionRequest, 'requestId'>; reply: (decision: ChatDecision) => AcpReply })
  | (AcpCard & { kind: 'question'; request: Omit<ChatPermissionRequest, 'requestId'>; reply: (decision: ChatDecision) => AcpReply })
  | (AcpCard & { kind: 'form'; form: Omit<ChatElicitation, 'requestId'>; reply: (answer: ChatElicitationAnswer) => AcpReply })
  /** It cannot be shown: answered with `result` at once, and said in the chat. */
  | { kind: 'refused'; note: string; result: unknown }

export interface AcpLimits {
  /** How long a start may take before its process is ended. */
  startMs: number
  /** An existing conversation is replayed whole before the start is done. */
  replayMs: number
  /** One page of the list of conversations. */
  listMs: number
  /** Silence that is worth saying, during a turn with nothing to wait on but the agent. */
  quietMs: number
  /** How long Stop waits for the agent to end the turn before ending its process. */
  stopMs: number
}

export interface AcpLaunchRequest {
  /** The path set in Settings, or the agent's command. */
  program: string
  cwd: string
  /** The mode the process has to start in, for an agent that takes it no other way (`modeChange`). */
  mode: ChatPermissionMode
}

export interface AcpDialect {
  readonly id: ProviderId
  readonly env: EnvRules
  /**
   * The command that speaks ACP, and what it is given beside the person's environment. Asked at every start; one that
   * has to look something up first settles by itself, since stopping the chat waits for it. A rejection's words are shown.
   */
  launch(request: AcpLaunchRequest): TerminalLaunch | Promise<TerminalLaunch>
  readinessOf(version: string | null): Exclude<ProviderInfo['readiness'], 'checking' | 'off' | 'not-found' | 'signed-out'>
  /** Why a version that is not `ready` starts nothing. */
  refusedVersionText(version: string | null): string
  /** Whose sign-in ACP's "authentication required" is about. The `program`'s ends the chat; one `model`'s only the turn, since the others may work. */
  readonly signIn: 'program' | 'model'
  readonly signedOutText: string
  /** What the person has to know before the first message of a new chat, such as who would get it, from its `configOptions`. */
  newChatNote(configOptions: unknown): string | null
  /** `clientCapabilities` beside the forms every agent is offered: only what its reader takes. */
  readonly offers: Record<string, unknown>
  /** Whether this error says that the agent has no such conversation. */
  isConversationGone(error: AcpError): boolean
  /** Whether an entry of its list is a conversation of the person's; a subagent's is not. */
  isConversation(listed: unknown): boolean
  /** What it lists a conversation without a title under; null for an agent that leaves the title out. */
  readonly untitled: RegExp | null
  /** The agent's names for Apiary's permission modes; one that is missing is refused. */
  readonly modes: Partial<Record<ChatPermissionMode, string>>
  /**
   * `at-once`: `session/set_mode`, whenever it is asked for. `next-turn`: the same, but a turn under way ends in the mode
   * it began in, whatever the agent says. `restart`: the process also has to be started in it
   * (`launch`), so between turns it is started again and goes on with `session/resume`.
   */
  readonly modeChange: 'at-once' | 'next-turn' | 'restart'
  /** A message sent during a turn: `join`s it, or has to `wait` for its end since the agent takes one prompt at a time. */
  readonly midTurn: 'join' | 'wait'
  /** The id of the setting that holds the effort. */
  readonly effortOption: string
  /** The `options` event of `configOptions`; none when there are none. */
  configEvents(configOptions: unknown): NormalizedChatEvent[]
  reader(deps: AcpReaderDeps): AcpReader
  permission(params: unknown): AcpAsk
  question(params: unknown): AcpAsk
  /** The end of a turn whose prompt the agent rejected. */
  errorEnd(error: unknown, now: number): TurnEnd
  readonly limits: AcpLimits
}
