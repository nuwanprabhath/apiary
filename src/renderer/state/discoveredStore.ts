import type { ProvidersState } from '@shared/domain/provider'
import type { DiscoveredSession } from '@shared/domain/session'
import { createIpcStore } from './createIpcStore'
import { listDiscoveredSessions } from './sessions'
import { treeStore } from './treeStore'

const switchedOn = (state: ProvidersState): string => state.providers.filter((p) => p.enabled).map((p) => p.id).join()

/**
 * The sessions Apiary has found, imported or not. Each read has every other agent's program list its
 * conversations again, and the tree changes every second while a session writes. So a change of the
 * tree asks again only while nothing was found (the first scan), and a change of the agents only when
 * one was switched on or off: a listing reports on its agent too.
 */
const discoveredStore = createIpcStore<DiscoveredSession[]>({
  scope: 'refresh',
  initial: [],
  fetch: listDiscoveredSessions,
  subscribe: (_push, invalidate) => {
    let agents: string | null = null
    const off = [
      treeStore.onChanged(() => { if (discoveredStore.getSnapshot().length === 0) invalidate() }),
      window.apiary.onProvidersChanged((state) => {
        const now = switchedOn(state)
        if (agents !== null && agents !== now) invalidate()
        agents = now
      }),
    ]
    return () => { for (const f of off) f() }
  },
})

/** What was found, or null before the first answer. */
export function useDiscovered(): DiscoveredSession[] | null {
  const loaded = discoveredStore.useLoaded()
  const found = discoveredStore.useStore()
  return loaded ? found : null
}
