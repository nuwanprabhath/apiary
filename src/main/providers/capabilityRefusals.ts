/** What a provider cannot do, refused in a sentence a person can act on. */
import type { ChatModel, ChatModelInfo, EffortId } from '@shared/domain/chat'
import type { ProviderId } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { pickRefusal } from '@shared/providers/accepts'
import type { ProviderRegistry } from './registry'
import type { LaunchPolicy, ProviderAdapter } from './types'

/** Asked what a provider can do now. */
export type AskCapabilities = Pick<ProviderRegistry, 'capabilities'>

/** What `ProviderRegistry.ofSession` found, for a caller that starts something with it. */
export function requireAgent(adapter: ProviderAdapter | null): ProviderAdapter {
  if (adapter === null) throw new Error(UNKNOWN_AGENT_TEXT)
  return adapter
}

/** Restrictions a provider cannot hold a session to are never dropped: the start is refused. */
export async function refuseUnenforceable(providers: AskCapabilities, id: ProviderId, policyOf: () => Promise<LaunchPolicy | null>): Promise<void> {
  if (providers.capabilities(id).policy === 'enforced' || await policyOf() === null) return
  throw new Error(`${PROVIDERS[id].text.label} cannot be held to this session's restrictions, so it is not started`)
}

/** A conversation open in a chat or a terminal is not taken to the other for a provider that cannot follow it there. */
export function refuseSurfaceChange(providers: AskCapabilities, id: ProviderId, to: 'chat' | 'terminal'): void {
  if (providers.capabilities(id).sessions.changeSurface) return
  const { label } = PROVIDERS[id].text
  throw new Error(to === 'chat'
    ? `${label} cannot take a conversation from its terminal to a chat. Close the terminal first.`
    : `${label} cannot take a conversation from a chat to its terminal.`)
}

export function requireFork(providers: AskCapabilities, id: ProviderId, surface: 'chat' | 'terminal'): void {
  const { chat, terminal } = providers.capabilities(id)
  if ((surface === 'chat' ? chat?.fork : terminal?.fork) === true) return
  throw new Error(`${PROVIDERS[id].text.label} cannot fork a session`)
}

export function requireInvestigation(providers: AskCapabilities, id: ProviderId): void {
  const { residents, policy } = providers.capabilities(id)
  if (residents && policy === 'enforced') return
  throw new Error(`${PROVIDERS[id].text.label} cannot run an investigation`)
}

/** Reading what is typed and not sent needs a program whose input box Apiary knows. */
export function requireTypedInput(providers: AskCapabilities, id: ProviderId): void {
  if (providers.capabilities(id).terminal?.readsTypedInput === true) return
  throw new Error(`Apiary cannot read what is typed in ${PROVIDERS[id].text.label}'s terminal`)
}

/** `/model` in a terminal, for an agent whose command Apiary does not know: it would be read as a message, or open a list. */
export function refuseTerminalModel(providers: AskCapabilities, id: ProviderId, text: string): void {
  if (!/^\/model(\s|$)/.test(text.trimStart()) || (providers.capabilities(id).terminal?.modelCommand ?? null) !== null) return
  throw new Error(`Apiary cannot change the model in ${PROVIDERS[id].text.label}'s terminal. Change it there.`)
}

type ChatCommandCapability = 'aside' | 'login' | 'mcpCard' | 'sendNow'

export const NO_SEND_NOW = 'cannot take a waiting message ahead of its turn'

const CHAT_COMMANDS = new Map<string, ChatCommandCapability>([['/btw', 'aside'], ['/login', 'login'], ['/mcp', 'mcpCard']])

const NOT_THERE: Record<ChatCommandCapability, string> = {
  aside: 'has no side questions (/btw)',
  login: 'has no /login here: sign in with its own program',
  mcpCard: 'has no MCP card (/mcp)',
  sendNow: NO_SEND_NOW,
}

export function requireChatCapability(providers: AskCapabilities, id: ProviderId, capability: ChatCommandCapability): void {
  if (providers.capabilities(id).chat?.[capability] === true) return
  throw new Error(`${PROVIDERS[id].text.label} ${NOT_THERE[capability]}`)
}

/** A message that is a command Apiary answers itself, for a provider that has no answer to it. */
export function refuseChatCommand(providers: AskCapabilities, id: ProviderId, text: string): void {
  const capability = CHAT_COMMANDS.get(text.trim().split(/\s/, 1)[0] ?? '')
  if (capability !== undefined) requireChatCapability(providers, id, capability)
}

/** A model or an effort `provider` does not take, another agent's say. `running` is what the chat's own program listed. */
export function refuseForeignPick(
  providers: readonly ProviderInfo[], provider: ProviderId, picked: { model?: ChatModel; effort?: EffortId }, running: readonly ChatModelInfo[] | null = null,
): void {
  const refusal = pickRefusal(providers, provider, picked, running)
  if (refusal !== null) throw new Error(refusal)
}
