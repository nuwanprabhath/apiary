import { errorMessage } from '@shared/errors'
import { isFiniteNumber, isRecord } from '@shared/guards'
import { JsonStore } from '../fs/jsonStore'
import { log } from '../log/logger'
import type { WindowBounds } from './windowBounds'
import type { WindowLayoutReport } from '@shared/types'

/** How a window was showing besides its rectangle; absent in a record from before it was kept. */
export interface WindowShape {
  maximized: boolean
  fullScreen: boolean
}

export interface WindowLayoutRecord extends WindowLayoutReport {
  /** Its normal (unmaximised) bounds, which also say which display it was on. */
  bounds: WindowBounds
  shape?: WindowShape
  /**
   * False for a record whose bounds arrived before its first real `reportLayout` call — e.g. a
   * window opened and moved, then the app quit inside the renderer's 500ms debounce. Without this,
   * that record is a `{ preset: 'single', panes: [] }` placeholder indistinguishable from a window
   * the user had genuinely emptied out, and the restore task would recreate it empty, discarding
   * whatever was actually open. Only `reportLayout` ever sets this true; `reportBounds` never does.
   */
  hasLayout: boolean
}

/** A window closed while others stayed open, kept for File → Reopen Closed Window. */
export interface ClosedWindowRecord extends WindowLayoutRecord {
  /** When it closed, in ms; also its id in the list (numbers repeat across runs). */
  closedAt: number
}

interface SessionLayoutFile { windows: WindowLayoutRecord[]; closed?: ClosedWindowRecord[] }

/** How many closed windows File → Reopen Closed Window lists. */
const CLOSED_WINDOWS_KEPT = 10

function isWindowBounds(v: unknown): v is WindowBounds {
  return isRecord(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y)
    && isFiniteNumber(v.width) && isFiniteNumber(v.height)
}

function isWindowShape(v: unknown): v is WindowShape {
  return isRecord(v) && typeof v.maximized === 'boolean' && typeof v.fullScreen === 'boolean'
}

function isWindowRecord(v: unknown): v is WindowLayoutRecord {
  return isRecord(v) && isFiniteNumber(v.number) && isWindowBounds(v.bounds)
    && (v.shape === undefined || isWindowShape(v.shape))
    && isRecord(v.layout)
    && Array.isArray(v.live) && v.live.every((s) => typeof s === 'string')
    && typeof v.hasLayout === 'boolean'
}

function isClosedRecord(v: unknown): v is ClosedWindowRecord {
  return isWindowRecord(v) && isRecord(v) && isFiniteNumber(v.closedAt)
}

/** How many tabs the record's layout holds. */
function recordTabCount(record: WindowLayoutReport): number {
  return record.layout.panes.reduce((n, pane) => n + pane.tabs.length, 0)
}

/**
 * The on-disk record as a `JsonStore`: an empty file on anything unreadable or malformed. The
 * caller (main/index.ts) treats an empty file like "no record for this window" and opens a single
 * default window: restore must never fail the whole launch over one bad record.
 */
function createLayoutFileStore(file: string): JsonStore<SessionLayoutFile> {
  return new JsonStore<SessionLayoutFile>({
    file,
    version: 1,
    parse: (raw) => (isRecord(raw) && Array.isArray(raw.windows)
      ? { windows: raw.windows.filter(isWindowRecord), closed: Array.isArray(raw.closed) ? raw.closed.filter(isClosedRecord) : [] }
      : { windows: [] }),
    fallback: () => ({ windows: [] }),
  })
}

export interface SessionLayoutStore {
  reportLayout(report: WindowLayoutReport): void
  reportBounds(windowNumber: number, bounds: WindowBounds, shape?: WindowShape): void
  removeWindow(windowNumber: number): void
  /**
   * Copies the window's record to the closed list, newest first, and returns its `closedAt`; null
   * when it has no record or no tabs. The record itself stays until `removeWindow`.
   */
  archiveWindow(windowNumber: number, closedAt: number): number | null
  /** Takes a closed window back off the list: it came back by a quit (`index.ts` restores it) or a reopen. */
  unarchive(closedAt: number): ClosedWindowRecord | null
  closedWindows(): ClosedWindowRecord[]
  /** `listener` hears every change of the closed list. */
  onClosedChange(listener: () => void): void
  flush(): void
  snapshot(): { windows: WindowLayoutRecord[] }
}

const EMPTY_BOUNDS: WindowBounds = { x: 0, y: 0, width: 1400, height: 900 }

/**
 * In-memory record of every open window, written to disk debounced. The renderer already waits
 * ~500ms after its own last change before calling `reportLayout`, so the main-side delay only
 * coalesces a burst of *different* windows reporting close together into one disk write.
 */
export function createSessionLayoutStore(file: string, writeDelayMs = 500): SessionLayoutStore {
  const fileStore = createLayoutFileStore(file)
  const loaded = fileStore.load()
  const windows = new Map<number, WindowLayoutRecord>(loaded.windows.map((w) => [w.number, w]))
  let closed: ClosedWindowRecord[] = loaded.closed ?? []
  const closedListeners: (() => void)[] = []
  /** A read-only home directory should not crash the app. */
  const write = (): void => {
    try {
      fileStore.save({ windows: [...windows.values()], closed })
    } catch (e) {
      log.warn('layout', 'could not write the window layout', { error: errorMessage(e) })
    }
  }
  let timer: ReturnType<typeof setTimeout> | null = null

  const scheduleWrite = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      write()
    }, writeDelayMs)
  }

  return {
    reportLayout(report) {
      const existing = windows.get(report.number)
      windows.set(report.number, { ...report, bounds: existing?.bounds ?? EMPTY_BOUNDS, ...(existing?.shape === undefined ? {} : { shape: existing.shape }), hasLayout: true })
      scheduleWrite()
    },
    reportBounds(windowNumber, bounds, shape) {
      // Can arrive before the window's first layout report (inside the renderer's 500ms
      // debounce): start a record rather than drop the bounds. `hasLayout: false` tells a restore
      // apart from a window genuinely closed empty.
      const existing = windows.get(windowNumber)
      windows.set(windowNumber, existing === undefined
        ? { number: windowNumber, bounds, ...(shape === undefined ? {} : { shape }), layout: { preset: 'single', panes: [] }, live: [], hasLayout: false }
        : { ...existing, bounds, ...(shape === undefined ? {} : { shape }) })
      scheduleWrite()
    },
    removeWindow(windowNumber) {
      windows.delete(windowNumber)
      scheduleWrite()
    },
    archiveWindow(windowNumber, closedAt) {
      const record = windows.get(windowNumber)
      if (record === undefined || !record.hasLayout || recordTabCount(record) === 0) return null
      closed = [{ ...record, closedAt }, ...closed.filter((c) => c.closedAt !== closedAt)].slice(0, CLOSED_WINDOWS_KEPT)
      scheduleWrite()
      for (const listener of closedListeners) listener()
      return closedAt
    },
    unarchive(closedAt) {
      const found = closed.find((c) => c.closedAt === closedAt) ?? null
      if (found === null) return null
      closed = closed.filter((c) => c !== found)
      scheduleWrite()
      for (const listener of closedListeners) listener()
      return found
    },
    closedWindows() {
      return [...closed]
    },
    onClosedChange(listener) {
      closedListeners.push(listener)
    },
    flush() {
      if (timer !== null) { clearTimeout(timer); timer = null }
      write()
    },
    snapshot() {
      return { windows: [...windows.values()] }
    },
  }
}
