/**
 * What each provider of sessions can do, and what crosses to the renderer about it. A capability is
 * declared per provider and surface; run time may only narrow it. One that nothing reads stops nobody,
 * so a new one comes with the code that asks it.
 */
import { isRecord } from '../guards'
import type { Guard } from '../ipc/guards'
import type { ChatEffort, ChatModelInfo, ChatPermissionMode } from './chat'
import { isProviderId, PROVIDER_IDS, type ProviderId, type SessionId } from './ids'
import type { NewSessionInfo } from './session'

export interface TerminalCapabilities {
  fork: boolean
  /** Apiary can type `/rename` into it. */
  rename: boolean
  /** Playbooks and the escalate tool reach it. */
  playbooks: boolean
  /** Ctrl+Z needs the suspend warning. */
  suspendGuard: boolean
}

export interface ChatCapabilities {
  fork: boolean
  sendNow: boolean
  permissionModes: readonly ChatPermissionMode[]
  efforts: readonly ChatEffort[]
  models: boolean
  mcpCard: boolean
  aside: boolean
  login: boolean
  playbooks: boolean
  reload: boolean
}

export interface SessionCapabilities {
  import: boolean
  move: boolean
  /** Sent by an OS job with Apiary closed, only while it is open, or not at all. */
  schedule: 'always' | 'while-open' | 'never'
  /** One conversation can move between terminal and chat. Never both at once. */
  changeSurface: boolean
}

export interface AccountCapabilities {
  customConfigDir: boolean
  signInToken: boolean
  usageMeter: boolean
  /** Usage-limit resets can be read, so auto-continue works. */
  limitReset: boolean
}

/** `null` means the surface does not exist for this provider. */
export interface ProviderCapabilities {
  terminal: TerminalCapabilities | null
  chat: ChatCapabilities | null
  sessions: SessionCapabilities
  accounts: AccountCapabilities
  /** Tool blocking, hooks and replay marks are proven: a proactive resident may run on it. */
  residents: boolean
}

export type ProviderReadiness = 'ready' | 'off' | 'not-found' | 'signed-out' | 'not-available'
/**
 * `signed-out` is only what was last seen: a person signs in in the program's own terminal, which
 * Apiary does not hear of, so it never stops a start.
 */
export function canStart(readiness: ProviderReadiness): readiness is 'ready' | 'signed-out' {
  return readiness === 'ready' || readiness === 'signed-out'
}

/** Why a provider cannot be started, after its name. */
export const NOT_READY_TEXT: Record<Exclude<ProviderReadiness, 'ready' | 'signed-out'>, string> = {
  off: 'is switched off in Settings → Providers',
  'not-found': 'was not found',
  'not-available': 'is not available',
}

export interface ProviderInfo {
  id: ProviderId
  enabled: boolean
  readiness: ProviderReadiness
  version: string | null
  /** The static table, narrowed by what the CLI reported. Only the model list is filled in at run time. */
  capabilities: ProviderCapabilities
  /** Models it offered last time; null until it has said. */
  models: readonly ChatModelInfo[] | null
}

export interface ProvidersState {
  defaultProvider: ProviderId
  providers: readonly ProviderInfo[]
}

/** Providers a person can switch on. One is added only once all its parts are complete. */
export const RELEASED_PROVIDERS: readonly ProviderId[] = ['claude', 'antigravity']
/** Who runs themes, pets, summaries and `/btw`; and who runs the residents. */
export const UTILITY_PROVIDER: ProviderId = 'claude'
export const ASSISTANT_PROVIDER: ProviderId = 'claude'

/** How a new session starts. A missing field means the person's default. */
export interface SessionStart {
  provider?: ProviderId
  surface?: 'terminal' | 'chat'
}
export const isSessionStart: Guard<SessionStart> = (v): v is SessionStart =>
  isRecord(v)
  && (v.provider === undefined || isProviderId(v.provider))
  && (v.surface === undefined || v.surface === 'terminal' || v.surface === 'chat')

export const HANDOVER_MAX_CHARS = 120_000
/** Ends every note, so the new agent does not start work before the person speaks; the chat folds a note by it. */
export const HANDOVER_CLOSING_LINE = 'Say in one or two sentences where things stand, then wait. Change nothing yet.'
/** A chat's error when its agent has lost the conversation; the chat offers a new session for it. */
export const CONVERSATION_GONE_TEXT = 'agy no longer has this conversation. Continue in a new session.'
/** Shown on first opening a conversation Apiary never ran a chat for. */
export const OUTSIDE_CONVERSATION_TEXT = 'Apiary cannot tell whether this is still open elsewhere. Using it in two places at once loses messages.'

/** What the popup confirms. */
export interface ProviderSwitch {
  provider: ProviderId
  /** The text as the person left it; null starts the new session empty. */
  handover: string | null
  /** Whose name the popup showed as the receiver. Main refuses a switch without it. */
  agreedRecipient: ProviderId
  /** The old session was still working and the person chose to stop it. */
  stopOld: boolean
}
export const isProviderSwitch: Guard<ProviderSwitch> = (v): v is ProviderSwitch =>
  isRecord(v) && isProviderId(v.provider) && v.agreedRecipient === v.provider && typeof v.stopOld === 'boolean'
  && (v.handover === null || (typeof v.handover === 'string' && v.handover.length <= HANDOVER_MAX_CHARS))

/** Made on this machine at once, so the popup never opens empty. */
export interface HandoverDraft {
  from: SessionId
  text: string
  /** How much of the conversation the text carries; null when nothing was said, as far as is known. */
  carried: 'whole' | 'shortened' | null
  /** The old provider can be asked for a better note; null when it cannot, with the reason to show. */
  writer: ProviderId | null
  noWriterReason: HandoverFailure | null
}
export type HandoverFailure = 'unsupported' | 'off' | 'signed-out' | 'limit' | 'offline' | 'timeout' | 'cancelled' | 'failed'
/** The new session, and the note when it could not be delivered. */
export interface SwitchResult {
  session: NewSessionInfo
  unsentNote: string | null
  error: string | null
}
export type HandoverNote = { ok: true; text: string } | { ok: false; reason: HandoverFailure }

/** One limit of one provider, as its own command reports it. */
export interface UsageWindow {
  /** A model group, when limits differ by model. */
  group: string | null
  label: string
  usedPercent: number
  resetsAtMs: number | null
}
export interface ProviderUsage {
  windows: readonly UsageWindow[]
  fetchedAtMs: number
}

export interface ProviderText {
  /** In sentences and menus. */
  label: string
  /** On a badge; no vendor logo. */
  badge: string
  /** Who receives what is typed to it. */
  recipient: string
  /** Its program, as typed in a terminal. */
  command: string
}
export const PROVIDER_TEXT: Record<ProviderId, ProviderText> = {
  claude: { label: 'Claude', badge: 'CC', recipient: 'Anthropic', command: 'claude' },
  antigravity: { label: 'Antigravity', badge: 'AG', recipient: 'Google', command: 'agy' },
  codex: { label: 'Codex', badge: 'CX', recipient: 'OpenAI', command: 'codex' },
}

const SWITCHED_TITLE = new RegExp(`^(?:${PROVIDER_IDS.map((id) => PROVIDER_TEXT[id].badge).join('|')}) to \\w\\w switch: `)
/** The title of a chat a switch made. One that was switched before keeps only its own words. */
export const switchedTitle = (from: ProviderId, to: ProviderId, title: string): string =>
  `${PROVIDER_TEXT[from].badge} to ${PROVIDER_TEXT[to].badge} switch: ${title.replace(SWITCHED_TITLE, '')}`

/** What a signed-out provider does when started. */
export const signInAsk = (id: ProviderId): string => `${PROVIDER_TEXT[id].command} will ask you to sign in`

const NO_ACCOUNTS: AccountCapabilities = { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false }

export const PROVIDER_CAPABILITIES: Record<ProviderId, ProviderCapabilities> = {
  claude: {
    terminal: { fork: true, rename: true, playbooks: true, suspendGuard: true },
    chat: {
      fork: true, sendNow: true, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'], models: true,
      mcpCard: true, aside: true, login: true, playbooks: true, reload: true,
    },
    sessions: { import: true, move: true, schedule: 'always', changeSurface: true },
    accounts: { customConfigDir: true, signInToken: true, usageMeter: true, limitReset: true },
    residents: true,
  },
  antigravity: {
    terminal: { fork: false, rename: false, playbooks: false, suspendGuard: false },
    chat: {
      fork: false, sendNow: false, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: ['low', 'medium', 'high', 'xhigh'], models: true,
      mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { ...NO_ACCOUNTS, usageMeter: true },
    residents: false,
  },
  codex: {
    terminal: null,
    chat: null,
    sessions: { import: false, move: false, schedule: 'never', changeSurface: false },
    accounts: NO_ACCOUNTS,
    residents: false,
  },
}

/** Whether a session of this provider can be forked, in a chat or a terminal. */
export function canFork(provider: ProviderId): boolean {
  const { chat, terminal } = PROVIDER_CAPABILITIES[provider]
  return chat?.fork === true || terminal?.fork === true
}
