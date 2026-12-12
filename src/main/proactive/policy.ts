import type { Decision, Importance, Presence, Signal, SignalKind } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { inQuiet } from './hours'

export const BASE_IMPORTANCE: Record<SignalKind, Importance> = {
  sessionQuestion: 'minor', sessionStalled: 'minor', sessionDied: 'important', pipelineNotFollowedUp: 'minor',
  pipelineStuck: 'important', pipelineOverrun: 'minor', pipelineBlocked: 'important', pipelineFailed: 'important',
  pipelineFinished: 'minor', mrConflict: 'important', mrPipelineFailed: 'minor', mrPipelineRequested: 'minor',
  mrDraftsStale: 'minor', routineDue: 'important', checkBackDue: 'important', goalItemChanged: 'minor', reviewDue: 'minor',
}

const RANK: Record<Importance, number> = { minor: 0, important: 1, urgent: 2 }
const atLeast = (i: Importance, floor: Importance): boolean => RANK[i] >= RANK[floor]
const signalSession = (s: Signal): string | null => (s.subject.type === 'session' ? s.subject.id : null)

export interface DecideInput {
  signal: Signal
  /** The base importance, or Regent's adjustment of it. */
  importance: Importance
  presence: Presence
  /** When the user last looked at the signal's session, if it is about one. */
  seenAt: number | null
  firstSeenAt: number
  settings: ProactiveSettings
  now: number
}

export function decide(i: DecideInput): Decision {
  const { signal, importance, presence, settings: s, now } = i
  if (!s.enabled) return { route: 'drop', why: 'proactive mode is off' }
  const session = signalSession(signal)
  if (session !== null && i.seenAt !== null && i.seenAt >= i.firstSeenAt) return { route: 'drop', why: 'seen' }
  switch (presence.kind) {
    case 'here':
      if (session === null || presence.sessionId === session) return { route: 'drop', why: 'the user is looking at it' }
      return waitOrNudge(i)
    case 'inApiary':
      return waitOrNudge(i)
    case 'away':
      if (importance === 'minor') return { route: 'wake', reach: 'none', why: 'minor while away: act or hold' }
      return { route: 'wake', reach: atLeast(importance, s.slackWhenAway) ? 'slack' : 'inApp', why: 'away' }
    case 'outsideHours': {
      if (importance === 'minor') return { route: 'wake', reach: 'none', why: 'minor outside hours: hold' }
      const quiet = inQuiet(s.quietHours, new Date(now))
      const slack = atLeast(importance, s.slackOutsideHours) && (!quiet || importance === 'urgent')
      return { route: 'wake', reach: slack ? 'slack' : 'inApp', why: quiet ? 'outside hours, quiet' : 'outside hours' }
    }
  }
}

function waitOrNudge(i: DecideInput): Decision {
  const due = i.firstSeenAt + i.settings.unseenWaitMinutes * 60_000
  if (signalSession(i.signal) !== null && i.now < due) {
    return { route: 'wait', recheckAt: due, why: 'waiting to see if the user looks' }
  }
  return i.importance === 'minor'
    ? { route: 'wake', reach: 'none', why: 'minor: act or list' }
    : { route: 'wake', reach: 'inApp', why: 'unseen' }
}
