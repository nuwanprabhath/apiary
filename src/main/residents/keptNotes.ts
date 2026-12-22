import { join } from 'node:path'
import { isRecord } from '@shared/guards'
import { ensurePrivateDir } from '../fs/atomicWrite'
import { JsonStore } from '../fs/jsonStore'
import { NOTE_KEPT_MS } from './heldLines'

const NOTES_KEPT_MAX = 100

/** A note claude has not taken in: its history message, what claude is sent, its label and when it was raised (epoch ms). */
export interface KeptNote { id: string; text: string; label: string; at: number }

const isKeptNote = (v: unknown): v is KeptNote =>
  isRecord(v) && typeof v.id === 'string' && typeof v.text === 'string' && typeof v.label === 'string' && typeof v.at === 'number'

/**
 * A resident's notes claude has not taken in yet, in `waiting-notes.json` (0600), so a quit, a crash or an
 * update does not lose them. No origin is stored: claude can write in this folder, and a note read back
 * never opens a turn with more than a note's rights.
 */
export class KeptNotes {
  private readonly store: JsonStore<{ notes: KeptNote[] }>

  constructor(private readonly dir: string) {
    this.store = new JsonStore<{ notes: KeptNote[] }>({
      file: join(dir, 'waiting-notes.json'),
      version: 1,
      private: true,
      parse: (raw) => ({ notes: isRecord(raw) && Array.isArray(raw.notes) ? raw.notes.filter(isKeptNote) : [] }),
      fallback: () => ({ notes: [] }),
    })
  }

  /** Those not too old to tell, oldest first. */
  list(): KeptNote[] {
    const now = Date.now()
    return this.store.load().notes.filter((n) => now - n.at < NOTE_KEPT_MS).slice(-NOTES_KEPT_MAX)
  }

  add(note: KeptNote): void {
    ensurePrivateDir(this.dir)
    this.store.save({ notes: [...this.list(), note].slice(-NOTES_KEPT_MAX) })
  }

  /** Forgets the notes with these ids, and any too old; writes only when that changes the file. */
  remove(ids: readonly string[]): void { this.keep((n) => !ids.includes(n.id)) }

  /** Forgets the notes raised before `cutoffMs` (epoch). */
  pruneOlderThan(cutoffMs: number): void { this.keep((n) => n.at >= cutoffMs) }

  clear(): void { this.keep(() => false) }

  private keep(wanted: (n: KeptNote) => boolean): void {
    const { notes } = this.store.load()
    const kept = this.list().filter(wanted)
    if (kept.length !== notes.length) this.store.save({ notes: kept })
  }
}
