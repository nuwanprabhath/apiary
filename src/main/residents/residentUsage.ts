import type { ResidentConfig } from '@shared/domain/residents'
import type { UsageGap } from '@shared/domain/provider'
import type { ResidentKind } from './kindTypes'

/** What decides when residents work, and may change under them. */
interface Outside {
  settings: { onChange(listener: () => void): () => void }
  privacyGate?: { onChange(listener: () => void): () => void }
  /** Why there is no usage to pause at, for the settings to say; that never holds a resident back. Absent: not said. */
  usageGap?: { now: () => UsageGap | null; onChange(listener: () => void): () => void }
}
export type UsageGapSource = NonNullable<Outside['usageGap']>

/** Hears all of it; returns the ways to stop. */
export function hearOutside(from: Outside, reconcile: () => void, statusChanged: () => void): (() => void)[] {
  return [
    from.settings.onChange(reconcile),
    ...(from.privacyGate !== undefined ? [from.privacyGate.onChange(reconcile)] : []),
    ...(from.usageGap !== undefined ? [from.usageGap.onChange(statusChanged)] : []),
  ]
}

/** At or above `limit` percent of a usage window (`used`); a limit of 0 never is, nor an unknown use. */
export function overLimit(limit: number, used: number | null): boolean {
  return limit > 0 && used !== null && used >= limit
}

/** Gives the kind what main knows of the user's Claude usage just before a cycle prompt goes (`ResidentKind.beforeCycle`). */
export function beforeCycle(r: { kind: ResidentKind; config: ResidentConfig; space: { dir: string } }, weeklyPercent: number | null): void {
  r.kind.beforeCycle?.(r.config, r.space.dir, { weeklyPercent })
}
