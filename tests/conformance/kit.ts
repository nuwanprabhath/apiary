/**
 * What the author of a provider supplies: a stand-in for its program that acts neutral steps in the program's own
 * format, and a statement, written by hand, of what the provider can do. The cases never name a provider: one that
 * would need to is missing a field here.
 */
import type { ActivityStatus } from '@shared/activity'
import type { ChatModel, ChatPermissionMode, EffortId } from '@shared/domain/chat'
import type { AccountId, ProviderId } from '@shared/domain/ids'
import type { ProviderCapabilities, UsageWindow } from '@shared/domain/provider'
import type { PrivacyFeature } from '@shared/domain/privacy'
import type { ProviderPrefsMap } from '@shared/settings/providers'
import type { AgentProvider } from '../../src/main/providers/agent'
import type { ProviderAdapter, ProviderContext } from '../../src/main/providers/types'
import type { ConformanceWorld } from './world'

export interface ToolCall { does: 'run' | 'edit' | 'read'; subject: string }

/** One thing the agent does in a turn; the stand-in turns it into the provider's own format. */
export type Step =
  | { say: string }
  | { think: string }
  | { tool: ToolCall; result: string; failed?: boolean }
  | { askPermission: ToolCall; offersAlways?: boolean; onAllow: Step[]; onDeny: Step[] }
  | { askQuestion: { text: string; choices: string[] } }
  /** Until the test releases it: nothing here waits on time. */
  | { hold: string }
  /** The usage limit. Where the program says when it lifts is the stand-in's to know: in the error, or in another answer. */
  | { limit: { resetsAtMs: number | null } }
  | { signedOut: true }
  | { crash: number }
  /** Something of a kind no reader knows. */
  | { unknownOutput: true }
  /** The turn ends for a reason no reader knows. */
  | { unknownEnd: true }

/** What the program was asked, in the same neutral words. */
export type Received =
  | { kind: 'start'; surface: 'chat' | 'terminal' | 'other'; pid: number; argv: string[]; env: Record<string, string>; cwd: string; /** Earlier ones still alive. */ beside: number[] }
  /** Which conversation the process is on. */
  | { kind: 'open'; conversation: string; fresh: boolean }
  | { kind: 'prompt'; text: string }
  | { kind: 'holding'; at: string }
  | { kind: 'permission'; answer: 'allow' | 'always' | 'deny' }
  | { kind: 'answer'; text: string }
  | { kind: 'mode'; mode: ChatPermissionMode }
  | { kind: 'model'; model: string }
  | { kind: 'effort'; effort: EffortId }
  | { kind: 'stop' }
  /** One answer about a conversation, asked of a run of its own that leaves no trace. */
  | { kind: 'asked'; conversation: string; text: string }
  /** A program that suspended itself was told to go on. */
  | { kind: 'continued' }
  /** It was started so that it may change nothing. */
  | { kind: 'restricted'; conversation: string }

export interface Behaviour {
  version?: string
  /** SIGTERM does not end it. */
  ignoresStop?: boolean
  /** It never answers. */
  silent?: boolean
  /** It fails when asked for its version. */
  broken?: boolean
}

export interface InstalledFake {
  binary: string
  /** The folder it shares with the test (`stage.mjs`). */
  stage: string
  /** The next turns, first to last. A prompt with none left is answered `Heard: <prompt>`. */
  script(turns: readonly Step[][]): void
  /** For the processes started from now on. */
  behave(change: Behaviour): void
  release(hold: string): void
  received(): readonly Received[]
  /** Anything the real program would refuse. Empty after every case. */
  complaints(): readonly string[]
}

export interface StoredConversation {
  id: string
  cwd: string
  title: string | null
  updatedAtMs: number
  turns: readonly { you: string; agent: string }[]
}

/** The parts of an adapter that may be null. */
export type AdapterPart = Exclude<keyof ProviderAdapter, 'id' | 'capabilities' | 'env' | 'screen' | 'probe' | 'seesProcesses' | 'runningIn'>

export interface AccountKit {
  /** Adds a second account, as a person would. */
  add(world: ConformanceWorld): Promise<AccountId>
  /** The account a process was started under. */
  of(start: Extract<Received, { kind: 'start' }>, world: ConformanceWorld): AccountId | null
}

export interface ProviderKit {
  id: ProviderId
  /** What a person is told it is called, in every refusal. */
  name: string
  /** Written out by hand, never imported: a changed table has to be changed here too. */
  declares: ProviderCapabilities
  /** Parts that are null on purpose, and why. */
  nullParts: Partial<Record<AdapterPart, string>>
  /** Only for a provider with no code in `src/`. */
  adapter?: (context: ProviderContext) => AgentProvider
  /** A person cannot switch it off. */
  alwaysOn: boolean
  /** Two versions: one that is fine, and one that is too old (null when any will do). */
  versions: { current: string | null; tooOld: string | null }
  install(dir: string): InstalledFake
  /** The settings that point Apiary at `binary`; null for a program nobody has set. */
  settings(before: ProviderSettingsPart, binary: string | null): ProviderSettingsPart
  /** Puts conversations where the provider keeps them. */
  store(fake: InstalledFake, home: string, conversations: readonly StoredConversation[]): void
  /** An id as its program gives them, for one it already had; a UUID when left out. */
  storedId?: string
  /** Its program no longer has a conversation, as after the person deleted it there. */
  lose(fake: InstalledFake, id: string, file: string): void
  /** Efforts only its models name, for an agent that declares none. */
  modelEfforts?: readonly EffortId[]
  /** What the person agrees to before Apiary's own helpers read its sessions; `free`: nothing. Null: they never may. */
  helpersRead: 'free' | PrivacyFeature | null
  /** A model it must refuse: one another agent lists or, where none does, an id no agent could have. */
  notItsModel: ChatModel
  /** Variables of other programs that its own must never see. */
  strangers: Readonly<Record<string, string>>
  /** Recorded screens, as printed to a terminal of 120 by 40, and what each must read as. Null: it has no terminal. */
  screens: readonly { name: string; printed: string; reads: ActivityStatus }[] | null
  /** What its stand-in reports, and how Apiary's meter reads it. */
  usage: { windows: readonly UsageWindow[]; read(world: ConformanceWorld): Promise<readonly UsageWindow[]> } | null
  accounts: AccountKit | null
  /** Its permission cards carry choices in its own words (`ChatPermissionRequest.options`), not only Apiary's buttons. */
  ownChoices?: true
  /** A refused permission ends the whole turn, not only the call. */
  refusalEndsTurn: boolean
  /** Its program hears of a chosen mode, model or effort with the next message, not before. */
  settingsGoWithAMessage?: true
  /** Whose the sign-in is: the program's own, each account's, or none is needed to start. */
  signIn: 'program' | 'account' | 'optional'
}

/** Apiary writes the session's file itself, from what the program says. */
export const writesItsFiles = (kit: ProviderKit): boolean => kit.nullParts.journal === undefined
/** Apiary asks its program for the text of a conversation. */
export const loadsText = (kit: ProviderKit): boolean => kit.nullParts.conversations === undefined
/** It sums up a session for another agent. */
export const writesNotes = (kit: ProviderKit): boolean => kit.nullParts.handover === undefined

export interface ProviderSettingsPart { providers: ProviderPrefsMap }
