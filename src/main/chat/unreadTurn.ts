/** A turn that ended with nothing to show because claude answered in lines this version of Apiary does not know. */
import { randomUUID } from 'node:crypto'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { PROVIDERS } from '@shared/providers'
import { unreadable } from '../providers/program/words'
import type { Line } from './protocol'

/** Every kind of line claude is known to print, those Apiary has no use for too: they are no answer left out. */
const KNOWN_LINES = new Set([
  'system', 'stream_event', 'assistant', 'user', 'result', 'control_request', 'control_response', 'control_cancel_request',
  'rate_limit_event', 'prompt_suggestion', 'keep_alive', 'tool_progress', 'tool_use_summary', 'auth_status',
])

export const UNREAD_TURN = unreadable(PROVIDERS.claude.text.label)

export class UnreadTurn {
  private unread = false
  private shown = false

  /** `busy`: a turn is on, so the line belongs to it. */
  read(line: Line, busy: boolean): void {
    // Something is drawn for either: Claude's words or tool call, or what a local command printed.
    if ((line.type === 'assistant' || line.type === 'user') && line.isReplay !== true) this.shown = true
    else if (busy && !KNOWN_LINES.has(String(line.type))) this.unread = true
  }

  /** Asked once, at the turn's `result`: what to say in the chat, or null. A turn that failed or was stopped says why itself. */
  take(result: Line): TranscriptMessage | null {
    const silent = this.unread && !this.shown && result.subtype === 'success' && result.is_error !== true
    this.unread = false
    this.shown = false
    if (!silent) return null
    return { uuid: `note-${randomUUID()}`, role: 'assistant', timestampMs: Date.now(), isSidechain: false, blocks: [{ type: 'recap', text: UNREAD_TURN }] }
  }
}
