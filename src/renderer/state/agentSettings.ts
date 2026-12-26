import { useCallback } from 'react'
import type { SessionProvider } from '@shared/domain/ids'
import { effective, opensNewInChat } from '@shared/settings/providerOptions'
import { useAppSettings } from './settingsStore'

type OverrideKey = Parameters<typeof effective>[2]

/** What holds here for sessions of `provider`: its own choice in Settings, else the one for all agents. */
export function useEffective<K extends OverrideKey>(provider: SessionProvider, key: K): ReturnType<typeof effective<K>> {
  return effective(useAppSettings(), provider, key)
}

/** Whether a new session of the agent asked about opens on its Chat tab. */
export function useOpensInChat(): (provider: SessionProvider) => boolean {
  const { transcriptChat, newSessionsInChat, autoContinue, providerOptions } = useAppSettings()
  return useCallback((provider) => {
    return opensNewInChat({ transcriptChat, newSessionsInChat, autoContinue, providerOptions }, provider)
  }, [transcriptChat, newSessionsInChat, autoContinue, providerOptions])
}
