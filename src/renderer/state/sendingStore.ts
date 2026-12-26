import { useEffect, useLayoutEffect, useRef } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { createLocalStore } from './createLocalStore'
import { markSending, onSendingStored, readDraft, readSending } from './uiState'

/**
 * Which sessions a message box is sending to. A terminal's program can take many seconds to start,
 * and a tab switch meanwhile unmounts the box: the one mounted on return has to know the draft it
 * reads is already on its way, and let go of it once it has gone. A tab dragged to another window
 * finds its draft there, so the sends under way are marked for every window (`markSending`).
 */
interface Sending {
  /** Sends under way: the "/" menu can send beside the box. */
  count: number
  /** The last text that went out of a box; `seq` makes the same text sent twice a change. */
  sent: { text: string; seq: number } | null
}

const IDLE: Sending = { count: 0, sent: null }
const store = createLocalStore<ReadonlyMap<SessionId, Sending>>(new Map())

const updateSending = (sessionId: SessionId, next: (now: Sending) => Sending): void => {
  store.set((all) => new Map(all).set(sessionId, next(all.get(sessionId) ?? IDLE)))
}

/** The marks as this window last read them. */
const marked = createLocalStore<string[]>([], { equal: (a, b) => a.join() === b.join() })
const readMarks = (): void => { marked.set(readSending()) }

const mark = (sessionId: SessionId, sending: boolean): void => {
  markSending(sessionId, sending)
  readMarks()
}

const sendsHere = (sessionId: SessionId): number => (store.get().get(sessionId) ?? IDLE).count

export const isSending = (sessionId: SessionId): boolean => sendsHere(sessionId) > 0 || readSending().includes(sessionId)

export function useSending(sessionId: SessionId): boolean {
  const here = store.useStore((all) => (all.get(sessionId) ?? IDLE).count > 0)
  const anywhere = marked.useStore((ids) => ids.includes(sessionId))
  // Before the first paint, so a box is never open for a moment on a draft that is on its way.
  useLayoutEffect(() => {
    readMarks()
    return onSendingStored(readMarks)
  }, [])
  return here || anywhere
}

/** Runs `send`, with every box on the session closed until it settles. */
export async function whileSending(sessionId: SessionId, send: () => Promise<void>): Promise<void> {
  updateSending(sessionId, (s) => ({ ...s, count: s.count + 1 }))
  mark(sessionId, true)
  // A window that closes takes its send with it: what had not gone can be sent from another.
  const gone = (): void => { mark(sessionId, false) }
  window.addEventListener('pagehide', gone)
  try {
    await send()
  } finally {
    window.removeEventListener('pagehide', gone)
    updateSending(sessionId, (s) => ({ ...s, count: Math.max(0, s.count - 1) }))
    if (sendsHere(sessionId) === 0) gone()
  }
}

/** `text` went out of a box on this session. */
export const textSent = (sessionId: SessionId, text: string): void => {
  updateSending(sessionId, (s) => ({ ...s, sent: { text, seq: (s.sent?.seq ?? 0) + 1 } }))
}

/** Tells a box what another box on its session sent since this one was mounted; null when that was in another window. */
export function useTextSent(sessionId: SessionId, onSent: (text: string | null) => void): void {
  const sending = useSending(sessionId)
  const was = useRef(sending)
  // The window that sent it has emptied the draft; after a failure the draft is still there.
  useEffect(() => {
    if (was.current && !sending && readDraft(sessionId) === '') onSent(null)
    was.current = sending
  }, [sending, sessionId, onSent])
  const sent = store.useStore((all) => (all.get(sessionId) ?? IDLE).sent)
  const seen = useRef(sent?.seq ?? 0)
  useEffect(() => {
    if (sent === null || sent.seq <= seen.current) return
    seen.current = sent.seq
    onSent(sent.text)
  }, [sent, onSent])
}
