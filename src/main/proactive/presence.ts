import type { Presence } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { awayPhase } from '@shared/settings/proactiveSettings'
import { inWindow, localDate } from './hours'

export interface PresenceProbe {
  idleSeconds: number | null
  locked: boolean
  asleep: boolean
  asleepSince: number | null
  focused: boolean
  frontSessionId: string | null
  lastInputAt: number | null
}

const HERE_INPUT_MS = 120_000

export function derivePresence(p: PresenceProbe, s: ProactiveSettings, now: Date): Presence {
  if (s.offToday === localDate(now)) return { kind: 'outsideHours', reason: 'offToday' }
  if (awayPhase(s.away, localDate(now)) === 'now') return { kind: 'away', sinceMs: now.getTime(), reason: 'holiday' }
  if (!inWindow(s.workHours, now)) {
    return { kind: 'outsideHours', reason: s.workHours.days.includes(now.getDay()) ? 'hours' : 'dayOff' }
  }
  if (!s.awayDetection.enabled) return { kind: 'inApiary', idleSeconds: 0 }
  const t = now.getTime()
  if (p.asleep) return { kind: 'away', sinceMs: p.asleepSince ?? t, reason: 'asleep' }
  if (p.locked && s.awayDetection.lockCountsAsAway) return { kind: 'away', sinceMs: t, reason: 'locked' }
  const idle = p.idleSeconds ?? 0
  if (idle >= s.awayDetection.awayAfterMinutes * 60) return { kind: 'away', sinceMs: t - idle * 1000, reason: 'idle' }
  if (p.focused && p.lastInputAt !== null && t - p.lastInputAt < HERE_INPUT_MS) {
    return { kind: 'here', sessionId: p.frontSessionId }
  }
  return { kind: 'inApiary', idleSeconds: idle }
}
