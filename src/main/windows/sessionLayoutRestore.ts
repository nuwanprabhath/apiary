import { isPendingPtyId } from '@shared/domain/ptyId'
import type { WindowLayoutRecord } from './sessionLayoutStore'

/** A record a launch reopens: one with a tab. A window that never reported its layout, or was emptied, is not. */
export function isRestorable(record: WindowLayoutRecord): boolean {
  return record.layout.panes.some((p) => p.tabs.length > 0)
}

/**
 * The windows a home machine opens copies of: those open here now, and the ones a launch would
 * reopen. A leftover record (a window that closed before it reported a layout) is neither, and
 * a copy of it would show an empty window for one that does not exist.
 */
export function windowsToMirror(records: readonly WindowLayoutRecord[], open: ReadonlySet<number>): WindowLayoutRecord[] {
  return records.filter((r) => open.has(r.number) || isRestorable(r))
}

/**
 * Drops `live` entries whose session no longer resolves — its transcript was deleted, or its cwd
 * no longer exists (see `AppService.sessionIsResumable`). The *tab* stays either way: restore
 * never fails as a whole because one entry went stale, and a session with a missing pty is still
 * worth showing as a closed tab someone can look at or remove, rather than vanishing silently.
 */
export function pruneStaleLive(
  record: WindowLayoutRecord,
  isResumable: (sessionId: string) => boolean,
): WindowLayoutRecord {
  const live = record.live.filter(isResumable)
  return live.length === record.live.length ? record : { ...record, live }
}

/**
 * Drops the tabs of new terminals that ended before they had a session. Such a tab is keyed by its
 * pty, so with the process gone there is nothing behind it to show or start again. A pane left
 * without tabs goes with them.
 */
export function pruneEndedStarts(record: WindowLayoutRecord, isRunning: (ptyId: string) => boolean): WindowLayoutRecord {
  const ended = (key: string): boolean => isPendingPtyId(key) && !isRunning(key)
  const panes = record.layout.panes.flatMap((pane) => {
    const tabs = pane.tabs.filter((t) => !ended(t.key))
    if (tabs.length === pane.tabs.length) return [pane]
    const activeTab = pane.activeTab !== null && ended(pane.activeTab) ? tabs[0]?.key ?? null : pane.activeTab
    return tabs.length === 0 ? [] : [{ ...pane, tabs, activeTab }]
  })
  return { ...record, layout: { ...record.layout, panes } }
}
