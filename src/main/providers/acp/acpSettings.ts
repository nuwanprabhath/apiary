/** A chat's model, effort and permission mode, as an ACP agent is told them. */
import { type ChatModelInfo, type ChatPermissionMode } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import type { ProviderId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { PROVIDERS } from '@shared/providers'
import { takesEffort } from '@shared/providers/accepts'
import { log } from '../../log/logger'
import type { EngineState } from '../journal/types'
import { noSuchMode } from '../program/words'
import type { ChatOptions } from '../types'
import type { AcpClient } from './acpClient'
import { AcpError } from './acpTypes'
import type { AcpDialect } from './dialect'

const modeRefusedText = (id: ProviderId): string => `${PROVIDERS[id].text.command} did not accept the permission mode, so the chat was stopped before anything ran.`

/** `stored` goes before what the chat was asked to start with. */
interface SettingsToSend { stored: EngineState | null; wanted: ChatOptions; mode: ChatPermissionMode }

export interface SettingsLink {
  dialect: AcpDialect
  client: AcpClient
  /** The agent's own id for the conversation. */
  nativeId: string
  said: (event: NormalizedChatEvent) => void
  keep: (patch: Partial<EngineState>) => void
}

/** Rejects when the agent does not take it. */
export async function configure(link: SettingsLink, setting: 'model' | 'effort', value: string): Promise<void> {
  const { dialect } = link
  const change = { [setting]: value }
  const answer = await link.client.request('session/set_config_option', { sessionId: link.nativeId, configId: setting === 'model' ? setting : dialect.effortOption, value })
  if (isRecord(answer)) for (const event of dialect.configEvents(answer.configOptions)) link.said(event)
  link.said({ type: 'options', ...change })
  link.keep(change)
}

/** A model or effort the agent refuses at a start is left as the agent has it. */
const configureIfTaken = (link: SettingsLink, setting: 'model' | 'effort', value: string): Promise<void> => configure(link, setting, value).catch((e: unknown) => {
  log.warn('chat', 'an agent refused a setting', { provider: link.dialect.id, setting, error: errorMessage(e) })
})

/** The agent's name for a mode; throws for one it does not have. */
export function modeIdOf(dialect: Pick<AcpDialect, 'id' | 'modes'>, mode: ChatPermissionMode): string {
  const modeId = dialect.modes[mode]
  if (modeId === undefined) throw new Error(noSuchMode(dialect.id))
  return modeId
}

export async function useMode(link: SettingsLink, mode: ChatPermissionMode): Promise<void> {
  const modeId = modeIdOf(link.dialect, mode)
  await link.client.request('session/set_mode', { sessionId: link.nativeId, modeId })
  link.said({ type: 'options', permissionMode: mode })
  link.keep({ permissionMode: mode })
}

/**
 * The agent forgets model, effort and mode with its process: they are sent before any prompt. Left to itself
 * it may act without asking, so a chat does not start in a mode it did not take. `stillWanted` throws
 * once the start has been given up. A stored effort the agent no longer `offers` is left out without a word.
 */
export async function sendSettings(link: SettingsLink, { stored, wanted, mode }: SettingsToSend, offers: ChatModelInfo[] | null, stillWanted: () => void): Promise<void> {
  const model = stored?.model ?? wanted.model ?? null
  const effort = stored?.effort ?? wanted.effort ?? null
  if (model !== null && model !== 'default') await configureIfTaken(link, 'model', model)
  stillWanted()
  if (effort !== null && takesEffort([], link.dialect.id, effort, offers)) await configureIfTaken(link, 'effort', effort)
  stillWanted()
  await useMode(link, mode).catch((e: unknown) => {
    throw e instanceof AcpError ? new Error(modeRefusedText(link.dialect.id), { cause: e }) : e
  })
  stillWanted()
}
