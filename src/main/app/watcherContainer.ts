import { watch } from 'chokidar'
import { webContents } from 'electron'
import { IPC } from '@shared/api'
import { treeChangeOfPaths } from '@shared/domain/session'
import { fireAndForget } from '../log/fireAndForget'
import { SessionWatcher } from '../sessions/sessionWatcher'
import { broadcast } from '../windows/broadcast'
import { WindowAttachments } from '../windows/windowAttachments'
import type { VirtualContentsRegistry } from '../remote/virtualContents'
import type { ServicesOptions } from './servicesContainer'

/**
 * The watcher over every provider's session files, Claude's folder first: each change refreshes the
 * tree and is read for a usage-limit hit.
 */
export function watchSessions([dir, ...others]: [string, ...string[]], service: { refresh(o: { paths: string[] }): Promise<unknown> }, filesChanged: (paths: string[]) => void): SessionWatcher {
  return new SessionWatcher({
    dir,
    watch: (first, opts) => watch([first, ...others], opts),
    onChange: (changed) => {
      // A background task starting or finishing writes the session file while its terminal may be quiet.
      broadcast(IPC.activeTabsChanged)
      // After the scan: a session has to be listed before anything can be scheduled into it.
      fireAndForget(service.refresh({ paths: changed }).then(() => { broadcast(IPC.treeChanged, treeChangeOfPaths(changed)) }).finally(() => { filesChanged(changed) }), 'watcher')
    },
  })
}

/** Which windows show which chat, and how every window hears of one. */
export function windowChats(virtualContents: VirtualContentsRegistry): NonNullable<ServicesOptions['chat']> {
  return {
    attachments: new WindowAttachments((id) => webContents.fromId(id) ?? virtualContents.get(id)),
    announce: (change) => { broadcast(IPC.chatLifecycle, change) }, activityChanged: () => { broadcast(IPC.activeTabsChanged) },
  }
}
