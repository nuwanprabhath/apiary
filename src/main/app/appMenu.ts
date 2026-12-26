import { Menu } from 'electron'
import { IPC } from '@shared/api'
import type { RemoteHost } from '@shared/domain/remote'
import { broadcast, registerBroadcastTargets } from '../windows/broadcast'
import { raiseWindow } from '../windows/appWindows'
import { sendEvent } from '../windows/sendEvent'
import { fireAndForget } from '../log/fireAndForget'
import { buildMenu } from './menu'
import { newSessionItem } from './newSessionMenu'
import { localWindow, newSessionFromMenu } from './newSessionPicker'
import { closedWindowItems } from './closedWindowsMenu'
import { reopenClosedWindow } from './restoreWindows'
import type { Container } from './container'

/** What the menu's items do that lives in `index.ts`. */
export interface AppMenuActions {
  openRemoteHost: (host: string) => void
  otherRemoteHost: () => void
  resetTheme: (route: string) => void
}

/**
 * The application menu, rebuilt as the remote host cache changes and as windows close (File →
 * Reopen Closed Window lists them), an agent becomes able to start or is hidden from the start menus.
 */
export function installAppMenu(container: Container, actions: AppMenuActions): void {
  const { windowManager, service, settingsService, updater } = container
  let menuHosts: RemoteHost[] = container.hostDirectory.snapshot()
  const install = (hosts: RemoteHost[] = menuHosts): void => {
    menuHosts = hosts
    Menu.setApplicationMenu(buildMenu(
      () => sendEvent(windowManager.front()?.webContents, IPC.openImportDialog),
      () => { fireAndForget(service.refresh().then(() => broadcast(IPC.treeChanged, { sessions: null })), 'rescan') },
      () => sendEvent(windowManager.front()?.webContents, IPC.openSettingsDialog),
      newSessionItem(service.providers.state(), settingsService.get().providerOptions, (provider) => {
        fireAndForget(localWindow(windowManager).then((window) => newSessionFromMenu({ window, service, provider })), 'app')
      }),
      () => windowManager.create(),
      () => {
        // A manual check shows its answer, "up to date" and errors included.
        const front = windowManager.front()
        if (front !== null) raiseWindow(front)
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
  // The menu names the agents that can start, so it hears of a change as the windows do.
  const agents = { isDestroyed: () => false, send: (channel: string) => { if (channel === IPC.providersChanged.channel) install() } }
  registerBroadcastTargets(() => [agents])
  settingsService.onChange((next, prev) => {
    if (JSON.stringify(next.providerOptions) !== JSON.stringify(prev.providerOptions)) install()
  })
  container.sessionLayoutStore.onClosedChange(() => { install() })
}
