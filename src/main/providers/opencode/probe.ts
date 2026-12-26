/** Finds `opencode` and its version. */
import type { ProviderInfo } from '@shared/domain/provider'
import { notReadyText, PROVIDERS, updateAsk } from '@shared/providers'
import { isProgramMissing, VERSION_TIMEOUT_MS } from '../program/programRuns'
import type { ProviderAdapter } from '../types'
import { OPENCODE_ASKS } from './command'
import { openCodeText } from './fields'
import { openCodeProgram, type OpenCodeProgram } from './start'

const VERSION_PARTS = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/

/** What `opencode --version` printed, or a handshake's `agentInfo.version`: the last word, without its `v`; null when that is no version. */
export function openCodeVersion(said: unknown): string | null {
  const last = (openCodeText(said).trim().split(/\s+/).at(-1) ?? '').replace(/^v/, '')
  return VERSION_PARTS.test(last) ? last : null
}

/** `not-available` for a version nobody has read the shapes of: a later major, or one that cannot be told. */
export function openCodeReadiness(version: string | null): Extract<ProviderInfo['readiness'], 'ready' | 'too-old' | 'not-available'> {
  const has = VERSION_PARTS.exec(version ?? '')
  const needs = VERSION_PARTS.exec(PROVIDERS.opencode.minimumVersion ?? '')
  if (has === null || needs === null || Number(has[1]) > Number(needs[1])) return 'not-available'
  for (const part of [1, 2, 3]) {
    const difference = Number(has[part]) - Number(needs[part])
    if (difference !== 0) return difference > 0 ? 'ready' : 'too-old'
  }
  // A preview of the minimum came before it.
  return has[4] === undefined ? 'ready' : 'too-old'
}

/** Why a version that is not `ready` starts nothing. */
export function refusedVersionText(version: string | null): string {
  if (openCodeReadiness(version) === 'too-old') {
    return `opencode ${version ?? ''} is too old: Apiary needs ${PROVIDERS.opencode.minimumVersion ?? ''} or later. ${updateAsk('opencode')}`
  }
  return version === null
    ? 'Apiary could not tell which version of OpenCode this is, so it did not start it: its rules may not hold there.'
    : `Apiary does not know OpenCode ${version} yet, so it did not start it: its rules may not hold there. An update of Apiary may help.`
}

const askVersion = async (program: OpenCodeProgram): Promise<string | null> =>
  openCodeVersion(await program.runs.run(VERSION_TIMEOUT_MS)(openCodeProgram(program), OPENCODE_ASKS.version))

/** A terminal has no handshake, and an older OpenCode would read Apiary's rules as none: so the version is asked before each. */
export async function requireKnownVersion(program: OpenCodeProgram): Promise<void> {
  const version = await askVersion(program).catch((e: unknown) => {
    if (isProgramMissing(e)) throw new Error(notReadyText('opencode', 'not-found'), { cause: e })
    return null
  })
  if (openCodeReadiness(version) !== 'ready') throw new Error(refusedVersionText(version))
}

export function openCodeProbe(program: OpenCodeProgram): ProviderAdapter['probe'] {
  return async () => {
    try {
      const version = await askVersion(program)
      return { readiness: openCodeReadiness(version), version }
    } catch (e) {
      // A slow or failing look holds nothing back: a start finds out for itself.
      return { readiness: isProgramMissing(e) ? 'not-found' : 'ready', version: null }
    }
  }
}
