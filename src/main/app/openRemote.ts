import { app, BrowserWindow, dialog } from 'electron'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '@shared/errors'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { RemoteClientService } from '../remote/remoteClientService'

/** Opens the background Apiary's windows (`shouldJoinBackground`); with none it could reach, says why and quits. */
export function joinBackground(client: RemoteClientService): void {
  log.info('remote', 'joining the background Apiary on this machine')
  const joined = client.connectLocal(hostname(), join(homedir(), '.apiary', 'remote.sock')).catch((error: unknown) => {
    dialog.showErrorBox('Could not open the Apiary running in the background', errorMessage(error))
    app.quit()
  })
  fireAndForget(joined, 'remote')
}

/** The hosts chosen in the menu whose connect has not finished. */
const asked = new Set<string>()

/** File → Open Remote Session → a host: the same path as the dialog's Connect; a failure shows over the focused window. */
export function openRemoteHost(client: RemoteClientService, host: string): void {
  // Choosing a host again while it is still connecting is the same attempt: its failure is told once.
  if (asked.has(host)) return
  asked.add(host)
  const connecting = client.connect(host).catch((error: unknown) => {
    const win = BrowserWindow.getFocusedWindow()
    const options = { type: 'error', title: 'Could not open the remote session', message: `Could not connect to ${host}`, detail: errorMessage(error) } as const
    return win !== null ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
  })
  fireAndForget(connecting.finally(() => { asked.delete(host) }), 'remote')
}
