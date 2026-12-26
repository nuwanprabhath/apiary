import { BrowserWindow, dialog, type WebContents } from 'electron'
import { IPC } from '@shared/api'
import type { ProviderId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import type { AppService } from '../appService'
import { log } from '../log/logger'
import { raiseWindow } from '../windows/appWindows'
import { sendEvent } from '../windows/sendEvent'
import type { WindowManager } from '../windows/windowManager'

/** Names no agent: the person has not chosen one in the picker. */
const SESSION_TITLE = 'Start a session in…'

/** The native folder picker, over the window that asked; `preset` answers instead in a test run. */
export async function pickFolderOver(sender: WebContents, preset: string | undefined, title = SESSION_TITLE): Promise<string | null> {
  if (preset !== undefined) return preset
  return pickFolder(BrowserWindow.fromWebContents(sender), title)
}

async function pickFolder(win: BrowserWindow | null, title: string): Promise<string | null> {
  const options = { properties: ['openDirectory' as const], title }
  const result = win !== null ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

/**
 * The window for a session the menu starts: the last used one of this machine, brought forward from
 * behind a window that shows another machine, or a new one once it has drawn. Null when it closed first.
 */
export async function localWindow(windows: Pick<WindowManager, 'front' | 'frontLocal' | 'create'>): Promise<BrowserWindow | null> {
  const last = windows.frontLocal()
  if (last !== null) {
    if (last !== windows.front()) raiseWindow(last)
    return last
  }
  windows.create()
  const made = windows.frontLocal()
  if (made === null) return null
  return new Promise((resolve) => {
    made.once('ready-to-show', () => { resolve(made) })
    made.once('closed', () => { resolve(null) })
  })
}

/** `File > New Session in Folder...`. The folder comes from the native picker, never the renderer, so it needs no store-lookup validation. */
export async function newSessionFromMenu(o: { window: BrowserWindow | null; service: Pick<AppService, 'newSessionInFolder'>; provider: ProviderId }): Promise<void> {
  const { window, service, provider } = o
  if (window === null) return
  const folder = await pickFolder(window, `Start ${PROVIDERS[provider].text.label} in…`)
  if (folder === null) return
  try {
    sendEvent(window.webContents, IPC.newSessionStarted, await service.newSessionInFolder(folder, { provider }))
  } catch (error) {
    log.warn('app', 'a new session from the menu did not start', { error: errorMessage(error) })
    await dialog.showMessageBox(window, { type: 'error', message: 'Could not start a session', detail: errorMessage(error) })
  }
}
