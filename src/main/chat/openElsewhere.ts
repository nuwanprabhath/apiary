import type { ElsewhereStatus, OpenElsewhere, SessionPlace } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { log } from '../log/logger'
import { requireAgent } from '../providers/capabilityRefusals'
import type { ProviderRegistry } from '../providers/registry'
import { inPlace, type RunningSessions } from '../providers/runningSessions'

/**
 * Starting a session here was refused because a program Apiary did not start has it open: two on one conversation
 * lose messages. A chat and a terminal are refused with the same words, whichever agent it is. The message is
 * written to be shown.
 */
export class SessionOpenElsewhereError extends Error implements OpenElsewhere {
  readonly where: SessionPlace
  readonly status: ElsewhereStatus

  constructor(agent: ProviderId, { where, status }: OpenElsewhere) {
    super(`${PROVIDERS[agent].text.label} is already running this session ${inPlace(where)}, so Apiary did not open it a second time. Close it there first.`)
    this.name = 'SessionOpenElsewhereError'
    this.where = where
    this.status = status
  }
}

/**
 * Throws when a program Apiary did not start has the session open; `beside` are those the person chose to open it
 * beside. When it cannot be told the start goes on and the log says so: nothing the person could close would make it known.
 */
export async function refuseElsewhere(
  deps: { providers: Pick<ProviderRegistry, 'ofSession'>; running: Pick<RunningSessions, 'look'> }, sessionId: SessionId, beside?: ReadonlySet<number>,
): Promise<void> {
  const { id } = requireAgent(deps.providers.ofSession(sessionId))
  const now = await deps.running.look()
  if (!now.knows(id)) log.info('live-sessions', 'started without knowing whether another program has the conversation', { provider: id, sessionId })
  const other = now.elsewhere(sessionId).find((r) => beside?.has(r.pid) !== true)
  if (other === undefined) return
  log.info('chat', 'not started: the session is open elsewhere', { sessionId, provider: id, pid: other.pid, where: other.where, status: other.status })
  throw new SessionOpenElsewhereError(id, other)
}
