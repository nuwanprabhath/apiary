/** What a provider cannot do, refused in a sentence a person can act on. */
import { CHAT_MODELS, type ChatModel } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { PROVIDER_TEXT, type ProviderInfo } from '@shared/domain/provider'
import type { LaunchPolicy } from '../pty/resumeCommand'
import type { ProviderAdapter } from './types'

/** Restrictions a provider cannot hold a session to are never dropped: the start is refused. */
export async function refuseUnenforceable(adapter: ProviderAdapter, policyOf: () => Promise<LaunchPolicy | null>): Promise<void> {
  if (adapter.capabilities.residents || await policyOf() === null) return
  throw new Error(`${PROVIDER_TEXT[adapter.id].label} cannot be held to this session's restrictions, so it is not started`)
}

/**
 * Claude's own programs are looked for where the person can still say "Open anyway" (`ChatService`);
 * another provider only says that one has the conversation.
 */
export async function refuseHeldElsewhere(adapter: Pick<ProviderAdapter, 'id' | 'launch'>, sessionId: SessionId): Promise<void> {
  if (adapter.id === 'claude' || adapter.launch === null || !await adapter.launch.heldElsewhere(sessionId)) return
  throw new Error(`This conversation is open in ${PROVIDER_TEXT[adapter.id].label} outside Apiary. Close it there first.`)
}

type ChatCommandCapability = 'aside' | 'login' | 'mcpCard'

const CHAT_COMMANDS = new Map<string, ChatCommandCapability>([['/btw', 'aside'], ['/login', 'login'], ['/mcp', 'mcpCard']])

const NOT_THERE: Record<ChatCommandCapability, string> = {
  aside: 'has no side questions (/btw)',
  login: 'has no /login here: sign in with its own program',
  mcpCard: 'has no MCP card (/mcp)',
}

export function requireChatCapability(adapter: ProviderAdapter, capability: ChatCommandCapability): void {
  if (adapter.capabilities.chat?.[capability] === true) return
  throw new Error(`${PROVIDER_TEXT[adapter.id].label} ${NOT_THERE[capability]}`)
}

/** A message that is a command Apiary answers itself, for a provider that has no answer to it. */
export function refuseChatCommand(adapter: ProviderAdapter, text: string): void {
  const capability = CHAT_COMMANDS.get(text.trim().split(/\s/, 1)[0] ?? '')
  if (capability !== undefined) requireChatCapability(adapter, capability)
}

/** The model to send to `provider`: none when it is another provider's; any other id as given. */
export function ownModel(providers: readonly ProviderInfo[], provider: ProviderId, model: ChatModel | undefined): ChatModel | undefined {
  if (model === undefined) return undefined
  const lists = (info: ProviderInfo): boolean =>
    (info.models ?? (info.id === 'claude' ? CHAT_MODELS : [])).some((m) => m.value === model || m.resolvedModel === model)
  const listedBy = providers.filter(lists).map((info) => info.id)
  return listedBy.length === 0 || listedBy.includes(provider) ? model : undefined
}
