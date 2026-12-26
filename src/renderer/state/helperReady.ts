/** Whether the agent behind Apiary's own helpers can run here, and the way to set it up when it cannot. */
import { useMemo } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { ASSISTANT_PROVIDER, canStart, UTILITY_PROVIDER } from '@shared/domain/provider'
import { notReadyText } from '@shared/providers'
import { agentSection } from './agentSection'
import { createLocalStore } from './createLocalStore'
import { useProviderInfo } from './providersStore'

/** `utility`: themes, pets and other short work. `assistant`: residents and Slack. */
export type HelperKind = 'utility' | 'assistant'
export type HelperReady = { ready: true } | { ready: false; reason: string; setUp: () => void }

const HELPER: Record<HelperKind, ProviderId> = { utility: UTILITY_PROVIDER, assistant: ASSISTANT_PROVIDER }

type ShowSettings = (section: string) => void

const shows = createLocalStore<readonly ShowSettings[]>([])

/**
 * For whoever can show a Settings section: the window, and an open Settings dialog. The latest one
 * answers `setUp`, so a button inside the dialog moves the dialog. Returns how to stop.
 */
export function onSetUpAsked(show: ShowSettings): () => void {
  shows.set((all) => [...all, show])
  return () => { shows.set((all) => all.filter((s) => s !== show)) }
}

/** Shows the agent's own page, where its program path is typed in. */
export function askSetUp(id: ProviderId): void { shows.get().at(-1)?.(agentSection(id)) }

export function useHelperReady(kind: HelperKind): HelperReady {
  const id = HELPER[kind]
  const { readiness } = useProviderInfo(id)
  return useMemo((): HelperReady => {
    // `checking` may start: a slow look never holds anything back.
    if (canStart(readiness)) return { ready: true }
    return {
      ready: false, reason: `${notReadyText(id, readiness)}.`,
      setUp: () => { askSetUp(id) },
    }
  }, [id, readiness])
}
