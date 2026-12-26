/**
 * Which sessions are open in a program now, whoever started it: the one answer for the running mark in the session
 * list, for what may start, and for what may be removed or moved.
 */
import type { SessionPlace } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import type { ProcessTable, Unlisted } from '../exec/processTable'
import { log } from '../log/logger'
import type { ProviderAdapter, RunningPrograms, RunningSession } from './types'

export interface RunningSessionsDeps {
  agents: () => readonly Pick<ProviderAdapter, 'id' | 'runningIn'>[]
  /** One reading of the machine's processes, or why there is none. */
  processes: () => Promise<ProcessTable | Unlisted>
  /** The sessions in Apiary's own chats and terminals: some agents' programs do not say which they are on. */
  ownSessions: () => Iterable<SessionId>
}

/** What one reading of the processes says. */
export class RunningNow {
  /** `own`: the sessions in Apiary's own chats and terminals. */
  constructor(
    private readonly programs: ReadonlyMap<ProviderId, RunningPrograms>, readonly own: ReadonlySet<SessionId>,
    private readonly unlisted: Unlisted = 'failed',
  ) {}

  /** False: nobody can tell which of this agent's conversations are open, which is not "none". */
  knows(id: ProviderId): boolean { return this.programs.has(id) }

  /** Why it cannot be told; null when it can. */
  whyUnknown(id: ProviderId): Unlisted | null { return this.knows(id) ? null : this.unlisted }

  /** A program of this agent runs that Apiary did not start and that does not say which conversation it has open. */
  hasUnnamed(id: ProviderId): boolean { return this.programs.get(id)?.unnamed === true }

  /** The programs on the session that Apiary did not start. */
  elsewhere(sessionId: SessionId): RunningSession[] {
    return [...this.programs.values()].flatMap(({ sessions }) => sessions.filter((s) => !s.own && s.sessionId === sessionId))
  }

  isRunning(sessionId: SessionId): boolean {
    return this.own.has(sessionId) || [...this.programs.values()].some(({ sessions }) => sessions.some((s) => s.sessionId === sessionId))
  }

  /** The sessions of `id`'s programs; null when it cannot be told. */
  sessionsOf(id: ProviderId): SessionId[] | null {
    return this.programs.get(id)?.sessions.map((s) => s.sessionId) ?? null
  }
}

export class RunningSessions {
  /** Per agent, what the last reading that worked said. */
  private readonly lastSeen = new Map<ProviderId, readonly SessionId[]>()

  constructor(private readonly deps: RunningSessionsDeps) {}

  /** One reading of the processes, made now and shared by every agent. */
  async look(): Promise<RunningNow> {
    const table = await this.deps.processes()
    const found = typeof table === 'string' ? [] : await Promise.all(this.deps.agents().map(async (agent) => [agent.id, await this.programsOf(agent, table)] as const))
    const programs = new Map(found.flatMap(([id, running]) => (running === null ? [] : [[id, running] as const])))
    return new RunningNow(programs, new Set(this.deps.ownSessions()), typeof table === 'string' ? table : 'failed')
  }

  /** For the running marks: an agent that cannot be told about now keeps the ones it had. */
  async shown(): Promise<ReadonlySet<SessionId>> {
    const now = await this.look()
    for (const { id } of this.deps.agents()) this.lastSeen.set(id, now.sessionsOf(id) ?? this.lastSeen.get(id) ?? [])
    return new Set([...now.own, ...[...this.lastSeen.values()].flat()])
  }

  private async programsOf(agent: Pick<ProviderAdapter, 'id' | 'runningIn'>, table: ProcessTable): Promise<RunningPrograms | null> {
    try {
      return await agent.runningIn(table)
    } catch (e) {
      log.warn('live-sessions', 'could not tell what an agent has open', { provider: agent.id, error: errorMessage(e) })
      return null
    }
  }
}

/** Where a program outside Apiary's own chats and terminals has a session, to end a sentence that names the agent. */
export const inPlace = (where: SessionPlace): string => (where === 'another program' ? 'outside Apiary' : `in ${where}`)

/** Why Apiary cannot say whether the session is open elsewhere, for the person to judge. */
export const notCheckedText = (label: string, why: Unlisted): string => (why === 'no ps'
  ? `This computer has no "ps" command, so Apiary cannot check whether ${label} has this conversation open outside Apiary.`
  : `Apiary could not check just now whether ${label} has this conversation open outside Apiary.`)

/** What to do about it, where nobody is asked. */
export const NOT_CHECKED_REMEDY: Record<Unlisted, string> = {
  'no ps': 'Install it (often in a package named "procps"), then try again.',
  failed: 'Try again in a moment.',
}
