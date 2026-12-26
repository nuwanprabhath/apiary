/** Every agent Apiary can run, one descriptor each, and the words made from them. */
import { PROVIDER_IDS, type ProviderId, type SessionProvider } from '../domain/ids'
import { CAN_NOTHING, NOT_READY_TEXT, type ProviderCapabilities } from '../domain/provider'
import { OUTPUT_ONLY, type ScreenProfile } from '../screenProfiles'
import { antigravity } from './antigravity'
import { claude } from './claude'
import { codex } from './codex'
import { opencode } from './opencode'
import type { AgentBadge, ProviderDescriptor } from './types'

export type { AgentBadge, BadgeOutline, OverrideKey, ProviderDescriptor, ProviderField } from './types'

/** Closed: an id with no descriptor does not compile. */
export const PROVIDERS: Record<ProviderId, ProviderDescriptor> = { claude, antigravity, codex, opencode }

/** One value per provider, made from its descriptor. */
export const byProvider = <T>(of: (provider: ProviderDescriptor) => T): Record<ProviderId, T> =>
  Object.fromEntries(PROVIDER_IDS.map((id) => [id, of(PROVIDERS[id])])) as Record<ProviderId, T>

/** The name and badge of whoever a stored session is with. */
export const agentText = (provider: SessionProvider): { label: string; badge: AgentBadge } => (provider === 'unknown'
  ? { label: 'Unknown agent', badge: { letters: '?', outline: 'dashed' } }
  : { label: PROVIDERS[provider].text.label, badge: PROVIDERS[provider].badge })

/** What can be done with a stored session: nothing with one of an agent this Apiary does not know. */
export const capabilitiesOf = (provider: SessionProvider): ProviderCapabilities =>
  (provider === 'unknown' ? CAN_NOTHING : PROVIDERS[provider].capabilities)

/** Whether a session can be forked, in a chat or a terminal. */
export const canFork = ({ chat, terminal }: ProviderCapabilities): boolean => chat?.fork === true || terminal?.fork === true

/** Whether a session is read from files its own program writes, also in a terminal; else Apiary keeps a copy, written when its chat runs or loads. */
export const keepsOwnFiles = (provider: SessionProvider): boolean => provider !== 'unknown' && PROVIDERS[provider].text.historyFolder !== null

/** Whether Claude's helpers may read its sessions with nothing asked first. */
export const helpersReadFreely = (provider: SessionProvider): boolean => provider !== 'unknown' && PROVIDERS[provider].helpersRead === 'free'

export const screenProfile = (provider: SessionProvider): ScreenProfile => (provider === 'unknown' ? OUTPUT_ONLY : PROVIDERS[provider].screen)

/** Brings a provider's program up to date, typed in a terminal. Null when Apiary knows none: the person updates it the way it was installed. */
export function updateCommand(id: ProviderId): string | null {
  const { command, update } = PROVIDERS[id].text
  return update === null ? null : `${command} ${update}`
}

/** What to do about a program that is too old, up to the full stop. */
export function updateAsk(id: ProviderId): string {
  const command = updateCommand(id)
  return command === null ? `Update ${PROVIDERS[id].text.label} the way you installed it, then try again.` : `Run ${command} in a terminal, then try again.`
}

/** Where in Settings a person finds everything about one agent. */
export const agentPlace = (id: ProviderId): string => `Settings → ${PROVIDERS[id].text.label}`

/** Why an agent cannot be started, and where to put that right when it is a matter of Settings. */
export function notReadyText(id: ProviderId, why: keyof typeof NOT_READY_TEXT): string {
  const inSettings = why === 'off' || why === 'too-old'
  return `${PROVIDERS[id].text.label} ${NOT_READY_TEXT[why]}${inSettings ? ` in ${agentPlace(id)}` : ''}`
}

/** What a signed-out provider does when started. */
export const signInAsk = (id: ProviderId): string => `${PROVIDERS[id].text.command} will ask you to sign in`

/** A chat's error when its agent has lost the conversation; the chat offers a new session for it. */
export const conversationGoneText = (id: ProviderId): string => `${PROVIDERS[id].text.command} no longer has this conversation. Continue in a new session.`

/** The title of a chat a switch made. One that was switched before keeps only its own words. */
export function switchedTitle(from: ProviderId, to: ProviderId, title: string): string {
  const letters = byProvider(({ badge }) => badge.letters)
  const before = new RegExp(`^(?:${Object.values(letters).join('|')}) to \\w\\w switch: `)
  return `${letters[from]} to ${letters[to]} switch: ${title.replace(before, '')}`
}
