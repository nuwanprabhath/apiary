/** Starting a running chat again on the same conversation, keeping what it was set to. */
import { isChatPermissionMode } from '@shared/domain/chat'
import type { AccountId, SessionId } from '@shared/domain/ids'
import type { ProviderRegistry } from '../providers/registry'
import type { LaunchPlaybooks, LaunchPolicy } from '../pty/resumeCommand'
import { accountFor, modelFor, playbookExtra, policyOption } from './chatLaunch'
import type { ChatManager } from './chatManager'

export interface ChatRestartDeps {
  chats: ChatManager
  providers: Pick<ProviderRegistry, 'get' | 'state'>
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
  const extra = await playbookExtra(adapter, () => deps.playbooks.prepare(launch.cwd, sessionId))
  const policy = await policyOption(deps.launchPolicy, sessionId)
  chats.start(sessionId, launch.cwd, {
    ...policy,
    model: modelFor(deps.providers, adapter.id, live?.model ?? launch.opts.model),
    permissionMode: isChatPermissionMode(live?.permissionMode) ? live.permissionMode : launch.opts.permissionMode,
    effort: live?.effort ?? launch.opts.effort,
    ...extra,
  }, accountFor(adapter, () => accountId), adapter.id)
}
