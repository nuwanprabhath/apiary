import type { PlaybookService } from '../../playbooks/playbookService'
import type { PlaybookLauncher } from '../../playbooks/playbookLaunch'
import type { Handlers } from '../registrar'

type HandledKeys = 'playbooksList' | 'playbooksSave' | 'playbooksDelete' | 'playbooksSetPaused' | 'playbooksSessionInfo'
  | 'playbooksDefaultProjects' | 'playbooksSetDefaultProjects' | 'playbooksReorder'

/** What the playbooks calls need: the service, and the launch for a session's chip. */
export interface PlaybooksIpc {
  service: PlaybookService
  launch: Pick<PlaybookLauncher, 'sessionInfo'>
}

/** The guards checked the shapes; the service checks the content, saves and tells every window (`playbooksChanged`). */
export function playbooksHandlers({ service: playbooks, launch }: PlaybooksIpc): Pick<Handlers, HandledKeys> {
  return {
    playbooksList: () => playbooks.list(),
    playbooksSave: (_e, draft) => { playbooks.save(draft); return playbooks.list() },
    playbooksDelete: (_e, id) => { playbooks.remove(id); return playbooks.list() },
    playbooksReorder: (_e, ids) => { playbooks.reorder(ids); return playbooks.list() },
    playbooksSetPaused: (_e, sessionId, paused) => { playbooks.setPaused(sessionId, paused) },
    playbooksSessionInfo: (_e, sessionId, fresh) => launch.sessionInfo(sessionId, fresh),
    playbooksDefaultProjects: () => playbooks.defaultProjects(),
    playbooksSetDefaultProjects: (_e, projects) => playbooks.setDefaultProjects(projects),
  }
}
