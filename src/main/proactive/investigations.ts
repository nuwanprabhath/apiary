import type { Offer, OfferAction } from '@shared/domain/proactive'
import type { AgentToken } from './agentToken'
import type { ProactiveStore } from './proactiveStore'

/** What an investigation session may not run: it reads, tests and debugs, never commits, pushes or writes to GitLab. */
export const INVESTIGATION_DISALLOWED: readonly string[] = [
  'Bash(git commit:*)', 'Bash(git push:*)', 'Bash(glab mr create:*)', 'Bash(glab mr merge:*)', 'Bash(glab mr note:*)',
  'Bash(glab ci retry:*)', 'Bash(glab ci cancel:*)', 'Bash(glab ci run:*)', 'Bash(glab api -X:*)', 'Bash(glab api --method:*)',
]

export interface InvestigationLaunchPolicy { disallowedTools: readonly string[]; env: Record<string, string> }

/** The part of `SessionDriver` an investigation start needs. */
export interface InvestigationDriver {
  startSession(
    folderId: string, text: string, worktree?: unknown,
    opts?: { investigate?: boolean; onSessionId?: (sessionId: string) => void },
  ): Promise<{ sessionId: string }>
}

/**
 * The sessions Regent started to look into an offer. A marked session launches with the
 * restrictions every time it starts, fresh or resumed; the marks live in `proactive.json`.
 */
export class Investigations {
  constructor(private readonly store: ProactiveStore, private readonly token: AgentToken, private readonly now: () => number = Date.now) {}

  mark(sessionId: string, offerId: string): void {
    this.store.update((d) => ({
      ...d, investigations: [...d.investigations.filter((i) => i.sessionId !== sessionId), { sessionId, offerId, startedAt: this.now() }],
    }))
  }

  /** Clears the mark and returns the offer the session was investigating, or null if it was not marked. */
  release(sessionId: string): string | null {
    const found = this.store.read().investigations.find((i) => i.sessionId === sessionId)
    if (found === undefined) return null
    this.store.update((d) => ({ ...d, investigations: d.investigations.filter((i) => i.sessionId !== sessionId) }))
    return found.offerId
  }

  /** Asynchronous because unsealing the token is. */
  async launchPolicy(sessionId: string): Promise<InvestigationLaunchPolicy | null> {
    if (!this.store.read().investigations.some((i) => i.sessionId === sessionId)) return null
    return { disallowedTools: INVESTIGATION_DISALLOWED, env: await this.token.env() }
  }
}

/** Starts a session on the offer's action. It is marked as soon as it has an id, before its claude launches, so the restrictions hold from the first start. */
export async function startInvestigation(
  driver: InvestigationDriver, investigations: Investigations,
  action: Extract<OfferAction, { kind: 'startSession' }>, offer: Pick<Offer, 'id'>,
): Promise<string> {
  const { sessionId } = await driver.startSession(action.folderId, action.message, action.worktree, {
    investigate: true, onSessionId: (id) => { investigations.mark(id, offer.id) },
  })
  return sessionId
}
