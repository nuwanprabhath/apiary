/** A session transcript, paged from the JSONL backwards — see `main/transcript/`. */

export type TranscriptBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean }
  /** An image recorded in the session itself, carried as a data URL ready to render. */
  | { type: 'image'; dataUrl: string }
  /** Claude Code's own record that a turn ended (`system` `turn_duration`) — what its terminal
   *  shows as "✻ Brewed for 33s". Written by the terminal UI only, not in stream-json mode. */
  | { type: 'turn_end'; durationMs: number }
  /** The recap Claude Code writes when you come back to a session (`system` `away_summary`). */
  | { type: 'recap'; text: string }
  /** Another Claude session's message to this one, a subagent's report back among them: a `user`
   *  entry Claude Code writes with `origin.kind: 'peer'`. `from` is the sender's name. */
  | { type: 'peer_message'; from: string | null; text: string }
  /** Text Claude Code put in the conversation for a tool rather than from you, such as a skill's
   *  instructions when it loads: a `user` entry with `isMeta` and the `sourceToolUseID` of the call.
   *  `name` is the skill's, when the text says which. */
  | { type: 'loaded_context'; name: string | null; text: string }
  /** A recurring job's prompt that Claude Code fired itself (`CronCreate`): a `user` entry with
   *  `isMeta` and `turnOrigin: 'scheduled'`, not something you typed. */
  | { type: 'scheduled_prompt'; text: string }
  /** The summary Claude Code puts in place of the conversation when it compacts ("This session is
   *  being continued from a previous conversation…"): a `user` entry with `isCompactSummary`. */
  | { type: 'compact_summary'; text: string }
  /** Background tasks that ended, as far as Claude Code queued their notification (`queue-operation`
   *  `enqueue`). Drawn as nothing: when the notification is delivered it shows as a message. */
  | { type: 'task_ended'; taskIds: string[] }

export interface TranscriptMessage {
  uuid: string
  role: 'user' | 'assistant'
  timestampMs: number | null
  isSidechain: boolean
  blocks: TranscriptBlock[]
  /** The message's line index in the session file; absent on a message not read from it (chat's live ones). */
  index?: number
  /** The model that wrote an assistant message and the effort it ran at, when the file says. */
  model?: string
  effort?: string
}

export interface TranscriptPage {
  messages: TranscriptMessage[]
  /** Byte offset to continue reading backwards from, or null when at the start. */
  earlierCursor: number | null
  skippedLines: number
}

/**
 * How many messages one transcript page holds; shared so the real reader and the component fake
 * page identically.
 */
export const TRANSCRIPT_PAGE_SIZE = 200

/** One step of a find in a transcript: line indexes of matching messages, newest first, and where the next step starts (null at line 0). */
export interface TranscriptFindResult {
  indexes: number[]
  cursor: number | null
}
