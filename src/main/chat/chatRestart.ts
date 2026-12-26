/** Starting a running chat again on the same conversation, keeping what it was set to. */
import { isChatPermissionMode } from '@shared/domain/chat'
import type { AccountId, ProviderId, SessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { takesEffort, takesModel } from '@shared/providers/accepts'
import type { ProviderRegistry } from '../providers/registry'
import type { LaunchPolicy } from '../providers/types'
import type { LaunchPlaybooks } from '../pty/resumeCommand'
import { accountFor, playbookExtra, policyOption } from './chatLaunch'
import type { ChatManager } from './chatManager'

export interface ChatRestartDeps {
  chats: ChatManager
  providers: Pick<ProviderRegistry, 'capabilities' | 'get' | 'state'>
  playbooks: LaunchPlaybooks
  launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>
}

/** Stops the session's chat and starts it again under `accountId`, keeping its model, mode and effort. */
export async function restartChatOn(deps: ChatRestartDeps, sessionId: SessionId, accountId: AccountId): Promise<void> {
  const { chats } = deps
  const launch = chats.launchOf(sessionId)
  if (launch === null) return
  const live = chats.state(sessionId)
  await chats.stop(sessionId)
  chats.forget(sessionId)
  // Asked again rather than reusing `launch.opts.extra`: the exit released that token, and a
  // playbook added since applies from this restart.
  const adapter = deps.providers.get(launch.provider)
  const extra = await playbookExtra(deps.providers, adapter.id, () => deps.playbooks.prepare(launch.cwd, sessionId))
  const policy = await policyOption(deps.launchPolicy, sessionId)
  // One the program reports but cannot be started with is left out: the conversation keeps its own.
  const { providers } = deps.providers.state()
  const model = live?.model ?? launch.opts.model
  const effort = live?.effort ?? launch.opts.effort
  chats.start(sessionId, launch.cwd, {
    ...policy,
    model: model !== undefined && takesModel(providers, adapter.id, model, live?.models) ? model : undefined,
    permissionMode: isChatPermissionMode(live?.permissionMode) ? live.permissionMode : launch.opts.permissionMode,
    effort: effort !== undefined && takesEffort(providers, adapter.id, effort, live?.models) ? effort : undefined,
    ...extra,
  }, accountFor(adapter, () => accountId), adapter.id)
}

/** Why a session is not reloaded in the middle of a turn. */
export function stillWorking(id: ProviderId, where: 'chat' | 'terminal'): Error {
  const { label } = PROVIDERS[id].text
  return new Error(where === 'chat'
    ? `${label} is still replying. Reload once it has finished, or stop it first.`
    : `${label} is still working in the terminal. Reload once it has finished.`)
}
