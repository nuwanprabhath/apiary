import { IPC, type IpcKey } from '@shared/ipc/contract'

/**
 * Where each contract channel runs when the window calling it is a remote window (one of a work
 * machine's windows, opened at home over SSH: docs/proposals/2026-10-10-remote-access.md).
 *
 * - `remote`: the work machine's data or processes (sessions, transcripts, chat, terminals, git,
 *   search, the updater). Home forwards the call; the work machine runs it through the same guarded
 *   handler a local window would reach. Events of this scope come only from the work machine.
 * - `local`: the home machine's own look, devices and app (theme, pets, menus, clipboard,
 *   spelling, the This-Mac settings, logs). Handled at home as for any window.
 * - `bridged`: the home machine handles the call, with what it knows of the work machine: an answer
 *   it asks the work machine for (`resolve`, `protocol.ts`; the work machine resolves a path and home
 *   launches its own VS Code over Remote-SSH on it), or which of its copies here shows a tab
 *   (`focusTab`, `remoteWindows.ts`). The work machine never serves these keys.
 * - `unavailable`: needs the work machine's screen or a local window it does not have (the native
 *   folder picker, moving tabs between windows). The home machine refuses it in a remote window, or
 *   answers with a fixed value where the renderer only asks whether it can (`UNAVAILABLE_ANSWERS`),
 *   so the control hides instead of failing.
 *
 * Every key is classified (`satisfies Record<IpcKey, …>`): a new channel does not compile until
 * someone decides where it runs. The work machine refuses any call whose scope is not `remote`,
 * whatever the client sends.
 */
export type ChannelScope = 'remote' | 'local' | 'bridged' | 'unavailable'

export const CHANNEL_SCOPES = {
  // Sessions, transcripts, search: the work machine's.
  refresh: 'remote',
  tree: 'remote',
  searchContent: 'remote',
  searchRebuild: 'remote',
  searchStatus: 'remote',
  discovered: 'remote',
  importSessions: 'remote',
  transcript: 'remote',
  transcriptAfter: 'remote',
  transcriptFind: 'remote',
  backgroundTaskOutput: 'remote',
  backgroundTaskModel: 'remote',
  checkConflict: 'remote',
  mayBeOpenElsewhere: 'remote',
  resume: 'remote',
  renameSession: 'remote',
  renameTerminalInClaude: 'remote',
  removeSession: 'remote',
  moveSession: 'remote',
  forkSession: 'remote',
  sessionNote: 'remote',
  setSessionNote: 'remote',
  sendPrompt: 'remote',
  treeChanged: 'remote',
  newSessionStarted: 'remote',
  newSessionInProject: 'remote',
  newSessionInWorktree: 'remote',
  newSessionInPickedFolder: 'unavailable',
  // The in-app folder browser stands in for the picker (it also works in a local window, which does not use it).
  folderBrowseOpen: 'remote',
  folderBrowseEnter: 'remote',
  folderBrowseUp: 'remote',
  folderBrowseCrumb: 'remote',
  folderBrowseClose: 'remote',
  newSessionInBrowsedFolder: 'remote',
  readImage: 'remote',
  saveImage: 'remote',
  listWorktrees: 'remote',
  worktreeCreate: 'remote',
  worktreeCreateOptions: 'remote',

  // Terminals.
  openShell: 'remote',
  openShellForPty: 'remote',
  ptyAttach: 'remote',
  ptyDetach: 'remote',
  ptyAck: 'remote',
  ptyWrite: 'remote',
  ptyResize: 'remote',
  ptyKill: 'remote',
  ptyResume: 'remote',
  ptyRunning: 'remote',
  ptySessions: 'remote',
  ptySnapshot: 'remote',
  terminalTypedInput: 'remote',
  ptyData: 'remote',
  ptyLink: 'remote',
  ptyExit: 'remote',
  ptySessionsChanged: 'remote',
  terminalBusy: 'remote',

  // Chat.
  chatAttach: 'remote',
  chatDetach: 'remote',
  chatStart: 'remote',
  chatStop: 'remote',
  sessionReload: 'remote',
  chatSend: 'remote',
  chatAside: 'remote',
  chatSendNow: 'remote',
  chatInterrupt: 'remote',
  chatRespond: 'remote',
  chatElicitationAnswer: 'remote',
  chatSetModel: 'remote',
  chatStopTask: 'remote',
  chatSetEffort: 'remote',
  chatMcp: 'remote',
  chatSetPermissionMode: 'remote',
  chatState: 'remote',
  chatChanged: 'remote',
  chatLifecycle: 'remote',

  // Git and merge requests.
  gitStatus: 'remote',
  gitFetch: 'remote',
  gitPull: 'remote',
  gitPush: 'remote',
  gitMerge: 'remote',
  gitListRefs: 'remote',
  gitCreateBranch: 'remote',
  gitCheckoutBranch: 'remote',
  gitCheckoutBranchMovingOther: 'remote',
  gitCheckoutDetached: 'remote',
  gitCheckoutRemote: 'remote',
  gitUpdateBranch: 'remote',
  gitPullFolder: 'remote',
  gitPullWorktree: 'remote',
  gitlabMrRefStatus: 'remote',
  repoWebLocation: 'remote',
  mrStatusesInvalidated: 'remote',
  forgeRefDetails: 'remote',

  // The session bar's plugins act on the work machine's sessions, so a remote window's bar shows what
  // the work machine's own plugin settings turn on. `pluginList` is home's (Settings in the This-Mac
  // view); `machinePluginList` is the plugins of the machine the window shows, for Settings in the
  // work-machine view. Home's `pluginsChanged` is skipped for a remote window, whose bar hears the
  // work machine's instead.
  pluginBarItems: 'remote',
  pluginBarRefresh: 'remote',
  // The item carries its own URL (checked for http(s) in the handler), so opening it needs nothing
  // of the work machine's: it opens in the browser of the person at home.
  pluginRunAction: 'local',
  pluginsChanged: 'remote',
  pluginList: 'local',
  machinePluginList: 'remote',

  // Tabs, layout and the Active section. The work machine keeps no record of a remote window's
  // layout (it has no window number there), so these answer for its tabs without storing them.
  reportLayout: 'remote',
  reportTabs: 'remote',
  activeTabs: 'remote',
  activeTabsChanged: 'remote',
  // The windows on this machine's screen, which a remote window is one of.
  appWindows: 'local',
  appWindowsChanged: 'local',
  appWindowRaise: 'local',
  appWindowPreview: 'local',
  // Raises this machine's copy of the work machine's window that shows the tab (`RemoteWindows`),
  // never the work machine's own window, on a screen nobody at home sees.
  focusTab: 'bridged',
  selectTab: 'remote',
  tabAdopt: 'remote',
  tabClaimed: 'remote',
  tabDropped: 'unavailable',
  tabDetach: 'unavailable',
  tabAdoptHere: 'unavailable',
  requestLayoutFlush: 'local',

  // VS Code opens at home, over Remote-SSH, on a path the work machine resolves.
  vsCodeAvailable: 'local',
  openInVsCode: 'bridged',
  openMentionedFile: 'bridged',
  openTerminalLink: 'bridged',

  // The home machine's own look, app and devices.
  themeInitial: 'local',
  themeState: 'local',
  themeApply: 'local',
  themeSave: 'local',
  themeDelete: 'local',
  themeRename: 'local',
  themeGenerate: 'local',
  themeGenerateCancel: 'local',
  themeSetOptions: 'local',
  themeGpuCompositing: 'local',
  themeChanged: 'local',
  setTitleBarColors: 'local',
  requireWindowWidth: 'local',
  windowCloseRequested: 'local',
  windowCloseConfirm: 'local',
  // The whole payload, `screen` keys included: the This-Mac view of Settings.
  settingsGet: 'local',
  settingsSet: 'local',
  localSettingsChanged: 'local',
  // The machine part of the settings belongs to the machine the window shows, so Settings in a remote
  // window opens on the work machine's. Its `screen` keys (themes, motion, spelling) are refused there.
  machineSettingsGet: 'remote',
  machineSettingsSet: 'remote',
  machineSettingsChanged: 'remote',
  // How the work machine's sessions are arranged and read (pins, groups, tool calls) belongs to
  // those sessions, so a remote window reads and writes the work machine's (shared/libraryState.ts).
  libraryState: 'remote',
  setLibraryState: 'remote',
  seedLibraryState: 'remote',
  libraryStateChanged: 'remote',
  // Accounts are the work machine's folders and logins: a remote window reads them, but adding,
  // removing or choosing the default acts on the machine it runs on.
  accountsList: 'remote',
  sessionAccountGet: 'remote',
  accountsAdd: 'local',
  accountsRename: 'local',
  accountsRemove: 'local',
  accountsSetDefault: 'local',
  accountsSetSignIn: 'local',
  accountsChanged: 'remote',
  // A session's account is read and switched on the machine the session runs on; a login opens a
  // `claude` in the work machine's home folder, so it follows the other account calls and stays local.
  sessionAccountsList: 'remote',
  sessionAccountsChanged: 'remote',
  sessionAccountSwitch: 'local',
  accountsLogin: 'local',
  openSettingsDialog: 'local',
  openImportDialog: 'local',
  toggleSidebar: 'local',
  appMenu: 'local',
  appMenuInvoke: 'local',
  copyToClipboard: 'local',
  copyRichToClipboard: 'local',
  contextMenuRequested: 'local',
  editCommand: 'local',
  spellingCheck: 'local',
  windowMemory: 'local',
  spellingGetLanguages: 'local',
  spellingSetLanguage: 'local',
  // The update belongs to the machine the window shows: a remote window offers, downloads and
  // installs the work machine's (its password goes to that machine's sudo, over the paired
  // connection). Opening the installer needs the work machine's screen, so a remote window has
  // Copy install command instead.
  updateStatus: 'remote',
  updateCheck: 'remote',
  updateDownload: 'remote',
  updateInstall: 'remote',
  updateDismiss: 'remote',
  updateSkip: 'remote',
  updatePrepareInstall: 'remote',
  updateInstallAndRestart: 'remote',
  updateOpenDownloaded: 'unavailable',
  updateChanged: 'remote',
  logWrite: 'local',
  logStatus: 'local',
  logClear: 'local',
  logReveal: 'local',
  heapSnapshotSave: 'local',

  // Remote access itself: this machine starts ssh and opens the window.
  remoteConnect: 'local',
  remoteStartAndConnect: 'local',
  openRemoteDialog: 'local',
  remoteStatus: 'local',
  remoteStatusNow: 'local',
  remoteConnecting: 'local',
  remoteHosts: 'local',
  remoteForgetHost: 'local',
  remoteHostsChanged: 'local',
  remoteClients: 'local',
  remoteClientsChanged: 'local',
  remoteServerState: 'local',
  remoteServerStateChanged: 'local',
  remoteDisconnectAll: 'local',
  remotePairing: 'local',
  remotePairingNew: 'local',

  // Pets are not shown in a remote window; their calls stay at home.
  petsState: 'local',
  petsSetEnabled: 'local',
  petsChanged: 'local',
  petGenerate: 'local',
  petGenerateCancel: 'local',
  petUpdate: 'local',
  petDelete: 'local',
  petImport: 'local',
  petExport: 'local',
  petChat: 'local',
  petComment: 'local',
  petVoice: 'local',
  petClaudeActions: 'local',
  // A remote window never hosts a pet, so it never drops one; and the hit test reads this screen.
  petDropOutside: 'local',
  petMoveTo: 'local',
  // The status bar and the residents belong to the machine the window shows: its usage meter asks
  // that machine's Claude Code (its own privacy mode decides), and its residents work over that
  // machine's sessions. A remote window drives the work machine's, through the same guarded handlers
  // (the security note is in the proposal), and hears their events from there only; a session a
  // resident opens goes to that machine's remote windows first.
  statusBarItems: 'remote',
  statusBarRefresh: 'remote',
  statusBarPanel: 'remote',
  statusBarChanged: 'remote',
  // A schedule sends into the work machine's session, so a remote window schedules there.
  scheduleList: 'remote',
  scheduleSet: 'remote',
  scheduleCancel: 'remote',
  scheduleSendNow: 'remote',
  scheduleDefault: 'remote',
  scheduleChanged: 'remote',
  // Playbooks belong to the machine whose sessions follow them, so a remote window edits the work machine's.
  playbooksList: 'remote',
  playbooksSave: 'remote',
  playbooksDelete: 'remote',
  playbooksSetPaused: 'remote',
  playbooksReorder: 'remote',
  playbooksDefaultProjects: 'remote',
  playbooksSetDefaultProjects: 'remote',
  playbooksChanged: 'remote',
  playbooksSessionInfo: 'remote',
  // A remote window sets the work machine's Slack connection.
  slackStatus: 'remote',
  slackConfigure: 'remote',
  slackTest: 'remote',
  slackChanged: 'remote',
  // Proactive Regent is the work machine's; a remote window answers its offers there.
  proactiveState: 'remote',
  proactiveAnswer: 'remote',
  proactiveGoalAction: 'remote',
  proactiveRuleAction: 'remote',
  proactiveUndo: 'remote',
  proactiveRunRoutine: 'remote',
  // A secret is entered only at the work machine: a remote window's call is refused.
  proactiveSetAgentToken: 'unavailable',
  proactiveHistoryScan: 'remote',
  proactiveHistoryKeep: 'remote',
  proactiveHistoryCancel: 'remote',
  proactiveChanged: 'remote',
  // A remote window reads and sets the work machine's privacy choices; the export opens main's save dialog.
  privacyStatus: 'remote',
  privacyGrant: 'remote',
  privacyRevoke: 'remote',
  privacySetStrict: 'remote',
  privacyPurge: 'remote',
  privacyExport: 'local',
  privacyChanged: 'remote',
  // A remote window shows the work machine's providers.
  providersState: 'remote',
  providersProbe: 'remote',
  providersChanged: 'remote',
  sessionHandover: 'remote',
  sessionHandoverNote: 'remote',
  sessionHandoverCancel: 'remote',
  sessionSwitchProvider: 'remote',
  residentsList: 'remote',
  residentsChanged: 'remote',
  residentsAdd: 'remote',
  residentHistory: 'remote',
  residentMessage: 'remote',
  residentSend: 'remote',
  residentStop: 'remote',
  residentClear: 'remote',
  residentRestart: 'remote',
  residentRedigest: 'remote',
  residentPermissionAnswer: 'remote',
  residentQuickAction: 'remote',
  residentSeen: 'remote',
  residentKinds: 'remote',
  residentTickets: 'remote',
  residentTicketAction: 'remote',
  openSessionRequested: 'remote',
  // The native folder dialog would open on the work machine's screen; a remote window's resident
  // card picks the folder with the in-app browser (`folderBrowse*`) instead.
  residentPickFolder: 'unavailable',
  residentUseBrowsedFolder: 'remote',
} as const satisfies Record<IpcKey, ChannelScope>

/** What a remote window is told when it calls an `unavailable` channel that has no fixed answer. */
export const UNAVAILABLE_MESSAGE = 'Not available in a remote window yet.'

/** The `unavailable` channels that answer a value instead of refusing: the renderer only asks whether it can. */
export const UNAVAILABLE_ANSWERS: Partial<Record<IpcKey, unknown>> = {}

export function scopeOf(key: IpcKey): ChannelScope {
  return CHANNEL_SCOPES[key]
}

const SCOPE_BY_CHANNEL = new Map(
  (Object.keys(CHANNEL_SCOPES) as IpcKey[]).flatMap((key) => {
    const spec = IPC[key]
    return 'channel' in spec ? [[spec.channel, CHANNEL_SCOPES[key]] as const] : []
  }),
)

/** The scope of the channel an event is sent on; `local` for a channel the contract does not know. */
export function scopeOfChannel(channel: string): ChannelScope {
  return SCOPE_BY_CHANNEL.get(channel) ?? 'local'
}
