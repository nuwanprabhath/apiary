/** A chat's model, effort and permission mode, as agy is told them. */
import { isChatEffort, isChatPermissionMode, type ChatEffort, type ChatPermissionMode } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import type { AcpClient } from '../acp/acpClient'
import { AcpError } from '../acp/acpTypes'
import type { EngineState } from '../journal/types'
import type { ChatOptions } from '../types'
import { AGY_MODES, configEvents } from './acpEvents'

const MODE_REFUSED_TEXT = 'agy did not accept the permission mode, so the chat was stopped before anything ran.'

/** The running conversation the settings are for. */
export interface SettingsLink {
  client: AcpClient
  sessionId: SessionId
  said: (event: NormalizedChatEvent) => void
  keep: (patch: Partial<EngineState>) => void
}

/** A model or effort agy refuses is left as agy has it. */
export async function configure(link: SettingsLink, configId: 'model' | 'thought_level', value: string): Promise<void> {
  try {
    const answer = await link.client.request('session/set_config_option', { sessionId: link.sessionId, configId, value })
    if (isRecord(answer)) for (const event of configEvents(answer.configOptions)) link.said(event)
    link.said({ type: 'options', ...(configId === 'model' ? { model: value } : { effort: value as ChatEffort }) })
    link.keep(configId === 'model' ? { model: value } : { effort: value })
  } catch (e) {
    log.warn('chat', 'agy refused a setting', { setting: configId, error: errorMessage(e) })
  }
}

export async function useMode(link: SettingsLink, mode: ChatPermissionMode): Promise<void> {
  await link.client.request('session/set_mode', { sessionId: link.sessionId, modeId: AGY_MODES[mode] })
  link.said({ type: 'options', permissionMode: mode })
  link.keep({ permissionMode: mode })
}

/**
 * agy forgets model, effort and mode with its process: they are sent before any prompt. Left to itself
 * it acts without asking, so a chat does not start in a mode agy did not take. `stillWanted` throws
 * once the start has been given up.
 */
export async function sendSettings(link: SettingsLink, stored: EngineState | null, wanted: ChatOptions, stillWanted: () => void): Promise<void> {
  const model = stored?.model ?? wanted.model ?? null
  const effort = stored?.effort ?? wanted.effort ?? null
  const mode = stored?.permissionMode ?? wanted.permissionMode ?? 'manual'
  if (model !== null && model !== 'default') await configure(link, 'model', model)
  stillWanted()
  if (effort !== null && isChatEffort(effort)) await configure(link, 'thought_level', effort)
  stillWanted()
  await useMode(link, isChatPermissionMode(mode) ? mode : 'manual').catch((e: unknown) => {
    throw e instanceof AcpError ? new Error(MODE_REFUSED_TEXT, { cause: e }) : e
  })
  stillWanted()
}
