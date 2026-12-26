/** Finds `agy` and its version. Runs `agy --version` only: no session, nothing spent. */
import type { ProviderAdapter } from '../types'
import { agyProgram, type AgyProgram, type AgyRun } from './runAgy'

export interface AntigravityProbeDeps extends AgyProgram {
  run: AgyRun
}

export const VERSION_TIMEOUT_MS = 8_000
const AGY_VERSION = /\d+\.\d+\.\d+\S*/

export function createAntigravityProbe(deps: AntigravityProbeDeps): ProviderAdapter['probe'] {
  return async () => {
    try {
      const out = await deps.run(agyProgram(deps), ['--version'])
      return { readiness: 'ready', version: AGY_VERSION.exec(out)?.[0] ?? null }
    } catch {
      return { readiness: 'not-found', version: null }
    }
  }
}
