/**
 * The one declarative IPC contract: every channel Apiary's renderer and main process
 * share, its wire name, its positional argument shape (as a runtime `Guard`) and its result type.
 * `CHANNELS`, `ApiaryApi` (the renderer's bridge type) and the main-side `Handlers`/`Listeners`
 * types used by `main/ipc/registrar.ts` are all *derived* from this map, so they cannot drift.
 *
 * The e2e harness stubs some channels directly (`tests/e2e/helpers.ts`) and `describeError` strips
 * `'apiary:…'` out of Electron's own error text (`renderer/errors.ts`). Do not rename a channel or
 * reorder its arguments here without checking both.
 *
 * Pure data plus guards, deliberately: the preload is sandboxed and must stay free of Node
 * imports, so nothing in this file (or `guards.ts`) may import `electron` or `node:*`.
 */
import {
  invoke, send, invokeLoose, sendLoose, event, sync, local,
} from './define'
import type { ApiOf, ArgsIn, EventKeys, InvokeKeys, LocalKeys, PayloadIn, ResultIn, SendKeys } from './api'

import { isMcpRequest, type McpAnswer, type McpRequest } from '../domain/mcp'
import type { AppWindowInfo } from '../domain/appWindows'
import { str, num, bool, any, obj, opaque, record, anyStr, opt, nullable, arr, tuple } from './guards'
import type { PtyId, SessionId, TerminalRef } from '../domain/ids'
import {
  isTabTransfer, isWindowLayoutReport, type TabTransfer, type ReportedTab, type WindowLayoutReport,
  type ActiveTabPayload,
} from '../domain/tabs'
import { isEditCommand, type ContextMenuRequest, type EditCommand } from '../domain/contextMenu'
import {
  isWorktreeCreateRequest, type GitTarget, type CheckoutOutcome, type FolderWorktree,
  type GitStatus, type GitRefs, type MrState, type WorktreeCreateOptions, type WorktreeCreateRequest,
} from '../domain/git'
import type { RepoWebLocation } from '../mentions/repoWebLocation'
import type { ForgeRefDetails } from '../domain/forgeRef'
import type { ProjectNode, DiscoveredSession, ResumeConflict, NewSessionInfo, TreeChange } from '../domain/session'
import type { TranscriptFindResult, TranscriptPage } from '../domain/transcript'
import type { BackgroundTaskModel, BackgroundTaskOutput } from '../backgroundTasks'
import type { BrowseView } from '../domain/folders'
import type { AppSettingsPayload } from '../domain/settings'
import { isLibraryPatch, type LibraryPatch, type LibrarySnapshot } from '../libraryState'
import { isAccountId, isAccountLabel, isSignInTokenOrNull, type AccountId, type AccountsState } from '../domain/accounts'
import type { HeapSnapshots, LogLevel, LogScope, LogStatusPayload, WindowMemory } from '../domain/log'
import { isInstallRequest, type InstallOutcome, type InstallRequest, type PrepareInstallResult, type UpdateStatusPayload } from '../domain/update'
import type { PluginInfoPayload, PluginBarItem as PluginBarItemPayload } from '../domain/plugins'
import type { PtySessionInfo, PtySnapshot } from '../domain/pty'
import type { StatusBarItem, StatusBarPanel } from '../domain/statusBar'
import {
  isBackgroundTaskId, isChatElicitationAnswer, type ChatDecision, type ChatElicitationAnswer, type ChatEffort, type ChatLifecycle, type ChatPush, type ChatModel,
  type ChatPermissionMode, type ChatState,
  type TerminalBusy, type AsideTurn,
} from '../domain/chat'
import type { AppMenuNode } from '../domain/windowChrome'
import type { ThemeSpec } from '../theme/spec'
import type { SavedTheme, ThemeOptions, ThemeGenerateResult, ThemeState } from '../theme/state'
import type { PetPatch, PetRecord, PetsState } from '../pets/state'
import type { VoiceContext } from '../pets/prompt'
import { isPetPatch, isVoiceContext } from '../pets/ipcGuards'
import type {
  ResidentConfig, ResidentKindId, ResidentKindInfo, ResidentMessage, ResidentMessagePush, ResidentStatus, SessionHit, TicketAction, TicketList,
} from '../domain/residents'
import { isAgentTokenOrNull, isGoalAction, isHistoryKeepIds, isOfferAnswer, isProactiveId, isRuleAction, type GoalAction, type HistorySuggestion, type OfferAnswer, type ProactiveState, type RuleAction } from '../domain/proactive'
import { isSlackConfigChange, type SlackConfigChange, type SlackStatus } from '../domain/slack'
import { isPrivacyFeature, isPurgeRequest, type PrivacyFeature, type PrivacyStatus, type PurgeRequest, type PurgeResult } from '../domain/privacy'
import { isScheduleId, isScheduleRequest, type ScheduleDefault, type ScheduledMessage, type ScheduleRequest, type SchedulesState } from '../domain/schedule'
import { isPlaybookDraft, isPlaybookId, type PlaybookDraft, type PlaybookListItem, type PlaybookSessionInfo } from '../playbooks/types'
import { isPairingCode, isRemoteHost, type RemoteClientInfo, type RemoteHost, type RemoteServerState, type RemoteStatus } from '../domain/remote'
import {
  sessionIdArg, ptyIdArg, byteCountArg, terminalRefArg, gitTargetArg, residentIdArg, residentKindArg,
  residentTextArg, residentTokenArg, ticketActionArg, chatStartOptions, chatDecisionArg, chatModelArg, chatModeArg,
  chatEffortArg, point, isAsideTurn, isReportedTab, machineSettingsPatch, type ChatStartOptions,
} from './argGuards'

export const IPC = {
  // Sessions and the project tree.
  refresh: invoke<[], void>('apiary:refresh', tuple()),
  tree: invoke<[], ProjectNode[]>('apiary:tree', tuple()),
  searchContent: invoke<[query: string], string[]>('apiary:search-content', tuple(str)),
  discovered: invoke<[], DiscoveredSession[]>('apiary:discovered', tuple()),
  importSessions: invoke<[sessionIds: SessionId[], autoImportProjects: string[]], void>(
    'apiary:import', tuple(arr(sessionIdArg), arr(str)),
  ),
  /** The messages on lines after `afterIndex`, for a transcript that holds everything up to it; the newest page with `earlierCursor` set after a burst.
   *  With `limit`, the next page after `afterIndex`, for a view reading forward through history. */
  transcriptAfter: invoke<[sessionId: SessionId, afterIndex: number, limit?: boolean], TranscriptPage>(
    'apiary:transcript-after', tuple(sessionIdArg, num, opt(bool))),
  /** Up to 50 line indexes of messages whose shown text contains `query` (any case), newest first,
   *  searching back from `before` (the end when null); `cursor` continues the search. Main reads the file. */
  transcriptFind: invoke<[sessionId: SessionId, query: string, before: number | null], TranscriptFindResult>(
    'apiary:transcript-find', tuple(sessionIdArg, str, nullable(num))),
  transcript: invoke<[sessionId: SessionId, beforeIndex?: number], TranscriptPage>('apiary:transcript', tuple(sessionIdArg, opt(num))),
  /** The end of one background task's output, for the task popup. Main finds the file from the
   *  session's own transcript and reads it only inside Claude Code's task folder for that session. */
  backgroundTaskOutput: invoke<[sessionId: SessionId, taskId: string], BackgroundTaskOutput>('apiary:background-task-output', tuple(sessionIdArg, str)),
  /** The model and effort a background agent runs on, for the task popup. Main reads the agent's own
   *  transcript beside the session's file; the renderer names only the session and the task. */
  backgroundTaskModel: invoke<[sessionId: SessionId, taskId: string], BackgroundTaskModel>('apiary:background-task-model', tuple(sessionIdArg, str)),
  checkConflict: invoke<[sessionId: SessionId], ResumeConflict | null>('apiary:check-conflict', tuple(sessionIdArg)),
  /** Refused while a program Apiary does not own has the session open, unless `anyway` (the conflict dialog's Open anyway). */
  resume: invoke<[sessionId: SessionId, ptyId: PtyId | null, anyway?: boolean], void>('apiary:resume', tuple(sessionIdArg, nullable(ptyIdArg), opt(bool))),
  renameSession: invoke<[sessionId: SessionId, title: string], void>('apiary:rename-session', tuple(sessionIdArg, str)),
  renameTerminalInClaude: send<[ptyId: PtyId, title: string]>(
    'apiary:rename-terminal-in-claude', tuple(ptyIdArg, str),
  ),
  removeSession: invoke<[sessionId: SessionId], void>('apiary:remove-session', tuple(sessionIdArg)),
  moveSession: invoke<[sessionId: SessionId, targetProjectPath: string], void>(
    'apiary:move-session', tuple(sessionIdArg, str),
  ),
  newSessionInProject: invoke<[path: string], NewSessionInfo>('apiary:new-session-in-project', tuple(str)),
  /** Asks for a folder with the native picker and starts a session there; null when cancelled. */
  newSessionInPickedFolder: invoke<[], NewSessionInfo | null>('apiary:new-session-in-picked-folder', tuple()),
  // The folder browser of a remote window (main/folders/folderBrowser.ts): the work machine holds the
  // position; the renderer passes an opaque id, a child's name or a crumb index, never a path (ADR-0001).
  folderBrowseOpen: invoke<[], BrowseView>('apiary:folder-browse-open', tuple()),
  folderBrowseEnter: invoke<[id: string, name: string], BrowseView>('apiary:folder-browse-enter', tuple(str, str)),
  folderBrowseUp: invoke<[id: string], BrowseView>('apiary:folder-browse-up', tuple(str)),
  folderBrowseCrumb: invoke<[id: string, index: number], BrowseView>('apiary:folder-browse-crumb', tuple(str, num)),
  folderBrowseClose: send<[id: string]>('apiary:folder-browse-close', tuple(str)),
  /** Starts a session in the browse's current folder, as the picker's answer does for `newSessionInPickedFolder`. */
  newSessionInBrowsedFolder: invoke<[id: string], NewSessionInfo>('apiary:new-session-in-browsed-folder', tuple(str)),
  forkSession: invoke<[sessionId: SessionId], NewSessionInfo>('apiary:fork-session', tuple(sessionIdArg)),
  newSessionStarted: event<[info: NewSessionInfo]>('apiary:new-session-started'),
  treeChanged: event<[change?: TreeChange]>('apiary:tree-changed'),
  openImportDialog: event('apiary:open-import-dialog'),
  setSessionNote: invoke<[sessionId: SessionId, note: string], void>('apiary:set-session-note', tuple(sessionIdArg, str)),
  sessionNote: invoke<[sessionId: SessionId], string>('apiary:session-note', tuple(sessionIdArg)),
  searchRebuild: invoke<[], void>('apiary:search-rebuild', tuple()),
  searchStatus: invoke<[], { indexed: number; notes: number }>('apiary:search-status', tuple()),
  saveImage: invoke<[base64: string, mediaType: string], string>('apiary:save-image', tuple(str, str)),
  readImage: invoke<[path: string], { dataUrl: string } | null>('apiary:read-image', tuple(str)),
  vsCodeAvailable: invoke<[], boolean>('apiary:vscode-available', tuple()),
  openInVsCode: invoke<[terminal: TerminalRef], void>('apiary:open-in-vscode', tuple(terminalRefArg)),
  /** Opens a file a transcript mentions, named as written; main resolves it inside the session's folder. */
  openMentionedFile: invoke<[terminal: TerminalRef, mention: string], void>('apiary:open-mentioned-file', tuple(terminalRefArg, str)),
  copyToClipboard: invoke<[text: string], void>('apiary:copy-to-clipboard', tuple(str)),
  /** A formatted copy: `html` for an app that keeps formatting and links, `text` for one that does not. */
  copyRichToClipboard: invoke<[html: string, text: string], void>('apiary:copy-rich-to-clipboard', tuple(str, str)),
  /** Opens a link a terminal's program asked to open (`ptyLink`) in this machine's browser; only http and https
   *  are opened. In a remote window the home machine opens it, and relays its sign-in callback (`main/remote/linkBridge.ts`). */
  openTerminalLink: invoke<[url: string], void>('apiary:open-terminal-link', tuple(str)),

  // Themes.
  themeInitial: sync<ThemeState>('apiary:theme-initial'),
  themeState: invoke<[], ThemeState>('apiary:theme-state', tuple()),
  themeGpuCompositing: invoke<[], boolean>('apiary:theme-gpu-compositing', tuple()),
  themeApply: invoke<[id: string | null], void>('apiary:theme-apply', tuple(nullable(str))),
  themeSave: invoke<[name: string, spec: unknown, prompt?: string], SavedTheme>(
    'apiary:theme-save', tuple(str, opaque, opt(str)),
  ),
  themeRename: invoke<[id: string, name: string], void>('apiary:theme-rename', tuple(str, str)),
  themeDelete: invoke<[id: string], void>('apiary:theme-delete', tuple(str)),
  // Loose: every field is optional and checked one by one in `ThemeStore.setOptions`
  // (a bad field is ignored, not rejected).
  themeSetOptions: invokeLoose<[options: Partial<ThemeOptions>], void>('apiary:theme-set-options', tuple(obj)),
  themeChanged: event<[state: ThemeState]>('apiary:theme-changed'),
  // Loose: `current` is a theme the renderer holds; the handler re-validates it with
  // `validateTheme` (shared/theme/validate.ts) before it reaches the model.
  themeGenerate: invokeLoose<[request: string, current: ThemeSpec | null], ThemeGenerateResult>(
    'apiary:theme-generate', tuple(str, any),
  ),
  themeGenerateCancel: send<[]>('apiary:theme-generate-cancel', tuple()),

  // Pets. A patch and a voice context have real guards (shared/pets/ipcGuards.ts); the handler
  // limits the ranges, and a pet only ever reaches the store through `validatePet`.
  petsState: invoke<[], PetsState>('apiary:pets-state', tuple()),
  petsChanged: event<[state: PetsState]>('apiary:pets-changed'),
  petsSetEnabled: invoke<[on: boolean], void>('apiary:pets-set-enabled', tuple(bool)),
  petGenerate: invoke<[description: string | null, model: string | null], PetRecord>(
    'apiary:pet-generate', tuple(nullable(str), nullable(str)),
  ),
  petGenerateCancel: send<[]>('apiary:pet-generate-cancel', tuple()),
  petUpdate: invoke<[id: string, patch: PetPatch], PetRecord>('apiary:pet-update', tuple(str, isPetPatch)),
  petDelete: invoke<[id: string], void>('apiary:pet-delete', tuple(str)),
  /** Saves the pet to a file the user picks; false when they cancel. */
  petExport: invoke<[id: string], boolean>('apiary:pet-export', tuple(str)),
  /** Adds a pet from a file the user picks; null when they cancel. */
  petImport: invoke<[], PetRecord | null>('apiary:pet-import', tuple()),
  petChat: invoke<[id: string, text: string], string>('apiary:pet-chat', tuple(str, str)),
  petVoice: invoke<[id: string, context: VoiceContext], boolean>('apiary:pet-voice', tuple(str, isVoiceContext)),
  /** What these working sessions are doing: tool and label only (shared/pets/actions.ts). */
  petClaudeActions: invoke<[keys: string[]], { key: string; action: string }[]>('apiary:pet-claude-actions', tuple(arr(str))),
  /** A pet's one-line remark on what Claude is doing; null when it is not time for another. */
  petComment: invoke<[id: string, action: string], string | null>('apiary:pet-comment', tuple(str, str)),
  /** A pet was released outside its window: main hit-tests the pointer itself and moves the pet to
   *  the Apiary window under it. True when it moved; false when it stays where it was. */
  petDropOutside: invoke<[id: string], boolean>('apiary:pet-drop-outside', tuple(str)),

  // Terminals and ptys.
  openShell: invoke<[sessionId: SessionId, tabId: string], void>('apiary:open-shell', tuple(sessionIdArg, str)),
  openShellForPty: invoke<[ptyId: PtyId, tabId: string], void>('apiary:open-shell-for-pty', tuple(ptyIdArg, str)),
  ptyWrite: send<[id: PtyId, data: string]>('apiary:pty-write', tuple(ptyIdArg, str)),
  ptyResize: send<[id: PtyId, cols: number, rows: number]>('apiary:pty-resize', tuple(ptyIdArg, num, num)),
  ptyKill: send<[id: PtyId]>('apiary:pty-kill', tuple(ptyIdArg)),
  /** Sends SIGCONT to a pty's process group: brings back a Claude Code suspended with Ctrl+Z. */
  ptyResume: send<[id: PtyId]>('apiary:pty-resume', tuple(ptyIdArg)),
  /** A `TerminalView` mounted for this pty in the sending window; `ptyData` goes only to attached
   *  windows. Sent before `ptySnapshot` so no output falls between the two. */
  ptyAttach: send<[id: PtyId]>('apiary:pty-attach', tuple(ptyIdArg)),
  ptyDetach: send<[id: PtyId]>('apiary:pty-detach', tuple(ptyIdArg)),
  /** The sending window has drawn `bytes` more of this pty's `ptyData` (string length). Main pauses
   *  a pty whose attached windows fall too far behind, and resumes it as they catch up. */
  ptyAck: send<[id: PtyId, bytes: number]>('apiary:pty-ack', tuple(ptyIdArg, byteCountArg)),
  ptyData: event<[id: PtyId, data: string]>('apiary:pty-data'),
  /** A link a program in the pty asked to open (`$BROWSER`, `main/pty/linkHelper.ts`), to the windows showing it. */
  ptyLink: event<[id: PtyId, url: string]>('apiary:pty-link'),
  ptySnapshot: invoke<[id: PtyId], PtySnapshot | null>('apiary:pty-snapshot', tuple(ptyIdArg)),
  ptySessions: invoke<[], Record<string, PtySessionInfo>>('apiary:pty-sessions', tuple()),
  ptySessionsChanged: event<[sessions: Record<string, PtySessionInfo>]>('apiary:pty-sessions-changed'),
  ptyRunning: invoke<[ids: PtyId[]], PtyId[]>('apiary:pty-running', tuple(arr(ptyIdArg))),
  /** What is typed, not yet sent, in Claude Code's input box on the pty's screen; null when the
   *  screen shows no input box or it is empty. Carried into the chat composer on Terminal → Chat. */
  terminalTypedInput: invoke<[id: PtyId], string | null>('apiary:terminal-typed-input', tuple(ptyIdArg)),
  ptyExit: event<[id: PtyId, exitCode: number]>('apiary:pty-exit'),
  sendPrompt: invoke<[ptyId: PtyId, text: string], void>('apiary:send-prompt', tuple(ptyIdArg, str)),

  // Settings.
  settingsGet: invoke<[], AppSettingsPayload>('apiary:settings-get', tuple()),
  // A partial payload is deliberate (CLAUDE.md "Settings arriving over IPC"): a missing field
  // means "leave it alone", so this only proves an object arrived — `mergeSettingsPayload`
  // (src/main/settings.ts) does the field-by-field validation.
  settingsSet: invokeLoose<[settings: AppSettingsPayload], void>('apiary:settings-set', tuple(obj)),
  openSettingsDialog: event('apiary:open-settings-dialog'),
  // The settings of the machine a window shows (`machine`-scoped keys only, `SETTINGS`): this
  // machine's in a local window, the work machine's in a remote one.
  machineSettingsGet: invoke<[], Partial<AppSettingsPayload>>('apiary:machine-settings-get', tuple()),
  // A patch of `machine` keys; a `screen` key refuses the whole call. Each field's value is then
  // checked as `settingsSet` checks it (`mergeSettingsPayload`).
  machineSettingsSet: invoke<[patch: Record<string, unknown>], void>('apiary:machine-settings-set', tuple(machineSettingsPatch)),
  machineSettingsChanged: event('apiary:machine-settings-changed'),

  // Library state: the sessions library's arrangement and reading preferences, owned by the main
  // of the machine whose sessions it describes (shared/libraryState.ts). `remote` scope, so a
  // remote window reads and writes the work machine's.
  libraryState: invoke<[], LibrarySnapshot>('apiary:library-state', tuple()),
  setLibraryState: invoke<[patch: LibraryPatch], LibrarySnapshot>('apiary:set-library-state', tuple(isLibraryPatch)),
  /** Applied only while the state is unseeded; answers what main now holds either way. */
  seedLibraryState: invoke<[patch: LibraryPatch], LibrarySnapshot>('apiary:seed-library-state', tuple(isLibraryPatch)),
  libraryStateChanged: event<[snapshot: LibrarySnapshot]>('apiary:library-state-changed'),
  // Claude accounts (shared/domain/accounts.ts): the list and default are owned by main; the
  // account a session runs under is read here. `accountsChanged` follows an add, rename, remove or default change.
  accountsList: invoke<[], AccountsState>('apiary:accounts-list', tuple()),
  accountsAdd: invoke<[label: string], AccountId>('apiary:accounts-add', tuple(isAccountLabel)),
  accountsRename: invoke<[id: AccountId, label: string], void>('apiary:accounts-rename', tuple(isAccountId, isAccountLabel)),
  accountsRemove: invoke<[id: AccountId], void>('apiary:accounts-remove', tuple(isAccountId)),
  accountsSetDefault: invoke<[id: AccountId], void>('apiary:accounts-set-default', tuple(isAccountId)),
  accountsSetSignIn: invoke<[id: AccountId, token: string | null], void>('apiary:accounts-set-sign-in', tuple(isAccountId, isSignInTokenOrNull)),
  sessionAccountGet: invoke<[sessionId: SessionId], AccountId>('apiary:session-account-get', tuple(sessionIdArg)),
  accountsChanged: event<[state: AccountsState]>('apiary:accounts-changed'),
  /** Starts a new session under the account, for it to log in; the window puts it in a tab. */
  accountsLogin: invoke<[id: AccountId], NewSessionInfo>('apiary:accounts-login', tuple(isAccountId)),
  /** Runs the session under the account from now on; a running chat or terminal restarts under it. */
  sessionAccountSwitch: invoke<[sessionId: SessionId, id: AccountId], void>('apiary:session-account-switch', tuple(sessionIdArg, isAccountId)),
  /** The account of every live session; `sessionAccountsChanged` follows a switch. */
  sessionAccountsList: invoke<[], Record<SessionId, AccountId>>('apiary:session-accounts-list', tuple()),
  sessionAccountsChanged: event<[accounts: Record<SessionId, AccountId>]>('apiary:session-accounts-changed'),
  toggleSidebar: event('apiary:toggle-sidebar'),

  // Git.
  gitStatus: invoke<[terminal: TerminalRef], GitStatus | null>('apiary:git-status', tuple(terminalRefArg)),
  gitListRefs: invoke<[target: GitTarget], GitRefs>('apiary:git-list-refs', tuple(gitTargetArg)),
  gitlabMrRefStatus: invoke<[terminal: TerminalRef, iids: number[]], Record<number, MrState | null>>('apiary:gitlab-mr-ref-status', tuple(terminalRefArg, arr(num))),
  repoWebLocation: invoke<[terminal: TerminalRef], RepoWebLocation | null>('apiary:repo-web-location', tuple(terminalRefArg)),
  gitCheckoutBranch: invoke<[target: GitTarget, name: string], CheckoutOutcome>(
    'apiary:git-checkout-branch', tuple(gitTargetArg, str),
  ),
  /** Checks `branch` out here after moving the worktree that has it to `otherTo` (the conflict
   *  dialog's "switch that worktree to…"). Both worktrees are derived by main from git. */
  gitCheckoutBranchMovingOther: invoke<[target: GitTarget, branch: string, otherTo: string], void>(
    'apiary:git-checkout-branch-moving-other', tuple(gitTargetArg, str, str),
  ),
  gitPullWorktree: invoke<[target: GitTarget, branch: string], { path: string; commits: number }>(
    'apiary:git-pull-worktree', tuple(gitTargetArg, str),
  ),
  newSessionInWorktree: invoke<[target: GitTarget, branch: string], NewSessionInfo>(
    'apiary:new-session-in-worktree', tuple(gitTargetArg, str),
  ),
  gitCheckoutRemote: invoke<[target: GitTarget, remoteRef: string, localName: string], void>(
    'apiary:git-checkout-remote', tuple(gitTargetArg, str, str),
  ),
  gitCheckoutDetached: invoke<[target: GitTarget, ref: string], void>(
    'apiary:git-checkout-detached', tuple(gitTargetArg, str),
  ),
  gitCreateBranch: invoke<[target: GitTarget, name: string, from?: string], void>(
    'apiary:git-create-branch', tuple(gitTargetArg, str, opt(str)),
  ),
  gitPull: invoke<[terminal: TerminalRef], { commits: number }>('apiary:git-pull', tuple(terminalRefArg)),
  gitUpdateBranch: invoke<[target: GitTarget, branch: string], { commits: number }>(
    'apiary:git-update-branch', tuple(gitTargetArg, str),
  ),
  gitPullFolder: invoke<[path: string], { commits: number }>('apiary:git-pull-folder', tuple(str)),
  listWorktrees: invoke<[path: string], FolderWorktree[]>('apiary:list-worktrees', tuple(str)),
  /** What the status-bar plugins show now. Answered from what each already holds — never waits. */
  statusBarItems: invoke<[], StatusBarItem[]>('apiary:status-bar-items', tuple()),
  statusBarRefresh: invoke<[pluginId: string], void>('apiary:status-bar-refresh', tuple(str)),
  /** The dashboard behind an item; null when the plugin has none (or is off). */
  statusBarPanel: invoke<[pluginId: string, itemId: string], StatusBarPanel | null>(
    'apiary:status-bar-panel', tuple(str, str),
  ),
  /** The user's answer to a plugin's consent prompt (an item whose action is `consent`). Declining
   *  switches the plugin off. An id that is not a running plugin, or has nothing to ask, is ignored. */
  statusBarConsent: invoke<[pluginId: string, allow: boolean], void>('apiary:status-bar-consent', tuple(str, bool)),
  statusBarChanged: event('apiary:status-bar-changed'),
  // Chat mode (main/chat/): a session driven over stream-json, as the VS Code extension does.
  chatState: invoke<[sessionId: SessionId], ChatState | null>('apiary:chat-state', tuple(sessionIdArg)),
  chatStart: invoke<[sessionId: SessionId, opts: ChatStartOptions], ChatState>(
    'apiary:chat-start', tuple(sessionIdArg, chatStartOptions),
  ),
  chatSend: invoke<[sessionId: SessionId, text: string], void>('apiary:chat-send', tuple(sessionIdArg, str)),
  /** A side question (`/btw`) about the session's conversation, answered apart from it: Claude's answer. */
  chatAside: invoke<[sessionId: SessionId, question: string, earlier: AsideTurn[]], string>('apiary:chat-aside', tuple(sessionIdArg, str, arr(isAsideTurn))),
  chatInterrupt: invoke<[sessionId: SessionId], void>('apiary:chat-interrupt', tuple(sessionIdArg)),
  chatSendNow: invoke<[sessionId: SessionId, queuedId: string], void>('apiary:chat-send-now', tuple(sessionIdArg, str)),
  chatRespond: invoke<[sessionId: SessionId, requestId: string, decision: ChatDecision], void>(
    'apiary:chat-respond', tuple(sessionIdArg, str, chatDecisionArg),
  ),
  /** Answers an MCP server's form (`ChatState.elicitations`); an id that is not waiting is ignored. */
  chatElicitationAnswer: invoke<[sessionId: SessionId, requestId: string, answer: ChatElicitationAnswer], void>(
    'apiary:chat-elicitation-answer', tuple(sessionIdArg, str, isChatElicitationAnswer),
  ),
  chatSetPermissionMode: invoke<[sessionId: SessionId, mode: ChatPermissionMode], void>('apiary:chat-set-permission-mode', tuple(sessionIdArg, chatModeArg)),
  chatSetModel: invoke<[sessionId: SessionId, model: ChatModel], void>('apiary:chat-set-model', tuple(sessionIdArg, chatModelArg)),
  chatSetEffort: invoke<[sessionId: SessionId, effort: ChatEffort], void>('apiary:chat-set-effort', tuple(sessionIdArg, chatEffortArg)),
  chatStop: invoke<[sessionId: SessionId], void>('apiary:chat-stop', tuple(sessionIdArg)),
  /** Stops one of the running chat's background tasks (claude's `stop_task`); rejects with claude's reason. */
  chatStopTask: invoke<[sessionId: SessionId, taskId: string], void>('apiary:chat-stop-task', tuple(sessionIdArg, isBackgroundTaskId)),
  /** The MCP card (`/mcp`): does what it asks of the running chat, and answers with the servers after it. */
  chatMcp: invoke<[sessionId: SessionId, request: McpRequest], McpAnswer>('apiary:chat-mcp', tuple(sessionIdArg, isMcpRequest)),
  /** Starts the session's claude again (chat or terminal) so it loads new settings and MCP servers; what was reloaded. */
  sessionReload: invoke<[sessionId: SessionId, ptyId: PtyId | null], 'chat' | 'terminal' | 'none'>(
    'apiary:session-reload', tuple(sessionIdArg, nullable(ptyIdArg)),
  ),
  /** Whether the session's terminal claude is mid-turn or has background tasks still running —
   *  when it is, the chat sends into that terminal rather than stopping it to take over. */
  terminalBusy: invoke<[sessionId: SessionId], TerminalBusy>('apiary:terminal-busy', tuple(sessionIdArg)),
  /** The sending window shows this session's chat: `chatChanged` for it (and for the session it
   *  was moved from by `/clear`) goes to attached windows only, the first one to it whole. Sent
   *  before `chatState`, so no update falls between the two; sent again by a window whose copy fell
   *  behind, for the whole state next. */
  chatAttach: send<[sessionId: SessionId]>('apiary:chat-attach', tuple(sessionIdArg)),
  chatDetach: send<[sessionId: SessionId]>('apiary:chat-detach', tuple(sessionIdArg)),
  chatChanged: event<[push: ChatPush]>('apiary:chat-changed'),
  /** A chat started, moved onto a new session, or ended — to every window, shown or not. */
  chatLifecycle: event<[change: ChatLifecycle]>('apiary:chat-lifecycle'),
  /** The application menu, for the themed title bar to draw on Windows and Linux. */
  appMenu: invoke<[], AppMenuNode[]>('apiary:app-menu', tuple()),
  /** Runs the menu item at this path (indices into `appMenu`'s answer). */
  appMenuInvoke: invoke<[path: number[]], void>('apiary:app-menu-invoke', tuple(arr(num))),
  /** The theme's colours for the OS-drawn window controls over the title bar (`#rrggbb`). */
  setTitleBarColors: send<[background: string, symbol: string]>('apiary:set-title-bar-colors', tuple(str, str)),
  /** How wide this window must be for its panes to fit at their minimum (CSS px): main raises the
   *  window's minimum width to it, and widens the window when it is narrower. */
  requireWindowWidth: send<[width: number]>('apiary:require-window-width', tuple(num)),
  windowCloseRequested: event<[tabs: number]>('apiary:window-close-requested'),
  windowCloseConfirm: invoke<[], void>('apiary:window-close-confirm', tuple()),
  /** What an issue or merge request link's hover card shows, read through `glab`/`gh`; null when the URL is none or it cannot be read. */
  forgeRefDetails: invoke<[url: string], ForgeRefDetails | null>('apiary:forge-ref-details', tuple(str)),
  /** Branches and naming facts for the "New worktree" dialog on a sidebar folder. */
  worktreeCreateOptions: invoke<[path: string], WorktreeCreateOptions>('apiary:worktree-create-options', tuple(str)),
  /** Creates `<main>.worktrees/<name>` on the chosen branch, then starts a Claude session in it. */
  worktreeCreate: invoke<[path: string, request: WorktreeCreateRequest], NewSessionInfo>(
    'apiary:worktree-create', tuple(str, isWorktreeCreateRequest),
  ),
  gitPush: invoke<[terminal: TerminalRef], { commits: number; published: boolean }>(
    'apiary:git-push', tuple(terminalRefArg),
  ),
  gitMerge: invoke<[target: GitTarget, ref: string], void>('apiary:git-merge', tuple(gitTargetArg, str)),
  gitFetch: invoke<[terminal: TerminalRef], void>('apiary:git-fetch', tuple(terminalRefArg)),
  mrStatusesInvalidated: event('apiary:mr-statuses-invalidated'),

  // Update.
  updateStatus: invoke<[], UpdateStatusPayload>('apiary:update-status', tuple()),
  updateCheck: invoke<[], UpdateStatusPayload>('apiary:update-check', tuple()),
  updateDownload: invoke<[], UpdateStatusPayload>('apiary:update-download', tuple()),
  updateInstall: invoke<[], void>('apiary:update-install', tuple()),
  updateOpenDownloaded: invoke<[], { ok: 'opened' } | { ok: 'revealed' } | { ok: 'failed'; reason: string }>(
    'apiary:update-open-downloaded', tuple(),
  ),
  updateSkip: invoke<[], void>('apiary:update-skip', tuple()),
  updateDismiss: invoke<[], void>('apiary:update-dismiss', tuple()),
  /** Install and restart: downloads and verifies, then installs at once or waits for a password. */
  updatePrepareInstall: invoke<[], PrepareInstallResult>('apiary:update-prepare-install', tuple()),
  /** The password goes only to sudo's stdin on the machine whose update this is; never logged. */
  updateInstallAndRestart: invoke<[request: InstallRequest], InstallOutcome>('apiary:update-install-and-restart', tuple(isInstallRequest)),
  updateChanged: event<[status: UpdateStatusPayload]>('apiary:update-changed'),

  // Session-bar plugins.
  pluginBarItems: invoke<[terminal: TerminalRef], PluginBarItemPayload[]>(
    'apiary:plugin-bar-items', tuple(terminalRefArg),
  ),
  pluginBarRefresh: invoke<[terminal: TerminalRef], PluginBarItemPayload[]>(
    'apiary:plugin-bar-refresh', tuple(terminalRefArg),
  ),
  // Loose: the bar item is echoed back from what main sent; the handler (handlers/plugins.ts) reads
  // only `action` and opens an http(s) URL, nothing else of it is trusted.
  pluginRunAction: invokeLoose<[item: PluginBarItemPayload], void>('apiary:plugin-run-action', tuple(obj)),
  pluginList: invoke<[], PluginInfoPayload[]>('apiary:plugin-list', tuple()),
  /** The plugins of the machine a window shows: `pluginList` in a local window, the work machine's in a remote one. */
  machinePluginList: invoke<[], PluginInfoPayload[]>('apiary:machine-plugin-list', tuple()),
  pluginsChanged: event('apiary:plugins-changed'),

  // Diagnostic log.
  logStatus: invoke<[], LogStatusPayload>('apiary:log-status', tuple()),
  logReveal: invoke<[], string>('apiary:log-reveal', tuple()),
  logClear: invoke<[], LogStatusPayload>('apiary:log-clear', tuple()),
  heapSnapshotSave: invoke<[], HeapSnapshots>('apiary:heap-snapshot-save', tuple()),
  // Loose: `level`/`scope` are checked only as strings (`LogLevel`/`LogScope` bind the renderer's
  // own callers at compile time); `Logger.log` is the validator for what is written — it prefixes
  // the scope with `renderer:`, redacts every field and lets no field override the fixed keys.
  logWrite: sendLoose<[level: LogLevel, scope: LogScope, message: string, fields?: Record<string, unknown>]>(
    'apiary:log-write', tuple(anyStr, anyStr, str, opt(record)),
  ),

  // Tabs, layout and windows.
  tabDropped: invoke<[tab: TabTransfer, at: { x: number; y: number }], void>(
    'apiary:tab-dropped', tuple(isTabTransfer, point),
  ),
  tabDetach: invoke<[tab: TabTransfer, at: { x: number; y: number }], void>(
    'apiary:tab-detach', tuple(isTabTransfer, point),
  ),
  tabAdoptHere: invoke<[tab: TabTransfer], void>('apiary:tab-adopt-here', tuple(isTabTransfer)),
  tabAdopt: event<[tab: TabTransfer]>('apiary:tab-adopt'),
  tabClaimed: event<[key: string]>('apiary:tab-claimed'),
  // `isWindowLayoutReport` is the same deep check `resolveReportLayout` (`main/windows/reportLayoutGuard.ts`)
  // applies; that one then stamps the sender's own window number over the payload's.
  reportLayout: invoke<[report: WindowLayoutReport], void>('apiary:report-layout', tuple(isWindowLayoutReport)),
  requestLayoutFlush: event('apiary:request-layout-flush'),
  reportTabs: send<[tabs: ReportedTab[]]>('apiary:report-tabs', tuple(arr(isReportedTab))),
  activeTabs: invoke<[], ActiveTabPayload[]>('apiary:active-tabs', tuple()),
  activeTabsChanged: event('apiary:active-tabs-changed'),
  /** This machine's Apiary windows, for the status bar's window buttons. */
  appWindows: invoke<[], AppWindowInfo[]>('apiary:app-windows', tuple()),
  /** A window opened, closed, was retitled, gained or lost focus, or was minimised or restored. */
  appWindowsChanged: event('apiary:app-windows-changed'),
  /** Brings a window to the front, from under whatever covers it. */
  appWindowRaise: invoke<[windowNumber: number], void>('apiary:app-window-raise', tuple(num)),
  /** A small picture of what a window shows (a data URL), or null when there is none to take. */
  appWindowPreview: invoke<[windowNumber: number], string | null>('apiary:app-window-preview', tuple(num)),
  focusTab: invoke<[windowNumber: number, key: string], boolean>('apiary:focus-tab', tuple(num, str)),
  selectTab: event<[key: string]>('apiary:select-tab'),

  // Remote access (docs/proposals/2026-10-10-remote-access.md). All three run on this machine
  // (`main/remote/scopes.ts`): this machine starts ssh and opens the remote window.
  /** Connects to `host` over SSH and opens its Apiary window here; resolves once it has opened. */
  remoteConnect: invoke<[host: string, pairing?: string], void>('apiary:remote-connect', tuple(isRemoteHost, opt(isPairingCode))),
  /** Apiary is installed on `host` but not running: starts it there in the background over SSH, waits for its socket, then connects as `remoteConnect` does. */
  remoteStartAndConnect: invoke<[host: string], void>('apiary:remote-start-and-connect', tuple(isRemoteHost)),
  /** File → Open Remote Session → Other Host…: the front window shows the connect dialog. */
  openRemoteDialog: event('apiary:open-remote-dialog'),
  /** A remote window's connection to the work machine changed (it dropped). */
  remoteStatus: event<[status: RemoteStatus]>('apiary:remote-status'),
  /** What `remoteStatus` last told the asking window, or null (an ordinary window, or nothing said yet): a reloaded remote window reads it instead of waiting for the next push. */
  remoteStatusNow: invoke<[], RemoteStatus | null>('apiary:remote-status-now', tuple()),
  /** The hosts a connect has been running to for more than a moment, each time that changes. */
  remoteConnecting: event<[hosts: string[]]>('apiary:remote-connecting'),
  /** Hosts a connection could go to, with the last probe's answer; `probe` starts a probe of every one (the open dialog). */
  remoteHosts: invoke<[probe: boolean], RemoteHost[]>('apiary:remote-hosts', tuple(bool)),
  /** A probe finished: the whole list again, with what is known now. */
  remoteHostsChanged: event<[hosts: RemoteHost[]]>('apiary:remote-hosts-changed'),

  // Resident agents (`main/residents/`). All `local`: a resident is this machine's.
  /** Every configured resident's status. */
  residentsList: invoke<[], ResidentStatus[]>('apiary:residents-list', tuple()),
  /** Some resident's status changed (state, activity, schedule, settings): all of them again. */
  residentsChanged: event<[statuses: ResidentStatus[]]>('apiary:residents-changed'),
  /** Adds a resident of `kind` with the kind's defaults and a fresh id (disabled until the user enables it). */
  residentsAdd: invoke<[kind: ResidentKindId], ResidentConfig>('apiary:residents-add', tuple(residentKindArg)),
  /** The resident's visible chat, oldest first. */
  residentHistory: invoke<[id: string], ResidentMessage[]>('apiary:resident-history', tuple(residentIdArg)),
  /** A message added to or updated in a resident's chat (streamed text arrives as repeated updates of one message). */
  residentMessage: event<[push: ResidentMessagePush]>('apiary:resident-message'),
  /** Sends to an enabled resident; answers at once with up to 3 sessions the index matched, before the model replies. */
  residentSend: invoke<[id: string, text: string], SessionHit[]>('apiary:resident-send', tuple(residentIdArg, residentTextArg)),
  /** Stops the resident's running turn. */
  residentStop: invoke<[id: string], void>('apiary:resident-stop', tuple(residentIdArg)),
  /** Empties the resident's chat and forgets its claude session. */
  residentClear: invoke<[id: string], void>('apiary:resident-clear', tuple(residentIdArg)),
  /** Stops the resident's claude and starts it again on the same session, re-reading settings and permissions. */
  residentRestart: invoke<[id: string], void>('apiary:resident-restart', tuple(residentIdArg)),
  /** Forgets every topic digest and starts the digest again. */
  residentRedigest: invoke<[id: string], void>('apiary:resident-redigest', tuple(residentIdArg)),
  /** Allows or denies a tool use the resident waits on (`ResidentStatus.permissions`); an id already answered is ignored. */
  residentPermissionAnswer: invoke<[id: string, requestId: string, allow: boolean], void>(
    'apiary:resident-permission-answer', tuple(residentIdArg, residentTokenArg, bool)),
  /** Runs one of the kind's quick actions (`ResidentStatus.quickActions`): a prompt goes to the chat, a command's output is added to it. */
  residentQuickAction: invoke<[id: string, actionId: string], void>('apiary:resident-quick-action', tuple(residentIdArg, residentTokenArg)),
  /** The user opened the resident's popup: clears what it flagged (`attention`). */
  residentSeen: invoke<[id: string], void>('apiary:resident-seen', tuple(residentIdArg)),
  /** Opens the folder dialog (in main) for one of the kind's folder options and stores the choice; answers the stored value, or null when cancelled. */
  residentPickFolder: invoke<[id: string, key: string], string | null>('apiary:resident-pick-folder', tuple(residentIdArg, residentTokenArg)),
  /** A remote window's stand-in for the dialog: stores the folder an in-app browse (`folderBrowse*`) is showing, by its id, and answers the stored value. */
  residentUseBrowsedFolder: invoke<[id: string, key: string, browseId: string], string>('apiary:resident-use-browsed-folder', tuple(residentIdArg, residentTokenArg, str)),
  /** The kind's ticket list (Scout's), or null when it has none, or none yet. */
  residentTickets: invoke<[id: string], TicketList | null>('apiary:resident-tickets', tuple(residentIdArg)),
  /** Notes, clears a note on, backlogs or unbacklogs one ticket; answers the list after it. */
  residentTicketAction: invoke<[id: string, action: TicketAction], TicketList | null>('apiary:resident-ticket-action', tuple(residentIdArg, ticketActionArg)),
  /** Every kind: its name, blurb, option fields, whether it digests and its look, for "Add …" and the settings fields. */
  residentKinds: invoke<[], ResidentKindInfo[]>('apiary:resident-kinds', tuple()),
  /** A resident asked to show this session: the front window focuses its tab, or opens it in the focused pane. */
  openSessionRequested: event<[sessionId: SessionId]>('apiary:open-session-requested'),

  // Spelling.
  spellingGetLanguages: invoke<[], string[]>('apiary:spelling-get-languages', tuple()),
  spellingSetLanguage: invoke<[language: string], void>('apiary:spelling-set-language', tuple(str)),

  /** A right-click in a window; the page answers it with its own menu at `x`, `y`. */
  contextMenuRequested: event<[request: ContextMenuRequest]>('apiary:context-menu-requested'),
  /** An edit the page chose from its menu, made on the window's focused field. */
  editCommand: send<[command: EditCommand]>('apiary:edit-command', tuple(isEditCommand)),

  // Local preload-only APIs (not exposed over IPC).
  spellingCheck: local<[word: string], { misspelled: boolean; suggestions: string[] }>(tuple(str)),
  /** This window's own memory, for its line in the diagnostic log. */
  windowMemory: local<[], Promise<WindowMemory>>(tuple()),
  /** Work machine: the home machines connected now. */
  remoteClients: invoke<[], RemoteClientInfo[]>('apiary:remote-clients', tuple()),
  remoteClientsChanged: event<[clients: RemoteClientInfo[]]>('apiary:remote-clients-changed'),
  /** Work machine: whether the remote server listens, is off, or was refused (with the sentence to show). */
  remoteServerState: invoke<[], RemoteServerState>('apiary:remote-server-state', tuple()),
  remoteServerStateChanged: event<[state: RemoteServerState]>('apiary:remote-server-state-changed'),
  /** Work machine: closes every connection and turns remote access off, so nothing reconnects. */
  remoteDisconnectAll: invoke<[], void>('apiary:remote-disconnect-all', tuple()),
  /** Work machine: the pairing code (`XXXX-XXXX`) Settings shows while "Also require a pairing code" is on; made on first use. */
  remotePairing: invoke<[], string>('apiary:remote-pairing', tuple()),
  /** Work machine: replaces the pairing code; every home machine must enter the new one. */
  remotePairingNew: invoke<[], string>('apiary:remote-pairing-new', tuple()),
  /** Move a pet to another of this machine's windows by number (the pet menu's "Move to", the numbers from `appWindows`).
   *  Main refuses a number that is not a live local window: false, nothing changes. True when it moved. */
  petMoveTo: invoke<[id: string, window: number], boolean>('apiary:pet-move-to', tuple(str, num)),

  // Scheduled messages (`main/schedule/`): main owns them and sends them, Apiary open or closed.
  // `scheduleChanged` follows every change: a set, a cancel, a send, a notice.
  /** Every schedule and notice, or one session's (null: all). */
  scheduleList: invoke<[sessionId: SessionId | null], SchedulesState>('apiary:schedule-list', tuple(nullable(sessionIdArg))),
  /** Creates (`id` null) or replaces a schedule; main checks the text, the time and the session. */
  scheduleSet: invoke<[request: ScheduleRequest], ScheduledMessage>('apiary:schedule-set', tuple(isScheduleRequest)),
  /** Cancels a schedule, or dismisses its notice. */
  scheduleCancel: invoke<[id: string], void>('apiary:schedule-cancel', tuple(isScheduleId)),
  scheduleSendNow: invoke<[id: string], void>('apiary:schedule-send-now', tuple(isScheduleId)),
  /** The time the popup suggests for a session, and where it came from. */
  scheduleDefault: invoke<[sessionId: SessionId], ScheduleDefault>('apiary:schedule-default', tuple(sessionIdArg)),
  scheduleChanged: event<[state: SchedulesState]>('apiary:schedule-changed'),
  // Playbooks (`main/playbooks/`): the work machine's, so a remote window edits those.
  // `playbooksChanged` follows every change: a save, a delete, a follow, a remembered fill-in, a pause.
  /** Every playbook, with the sessions that followed it. */
  playbooksList: invoke<[], PlaybookListItem[]>('apiary:playbooks-list', tuple()),
  /** Creates (`id` null) or replaces a playbook; main runs `checkPlaybook` and refuses with its sentences. The list after. */
  playbooksSave: invoke<[draft: PlaybookDraft], PlaybookListItem[]>('apiary:playbooks-save', tuple(isPlaybookDraft)),
  /** Removes a playbook and its follows; an unknown id changes nothing. The list after. */
  /** Puts the playbooks in this order (Settings' drag); an unknown id is ignored, one not named keeps its place after the rest. The list after. */
  playbooksReorder: invoke<[ids: string[]], PlaybookListItem[]>('apiary:playbooks-reorder', tuple(arr(str))),
  playbooksDelete: invoke<[id: string], PlaybookListItem[]>('apiary:playbooks-delete', tuple(isPlaybookId)),
  /** Pauses or resumes playbooks for one session, until Apiary quits. */
  playbooksSetPaused: invoke<[sessionId: SessionId, paused: boolean], void>('apiary:playbooks-set-paused', tuple(sessionIdArg, bool)),
  playbooksChanged: event<[]>('apiary:playbooks-changed'),
  /** The projects a playbook with none of its own applies in. */
  playbooksDefaultProjects: invoke<[], string[]>('apiary:playbooks-default-projects', tuple()),
  /** Replaces the default projects (trimmed, without repeats) and tells every window (`playbooksChanged`); the defaults after. */
  playbooksSetDefaultProjects: invoke<[projects: string[]], string[]>('apiary:playbooks-set-default-projects', tuple(arr(str))),
  /** For the chip: whether the session's running claude was given playbooks, and its project's enabled ones. `fresh` (the chip's Refresh) reads the folder's remote again rather than main's minute-old answer. */
  playbooksSessionInfo: invoke<[sessionId: SessionId, fresh: boolean], PlaybookSessionInfo>('apiary:playbooks-session-info', tuple(sessionIdArg, bool)),
  slackStatus: invoke<[], SlackStatus>('apiary:slack-status', tuple()),
  slackConfigure: invoke<[change: SlackConfigChange], SlackStatus>('apiary:slack-configure', tuple(isSlackConfigChange)),
  slackTest: invoke<[], SlackStatus>('apiary:slack-test', tuple()),
  slackChanged: event<[status: SlackStatus]>('apiary:slack-changed'),
  // Proactive Regent (`main/proactive/`): offers, goals and learned rules. `proactiveChanged` follows every change.
  proactiveState: invoke<[], ProactiveState>('apiary:proactive-state', tuple()),
  /** Answers an offer; resolves with a line when the answer changed nothing (already answered, unknown id), else null. */
  proactiveAnswer: invoke<[offerId: string, answer: OfferAnswer], string | null>('apiary:proactive-answer', tuple(isProactiveId, isOfferAnswer)),
  proactiveGoalAction: invoke<[goalId: string, action: GoalAction], void>('apiary:proactive-goal-action', tuple(isProactiveId, isGoalAction)),
  proactiveRuleAction: invoke<[ruleId: string, action: RuleAction], void>('apiary:proactive-rule-action', tuple(isProactiveId, isRuleAction)),
  proactiveUndo: invoke<[entryId: string], string>('apiary:proactive-undo', tuple(isProactiveId)),
  proactiveRunRoutine: invoke<[routineId: string], void>('apiary:proactive-run-routine', tuple(isProactiveId)),
  proactiveSetAgentToken: invoke<[token: string | null], void>('apiary:proactive-set-agent-token', tuple(isAgentTokenOrNull)),
  proactiveHistoryScan: invoke<[], HistorySuggestion[]>('apiary:proactive-history-scan', tuple()),
  proactiveHistoryCancel: invoke<[], void>('apiary:proactive-history-cancel', tuple()),
  proactiveHistoryKeep: invoke<[ids: string[]], void>('apiary:proactive-history-keep', tuple(isHistoryKeepIds)),
  proactiveChanged: event<[state: ProactiveState]>('apiary:proactive-changed'),
  privacyStatus: invoke<[], PrivacyStatus>('apiary:privacy-status', tuple()),
  privacyGrant: invoke<[feature: PrivacyFeature], void>('apiary:privacy-grant', tuple(isPrivacyFeature)),
  privacyRevoke: invoke<[feature: PrivacyFeature, alsoPurge: boolean], PurgeResult | null>('apiary:privacy-revoke', tuple(isPrivacyFeature, bool)),
  privacySetStrict: invoke<[strict: boolean], void>('apiary:privacy-set-strict', tuple(bool)),
  privacyPurge: invoke<[req: PurgeRequest], PurgeResult>('apiary:privacy-purge', tuple(isPurgeRequest)),
  privacyExport: invoke<[], string | null>('apiary:privacy-export', tuple()),
  privacyChanged: event<[status: PrivacyStatus]>('apiary:privacy-changed'),
  /** Takes a host off the Open Remote Session list (the ssh config and Tailscale are never edited); `remoteHostsChanged` follows. */
  remoteForgetHost: invoke<[host: string], void>('apiary:remote-forget-host', tuple(isRemoteHost)),
} as const

type Spec = typeof IPC
export type IpcKey = keyof Spec
export type InvokeKey = InvokeKeys<Spec>
export type SendKey = SendKeys<Spec>
export type EventKey = EventKeys<Spec>
export type LocalKey = LocalKeys<Spec>
export type ArgsOf<K extends IpcKey> = ArgsIn<Spec, K>
export type ResultOf<K extends InvokeKey | LocalKey> = ResultIn<Spec, K>
export type PayloadOf<K extends EventKey> = PayloadIn<Spec, K>
export type ApiaryApi = ApiOf<Spec>
