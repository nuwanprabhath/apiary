import { IPC } from '@shared/api'
import { treeChangeOfPaths } from '@shared/domain/session'
import { fireAndForget } from '../log/fireAndForget'
import { SessionWatcher } from '../sessions/sessionWatcher'
import { broadcast } from '../windows/broadcast'

/** The watcher over Claude's session files: each change refreshes the tree and is read for a usage-limit hit. */
export function watchSessions(dir: string, service: { refresh(o: { paths: string[] }): Promise<unknown> }, filesChanged: (paths: string[]) => void): SessionWatcher {
  return new SessionWatcher({
    dir,
    onChange: (changed) => {
      // A background task starting or finishing writes the session file while its terminal may be quiet.
      broadcast(IPC.activeTabsChanged)
      filesChanged(changed)
      fireAndForget(service.refresh({ paths: changed }).then(() => { broadcast(IPC.treeChanged, treeChangeOfPaths(changed)) }), 'watcher')
    },
  })
}
