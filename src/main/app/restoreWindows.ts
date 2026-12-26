import { log } from '../log/logger'
import { isRestorable, pruneEndedStarts, pruneStaleLive } from '../windows/sessionLayoutRestore'
import type { WindowLayoutRecord } from '../windows/sessionLayoutStore'
import type { Container } from './container'

/** A saved record as it can come back now: without what no longer exists. */
const pruned = ({ service }: Container, record: WindowLayoutRecord): WindowLayoutRecord =>
  pruneEndedStarts(pruneStaleLive(record, (id) => service.sessionIsResumable(id)), (id) => service.pty.has(id))

/**
 * Opens the windows the layout file held at launch (no window exists yet to have reported anything
 * since), pruned of what cannot come back; a fresh window when none is saved.
 * `openFirst` false is a background launch: no window until a normal one.
 */
export function restoreWindows(container: Container, openFirst: boolean): void {
  const { windowManager } = container
  const stored = container.sessionLayoutStore.snapshot()
  const records = stored.windows
    .map((r) => pruned(container, r))
    .filter(isRestorable)
  log.info('window', 'restoring', {
    saved: stored.windows.map((r) => r.number),
    restoring: records.map((r) => r.number),
  })
  if (!openFirst) return
  if (records.length === 0) {
    windowManager.create()
    return
  }
  windowManager.advanceOpenedTo(Math.max(0, ...records.map((r) => r.number)))
  for (const record of records) windowManager.create({ restore: record })
}

/**
 * File → Reopen Closed Window: opens the closed window again with its tabs and columns, under a
 * new number, pruned as a launch prunes them.
 */
export function reopenClosedWindow(container: Container, closedAt: number): void {
  const { windowManager, sessionLayoutStore } = container
  const record = sessionLayoutStore.unarchive(closedAt)
  if (record === null) return
  windowManager.dropPendingRemoval(record.number, closedAt)
  const { closedAt: _closedAt, ...layout } = record
  log.info('window', 'reopening a closed window', { was: record.number })
  windowManager.create({ restore: { ...pruned(container, layout), number: windowManager.nextNumber() } })
}
