import type { ProviderBusy } from '../domain/busyAnimation'
import type { ChatModelInfo } from '../domain/chat'
import type { ProviderId } from '../domain/ids'
import type { PrivacyFeature } from '../domain/privacy'
import type { ProviderCapabilities } from '../domain/provider'
import type { ScreenProfile } from '../screenProfiles'

/** Badges differ in outline because colour means status here. `dashed` is an agent this build does not know. */
export type BadgeOutline = 'square' | 'circle' | 'hexagon' | 'shield' | 'dashed'

export interface AgentBadge {
  /** Two characters for every provider: the titles of switched chats contain them. No vendor logo. */
  letters: string
  outline: BadgeOutline
}

/** The choices made for all agents that one agent can have its own answer to. */
export type OverrideKey = 'openAs' | 'newInChat' | 'autoContinue'

/** A row on an agent's page in Settings. The page and its search entries are drawn from these, each only while the agent can do it. */
export type ProviderField =
  /** Where its program is; `help` is said under the path. */
  | { kind: 'program'; help: string }
  | { kind: 'model' }
  /** The permission mode its chats start in; `own` says which one that is when none is chosen, after "Its own default: ". */
  | { kind: 'mode'; own: string }
  /** Its own answer to a choice made for all agents. */
  | { kind: 'override'; key: OverrideKey }
  | { kind: 'startMenus' }
  | { kind: 'accounts' }
  /**
   * The status bar's usage meter, which is a plugin. `consent` is what holds it in privacy mode; null:
   * it asks whenever it is on, and Settings → Privacy says so beside the agent's own sessions.
   */
  | { kind: 'meter'; pluginId: string; consent: PrivacyFeature | null }
  /** Whether Claude's helpers may read its sessions, which is answered in Settings → Privacy. */
  | { kind: 'helpersRead' }

/** What both sides of the app know of one agent before its program has said anything. What it does is in `src/main/providers/`. */
export interface ProviderDescriptor {
  id: ProviderId
  /** `preview`: written from documentation with no live check. It can be switched on like a released one, and says so on screen. */
  status: 'released' | 'preview'
  text: {
    /** In sentences and menus. */
    label: string
    /** Its own program, where the words name that and not who answers. */
    product: string
    /** The program as typed in a terminal. */
    command: string
    /** The words that update it, after `command`; null when that depends on how it was installed. */
    update: string | null
    /** Who receives what is typed to it. */
    recipient: string
    /** Who receives the text, and what else switching it on means. */
    about: string
    /** The folder a person can find its conversations in; null where only the program can open them, so that Apiary keeps a copy. */
    historyFolder: string | null
  }
  badge: AgentBadge
  /** What a person may type in the settings search to find it. */
  searchWords: readonly string[]
  /** It cannot be switched off. */
  alwaysOn: boolean
  /** The oldest version of its program that is safe to run. */
  minimumVersion: string | null
  /** Models that can be picked before the program has said; empty when only it can say. */
  knownModels: readonly ChatModelInfo[]
  modelId: {
    /** The ids it takes without having listed them; a default model saved in the settings must look like this too. */
    pattern: RegExp
    /** One it listed must look like that as well, because its id reaches a command line. */
    strict: boolean
  }
  /** What the person must agree to before Claude's helpers read its sessions; `free`: nothing. null: they never may. */
  helpersRead: 'free' | PrivacyFeature | null
  /** The most it can do. */
  capabilities: ProviderCapabilities
  /** How its terminal screen is read. */
  screen: ScreenProfile
  /** How its chat looks at work. */
  busy: ProviderBusy
  /** The rows of its page in Settings, in order. */
  fields: readonly ProviderField[]
}
