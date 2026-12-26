import { BrowserWindow } from 'electron'
import { IPC } from '@shared/api'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import { QUIT_STEP_MS, quitStep } from '../log/quitStep'
import type { LayoutFlushCoordinator } from '../windows/layoutFlushCoordinator'
import { sendEvent } from '../windows/sendEvent'
import type { SessionLayoutStore } from '../windows/sessionLayoutStore'

/** For a step made of limited steps of its own: long enough for several of them to run out. */
const PARTS_LIMIT_MS = 6 * QUIT_STEP_MS

export interface QuitParts {
  /** The work log, taken before anything stops a claude. */
  snapshot: () => Promise<void>
  /** Timers and background calls, stopped by name before the windows are asked for their layouts. */
  stops: Record<string, () => unknown>
  layout: { coordinator: LayoutFlushCoordinator | null; store: Pick<SessionLayoutStore, 'flush'> | null }
  sessionWatcher: { dispose: () => void } | null
  disposeIpc: (() => void) | null
  disposeRemote: (() => Promise<void>) | null
  disposeBackground: (() => Promise<void>) | null
  service: { dispose: () => Promise<void> } | null
  knowledge: { close: () => void } | null
}

/**
 * Everything quit does, in order. Each step is limited and isolated: whatever one does, the terminals are ended
 * and the databases closed. The PTYs must be reaped before Electron tears Node down.
 */
export async function shutdownApp(parts: QuitParts): Promise<void> {
  await quitStep('work log', parts.snapshot)
  for (const [name, stop] of Object.entries(parts.stops)) await quitStep(name, stop)
  await quitStep('window layouts', () => flushLayouts(parts.layout.coordinator))
  await quitStep('saved layouts', () => parts.layout.store?.flush())
  await quitStep('session watcher', () => parts.sessionWatcher?.dispose())
  await quitStep('ipc', () => parts.disposeIpc?.())
  await quitStep('remote access', () => parts.disposeRemote?.())
  await quitStep('background work', () => parts.disposeBackground?.(), PARTS_LIMIT_MS)
  await quitStep('sessions', () => parts.service?.dispose(), PARTS_LIMIT_MS)
  await quitStep('knowledge database', () => parts.knowledge?.close())
}

/**
 * Each window reports its layout now, bypassing its 500ms debounce, so a quit inside that window does not
 * persist a stale layout. A window can be destroyed between `isDestroyed()` and `send()`, so each failure
 * costs only that window's layout.
 */
async function flushLayouts(coordinator: LayoutFlushCoordinator | null): Promise<void> {
  if (coordinator === null) return
  await Promise.all(BrowserWindow.getAllWindows().map(async (win) => {
    try {
      if (win.isDestroyed()) return
      const wait = coordinator.waitFor(win.webContents.id)
      sendEvent(win.webContents, IPC.requestLayoutFlush)
      await wait
    } catch (err) {
      log.warn('window', 'layout flush failed for a window', { error: errorMessage(err) })
    }
  }))
}
