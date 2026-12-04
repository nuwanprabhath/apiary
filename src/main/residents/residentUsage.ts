import type { ResidentConfig } from '@shared/domain/residents'
import type { ResidentKind } from './kindTypes'

/** At or above `limit` percent of a usage window (`used`); a limit of 0 never is, nor an unknown use. */
export function overLimit(limit: number, used: number | null): boolean {
  return limit > 0 && used !== null && used >= limit
}

/** Gives the kind what main knows of the user's Claude usage just before a cycle prompt goes (`ResidentKind.beforeCycle`). */
export function beforeCycle(r: { kind: ResidentKind; config: ResidentConfig; space: { dir: string } }, weeklyPercent: number | null): void {
  r.kind.beforeCycle?.(r.config, r.space.dir, { weeklyPercent })
}
