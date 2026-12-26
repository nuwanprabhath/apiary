/**
 * When the agents' programs are looked for: once the first window has loaded, so nothing is added to
 * the start, and again when one is switched on or given another path.
 */
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { fireAndForget } from '../log/fireAndForget'
import type { ProviderRegistry } from '../providers/registry'

export interface LoadingWindow {
  isLoading: () => boolean
  once: (event: 'did-finish-load', listener: () => void) => unknown
}

export interface ProviderProbesDeps {
  registry: Pick<ProviderRegistry, 'probe' | 'isEnabled' | 'programPath'>
  onSettingsChanged: (listener: () => void) => () => void
  /** The first window; undefined when Apiary runs with none. */
  window: LoadingWindow | undefined
}

/** Returns how to stop. */
export function startProviderProbes({ registry, onSettingsChanged, window }: ProviderProbesDeps): () => void {
  /** Those switched on, each with the path it was last looked for at. */
  const looked = new Map<ProviderId, string | null>()
  let started = false
  let stopped = false
  const look = (): void => {
    if (stopped) return
    started = true
    for (const id of PROVIDER_IDS) {
      if (!registry.isEnabled(id)) { looked.delete(id); continue }
      const path = registry.programPath(id)
      if (looked.has(id) && looked.get(id) === path) continue
      looked.set(id, path)
      fireAndForget(registry.probe(id), 'app')
    }
  }
  // A save hands the new path to the services just after telling who listens, so look a turn later.
  const unsubscribe = onSettingsChanged(() => { setImmediate(() => { if (started) look() }) })
  if (window?.isLoading() === true) window.once('did-finish-load', look)
  else look()
  return () => { stopped = true; unsubscribe() }
}
