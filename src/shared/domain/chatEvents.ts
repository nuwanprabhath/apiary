import type {
  ChatCommand, ChatElicitation, ChatErrorCode, ChatModelInfo, ChatPermissionMode, ChatPermissionRequest, ChatRetry, ChatState, EffortId,
  QueuedMessage, TurnEnd,
} from './chat'
import type { TranscriptMessage } from './transcript'

/** What a non-Claude engine says happened. Every `at` is epoch ms, so the fold stays pure. */
export type NormalizedChatEvent =
  | { type: 'ready' }
  | { type: 'options'; model?: string | null; models?: readonly ChatModelInfo[]; effort?: EffortId | null; permissionMode?: ChatPermissionMode }
  | { type: 'commands'; commands: readonly ChatCommand[] }
  | { type: 'queued'; message: QueuedMessage }
  | { type: 'taken'; queuedId: string }
  | { type: 'turn-started'; at: number }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; at: number }
  /** A whole message: added, or put in place of the live one with the same uuid. */
  | { type: 'message'; message: TranscriptMessage }
  | { type: 'permission-asked'; request: ChatPermissionRequest }
  | { type: 'permission-closed'; requestId: string }
  | { type: 'form-asked'; form: ChatElicitation }
  | { type: 'form-closed'; requestId: string }
  | { type: 'context'; used: number; window: number }
  /** `stillOpen`: the cards of work that goes on without the turn. */
  | ({ type: 'turn-ended'; at: number; stillOpen?: readonly string[] } & TurnEnd)
  | { type: 'retrying'; retry: ChatRetry | null }
  /** Nothing heard since then, with no tool running and no card open; null once something is heard. */
  | { type: 'quiet'; since: number | null }
  | { type: 'exited'; error: string | null; code?: ChatErrorCode | null }

/** Returns the same object when nothing changed. `seq` stays the engine's to raise, as in `ChatSession`. */
export type FoldChatEvent = (state: ChatState, event: NormalizedChatEvent) => ChatState
