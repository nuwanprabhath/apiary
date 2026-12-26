import type { ForgeRefDetails } from '@shared/domain/forgeRef'
import type { AppWindowInfo } from '@shared/domain/appWindows'
import type { McpServer } from '@shared/domain/mcp'
/**
 * The fake bridge's types: what it is built from (`FakeOptions`), the mutable state behind it
 * (`FakeState`), and the small `Env` every area of the fake is handed. See `../fakeApiary.ts`.
 */
import type { StatusBarItem, StatusBarPanel } from '@shared/domain/statusBar'
import type {
  ActiveTabPayload, ApiaryApi, AppSettingsPayload, LogStatusPayload, PluginBarItemPayload, PluginInfoPayload, ThemeState,
  UpdateStatusPayload,
} from '@shared/api'
import type { GitTarget } from '@shared/domain/git'
import type { RepoWebLocation } from '@shared/mentions/repoWebLocation'
import type { RemoteClientInfo, RemoteHost, RemoteServerState, RemoteStatus } from '@shared/domain/remote'
import type { ChatState, TerminalBusy } from '@shared/domain/chat'
import type { BackgroundTaskModel, BackgroundTaskOutput } from '@shared/backgroundTasks'
import type { EventKey, PayloadOf } from '@shared/ipc/contract'
import type { LibraryPatch, LibrarySnapshot } from '@shared/libraryState'
import type { AccountsState } from '@shared/domain/accounts'
import type { SlackStatus } from '@shared/domain/slack'
import type { HistorySuggestion, ProactiveState } from '@shared/domain/proactive'
import type { ScheduleDefault, SchedulesState } from '@shared/domain/schedule'
import type { Playbook } from '@shared/playbooks/types'
import type { ResidentAttention, ResidentMessage, ResidentPending, ResidentProgress, ResidentPermissionRequest, ResidentRefusal } from '@shared/domain/residents'
import type { TicketList } from '@shared/domain/residentTickets'
import type { PetSpec } from '@shared/pets/spec'
import type { PetsState } from '@shared/pets/state'
import type { ProviderId, TerminalRef, SessionProvider } from '@shared/domain/ids'
import type { SessionStart } from '@shared/domain/provider'
import type { ProgramReport } from './providers'
import type { FolderWorktree, GitRefs, NewSessionInfo, TranscriptMessage } from '@shared/types'

export interface FakeSession {
  sessionId: string
  title: string
  /** The project (folder) the session is filed under — one of `FakeProject.path`. */
  projectPath: string
  gitBranch?: string | null
  lastActiveAtMs?: number | null
  isLive?: boolean
  cwdExists?: boolean
  note?: string | null
  /** Oldest first. Defaults to a two-message exchange like the e2e fixture's. */
  messages?: TranscriptMessage[]
  /** Text only its agent has, as after an erase: a person opening the session loads it. */
  agentKeeps?: TranscriptMessage[]
  /** Claude when not said; `unknown` is a newer Apiary's agent, which nothing here may start. */
  provider?: SessionProvider
  /** The session this one was switched from. */
  continuedFrom?: string
}

export interface FakeProject {
  path: string
  label: string
  branch: string | null
  isWorktree?: boolean
  /** The repository this one is a worktree of, when it is one. */
  parent?: string
  /** Not a git repository: every git call on it fails or answers nothing, as in main. */
  notRepo?: boolean
  /** The repository's page on GitHub or GitLab, as main would read it from `origin`; none by default. */
  webLocation?: RepoWebLocation
  /** Bookkeeping of the fake itself: it started with a branch to show, so the tree keeps showing one. */
  tracked?: boolean
  /** Bookkeeping of the fake itself: a ref is checked out rather than a branch. */
  detached?: boolean
}

/** sudo on the machine an update installs on: the password it wants (null: none), and an install failure to report. */
export interface FakeSudo {
  password: string | null
  failure: string | null
}

export interface FakeOptions {
  projects?: FakeProject[]
  sessions?: FakeSession[]
  /** Which sessions start imported: all of them (the default, like the e2e specs after `importAll`), or none. */
  imported?: 'all' | 'none'
  settings?: Partial<AppSettingsPayload>
  /** Main's library state (pins, groups, chat settings); the rest are defaults. Counts as seeded. */
  library?: LibraryPatch
  /** Whether main's library state has been seeded. Default: true when `library` is given, else false. */
  librarySeeded?: boolean
  update?: Partial<UpdateStatusPayload>
  /** The newest release the update feed offers; defaults to `update.availableVersion`, else none. */
  updateFeed?: string | null
  /** What sudo does on the update's machine. Default: no password needed, and the install works. */
  updateSudo?: Partial<FakeSudo>
  plugins?: PluginInfoPayload[]
  pluginBar?: PluginBarItemPayload[]
  refs?: Partial<GitRefs>
  /** Branches that track an upstream. Default: none. */
  upstream?: string[]
  vsCode?: boolean
  /** What `listWorktrees` answers, by folder path. A folder with no entry has the other worktrees of its repository. */
  worktrees?: Record<string, FolderWorktree[]>
  /** What `forgeRefDetails` answers for an issue or merge request link, matched by kind and number. Default: none. */
  forgeRefs?: ForgeRefDetails[]
  /** The status bar's items. Default: none (the real Claude usage plugin reads a network). */
  statusBar?: StatusBarItem[]
  /** The dashboard `statusBarPanel` answers for any item. */
  statusBarPanel?: StatusBarPanel | null
  /** The folder the native picker answers with; null when it is dismissed. Default `/fixture/picked`. */
  pickedFolder?: string | null
  /** Main's scheduled messages and notices. Default: none, with OS jobs available. */
  schedules?: Partial<SchedulesState>
  /** What `scheduleDefault` answers for a known session. Default: an hour from now. */
  scheduleDefault?: ScheduleDefault | null
  /** Main's playbooks. Default: none. */
  playbooks?: Playbook[]
  /** Where a playbook with no projects of its own applies. Default: none. */
  playbookDefaults?: string[]
  /** Main's Slack connection. Default: not set up, on a machine with a keychain. */
  slack?: Partial<SlackStatus>
  /** Main's proactive Regent state. Default: off, nothing to show. */
  proactive?: Partial<ProactiveState>
  /** What a history scan finds. Default: nothing. */
  historyScan?: HistorySuggestion[]
  /** The scan waits until cancelled. */
  historyScanHeld?: boolean
  /** The scan refuses with this sentence. */
  historyScanRefusal?: string
}

export interface FakeCall { name: string; args: unknown[] }

export type FakeApiary = ApiaryApi & {
  /** Every call the renderer made, in order. */
  calls: FakeCall[]
  /** The arguments of each call to `name`. */
  callsTo(name: keyof ApiaryApi): unknown[][]
  /** Replaces part of main's proactive Regent state and tells every window, as main does after a change. */
  seedProactive(state: Partial<ProactiveState>): void
  /** Fires one of the `on…` subscriptions, as the main process would, with that event's payload type. */
  emit<K extends FakeEvent>(event: K, ...args: PayloadOf<K>): void
  /** Replace what a method does, for one test (a rejection, a slow answer, a different result). */
  override<K extends keyof ApiaryApi>(name: K, impl: ApiaryApi[K]): void
  /** Undo `override`: the method does what the fake does again (calls already in flight keep theirs). */
  restore(name: keyof ApiaryApi): void
  /** The mutable state behind the fake — sessions, settings, refs — for arranging a test. */
  state: FakeState
}

/** Every event of the contract, so a new one is emittable the moment it exists. */
export type FakeEvent = EventKey

/** How far a branch is from its upstream; `pending` is on the remote but not yet fetched. */
export interface Tracking { upstream: boolean; ahead: number; behind: number; pending: number }

export interface FakeState {
  /** Hosts `remoteConnect` was asked for, in order. */
  remoteConnects: string[]
  /** The pairing code each `remoteConnect` was given (undefined when none), in order. */
  remoteConnectPairings: (string | undefined)[]
  /** The home machines connected to this one (the work machine's view), and how often "Disconnect all" ran. */
  remoteClients: RemoteClientInfo[]
  /** What `remoteServerState` answers (the work machine's own server). */
  remoteServerState: RemoteServerState
  remoteDisconnects: number
  /** What `remoteStatusNow` answers: the last `remoteStatus` this window was sent (null: none). */
  remoteStatus: RemoteStatus | null
  /** This machine's pairing code as shown (`XXXX-XXXX`); `remotePairingNew` replaces it. */
  remotePairingCode: string
  /** Codes `remotePairingNew` hands out first, in order; once empty it draws a fresh one each time. */
  remoteNextPairingCodes: string[]
  /** When set, `remoteConnect` fails with this message (main's words for an ssh or Apiary refusal). */
  remoteConnectError: string | null
  /** Hosts `remoteStartAndConnect` was asked for, in order. */
  remoteStarts: string[]
  /** Hosts `remoteForgetHost` was asked to remove, in order. */
  remoteForgotten: string[]
  /** When set, `remoteStartAndConnect` fails with this message. */
  remoteStartError: string | null
  /** What `remoteHosts` lists. A probe or a connect updates it and announces it, as main does. */
  remoteHosts: RemoteHost[]
  /**
   * What a probe of each host finds (`remoteHosts(true)`, `remoteStartAndConnect`). A host with no
   * entry is never probed: the fake has no ssh to wait for, so a test emits that result itself.
   */
  remoteProbes: Record<string, { status: RemoteHost['status']; detail?: string }>
  /** When set, decides whether a connect to `host` fails, and with what message; null: it works. */
  remoteConnectRule: ((host: string, pairing: string | undefined) => string | null) | null
  /** The `probe` argument of each `remoteHosts` call, in order. */
  remoteHostProbes: boolean[]
  projects: FakeProject[]
  sessions: FakeSession[]
  /** Sessions on disk since the last scan: `refresh` finds them, into folders already imported. */
  unscanned: FakeSession[]
  imported: Set<string>
  /** Removed from the tree (main archives; the session stays discovered and imported). */
  archived: Set<string>
  settings: AppSettingsPayload
  /** Main's `library-state.json` (`shared/libraryState.ts`). */
  library: LibrarySnapshot
  /** Main's Claude accounts (`accounts.json`) and which account each session was recorded under. */
  accounts: AccountsState
  sessionAccounts: Map<string, string>
  schedules: SchedulesState
  scheduleDefault: ScheduleDefault | null
  slack: SlackStatus
  proactive: ProactiveState
  /** What "Learn from my history" finds next; held until kept. */
  historyScan: HistorySuggestion[]
  historyScanHeld: boolean
  historyScanRefusal: string | null
  /** Main's playbooks, and the sessions that followed each (by playbook id). */
  playbooks: Playbook[]
  playbookFollows: Map<string, { sessionId: string; at: string }[]>
  /** The default projects (`playbooksDefaultProjects`). */
  playbookDefaults: string[]
  /** Per session: its GitLab project and whether its claude got playbooks (`playbooksSessionInfo`). Default: none. */
  playbookSessions: Map<string, { project: string | null; launchedWith: boolean }>
  /** The sessions whose playbooks are paused. */
  playbooksPaused: Set<string>
  /** The schedules "Send now" sent, in order. */
  scheduleSent: string[]
  /** Each resident's chat (`residentHistory`), and the residents answering now. */
  residentHistory: Map<string, ResidentMessage[]>
  residentBusy: Set<string>
  /** What a busy resident says it is doing (main's tool-use words); unset, "Writing". */
  residentActivity: Map<string, string>
  /** Residents whose turns and commands a test holds: each one's ending waits in its list until the test calls it. */
  residentHeld: Map<string, (() => void)[]>
  /** When each resident's cycle is next due, as main's timer would say. */
  residentNextCycle: Map<string, number>
  /** What a resident flagged for the user (`set_attention`), until `residentSeen`. */
  residentAttention: Map<string, ResidentAttention>
  /** What waits on the user to finish (the MR desk's unpublished drafts), as main's check found it. */
  residentPending: Map<string, ResidentPending>
  /** A resident's refused or failed tool calls, as its chat counted them. */
  residentRefusals: Map<string, ResidentRefusal[]>
  /** Each resident's ticket list as its kind's program would answer it; absent is none yet. */
  residentTickets: Map<string, TicketList>
  /** How far a working resident's long step has got, as its kind's `progress` would read it. */
  residentProgress: Map<string, ResidentProgress>
  /** Tool uses each resident waits on, oldest first; a test puts them here, an answer removes one. */
  residentPermissions: Map<string, ResidentPermissionRequest[]>
  /** What main's folder dialog answers for `residentPickFolder` (null: cancelled). */
  residentFolder: string | null
  theme: ThemeState
  refs: GitRefs
  /** Per branch name: whether it tracks an upstream, and how far ahead and behind it is. */
  tracking: Map<string, Tracking>
  update: UpdateStatusPayload
  /** The newest release the update feed offers, or none. */
  updateFeed: string | null
  updateSudo: FakeSudo
  plugins: PluginInfoPayload[]
  pluginBar: PluginBarItemPayload[]
  /** Every window's open tabs, this window's first. */
  tabs: ActiveTabPayload[]
  log: LogStatusPayload
  vsCode: boolean
  worktrees: Record<string, FolderWorktree[]>
  forgeRefs: ForgeRefDetails[]
  /** Worktree paths `listWorktrees` has answered with: main then accepts a session there (`rememberWorktree`). */
  listedWorktrees: Set<string>
  statusBar: StatusBarItem[]
  /** Chat mode, by session id: what `chatState` answers and the `chat*` calls change. */
  chats: Map<string, ChatState>
  /** This machine's Apiary windows (`appWindows`); this one alone unless a test adds more. */
  appWindows: AppWindowInfo[]
  /** What `appWindowPreview` shows of a window, by number; the loopback's picture when absent. */
  appWindowPictures: Map<number, string>
  /** Every chat's MCP servers (`chatMcp`), as `tests/fixtures/fake-claude-chat.mjs` starts them. */
  mcpServers: McpServer[]
  /** What `backgroundTaskOutput` answers, by `<sessionId>:<taskId>`; not available when absent. */
  taskOutputs: Map<string, BackgroundTaskOutput>
  /** What `backgroundTaskModel` answers, by `<sessionId>:<taskId>`; all null when absent. */
  taskModels: Map<string, BackgroundTaskModel>
  /** The width this window last said its panes need (`requireWindowWidth`); null before it said. A
   *  real window is widened to it, so the UI scenarios widen the viewport the same way. */
  requiredWindowWidth: number | null
  /** How many times this window confirmed its close (`windowCloseConfirm`). */
  windowCloseConfirms: number
  /** How many times this window closed without asking (`Bridge.outside.clickWindowClose`). */
  windowsClosedAtOnce: number
  /** Sessions whose chat this window has attached (`chatAttach`); `chatChanged` goes only to those. */
  chatAttached: Set<string>
  /** What `terminalBusy` answers, by session id; not busy when absent. */
  terminalBusy: Map<string, TerminalBusy>
  /** What each provider's program on this machine is, found by the next look for it. */
  programs: Record<ProviderId, ProgramReport>
  /** What main last saw of each program (`providersState`). */
  providerReports: Partial<Record<ProviderId, ProgramReport>>
  /** Why a running terminal refuses what `sendPrompt` types (a question is open there); null when it takes it. */
  promptRefusal: string | null
  /** Sessions `resume` started in a terminal, which `sendPrompt` can then type into. */
  resumed: Set<string>
  /** Agents with a program outside Apiary that does not say which conversation it has open (`mayBeOpenElsewhere`). */
  unnamedPrograms: Set<ProviderId>
  /** Why main cannot tell whether a session runs elsewhere, which Remove and Move then ask about; null when it can. */
  notChecked: string | null
  /** Sessions the person opened beside the other process that has them ("Open anyway"). */
  openedBeside: Set<string>
  statusBarPanel: StatusBarPanel | null
  /** Pets: what `petsState` answers; the pet calls change it and emit `petsChanged`. */
  pets: PetsState
  /** What `petChat` answers. */
  petReply: string
  /** What `petClaudeActions` reports for each session key, and what `petComment` answers. */
  petActions: Record<string, string>
  petComment: string | null
  /** The pet in the file the user last exported to (and `petImport` reads); null before any export. */
  petFile: PetSpec | null
  /** Where main's cursor is when a pet is released outside this window: another window's number and the
   *  point in its own coordinates, or null for over no other Apiary window (the default). */
  petDropTarget: { window: number; x: number; y: number } | null
  /** The folder the native picker answers with; null when it is dismissed. */
  pickedFolder: string | null
  /** Names in the fake home that are links leading outside it (`fake/folders.ts`). */
  homeLinks: Set<string>
  /** Pasted images, by the path `saveImage` answered with. */
  images: Map<string, string>
  /** The web addresses the app asked the operating system to open, in order. */
  opened: string[]
  /** The text the app asked the clipboard to hold, in order. */
  copied: string[]
  /** The HTML of each formatted copy, beside its text in `copied`. */
  copiedHtml: string[]
}

/** What the rest of the fake asks of its chats. */
export interface FakeChats {
  /** A new session's chat: listed at once, or (Claude's) from its first message, as its file is. */
  open: (session: FakeSession) => void
  /** What a switch records on the new session, listed or not yet. */
  link: (sessionId: string, patch: Pick<FakeSession, 'continuedFrom' | 'title'>) => void
  /** A message the agent takes and answers, ending its turn. */
  take: (sessionId: string, text: string) => void
  busy: (sessionId: string) => boolean
  stop: (sessionId: string) => Promise<void>
}

/** What each area of the fake is handed. */
export interface Env {
  state: FakeState
  emit: <K extends FakeEvent>(event: K, ...args: PayloadOf<K>) => void
  find: (id: string) => FakeSession | undefined
  /** Starts a session in `cwd`: a pending terminal, or a chat with its session. */
  newSession: (cwd: string, start?: SessionStart) => NewSessionInfo
  /** The pending terminals `newSession` has minted: the folder each was started in, and its provider. */
  pendingPtys: Map<string, string>
  ptyProviders: Map<string, ProviderId>
  /** The folder a git call acts on, when the app knows it. */
  projectOf: (target: GitTarget | TerminalRef) => FakeProject | undefined
}
