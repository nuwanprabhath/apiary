/**
 * What a provider of sessions can do, and what crosses to the renderer about it; each one's own answers
 * are in `shared/providers/`. A capability is declared per provider and surface; run time may only narrow
 * it. One that nothing reads stops nobody, so a new one comes with the code that asks it.
 */
import { isRecord } from '../guards'
import type { Guard } from '../ipc/guards'
import type { ChatEffort, ChatModelInfo, ChatPermissionMode } from './chat'
import { isProviderId, type ProviderId, type SessionId } from './ids'
import type { NewSessionInfo } from './session'

export interface TerminalCapabilities {
  fork: boolean
  /** Playbooks and the escalate tool reach it. */
  playbooks: boolean
  /** Ctrl+Z needs the suspend warning. */
  suspendGuard: boolean
  /** Apiary can type `/rename` into it. */
  renameCommand: boolean
  /** What is typed in its message box can be read from the screen, and so carried over to the chat box. */
  readsTypedInput: boolean
  /** What Apiary can type after `/model`; null when it has no such command. */
  modelCommand: readonly string[] | null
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
  /** Its program can list the sessions it has. */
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
  /** Whether a session can be held to restrictions; one that has any is not started on `none`. */
  policy: 'enforced' | 'none'
  /** Hooks and replay marks are proven: Apiary's own work (a proactive resident, an investigation) may run on it. */
  residents: boolean
}

/** `checking`: its program is being looked for. */
export type ProviderReadiness = 'checking' | 'ready' | 'off' | 'not-found' | 'too-old' | 'signed-out' | 'not-available'
/**
 * `signed-out` is only what was last seen: a person signs in in the program's own terminal, which
 * Apiary does not hear of, so it never stops a start. Nor does `checking`: a start finds out for itself.
 */
export type StartableReadiness = 'checking' | 'ready' | 'signed-out'
export function canStart(readiness: ProviderReadiness): readiness is StartableReadiness {
  return readiness === 'checking' || readiness === 'ready' || readiness === 'signed-out'
}

/** Why a provider cannot be started, after its name. `notReadyText` in `shared/providers/` says where to put it right too. */
export const NOT_READY_TEXT: Record<Exclude<ProviderReadiness, StartableReadiness>, string> = {
  off: 'is switched off',
  'not-found': 'was not found',
  'too-old': 'is too old. Update it, then press Check',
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

/** Who runs themes, pets, summaries and `/btw`; and who runs the residents. */
export const UTILITY_PROVIDER: ProviderId = 'claude'
export const ASSISTANT_PROVIDER: ProviderId = 'claude'

/**
 * Why there is no reading of an agent's short limit: its meter is off, privacy mode holds it, there is no program to ask,
 * one too old to say, nobody signed in, or it was asked and said nothing.
 */
export type UsageGap = 'meter-off' | 'held' | 'not-found' | 'too-old' | 'signed-out' | 'not-reported'

/** Whose a session with no record of it is: one of the only agent there was before Apiary ran others. */
export const UNRECORDED_PROVIDER: ProviderId = 'claude'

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

/** Why nothing can be started on a session of an agent only a newer Apiary knows. */
export const UNKNOWN_AGENT_TEXT = 'This session is from an agent this Apiary does not know. Update Apiary to continue it.'

/** An agent nothing can be done with here. */
export const CAN_NOTHING: ProviderCapabilities = {
  terminal: null,
  chat: null,
  sessions: { import: false, move: false, schedule: 'never', changeSurface: false },
  accounts: { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false },
  policy: 'none',
  residents: false,
}
