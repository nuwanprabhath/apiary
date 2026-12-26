import { describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc/contract'
import { CONTRACT_FILE, contractFiles, groupFiles } from './contractText'

/**
 * Prevents: a channel lost, renamed or changed in kind while the contract is moved between files.
 * `IPC` is built by spreading one object per area, and a spread keeps only the later of two equal
 * keys, so a key declared in two areas would vanish from the contract without a compile error.
 *
 * The recorded list pins every channel of the contract as the area split left it, as
 * `key kind channel`: `kind` is the declaring call (`invokeLoose` and `sendLoose` for a loose one),
 * and `-` is the channel of a `local` entry, which has no wire name. Each recorded channel must
 * still be there with that kind and wire name. A channel added later is not in the list, so adding
 * one needs no edit here.
 */
const RECORDED = `
accountsAdd invoke apiary:accounts-add
accountsChanged event apiary:accounts-changed
accountsList invoke apiary:accounts-list
accountsLogin invoke apiary:accounts-login
accountsRemove invoke apiary:accounts-remove
accountsRename invoke apiary:accounts-rename
accountsSetDefault invoke apiary:accounts-set-default
accountsSetSignIn invoke apiary:accounts-set-sign-in
activeTabs invoke apiary:active-tabs
activeTabsChanged event apiary:active-tabs-changed
appMenu invoke apiary:app-menu
appMenuInvoke invoke apiary:app-menu-invoke
appWindowPreview invoke apiary:app-window-preview
appWindowRaise invoke apiary:app-window-raise
appWindows invoke apiary:app-windows
appWindowsChanged event apiary:app-windows-changed
backgroundTaskModel invoke apiary:background-task-model
backgroundTaskOutput invoke apiary:background-task-output
chatAside invoke apiary:chat-aside
chatAttach send apiary:chat-attach
chatChanged event apiary:chat-changed
chatDetach send apiary:chat-detach
chatElicitationAnswer invoke apiary:chat-elicitation-answer
chatInterrupt invoke apiary:chat-interrupt
chatLifecycle event apiary:chat-lifecycle
chatMcp invoke apiary:chat-mcp
chatRespond invoke apiary:chat-respond
chatSend invoke apiary:chat-send
chatSendNow invoke apiary:chat-send-now
chatSetEffort invoke apiary:chat-set-effort
chatSetModel invoke apiary:chat-set-model
chatSetPermissionMode invoke apiary:chat-set-permission-mode
chatStart invoke apiary:chat-start
chatState invoke apiary:chat-state
chatStop invoke apiary:chat-stop
chatStopTask invoke apiary:chat-stop-task
checkConflict invoke apiary:check-conflict
contextMenuRequested event apiary:context-menu-requested
copyRichToClipboard invoke apiary:copy-rich-to-clipboard
copyToClipboard invoke apiary:copy-to-clipboard
discovered invoke apiary:discovered
editCommand send apiary:edit-command
focusTab invoke apiary:focus-tab
folderBrowseClose send apiary:folder-browse-close
folderBrowseCrumb invoke apiary:folder-browse-crumb
folderBrowseEnter invoke apiary:folder-browse-enter
folderBrowseOpen invoke apiary:folder-browse-open
folderBrowseUp invoke apiary:folder-browse-up
forgeRefDetails invoke apiary:forge-ref-details
forkSession invoke apiary:fork-session
gitCheckoutBranch invoke apiary:git-checkout-branch
gitCheckoutBranchMovingOther invoke apiary:git-checkout-branch-moving-other
gitCheckoutDetached invoke apiary:git-checkout-detached
gitCheckoutRemote invoke apiary:git-checkout-remote
gitCreateBranch invoke apiary:git-create-branch
gitFetch invoke apiary:git-fetch
gitListRefs invoke apiary:git-list-refs
gitMerge invoke apiary:git-merge
gitPull invoke apiary:git-pull
gitPullFolder invoke apiary:git-pull-folder
gitPullWorktree invoke apiary:git-pull-worktree
gitPush invoke apiary:git-push
gitStatus invoke apiary:git-status
gitUpdateBranch invoke apiary:git-update-branch
gitlabMrRefStatus invoke apiary:gitlab-mr-ref-status
heapSnapshotSave invoke apiary:heap-snapshot-save
importSessions invoke apiary:import
libraryState invoke apiary:library-state
libraryStateChanged event apiary:library-state-changed
listWorktrees invoke apiary:list-worktrees
localSettingsChanged event apiary:local-settings-changed
logClear invoke apiary:log-clear
logReveal invoke apiary:log-reveal
logStatus invoke apiary:log-status
logWrite sendLoose apiary:log-write
machinePluginList invoke apiary:machine-plugin-list
machineSettingsChanged event apiary:machine-settings-changed
machineSettingsGet invoke apiary:machine-settings-get
machineSettingsSet invoke apiary:machine-settings-set
mayBeOpenElsewhere invoke apiary:may-be-open-elsewhere
moveSession invoke apiary:move-session
mrStatusesInvalidated event apiary:mr-statuses-invalidated
newSessionInBrowsedFolder invoke apiary:new-session-in-browsed-folder
newSessionInPickedFolder invoke apiary:new-session-in-picked-folder
newSessionInProject invoke apiary:new-session-in-project
newSessionInWorktree invoke apiary:new-session-in-worktree
newSessionStarted event apiary:new-session-started
openImportDialog event apiary:open-import-dialog
openInVsCode invoke apiary:open-in-vscode
openMentionedFile invoke apiary:open-mentioned-file
openRemoteDialog event apiary:open-remote-dialog
openSessionRequested event apiary:open-session-requested
openSettingsDialog event apiary:open-settings-dialog
openShell invoke apiary:open-shell
openShellForPty invoke apiary:open-shell-for-pty
openTerminalLink invoke apiary:open-terminal-link
petChat invoke apiary:pet-chat
petClaudeActions invoke apiary:pet-claude-actions
petComment invoke apiary:pet-comment
petDelete invoke apiary:pet-delete
petDropOutside invoke apiary:pet-drop-outside
petExport invoke apiary:pet-export
petGenerate invoke apiary:pet-generate
petGenerateCancel send apiary:pet-generate-cancel
petImport invoke apiary:pet-import
petMoveTo invoke apiary:pet-move-to
petUpdate invoke apiary:pet-update
petVoice invoke apiary:pet-voice
petsChanged event apiary:pets-changed
petsSetEnabled invoke apiary:pets-set-enabled
petsState invoke apiary:pets-state
playbooksChanged event apiary:playbooks-changed
playbooksDefaultProjects invoke apiary:playbooks-default-projects
playbooksDelete invoke apiary:playbooks-delete
playbooksList invoke apiary:playbooks-list
playbooksReorder invoke apiary:playbooks-reorder
playbooksSave invoke apiary:playbooks-save
playbooksSessionInfo invoke apiary:playbooks-session-info
playbooksSetDefaultProjects invoke apiary:playbooks-set-default-projects
playbooksSetPaused invoke apiary:playbooks-set-paused
pluginBarItems invoke apiary:plugin-bar-items
pluginBarRefresh invoke apiary:plugin-bar-refresh
pluginList invoke apiary:plugin-list
pluginRunAction invokeLoose apiary:plugin-run-action
pluginsChanged event apiary:plugins-changed
privacyChanged event apiary:privacy-changed
privacyExport invoke apiary:privacy-export
privacyGrant invoke apiary:privacy-grant
privacyPurge invoke apiary:privacy-purge
privacyRevoke invoke apiary:privacy-revoke
privacySetStrict invoke apiary:privacy-set-strict
privacyStatus invoke apiary:privacy-status
proactiveAnswer invoke apiary:proactive-answer
proactiveChanged event apiary:proactive-changed
proactiveGoalAction invoke apiary:proactive-goal-action
proactiveHistoryCancel invoke apiary:proactive-history-cancel
proactiveHistoryKeep invoke apiary:proactive-history-keep
proactiveHistoryScan invoke apiary:proactive-history-scan
proactiveRuleAction invoke apiary:proactive-rule-action
proactiveRunRoutine invoke apiary:proactive-run-routine
proactiveSetAgentToken invoke apiary:proactive-set-agent-token
proactiveState invoke apiary:proactive-state
proactiveUndo invoke apiary:proactive-undo
ptyAck send apiary:pty-ack
ptyAttach send apiary:pty-attach
ptyData event apiary:pty-data
ptyDetach send apiary:pty-detach
ptyExit event apiary:pty-exit
ptyKill send apiary:pty-kill
ptyLink event apiary:pty-link
ptyResize send apiary:pty-resize
ptyResume send apiary:pty-resume
ptyRunning invoke apiary:pty-running
ptySessions invoke apiary:pty-sessions
ptySessionsChanged event apiary:pty-sessions-changed
ptySnapshot invoke apiary:pty-snapshot
ptyWrite send apiary:pty-write
readImage invoke apiary:read-image
refresh invoke apiary:refresh
remoteClients invoke apiary:remote-clients
remoteClientsChanged event apiary:remote-clients-changed
remoteConnect invoke apiary:remote-connect
remoteConnecting event apiary:remote-connecting
remoteDisconnectAll invoke apiary:remote-disconnect-all
remoteForgetHost invoke apiary:remote-forget-host
remoteHosts invoke apiary:remote-hosts
remoteHostsChanged event apiary:remote-hosts-changed
remotePairing invoke apiary:remote-pairing
remotePairingNew invoke apiary:remote-pairing-new
remoteServerState invoke apiary:remote-server-state
remoteServerStateChanged event apiary:remote-server-state-changed
remoteStartAndConnect invoke apiary:remote-start-and-connect
remoteStatus event apiary:remote-status
remoteStatusNow invoke apiary:remote-status-now
removeSession invoke apiary:remove-session
renameSession invoke apiary:rename-session
renameTerminalInClaude send apiary:rename-terminal-in-claude
repoWebLocation invoke apiary:repo-web-location
reportLayout invoke apiary:report-layout
reportTabs send apiary:report-tabs
requestLayoutFlush event apiary:request-layout-flush
requireWindowWidth send apiary:require-window-width
residentClear invoke apiary:resident-clear
residentHistory invoke apiary:resident-history
residentKinds invoke apiary:resident-kinds
residentMessage event apiary:resident-message
residentPermissionAnswer invoke apiary:resident-permission-answer
residentPickFolder invoke apiary:resident-pick-folder
residentQuickAction invoke apiary:resident-quick-action
residentRedigest invoke apiary:resident-redigest
residentRestart invoke apiary:resident-restart
residentSeen invoke apiary:resident-seen
residentSend invoke apiary:resident-send
residentStop invoke apiary:resident-stop
residentTicketAction invoke apiary:resident-ticket-action
residentTickets invoke apiary:resident-tickets
residentUseBrowsedFolder invoke apiary:resident-use-browsed-folder
residentsAdd invoke apiary:residents-add
residentsChanged event apiary:residents-changed
residentsList invoke apiary:residents-list
resume invoke apiary:resume
saveImage invoke apiary:save-image
scheduleCancel invoke apiary:schedule-cancel
scheduleChanged event apiary:schedule-changed
scheduleDefault invoke apiary:schedule-default
scheduleList invoke apiary:schedule-list
scheduleSendNow invoke apiary:schedule-send-now
scheduleSet invoke apiary:schedule-set
searchContent invoke apiary:search-content
searchRebuild invoke apiary:search-rebuild
searchStatus invoke apiary:search-status
seedLibraryState invoke apiary:seed-library-state
selectTab event apiary:select-tab
sendPrompt invoke apiary:send-prompt
sessionAccountGet invoke apiary:session-account-get
sessionAccountSwitch invoke apiary:session-account-switch
sessionAccountsChanged event apiary:session-accounts-changed
sessionAccountsList invoke apiary:session-accounts-list
sessionNote invoke apiary:session-note
sessionReload invoke apiary:session-reload
setLibraryState invoke apiary:set-library-state
setSessionNote invoke apiary:set-session-note
setTitleBarColors send apiary:set-title-bar-colors
settingsGet invoke apiary:settings-get
settingsSet invokeLoose apiary:settings-set
slackChanged event apiary:slack-changed
slackConfigure invoke apiary:slack-configure
slackStatus invoke apiary:slack-status
slackTest invoke apiary:slack-test
spellingCheck local -
spellingGetLanguages invoke apiary:spelling-get-languages
spellingSetLanguage invoke apiary:spelling-set-language
statusBarChanged event apiary:status-bar-changed
statusBarItems invoke apiary:status-bar-items
statusBarPanel invoke apiary:status-bar-panel
statusBarRefresh invoke apiary:status-bar-refresh
tabAdopt event apiary:tab-adopt
tabAdoptHere invoke apiary:tab-adopt-here
tabClaimed event apiary:tab-claimed
tabDetach invoke apiary:tab-detach
tabDropped invoke apiary:tab-dropped
terminalBusy invoke apiary:terminal-busy
terminalTypedInput invoke apiary:terminal-typed-input
themeApply invoke apiary:theme-apply
themeChanged event apiary:theme-changed
themeDelete invoke apiary:theme-delete
themeGenerate invokeLoose apiary:theme-generate
themeGenerateCancel send apiary:theme-generate-cancel
themeGpuCompositing invoke apiary:theme-gpu-compositing
themeInitial sync apiary:theme-initial
themeRename invoke apiary:theme-rename
themeSave invoke apiary:theme-save
themeSetOptions invokeLoose apiary:theme-set-options
themeState invoke apiary:theme-state
toggleSidebar event apiary:toggle-sidebar
transcript invoke apiary:transcript
transcriptAfter invoke apiary:transcript-after
transcriptFind invoke apiary:transcript-find
tree invoke apiary:tree
treeChanged event apiary:tree-changed
updateChanged event apiary:update-changed
updateCheck invoke apiary:update-check
updateDismiss invoke apiary:update-dismiss
updateDownload invoke apiary:update-download
updateInstall invoke apiary:update-install
updateInstallAndRestart invoke apiary:update-install-and-restart
updateOpenDownloaded invoke apiary:update-open-downloaded
updatePrepareInstall invoke apiary:update-prepare-install
updateSkip invoke apiary:update-skip
updateStatus invoke apiary:update-status
vsCodeAvailable invoke apiary:vscode-available
windowCloseConfirm invoke apiary:window-close-confirm
windowCloseRequested event apiary:window-close-requested
worktreeCreate invoke apiary:worktree-create
worktreeCreateOptions invoke apiary:worktree-create-options
`.trim().split('\n')

/** An entry of an area file: two spaces, the key, then the declaring call. */
const DECLARED = /^ {2}(\w+): (?:invoke|invokeLoose|send|sendLoose|event|sync|local)\b/gm

/** Every channel of `IPC`, in the recorded list's format. */
const current = Object.entries(IPC).map(([key, spec]) => {
  const channel = 'channel' in spec ? spec.channel : '-'
  const loose = 'loose' in spec && spec.loose === true ? 'Loose' : ''
  return `${key} ${spec.kind}${loose} ${channel}`
})

describe('the contract after the split', () => {
  it('keeps every channel recorded before the split, with its kind and wire name', () => {
    const now = new Set(current)
    expect(RECORDED.filter((line) => !now.has(line))).toEqual([])
  })

  it('declares every channel in exactly one area file, and spreads every area into IPC', () => {
    const groups = groupFiles()
    expect(groups.length, 'the contract has no area files under src/shared/ipc/contract/').toBeGreaterThan(0)
    const declared = groups.flatMap((file) => [...file.text.matchAll(DECLARED)].map((m) => m[1] ?? ''))
    const twice = declared.filter((key, i) => declared.indexOf(key) !== i)
    expect(twice, 'declared in two area files: the spread keeps only one of them').toEqual([])
    expect([...declared].sort()).toEqual(Object.keys(IPC).sort())
  })

  it('is a spread of the area objects and the derived types, under 100 lines', () => {
    const contract = contractFiles().find((file) => file.rel === CONTRACT_FILE)?.text ?? ''
    expect(contract.split('\n').length).toBeLessThan(100)
    expect(contract).toContain('export const IPC = {')
    expect(contract).toContain('export type ApiaryApi')
  })

  it('spreads each area object into IPC by its name', () => {
    const contract = contractFiles().find((file) => file.rel === CONTRACT_FILE)?.text ?? ''
    expect(groupFiles().length, 'no area files under src/shared/ipc/contract/').toBeGreaterThan(0)
    for (const file of groupFiles()) {
      const name = file.text.match(/^export const (\w+_IPC) = \{$/m)?.[1]
      expect(name, `${file.rel} must export its channels as \`export const <AREA>_IPC = {\``).toBeDefined()
      expect(contract, `${file.rel}: src/shared/ipc/contract.ts must spread ${name}`).toContain(`...${name},`)
    }
  })
})
