import { useCallback, useMemo } from 'react'
import { autoContinueOf, AUTO_CONTINUE_KEY, type AutoContinueValue } from '@shared/autoContinue'
import type { SessionId, SessionProvider } from '@shared/domain/ids'
import { agentText } from '@shared/providers'
import { useEffective } from './agentSettings'
import type { ChatDefaults } from './chatSettings'
import { createLocalStore } from './createLocalStore'
import { updateLibraryState, useLibraryState } from './libraryStateStore'
import { useAppSettings } from './settingsStore'

/**
 * Each chat's own settings are library state (`chatSettings` in `shared/libraryState.ts`): they say
 * how this machine's chat is read, so a remote window reads and writes the work machine's.
 */
export interface UseChatSettings {
  /** The choices made in this chat, by setting id. A setting not listed follows its default. */
  values: Record<string, boolean>
  set: (settingId: string, value: boolean) => void
  /** Drops this chat's own choice, so the setting follows its default again. */
  clear: (settingId: string) => void
}

const NONE: Record<string, boolean> = {}

export function useChatSettings(sessionId: SessionId | null): UseChatSettings {
  const { chatSettings } = useLibraryState()
  const values = sessionId === null ? NONE : chatSettings[sessionId] ?? NONE

  const set = useCallback((settingId: string, value: boolean) => {
    if (sessionId === null) return
    updateLibraryState(({ chatSettings: all }) => ({ chatSettings: { ...all, [sessionId]: { ...all[sessionId], [settingId]: value } } }))
  }, [sessionId])

  const clear = useCallback((settingId: string) => {
    if (sessionId === null) return
    updateLibraryState(({ chatSettings: all }) => {
      const { [settingId]: _dropped, ...rest } = all[sessionId] ?? {}
      return { chatSettings: { ...all, [sessionId]: rest } }
    })
  }, [sessionId])

  return { values, set, clear }
}

/** The values from Settings that the settings of a chat with `provider` default from. */
export function useChatDefaults(provider: SessionProvider): ChatDefaults {
  const { hideToolCallIo } = useLibraryState()
  const { providerOptions } = useAppSettings()
  const autoContinue = useEffective(provider, 'autoContinue')
  const own = provider !== 'unknown' && providerOptions[provider]?.autoContinue !== undefined
  const autoContinueFor = own ? agentText(provider).label : undefined
  return useMemo(() => ({ hideToolCallIo, autoContinue, autoContinueFor }), [hideToolCallIo, autoContinue, autoContinueFor])
}

/** Whether this chat continues by itself after a usage limit, and whether that is its own choice. */
export function useAutoContinue(sessionId: SessionId, provider: SessionProvider): AutoContinueValue {
  const { values } = useChatSettings(sessionId)
  return autoContinueOf(values[AUTO_CONTINUE_KEY], useEffective(provider, 'autoContinue'))
}

/** A request, from outside the chat's "/" menu, to open it on one setting's row. Per window. */
export interface ChatSettingRequest { sessionId: SessionId; settingId: string; nonce: number }
const requests = createLocalStore<ChatSettingRequest | null>(null)

export function showChatSetting(sessionId: SessionId, settingId: string): void {
  requests.set((prev) => ({ sessionId, settingId, nonce: (prev?.nonce ?? 0) + 1 }))
}

export const useChatSettingRequest = (): ChatSettingRequest | null => requests.useStore()
