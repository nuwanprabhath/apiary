/** Codex's limits for the meter, asked of a server that lives as long as the question. No token is read, and no conversation opened. */
import type { ProviderUsage } from '@shared/domain/provider'
import { askUsage } from './limits'
import type { CodexRuns } from './server'

export function createCodexUsage(runs: CodexRuns, now: () => number): () => Promise<ProviderUsage> {
  let asking: Promise<ProviderUsage> | null = null
  return () => (asking ??= runs.ask('usage', (client) => askUsage(client, now)).finally(() => { asking = null }))
}
