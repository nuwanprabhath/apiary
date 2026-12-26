import { use, useCallback, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { SessionModel } from '@shared/chatTimeline'
import { isChatPermissionMode, type ChatPermissionMode, type ChatState, type EffortId } from '@shared/domain/chat'
import { takesEffort, takesModel } from '@shared/providers/accepts'
import { setChatEffort, setChatModel, setChatPermissionMode } from '../../state/chatStore'
import { useProviders } from '../../state/providersStore'
import { AgentContext } from '../../ui/message/MessageRow'

/** The mode the picker shows for what Claude reports — it calls Manual `default`. */
function shownMode(reported: string | null | undefined): ChatPermissionMode | '' {
  if (reported === 'default') return 'manual'
  return isChatPermissionMode(reported) ? reported : ''
}

export interface ChatChoices {
  /** Chosen before the chat has started: used when it starts. Once it runs, Claude's own report wins. */
  startMode: ChatPermissionMode | ''
  startModel: string
  startEffort: EffortId | null
  /** What the session's terminal runs on, while it runs there and no chat does: what the box shows
   *  until a model is picked, and what a chat taking the session over keeps. */
  terminalModel: { model: string; effort: EffortId | null } | null
  /** The permission mode the menu shows. */
  mode: ChatPermissionMode | ''
  chooseMode: (next: ChatPermissionMode) => void
  chooseChatModel: (next: string) => void
  chooseEffort: (next: EffortId) => void
}

/** The terminal's model and effort as a chat can be started with them: nobody picked them here, so one it does not take is left out, never refused. */
function useTakenModel(inTerminal: SessionModel | null): ChatChoices['terminalModel'] {
  const { provider } = use(AgentContext)
  const { providers } = useProviders()
  if (inTerminal === null || provider === 'unknown' || !takesModel(providers, provider, inTerminal.model)) return null
  const { model, effort } = inTerminal
  return { model, effort: effort !== null && takesEffort(providers, provider, effort) ? effort : null }
}

/** Model, effort and permission mode for the chat: remembered for its start, or sent to it live. */
export function useChatChoices(chat: ChatState | null, chatRunning: boolean, sessionId: SessionId, inTerminal: SessionModel | null = null): ChatChoices {
  const [startMode, setStartMode] = useState<ChatPermissionMode | ''>('')
  const [startModel, setStartModel] = useState('default')
  const [startEffort, setStartEffort] = useState<EffortId | null>(null)
  const target = chat?.sessionId ?? sessionId

  const chooseMode = useCallback((next: ChatPermissionMode): void => {
    setStartMode(next)
    if (!chatRunning) return
    setChatPermissionMode(target, next)
  }, [chatRunning, target])

  const chooseChatModel = useCallback((next: string): void => {
    if (!chatRunning) { setStartModel(next); return }
    setChatModel(target, next)
  }, [chatRunning, target])

  const chooseEffort = useCallback((next: EffortId): void => {
    if (!chatRunning) { setStartEffort(next); return }
    setChatEffort(target, next)
  }, [chatRunning, target])

  const mode = chatRunning && chat !== null ? shownMode(chat.permissionMode) : startMode
  const terminalModel = useTakenModel(chatRunning ? null : inTerminal)
  return { startMode, startModel, startEffort, terminalModel, mode, chooseMode, chooseChatModel, chooseEffort }
}
