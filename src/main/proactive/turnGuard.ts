import { join } from 'node:path'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import { writeJsonAtomic } from '../fs/atomicWrite'

export { hookDecision, REGENT_DISALLOWED } from '@shared/turnGuard'

/** The file the turn-guard hook reads: what started the turn about to run. A file for another program, so not a `JsonStore`. */
export function writeTurnOrigin(spaceDir: string, origin: ResidentTurnOrigin): void {
  writeJsonAtomic(join(spaceDir, 'turn.json'), { origin }, 0o600)
}
