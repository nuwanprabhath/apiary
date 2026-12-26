/** Finds `agy` and its version. Runs `agy --version` only: no session, nothing spent. */
import type { ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS, updateAsk } from '@shared/providers'
import { isProgramMissing, type ProgramRun } from '../program/programRuns'
import type { ProviderAdapter } from '../types'
import { agyProgram, type AgyProgram } from './runAgy'

export interface AntigravityProbeDeps extends AgyProgram {
  run: ProgramRun
}

const AGY_VERSION = /\d+\.\d+\.\d+\S*/

const { minimumVersion } = PROVIDERS.antigravity

const numbers = (version: string): number[] => (/^\d+\.\d+\.\d+/.exec(version)?.[0] ?? '').split('.').filter(Boolean).map(Number)

/** `ready` for a version that cannot be read: a new way of saying it must not lock anyone out. */
export function agyReadiness(version: string | null): Extract<ProviderInfo['readiness'], 'ready' | 'too-old'> {
  const has = numbers(version ?? '')
  const needs = numbers(minimumVersion ?? '')
  const at = needs.findIndex((n, i) => has[i] !== n)
  return has.length > 0 && at !== -1 && (has[at] ?? 0) < (needs[at] ?? 0) ? 'too-old' : 'ready'
}

export const agyTooOldText = (version: string | null): string =>
  `agy ${version ?? ''} is too old: Apiary needs ${minimumVersion ?? ''} or later. ${updateAsk('antigravity')}`

export function createAntigravityProbe(deps: AntigravityProbeDeps): ProviderAdapter['probe'] {
  return async () => {
    try {
      const out = await deps.run(agyProgram(deps), ['--version'])
      const version = AGY_VERSION.exec(out)?.[0] ?? null
      return { readiness: agyReadiness(version), version }
    } catch (e) {
      // A slow or failing run never holds a start back: a real one says what is wrong.
      return { readiness: isProgramMissing(e) ? 'not-found' : 'ready', version: null }
    }
  }
}
