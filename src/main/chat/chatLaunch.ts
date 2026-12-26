/** What a chat of a given provider is started with: what its capabilities allow of Claude's extras. */
import type { AccountId, ProviderId, SessionId } from '@shared/domain/ids'
import { CHAT_MODELS, type ChatModel, type ChatPermissionMode } from '@shared/domain/chat'
import { PROVIDER_TEXT } from '@shared/domain/provider'
import { ownModel } from '../providers/capabilityRefusals'
import type { ProviderRegistry } from '../providers/registry'
import type { ProviderAdapter } from '../providers/types'
import type { LaunchPolicy } from '../pty/resumeCommand'
import type { ChatManager } from './chatManager'
import type { ChatLaunch } from './chatSession'
import { chatStartMode } from './startMode'

export function requireChat(adapter: ProviderAdapter): NonNullable<ProviderAdapter['chat']> {
  if (adapter.chat === null) throw new Error(`${PROVIDER_TEXT[adapter.id].label} has no chat`)
  return adapter.chat
}

/** The provider of the chat running on a session, else of the session: a new one is not stored yet. */
export function chatProvider(
  chats: Pick<ChatManager, 'launchOf'>, providers: Pick<ProviderRegistry, 'get' | 'ofSession'>, sessionId: SessionId,
): ProviderAdapter {
  const running = chats.launchOf(sessionId)?.provider
  return running === undefined ? providers.ofSession(sessionId) : providers.get(running)
}

/** The model to send: nothing when it is another provider's. */
export function modelFor(providers: Pick<ProviderRegistry, 'state'>, provider: ProviderId, model: ChatModel | undefined): ChatModel | undefined {
  return model === undefined ? undefined : ownModel(providers.state().providers, provider, model)
}

/**
 * A new chat's model: the one picked for it, else the person's default, unless the provider has
 * named its models and the default is not one of them.
 */
export function newChatModel(
  providers: Pick<ProviderRegistry, 'state' | 'defaultModel'>, provider: ProviderId, picked: ChatModel | undefined,
): ChatModel | undefined {
  const own = modelFor(providers, provider, picked)
  if (own !== undefined) return own
  const preferred = providers.defaultModel(provider)
  if (preferred === null) return undefined
  const offered = providers.state().providers.find((p) => p.id === provider)?.models ?? (provider === 'claude' ? CHAT_MODELS : null)
  return offered === null || offered.some((m) => m.value === preferred || m.resolvedModel === preferred) ? preferred : undefined
}

export function accountFor(adapter: ProviderAdapter, account: () => AccountId): AccountId | null {
  return adapter.accounts === null ? null : account()
}

/** Claude's settings pick its mode; another provider starts in its own. */
export function startMode(adapter: ProviderAdapter, configRoot: string, cwd: string): ChatPermissionMode | undefined {
  return adapter.id === 'claude' ? chatStartMode(configRoot, cwd) : undefined
}

/** `prepare` is called only for a provider that follows playbooks. */
export async function playbookExtra(
  adapter: ProviderAdapter, prepare: () => Promise<NonNullable<ChatLaunch['opts']['extra']> | null>,
): Promise<Pick<ChatLaunch['opts'], 'extra'>> {
  const extra = adapter.capabilities.chat?.playbooks === true ? await prepare() : null
  return extra !== null ? { extra } : {}
}

export async function policyOption(
  launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>, sessionId: SessionId,
): Promise<Pick<ChatLaunch['opts'], 'policy'>> {
  const policy = await launchPolicy(sessionId)
  return policy !== null ? { policy } : {}
}
