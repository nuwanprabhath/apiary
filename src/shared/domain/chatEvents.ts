import type {
  ChatCommand, ChatEffort, ChatElicitation, ChatModelInfo, ChatPermissionMode, ChatPermissionRequest, ChatState, ChatStopReason, QueuedMessage,
} from './chat'
import type { TranscriptMessage } from './transcript'

export type { ChatStopReason }

/** What a non-Claude engine says happened. Every `at` is epoch ms, so the fold stays pure. */
export type NormalizedChatEvent =
  | { type: 'ready' }
  | { type: 'options'; model?: string | null; models?: readonly ChatModelInfo[]; effort?: ChatEffort | null; permissionMode?: ChatPermissionMode }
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
  | { type: 'turn-ended'; at: number; reason: ChatStopReason; error: string | null }
  /** Nothing heard since then, with no tool running and no card open; null once something is heard. */
  | { type: 'quiet'; since: number | null }
  | { type: 'exited'; error: string | null }

/** Returns the same object when nothing changed. `seq` stays the engine's to raise, as in `ChatSession`. */
export type FoldChatEvent = (state: ChatState, event: NormalizedChatEvent) => ChatState
