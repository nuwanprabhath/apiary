import type { SessionId } from '@shared/domain/ids'
import { DAY_MS } from '@shared/time'
import type { AloneWatch, RegentRecordStore } from './regentRecordStore'

const WATCHES_MAX = 100
const UNHEARD_DAYS = 30
/** News this soon after the last is not written again. */
const TOUCH_EVERY_MS = 60 * 60_000

/**
 * The sessions Regent watches with no Slack task (`watch_session` without `taskId`) and the opening
 * words it asked not to hear, kept across a restart. A task's sessions are kept on the task.
 */
export class AloneWatches {
  private readonly dropped = new Set<(sessionIds: SessionId[]) => void>()

  constructor(private readonly store: RegentRecordStore, private readonly now: () => number = Date.now) {}

  list(): readonly AloneWatch[] { return this.store.read().watches }
  has(sessionId: string): boolean { return this.find(sessionId) !== undefined }
  openingOf(sessionId: string): string | null { return this.find(sessionId)?.opening ?? null }

  /** Keeps the watch; past the limit the one longest without news goes. */
  add(sessionId: SessionId): void {
    const kept = this.list().filter((w) => w.sessionId !== sessionId).sort((a, b) => a.lastEventAt - b.lastEventAt)
    const over = kept.splice(0, Math.max(0, kept.length + 1 - WATCHES_MAX))
    this.store.update({ watches: [...kept, { sessionId, opening: this.openingOf(sessionId), lastEventAt: this.now() }] })
    this.tellDropped(over)
  }

  remove(sessionId: SessionId): void {
    if (this.has(sessionId)) this.store.update({ watches: this.list().filter((w) => w.sessionId !== sessionId) })
  }

  /** Does nothing for a session that is not kept here. */
  setOpening(sessionId: SessionId, opening: string | null): void { this.edit(sessionId, { opening }) }

  /** The session goes on under a new id (`/clear`). */
  move(from: SessionId, to: SessionId): void {
    if (!this.has(from)) return
    this.remove(to)
    this.edit(from, { sessionId: to, lastEventAt: this.now() })
  }

  /** The session had news, so its watch stays. */
  heard(sessionId: SessionId): void {
    const found = this.find(sessionId)
    if (found !== undefined && this.now() - found.lastEventAt >= TOUCH_EVERY_MS) this.edit(sessionId, { lastEventAt: this.now() })
  }

  /** Drops the watches with no news since the cutoff, or for 30 days; returns how many went. */
  pruneOlderThan(cutoffMs: number): number {
    const from = Math.max(cutoffMs, this.now() - UNHEARD_DAYS * DAY_MS)
    return this.dropWhere((w) => w.lastEventAt < from)
  }

  clear(): void { this.dropWhere(() => true) }

  /** Told which sessions stopped being watched without anyone asking. Returns how to remove the listener. */
  onDropped(listener: (sessionIds: SessionId[]) => void): () => void {
    this.dropped.add(listener)
    return () => { this.dropped.delete(listener) }
  }

  private find(sessionId: string): AloneWatch | undefined { return this.list().find((w) => w.sessionId === sessionId) }

  private edit(sessionId: SessionId, change: Partial<AloneWatch>): void {
    if (this.has(sessionId)) this.store.update({ watches: this.list().map((w) => (w.sessionId === sessionId ? { ...w, ...change } : w)) })
  }

  private dropWhere(goes: (w: AloneWatch) => boolean): number {
    const gone = this.list().filter(goes)
    if (gone.length > 0) this.store.update({ watches: this.list().filter((w) => !goes(w)) })
    this.tellDropped(gone)
    return gone.length
  }

  private tellDropped(gone: readonly AloneWatch[]): void {
    if (gone.length > 0) for (const l of this.dropped) l(gone.map((w) => w.sessionId))
  }
}
