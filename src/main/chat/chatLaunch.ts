/** What a chat of a given provider is started with: what its capabilities allow of Claude's extras. */
import type { AccountId, ProviderId, SessionId } from '@shared/domain/ids'
import type { ChatModel, ChatPermissionMode, EffortId } from '@shared/domain/chat'
import { PROVIDERS } from '@shared/providers'
import { takesModel } from '@shared/providers/accepts'
import { refuseForeignPick, requireAgent, type AskCapabilities } from '../providers/capabilityRefusals'
import type { ProviderRegistry } from '../providers/registry'
import type { LaunchPolicy, ProviderAdapter } from '../providers/types'
import type { ChatManager } from './chatManager'
import type { ChatLaunch } from './chatSession'
import { chatStartMode } from './startMode'

export function requireChat(adapter: ProviderAdapter): NonNullable<ProviderAdapter['chat']> {
  if (adapter.chat === null) throw new Error(`${PROVIDERS[adapter.id].text.label} has no chat`)
  return adapter.chat
}

/** The provider of the chat running on a session, else of the session: a new one is not stored yet. */
export function chatProvider(
  chats: Pick<ChatManager, 'launchOf'>, providers: Pick<ProviderRegistry, 'get' | 'ofSession'>, sessionId: SessionId,
): ProviderAdapter {
  const running = chats.launchOf(sessionId)?.provider
  return running === undefined ? requireAgent(providers.ofSession(sessionId)) : providers.get(running)
}

/** A model or an effort picked in a running chat, which its own program may have listed. */
export function refusePick(
  { chats, providers }: { chats: Pick<ChatManager, 'launchOf' | 'state'>; providers: Pick<ProviderRegistry, 'get' | 'ofSession' | 'state'> },
  sessionId: SessionId, picked: { model?: ChatModel; effort?: EffortId },
): void {
  refuseForeignPick(providers.state().providers, chatProvider(chats, providers, sessionId).id, picked, chats.state(sessionId)?.models)
}

/**
 * A new chat's model: the one picked for it, else the person's default, unless the provider has
 * named its models and the default is not one of them.
 */
export function newChatModel(
  providers: Pick<ProviderRegistry, 'state' | 'defaultModel'>, provider: ProviderId, picked: ChatModel | undefined,
): ChatModel | undefined {
  if (picked !== undefined) return picked
  const preferred = providers.defaultModel(provider)
  const all = providers.state().providers
  if (preferred === null || !takesModel(all, provider, preferred)) return undefined
  const { knownModels } = PROVIDERS[provider]
  const offered = all.find((p) => p.id === provider)?.models ?? (knownModels.length > 0 ? knownModels : null)
  return offered === null || offered.some((m) => m.value === preferred || m.resolvedModel === preferred) ? preferred : undefined
}

export function accountFor(adapter: ProviderAdapter, account: () => AccountId): AccountId | null {
  return adapter.accounts === null ? null : account()
}

/**
 * The mode of a chat nobody picked one for: the person's choice for its agent while the agent has that mode,
 * then what Claude Code's settings leave open. Undefined: the agent starts in its own.
 */
export function startMode(
  providers: Pick<ProviderRegistry, 'capabilities' | 'defaultMode'>, { id }: ProviderAdapter, configRoot: string, cwd: string,
): ChatPermissionMode | undefined {
  const chosen = providers.defaultMode(id)
  if (chosen !== null && providers.capabilities(id).chat?.permissionModes.includes(chosen) === true) return chosen
  return id === 'claude' ? chatStartMode(configRoot, cwd) : undefined
}

/** `prepare` is called only for a provider that follows playbooks. */
export async function playbookExtra(
  providers: AskCapabilities, id: ProviderId, prepare: () => Promise<NonNullable<ChatLaunch['opts']['extra']> | null>,
): Promise<Pick<ChatLaunch['opts'], 'extra'>> {
  const extra = providers.capabilities(id).chat?.playbooks === true ? await prepare() : null
  return extra !== null ? { extra } : {}
}

export async function policyOption(
  launchPolicy: (sessionId: SessionId) => Promise<LaunchPolicy | null>, sessionId: SessionId,
): Promise<Pick<ChatLaunch['opts'], 'policy'>> {
  const policy = await launchPolicy(sessionId)
  return policy !== null ? { policy } : {}
}
