import type { SessionId } from '@shared/domain/ids'
import { sentPrompts } from '@shared/chatTimeline'
import { type KeyboardEvent, useCallback, useRef } from 'react'
import { loadTranscript } from '../../state/transcript'
import { caretOnFirstLine, caretOnLastLine } from '../../ui/caretLine'
import { logBackgroundFailure } from '../../ui/fireAndForget'

/** How far into the session's history a message sent from this box is looked for before it is
 *  listed again on its own: a session file can lag the send by a moment. */
const SENT_LOOKBACK = 10

export interface SentHistory {
  /** Up and Down as a shell's history: true when the key was taken. */
  onKey: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean
  /** A message went out from this box. */
  sent: (text: string) => void
  /** The person typed: the next Up starts from the newest again, keeping what they typed. */
  edited: () => void
}

/** What a session's own file says you sent, newest first (its latest page, as the transcript shows it). */
export function sessionSentPrompts(sessionId: SessionId): Promise<string[]> {
  return loadTranscript(sessionId).then((page) => sentPrompts(page.messages))
}

/**
 * A message box's history: Up on the first line goes back through what you sent, Down on the last
 * line comes forward, and past the newest the draft you had comes back. `load` gives what was
 * sent, newest first; it is read each time browsing starts, so it holds what was sent from
 * anywhere else too (the terminal, Slack, another window).
 */
export function useSentHistory(load: () => Promise<string[]>, setText: (text: string) => void): SentHistory {
  const entries = useRef<string[]>([])
  /** Which entry shows; -1 while not browsing. */
  const at = useRef(-1)
  const draft = useRef('')
  /** Sent from this box, newest first, until `load` is seen to hold them. */
  const local = useRef<string[]>([])

  const start = useCallback((current: string): void => {
    draft.current = current
    load().then((loaded) => {
      const recent = new Set(loaded.slice(0, SENT_LOOKBACK))
      local.current = local.current.filter((t) => !recent.has(t))
      entries.current = [...local.current, ...loaded]
      const newest = entries.current[0]
      if (newest === undefined) return
      at.current = 0
      setText(newest)
    }, (error: unknown) => { logBackgroundFailure(error, 'prompt') })
  }, [load, setText])

  const onKey = useCallback((e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return false
    const box = e.currentTarget
    if (box.selectionStart !== box.selectionEnd) return false
    if (e.key === 'ArrowUp') {
      // Only from the first visual line: further down, Up moves the caret through the message itself.
      if (!caretOnFirstLine(box)) return false
      if (at.current === -1) start(box.value)
      else {
        const older = entries.current[at.current + 1]
        if (older !== undefined) { at.current += 1; setText(older) }
      }
      return true
    }
    if (at.current === -1 || !caretOnLastLine(box)) return false
    at.current -= 1
    setText(at.current === -1 ? draft.current : entries.current[at.current] ?? draft.current)
    return true
  }, [setText, start])

  const sent = useCallback((text: string): void => {
    at.current = -1
    if (text.trim() !== '' && text !== local.current[0]) local.current.unshift(text)
  }, [])
  const edited = useCallback((): void => { at.current = -1 }, [])

  return { onKey, sent, edited }
}
