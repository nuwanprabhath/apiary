/** The limits of OpenCode's own Console, asked of the program: never a token or an endpoint. */
import type { ProviderUsage } from '@shared/domain/provider'
import { OPENCODE_ASKS } from './command'
import { readOpenCodeLimits } from './limits'
import { openCodeProgram, type OpenCodeProgram } from './start'

const LIMITS_TIMEOUT_MS = 20_000

/** No windows when nobody is signed in to the Console: any other provider's limits are not known to OpenCode. */
export function createOpenCodeUsage(program: OpenCodeProgram, now: () => number): () => Promise<ProviderUsage> {
  let asking: Promise<ProviderUsage> | null = null
  const read = async (): Promise<ProviderUsage> => {
    const limits = readOpenCodeLimits(await program.runs.run(LIMITS_TIMEOUT_MS)(openCodeProgram(program), OPENCODE_ASKS.limits))
    const windows = limits.kind === 'limits' ? limits.windows : []
    if (limits.kind === 'unreadable' || (limits.kind === 'limits' && windows.length === 0)) throw new Error('OpenCode gave no limits that Apiary can read')
    return { windows, fetchedAtMs: now() }
  }
  return () => (asking ??= read().finally(() => { asking = null }))
}
