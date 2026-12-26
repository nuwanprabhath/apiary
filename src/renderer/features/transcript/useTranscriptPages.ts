import type { SessionId } from '@shared/domain/ids'
import { treeChangeConcerns } from '@shared/domain/session'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TRANSCRIPT_PAGE_SIZE, type TranscriptMessage } from '@shared/types'
import { mergeLatestPage } from '../../state/transcriptMerge'
import { windowHeld } from '../../state/transcriptWindow'
import { charsIn, holdsMemory } from '../../state/heldMemory'
import { treeStore } from '../../state/treeStore'
import { describeError, type DescribedError } from '../../ui/errors'
import { loadTranscript, loadTranscriptAfter, openTranscript } from '../../state/transcript'
import { logBackgroundFailure } from '../../ui/fireAndForget'
import type { TailRefs } from './useTranscriptScroll'

export interface TranscriptPages {
  messages: TranscriptMessage[]
  /** Where "Load earlier messages" continues from, or null when the whole file is loaded. */
  cursor: number | null
  skipped: number
  error: DescribedError | null
  loading: boolean
  loadingEarlier: boolean
  loadEarlier: () => void
  /** Run the initial load again — the error pane's "Try again". */
  retry: () => void
  /** Holds the page around line `line` when that message is not held (a find hit in history). */
  jumpTo: (line: number) => void
}

/** The session's messages: the newest page on open, earlier pages on request, and the newest
 *  page again whenever a session file changes on disk. */
export function useTranscriptPages(
  sessionId: SessionId,
  tail: TailRefs,
  /** Whether the find bar is open: while it is, nothing is trimmed. */
  findOpenRef: RefObject<boolean>,
): TranscriptPages {
  const { stickToBottomRef, forceScrollRef } = tail
  const [messages, setMessages] = useState<TranscriptMessage[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [error, setError] = useState<DescribedError | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  // Bumped by "Try again"; the initial-load effect keys off it as well as the session id.
  const [reloadNonce, setReloadNonce] = useState(0)
  // Set when the next initial load is a rewrite's doing, not a person's: it must not bring erased text back.
  const unaskedRef = useRef(false)

  // Bumped once per initial-load run (once per "visit" to a session). A paging response that lands
  // after the user navigated away recognises itself as stale. A session-id comparison is not
  // enough: A -> B -> A re-enters the same id, so a stale response from the first visit would
  // compare equal and prepend onto an already reloaded transcript.
  const generationRef = useRef(0)
  // A ref, not the `loadingEarlier` state: the check must be synchronous in the click handler,
  // before React re-renders the disabled button.
  const loadingEarlierRef = useRef(false)
  // Mirrors `loading` so the once-per-session `onTreeChanged` handler sees a current value without
  // resubscribing on every flip.
  const loadingRef = useRef(true)
  // `onTreeChanged` can fire again before a slow `transcript()` call resolves; no overlapping refreshes.
  const refreshingRef = useRef(false)
  // Mirror `messages` and `cursor` for the async handlers, which must read what is held now.
  const messagesRef = useRef<TranscriptMessage[]>([])
  const cursorRef = useRef<number | null>(null)
  // The scroll height before an earlier page landed on a container scrolled to its top, or null.
  const topAnchorRef = useRef<number | null>(null)
  // The line index of the last held message when newer ones were dropped while reading history, or
  // null when the newest message is held. While set, the tail is not held, so a tree change appends nothing.
  const laterRef = useRef<number | null>(null)
  const commit = useCallback((next: TranscriptMessage[], nextCursor: number | null, later: number | null = laterRef.current) => {
    messagesRef.current = next
    cursorRef.current = nextCursor
    laterRef.current = later
    setMessages(next)
    setCursor(nextCursor)
  }, [])

  useEffect(() => {
    generationRef.current += 1
    loadingEarlierRef.current = false
    setLoadingEarlier(false)
    refreshingRef.current = false
    // A new visit opens at the bottom, stuck there.
    stickToBottomRef.current = true
    let cancelled = false
    setLoading(true)
    loadingRef.current = true
    setError(null)
    commit([], null, null)
    const unasked = unaskedRef.current
    unaskedRef.current = false
    ;(unasked ? loadTranscript(sessionId) : openTranscript(sessionId))
      .then((page) => {
        if (cancelled) return
        // Set before the commit so it is armed when the layout effect in useTranscriptScroll runs.
        forceScrollRef.current = true
        commit(page.messages, page.earlierCursor)
        setSkipped(page.skippedLines)
      })
      .catch((e: unknown) => { if (!cancelled) setError(describeError(e)) })
      .finally(() => { if (!cancelled) { setLoading(false); loadingRef.current = false } })
    return () => { cancelled = true }
  }, [sessionId, reloadNonce, stickToBottomRef, forceScrollRef, commit])

  useEffect(() => holdsMemory(() => ({ transcripts: 1, transcriptMessages: messagesRef.current.length, transcriptChars: charsIn(messagesRef.current) })), [])

  const retry = useCallback(() => { setReloadNonce((n) => n + 1) }, [])
  const reload = useCallback(() => {
    unaskedRef.current = true
    retry()
  }, [retry])
  useTailOnTreeChange({ sessionId, stickToBottomRef, forceScrollRef, findOpenRef, commit, reload, loadingRef, refreshingRef, laterRef, generationRef, messagesRef, cursorRef })

  const loadEarlier = useCallback(() => {
    // The ref, not the render's `cursor`: a second call before the re-render would ask for the same
    // page again and hold its messages twice.
    const cursor = cursorRef.current
    if (cursor === null || loadingEarlierRef.current) return
    const requestedGeneration = generationRef.current
    loadingEarlierRef.current = true
    setLoadingEarlier(true)
    void loadTranscript(sessionId, cursor)
      .then((page) => {
        if (generationRef.current !== requestedGeneration) return
        // Chromium does not scroll-anchor a container at its very top, so a prepend there would
        // leave the reader at the new first row; remember the height to restore the offset.
        const el = tail.containerRef.current
        if (el !== null && el.scrollTop === 0) topAnchorRef.current = el.scrollHeight
        const joined = [...olderThanHeld(page.messages, messagesRef.current), ...messagesRef.current]
        // Reading history: past the limit the newest go, and load back on scrolling down. While the
        // find bar is open nothing is trimmed.
        const held = findOpenRef.current ? null : windowHeld(joined, laterRef.current, 'newest')
        commit(held?.messages ?? joined, page.earlierCursor, held?.cursor ?? laterRef.current)
        setSkipped((prev) => prev + page.skippedLines)
      })
      .catch((e: unknown) => {
        if (generationRef.current !== requestedGeneration) return
        setError(describeError(e))
      })
      .finally(() => {
        if (generationRef.current !== requestedGeneration) return
        loadingEarlierRef.current = false
        setLoadingEarlier(false)
      })
  }, [sessionId, commit, tail.containerRef, findOpenRef])

  useLoadLaterAtBottom(tail.containerRef, { sessionId, generationRef, messagesRef, cursorRef, laterRef, commit })

  const jumpTo = useJumpTo({ sessionId, generationRef, messagesRef, commit, stickToBottomRef })

  useLayoutEffect(() => {
    const before = topAnchorRef.current
    const el = tail.containerRef.current
    topAnchorRef.current = null
    if (before !== null && el !== null) el.scrollTop = el.scrollHeight - before
  }, [messages, tail.containerRef])

  return { messages, cursor, skipped, error, loading, loadingEarlier, loadEarlier, retry, jumpTo }
}

interface TailDeps {
  sessionId: SessionId
  stickToBottomRef: RefObject<boolean>
  forceScrollRef: RefObject<boolean>
  findOpenRef: RefObject<boolean>
  commit: (next: TranscriptMessage[], nextCursor: number | null, later?: number | null) => void
  /** Runs the initial load again, for no person. */
  reload: () => void
  loadingRef: RefObject<boolean>
  refreshingRef: RefObject<boolean>
  laterRef: RefObject<number | null>
  generationRef: RefObject<number>
  messagesRef: RefObject<TranscriptMessage[]>
  cursorRef: RefObject<number | null>
}

/** Follows the file: what was written after the last held message, each time the tree says it changed. */
function useTailOnTreeChange(d: TailDeps): void {
  const { sessionId, stickToBottomRef, forceScrollRef, findOpenRef, commit, reload, loadingRef, refreshingRef, laterRef, generationRef, messagesRef, cursorRef } = d
  // A tree change that may concern this session (debounced ~1s in main) re-fetches its latest
  // page and merges it; one naming only other sessions is ignored.
  useEffect(() => {
    // A change that lands while the tail is being read may be what that read missed; it is read
    // again once the read lands, or a session that then goes quiet stays a write behind.
    let again = false
    // Set by a rewrite until a read that began after it lands: the held lines are no longer the file's.
    let whole = false
    let subscribed = true
    const readTail = (): void => {
      const rewritten = whole
      whole = false
      // Captured per firing, not at setup, so it reflects the current visit.
      const requestedGeneration = generationRef.current
      refreshingRef.current = true
      // Only what follows the last held message, when it has a line index to ask after.
      const lastIndex = messagesRef.current.at(-1)?.index
      ;(rewritten || lastIndex === undefined ? loadTranscript(sessionId) : loadTranscriptAfter(sessionId, lastIndex))
        .then((page) => {
          if (generationRef.current !== requestedGeneration) return
          if (rewritten) {
            if (stickToBottomRef.current) forceScrollRef.current = true
            commit(page.messages, page.earlierCursor, null)
            return
          }
          if (page.messages.length === 0) return
          // Decided before merging: appending does not move the scroll position, so this still
          // reflects whether they were reading history or watching the tail.
          const following = stickToBottomRef.current
          if (following) forceScrollRef.current = true
          const trimmable = following && !findOpenRef.current
          // A burst of more than a page: the newest page does not join what is held, so while
          // following it replaces it, and the held messages load back through the new cursor.
          if (trimmable && page.earlierCursor !== null) {
            commit(page.messages, page.earlierCursor)
            return
          }
          const merged = mergeLatestPage(messagesRef.current, page.messages)
          if (merged === messagesRef.current) return
          const held = trimmable ? windowHeld(merged, cursorRef.current) : { messages: merged, cursor: cursorRef.current }
          commit(held.messages, held.cursor)
          // `skipped` stays: a tail-only refresh does not know the earlier boundary.
        })
        // A transient read error mid-write is logged, not shown: the next tree change retries.
        .catch((e: unknown) => {
          whole ||= rewritten
          logBackgroundFailure(e, 'refresh')
        })
        .finally(() => {
          refreshingRef.current = false
          if (again && subscribed && generationRef.current === requestedGeneration) { again = false; readTail() }
        })
    }
    const unsubscribe = treeStore.onChanged((change) => {
      if (!treeChangeConcerns(change, sessionId)) return
      if (change.rewritten === true) {
        // The first page may have been read before the rewrite.
        if (loadingRef.current) { reload(); return }
        whole = true
      }
      // The initial load's own response already has the freshest tail.
      if (loadingRef.current || (laterRef.current !== null && !whole)) return
      if (refreshingRef.current) { again = true; return }
      readTail()
    })
    return () => { subscribed = false; unsubscribe() }
  }, [sessionId, stickToBottomRef, forceScrollRef, findOpenRef, commit, reload, loadingRef, refreshingRef, laterRef, generationRef, messagesRef, cursorRef])
}

/** A find hit outside the held messages: hold the page around its line instead, reading history
 *  (newer messages load back on scrolling down). */
function useJumpTo(held: {
  sessionId: SessionId
  generationRef: RefObject<number>
  messagesRef: RefObject<TranscriptMessage[]>
  commit: (next: TranscriptMessage[], nextCursor: number | null, later?: number | null) => void
  stickToBottomRef: RefObject<boolean>
}): (line: number) => void {
  const { sessionId, generationRef, messagesRef, commit, stickToBottomRef } = held
  return useCallback((line: number) => {
    if (messagesRef.current.some((m) => m.index === line)) return
    const requestedGeneration = generationRef.current
    stickToBottomRef.current = false
    loadTranscript(sessionId, line + Math.floor(TRANSCRIPT_PAGE_SIZE / 2) + 1)
      .then((page) => {
        if (generationRef.current !== requestedGeneration) return
        commit(page.messages, page.earlierCursor, page.messages.at(-1)?.index ?? null)
      })
      .catch((e: unknown) => { logBackgroundFailure(e, 'refresh') })
  }, [sessionId, generationRef, messagesRef, commit, stickToBottomRef])
}

/** How close to the bottom edge, in pixels, a scroll asks for the messages after the held ones. */
const LATER_EDGE_PX = 200

interface Held {
  sessionId: SessionId
  generationRef: RefObject<number>
  messagesRef: RefObject<TranscriptMessage[]>
  cursorRef: RefObject<number | null>
  laterRef: RefObject<number | null>
  commit: (next: TranscriptMessage[], nextCursor: number | null, later?: number | null) => void
}

/** Loads the page after the held messages when newer ones were dropped and the container is
 *  scrolled to within `LATER_EDGE_PX` of its bottom; the oldest go past the limit. */
function useLoadLaterAtBottom(containerRef: RefObject<HTMLElement | null>, held: Held): void {
  const heldRef = useRef(held)
  useLayoutEffect(() => { heldRef.current = held })
  const loadingRef = useRef(false)
  useEffect(() => {
    const el = containerRef.current
    if (el === null) return
    const loadLater = (): void => {
      const { sessionId, generationRef, messagesRef, cursorRef, laterRef, commit } = heldRef.current
      const after = laterRef.current
      if (after === null || loadingRef.current) return
      const requestedGeneration = generationRef.current
      loadingRef.current = true
      loadTranscriptAfter(sessionId, after, true)
        .then((page) => {
          if (generationRef.current !== requestedGeneration) return
          // A short page is the end of the file: the newest message is held again.
          const later = page.messages.length < TRANSCRIPT_PAGE_SIZE ? null : page.messages.at(-1)?.index ?? null
          const kept = windowHeld([...messagesRef.current, ...newerThanHeld(page.messages, messagesRef.current)], cursorRef.current)
          commit(kept.messages, kept.cursor, later)
        })
        .catch((e: unknown) => { logBackgroundFailure(e, 'refresh') })
        .finally(() => { loadingRef.current = false })
    }
    // Only a scroll down asks: dropping or adding messages above also fires `scroll`.
    let lastTop = el.scrollTop
    const onScroll = (): void => {
      const down = el.scrollTop > lastTop
      lastTop = el.scrollTop
      if (down && el.scrollHeight - el.scrollTop - el.clientHeight <= LATER_EDGE_PX) loadLater()
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { el.removeEventListener('scroll', onScroll) }
  }, [containerRef])
}

/** The page's messages that come before everything held, so a page that overlaps is never held twice. */
function olderThanHeld(page: TranscriptMessage[], held: TranscriptMessage[]): TranscriptMessage[] {
  const first = held.find((m) => m.index !== undefined)?.index
  return first === undefined ? page : page.filter((m) => m.index === undefined || m.index < first)
}

/** The page's messages that come after everything held. */
function newerThanHeld(page: TranscriptMessage[], held: TranscriptMessage[]): TranscriptMessage[] {
  let last: number | undefined
  for (let i = held.length - 1; i >= 0 && last === undefined; i--) last = held[i]?.index
  return last === undefined ? page : page.filter((m) => m.index === undefined || m.index > last)
}
