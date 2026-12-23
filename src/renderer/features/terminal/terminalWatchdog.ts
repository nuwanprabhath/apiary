import type { Terminal } from '@xterm/xterm'
import type { PtyId } from '@shared/domain/ids'
import { logLine } from '../../state/log'
import { testSeams } from '../../state/testSeams'

/** Generous: a busy terminal parses in time slices, and drawing waits for the next frame. */
const STALL_MS = 4000
const REDRAW_MS = 1000
const MAX_REBUILDS_PER_MINUTE = 3

/** On screen and in front: the only state in which "nothing was drawn" means something is wrong.
 *  A hidden tab, a background window and a minimised one all legitimately draw nothing. */
function inView(el: HTMLElement | null): boolean {
  if (el === null || document.visibilityState !== 'visible' || !document.hasFocus()) return false
  if (!el.checkVisibility()) return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

/** `history` holds the times of recent rebuilds and outlives the xterm it guards. */
export function requestRebuild(history: number[], ptyId: PtyId, why: Record<string, unknown>, bump: () => void): void {
  const now = Date.now()
  const recent = history.filter((t) => now - t < 60_000)
  history.splice(0, history.length, ...recent)
  if (history.length >= MAX_REBUILDS_PER_MINUTE) {
    logLine('error', 'pty', 'terminal keeps getting stuck; not rebuilding again', { ptyId, ...why })
    return
  }
  history.push(now)
  logLine('warn', 'pty', 'terminal stopped drawing; rebuilt it', { ptyId, ...why })
  bump()
}

export interface StallWatchdog {
  /** Output arrived (shown or queued), so a healthy check knows if later output needs checking. */
  noteData: () => void
  /** At most once per stall period (`STALL_MS`). */
  check: () => void
  dispose: () => void
}

/** If xterm never parses or never draws output while the terminal is in view, `rebuild` is called. */
export function createStallWatchdog(
  term: Terminal,
  host: () => HTMLElement | null,
  rebuild: (why: Record<string, unknown>) => void,
): StallWatchdog {
  let disposed = false
  let lastRenderAt = 0
  const disposeRender = term.onRender(() => { lastRenderAt = performance.now() })
  let watch: number | null = null
  let lastDataAt = 0
  /** A check ended while the terminal was out of view, so it said nothing: look again once the window is in front. */
  let unseen = false
  const check = (): void => {
    if (watch !== null || disposed) return
    const stallMs = testSeams().terminalStallMs ?? STALL_MS
    let parsed = false
    const probedAt = performance.now()
    term.write('', () => { parsed = true })
    // Output that arrived after the probe was written is not covered by it: check again.
    const again = (): void => { if (lastDataAt > probedAt) check() }
    watch = window.setTimeout(() => {
      watch = null
      if (disposed) return
      if (!inView(host())) { unseen = true; again(); return }
      if (!parsed) { rebuild({ parsed }); return }
      // xterm pauses its renderer while it believes it is off screen, and then never draws again.
      const askedAt = performance.now()
      term.refresh(0, term.rows - 1)
      watch = window.setTimeout(() => {
        watch = null
        if (disposed) return
        if (inView(host()) && lastRenderAt < askedAt) { rebuild({ parsed, rendered: false }); return }
        if (!inView(host())) unseen = true
        again()
      }, Math.min(REDRAW_MS, stallMs))
    }, stallMs)
  }
  const lookAgain = (): void => {
    if (!unseen || document.visibilityState !== 'visible') return
    unseen = false
    check()
  }
  window.addEventListener('focus', lookAgain)
  document.addEventListener('visibilitychange', lookAgain)
  return {
    noteData: () => { lastDataAt = performance.now() },
    check,
    dispose: () => {
      disposed = true
      if (watch !== null) window.clearTimeout(watch)
      window.removeEventListener('focus', lookAgain)
      document.removeEventListener('visibilitychange', lookAgain)
      disposeRender.dispose()
    },
  }
}
