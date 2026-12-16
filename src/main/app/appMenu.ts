import { Menu } from 'electron'
import { IPC } from '@shared/api'
import type { RemoteHost } from '@shared/domain/remote'
import { broadcast } from '../windows/broadcast'
import { sendEvent } from '../windows/sendEvent'
import { fireAndForget } from '../log/fireAndForget'
import { buildMenu } from './menu'
import { closedWindowItems } from './closedWindowsMenu'
import { reopenClosedWindow } from './restoreWindows'
import type { Container } from './container'

/** What the menu's items do that lives in `index.ts`. */
export interface AppMenuActions {
  newSessionInFolder: () => void
  openRemoteHost: (host: string) => void
  otherRemoteHost: () => void
  resetTheme: (route: string) => void
}

/**
 * The application menu, rebuilt as the remote host cache changes and as windows close (File →
 * Reopen Closed Window lists them).
 */
export function installAppMenu(container: Container, actions: AppMenuActions): void {
  const { windowManager, service, updater } = container
  let menuHosts: RemoteHost[] = container.hostDirectory.snapshot()
  const install = (hosts: RemoteHost[] = menuHosts): void => {
    menuHosts = hosts
    Menu.setApplicationMenu(buildMenu(
      () => sendEvent(windowManager.front()?.webContents, IPC.openImportDialog),
      () => { fireAndForget(service.refresh().then(() => broadcast(IPC.treeChanged, { sessions: null })), 'rescan') },
      () => sendEvent(windowManager.front()?.webContents, IPC.openSettingsDialog),
      actions.newSessionInFolder,
      () => windowManager.create(),
      () => {
        // A manual check shows its answer, "up to date" and errors included.
        windowManager.front()?.show()
        if (updater !== null) fireAndForget(updater.check({ manual: true }), 'update')
      },
      () => sendEvent(windowManager.front()?.webContents, IPC.toggleSidebar),
      () => { actions.resetTheme('menu') },
      { hosts, onOpenHost: actions.openRemoteHost, onOtherHost: actions.otherRemoteHost, onForgetHost: (host) => { container.hostDirectory.forget(host) } },
      closedWindowItems(container.sessionLayoutStore.closedWindows(), container.sessionTitle, (closedAt) => { reopenClosedWindow(container, closedAt) }),
    ))
  }
  install()
  container.hostDirectory.subscribe(install)
  container.sessionLayoutStore.onClosedChange(() => { install() })
}
