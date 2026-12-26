/** What every usage meter says the same way. */
import type { StatusTone } from '@shared/domain/statusBar'

/** Percentages from which the meter turns amber and red. */
export interface Thresholds { warn: number; danger: number }

export function toneFor(percent: number, t: Thresholds): StatusTone {
  return percent >= t.danger ? 'danger' : percent >= t.warn ? 'warning' : 'normal'
}

export function relativeTime(fromMs: number, nowMs: number): string {
  const minutes = Math.round((nowMs - fromMs) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? '1 min ago' : `${String(minutes)} mins ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${String(hours)} hours ago`
  const days = Math.round(hours / 24)
  return days === 1 ? '1 day ago' : `${String(days)} days ago`
}
