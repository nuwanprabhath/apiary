# File ownership

Part of [the multi-provider plan](../multi-provider-architecture.md). Each cell names the one stream that may edit those files in that
wave; "–" means nobody. Wave 1 is one serial owner, so its cells name the steps. Files of one folder with the same owners share a row.

Rules:

- A file missing from both tables belongs to nobody. If a stream needs one, it says so in its report and the lead decides.
- **Wave 1 may also edit any existing test that only needs a new field or argument.** The tables name every file that the type changes break in
  `npm run typecheck`, found by making those changes in a copy of the repo.
- Only the lead edits `package.json`, `CHANGELOG.md`, baselines and `*.allow.json` files, apart from those listed here, and
  `RELEASED_PROVIDERS` in `src/shared/domain/provider.ts` after Wave 3.
- A new test file next to a stream's listed ones is fine when its name starts with the stream's subject.

## Existing files (280)

| Folder | Files | 1 | 2a | 2b | 2c | 3 |
| --- | --- | --- | --- | --- | --- | --- |
| `./` | `config/lint/.dependency-cruiser.cjs`, `CLAUDE.md` | W1.4 | – | – | – | – |
| `docs/adr/` | `README.md` | W1.6 | – | – | – | – |
| `docs/architecture/` | `README.md` | – | – | – | – | F |
| `docs/` | `environment.md` | W1.3, W1.4 | – | – | – | – |
| `docs/` | `testing.md` | – | – | – | – | F |
| `eslint/` | `sanctioned.js` | W1.4 | – | – | – | – |
| `scripts/` | `new.mjs` | W1.1 | – | – | – | – |
| `src/main/app/` | `backgroundWork.ts`, `knowledgeContainer.ts`, `privacyContainer.ts`, `proactiveContainer.ts`, `regentRecordContainer.ts`, `residentsContainer.ts` | – | – | C2 | – | – |
| `src/main/app/` | `container.ts` | W1.4 | – | C2 | – | – |
| `src/main/app/` | `containerPaths.ts` | W1.3 | – | – | – | – |
| `src/main/app/` | `continuityContainer.ts`, `ipcStateContainer.ts`, `scheduleContainer.ts` | – | – | C1 | – | – |
| `src/main/app/` | `drivingContainer.ts` | W1.2 | – | C1 | – | – |
| `src/main/app/` | `env.ts`, `watcherContainer.ts` | W1.4 | – | – | – | – |
| `src/main/app/` | `privacyTargetsContainer.ts` | W1.3 | – | C2 | – | – |
| `src/main/app/` | `servicesContainer.ts` | W1.3, W1.4 | A | – | – | – |
| `src/main/` | `appService.ts` | W1.5 | A | – | – | – |
| `src/main/chat/` | `aside.ts`, `chatManager.ts`, `chatSession.ts` | – | A | – | – | – |
| `src/main/chat/` | `chatService.ts` | W1.5 | A | – | – | – |
| `src/main/claude/` | `claudeRename.ts` | – | A | – | – | – |
| `src/main/claude/` | `claudeSessionTracker.ts`, `trackerAccounts.ts` | – | – | C1 | – | – |
| `src/main/continuity/` | `interruptedWork.ts`, `resumeNote.ts` | – | – | C1 | – | – |
| `src/main/desk/` | `deskControls.ts`, `deskPiece.ts`, `memoryDesk.ts`, `sentMessages.ts`, `slackDesk.ts` | – | – | C2 | – | – |
| `src/main/driving/` | `sessionDriver.ts` | W1.5 | – | C1 | – | – |
| `src/main/driving/` | `terminalTurns.ts` | – | – | C1 | – | – |
| `src/main/exec/` | `childEnv.ts`, `processIsolation.ts`, `processTree.ts`, `spawnLoginShell.ts` | – | A | – | – | – |
| `src/main/git/` | `gitService.ts` | W1.5 | – | – | – | – |
| `src/main/` | `index.ts` | W1.5 | – | – | – | – |
| `src/main/ipc/handlers/` | `folders.ts`, `git.ts` | W1.5 | – | – | – | – |
| `src/main/ipc/handlers/` | `sessions.ts` | W1.2, W1.5 | – | – | – | – |
| `src/main/ipc/` | `index.ts` | W1.5 | – | – | – | – |
| `src/main/knowledge/` | `digester.ts`, `knowledgeService.ts` | – | – | C2 | – | – |
| `src/main/plugins/` | `pluginService.ts` | W1.4 | – | – | – | – |
| `src/main/privacy/` | `exportService.ts`, `purgeService.ts`, `retentionSweeper.ts` | – | – | C2 | – | – |
| `src/main/proactive/` | `engine.ts`, `engineTypes.ts`, `historyScan.ts` | – | – | C2 | – | – |
| `src/main/pty/` | `ptyManager.ts` | W1.5 | A | – | – | – |
| `src/main/remote/` | `scopes.ts` | W1.5 | – | – | – | – |
| `src/main/residents/mcp/` | `deskControl.ts`, `deskTools.ts`, `resumeLine.ts`, `toolKit.ts`, `tools.ts` | – | – | C2 | – | – |
| `src/main/residents/` | `regentPrompt.ts`, `residentCreate.ts` | – | – | C2 | – | – |
| `src/main/schedule/` | `scheduleService.ts` | – | – | C1 | – | – |
| `src/main/sessions/` | `sessionActions.ts` | – | – | C1 | – | – |
| `src/main/sessions/` | `sessionCatalog.ts` | W1.3 | – | – | – | – |
| `src/main/settings/` | `settingsService.ts` | W1.4 | – | – | – | – |
| `src/main/sources/` | `claudeProjects.ts` | W1.3 | – | – | – | – |
| `src/main/statusBar/` | `builtin.ts`, `registry.ts`, `types.ts` | W1.4 | – | – | – | – |
| `src/main/statusBar/claudeUsage/` | `plugin.ts`, `present.ts` | – | – | B2 | – | – |
| `src/main/store/` | `CLAUDE.md`, `schema.ts`, `sessionStore.ts` | W1.3 | – | – | – | – |
| `src/main/terminals/` | `activeTabsService.ts` | W1.2 | – | C1 | – | – |
| `src/main/terminals/` | `terminalService.ts` | W1.2, W1.5 | A | – | – | – |
| `src/main/tree/` | `buildTree.ts` | W1.2, W1.3 | – | – | – | – |
| `src/renderer/app/` | `App.tsx`, `useSessionStarters.ts` | – | – | – | – | E2 |
| `src/renderer/features/chat/` | `AccountSwitchPrompt.tsx`, `AsideCard.tsx`, `AskedQuestion.tsx`, `ChatTimeline.tsx`, `CommandPalette.tsx`, `ModeMenu.tsx`, `ModelPicker.tsx`, `PermissionCard.tsx`, `QuestionCard.tsx`, `WorkingLine.tsx`, `paletteActions.ts` | – | – | – | – | E1 |
| `src/renderer/features/dialogs/` | `ConflictDialog.tsx`, `DeleteSessionDialog.tsx`, `DialogHost.tsx`, `ImportDialog.tsx`, `ImportGroup.tsx` | – | – | – | – | E2 |
| `src/renderer/features/git/` | `NewWorktreeDialog.tsx`, `WorktreeNameStep.tsx` | – | – | – | – | E2 |
| `src/renderer/features/pane/` | `PendingChat.tsx`, `SessionHeader.tsx`, `SessionTab.tsx`, `TabContextMenu.tsx`, `TabListMenu.tsx`, `ViewToggle.tsx`, `paneTypes.ts`, `useTerminalHandoff.ts` | – | – | – | – | E2 |
| `src/renderer/features/pane/` | `SessionBody.tsx` | – | – | – | – | E1 |
| `src/renderer/features/pets/` | `usePetBrain.ts` | – | – | C2 | – | – |
| `src/renderer/features/schedule/` | `AutoContinueBar.tsx`, `ScheduleDialog.tsx` | – | – | – | – | E1 |
| `src/renderer/features/settings/` | `SettingsDialog.tsx`, `generalEntries.ts`, `registry.tsx`, `settingsIndex.ts` | – | – | – | – | D |
| `src/renderer/features/settings/sections/` | `AccountsSection.tsx`, `AutoContinueSetting.tsx`, `GeneralSection.tsx`, `PrivacyConsentDialog.tsx`, `ResidentsSection.tsx` | – | – | – | – | D |
| `src/renderer/features/settings/sections/` | `PrivacySection.tsx` | W1.5 | – | – | – | D |
| `src/renderer/features/settings/sections/` | `PurgeDialog.tsx` | W1.3 | – | – | – | D |
| `src/renderer/features/sidebar/` | `ActiveSection.tsx`, `ActivityLegend.tsx`, `FolderGroupHeader.tsx`, `FolderRowControls.tsx`, `PendingSection.tsx`, `SessionRow.tsx`, `SidebarNotices.tsx`, `sidebarMenuItems.ts` | – | – | – | – | E2 |
| `src/renderer/features/statusBar/` | `StatusBar.tsx`, `useAccountUsageItems.ts` | – | – | – | – | D |
| `src/renderer/features/terminal/` | `TerminalView.tsx` | – | – | – | – | E1 |
| `src/renderer/features/transcript/` | `Composer.tsx`, `ComposerActions.tsx`, `PlaybooksChip.tsx`, `useChatChoices.ts`, `useComposerSend.ts` | – | – | – | – | E1 |
| `src/renderer/features/workspace/` | `tabReducers.ts`, `usePendingSessions.ts`, `workspaceTypes.ts` | – | – | – | – | E2 |
| `src/renderer/state/` | `folderBrowser.ts`, `git.ts`, `sessions.ts` | W1.5 | – | – | – | – |
| `src/renderer/state/` | `petsStore.ts` | – | – | C2 | – | – |
| `src/renderer/state/` | `treeShare.ts` | W1.2 | – | – | – | – |
| `src/renderer/` | `styles.css` | W1.6 | – | – | – | – |
| `src/renderer/ui/message/` | `FoldedMessage.tsx`, `MessageRow.tsx` | – | – | – | – | E1 |
| `src/shared/domain/` | `chat.ts`, `ids.ts`, `pty.ts`, `session.ts`, `statusBar.ts`, `tabs.ts` | W1.2 | – | – | – | – |
| `src/shared/domain/` | `privacy.ts` | W1.3, W1.5 | – | – | – | – |
| `src/shared/ipc/` | `argGuards.ts` | W1.5 | – | – | – | – |
| `src/shared/ipc/` | `contract.ts` | W1.1 | – | – | – | – |
| `src/shared/` | `redact.ts` | W1.4 | – | – | – | – |
| `src/shared/settings/` | `schema.ts` | W1.4 | – | – | – | – |
| `tests/component/` | `appPropStability.test.tsx`, `messageRowMemo.test.tsx`, `openSessionRequested.test.tsx`, `paneRailSetup.ts`, `remote.test.tsx`, `windowButtons.test.tsx` | W1.2 | – | – | – | – |
| `tests/component/` | `composer.test.tsx`, `paletteActions.test.tsx`, `schedule.test.tsx`, `transcriptChat.test.tsx` | – | – | – | – | E1 |
| `tests/component/fake/` | `sessions.ts`, `state.ts`, `tabs.ts` | W1.2 | – | – | – | – |
| `tests/component/` | `fakeApiary.ts` | W1.2, W1.5 | – | – | – | – |
| `tests/component/` | `import.test.tsx`, `newSession.test.tsx`, `newWorktree.test.tsx`, `sessionTabs.test.tsx`, `sidebar.test.tsx`, `tabListMenu.test.tsx` | – | – | – | – | E2 |
| `tests/component/` | `petActionsStore.test.tsx`, `petLayer.test.tsx` | W1.2 | – | C2 | – | – |
| `tests/component/` | `privacySection.test.tsx` | W1.5 | – | – | – | D |
| `tests/component/` | `settings.test.tsx`, `settingsAccounts.test.tsx`, `settingsSearch.test.tsx`, `settingsSearchIndex.test.tsx`, `statusBar.test.tsx` | – | – | – | – | D |
| `tests/component/ui/` | `remote.ui.test.tsx`, `windowButtons.ui.test.tsx` | W1.2 | – | – | – | – |
| `tests/contract/` | `bridgeContract.ts` | W1.5 | – | – | – | – |
| `tests/e2e/` | `helpers.ts` | W1.6 | – | – | – | – |
| `tests/e2e/` | `newSession.spec.ts`, `pluginBar.spec.ts` | – | – | – | – | F |
| `tests/fixtures/` | `regentRecord.ts` | – | – | C2 | – | – |
| `tests/integration/` | `chatManager.test.ts`, `processKill.test.ts` | – | A | – | – | – |
| `tests/integration/desk/` | `regentOverSlack.test.ts`, `sentMessages.test.ts`, `slackToSession.test.ts` | – | – | C2 | – | – |
| `tests/integration/driving/` | `startSession.test.ts` | – | – | C1 | – | – |
| `tests/integration/knowledge/` | `digester.test.ts` | – | – | C2 | – | – |
| `tests/integration/privacy/` | `proactiveRights.test.ts` | W1.3 | – | C2 | – | – |
| `tests/integration/privacy/` | `purgeErasure.test.ts` | – | – | C2 | – | – |
| `tests/integration/proactive/` | `support.ts` | – | – | C2 | – | – |
| `tests/integration/residents/` | `mcpTools.test.ts` | – | – | C2 | – | – |
| `tests/integration/` | `sessionStore.test.ts` | W1.3 | – | – | – | – |
| `tests/integration/` | `setup.ts` | W1.6 | – | – | – | – |
| `tests/integration/support/` | `loopbackWorld.ts` | W1.6 | – | – | – | – |
| `tests/unit/` | `activeTabsEqual.test.ts`, `buildTree.test.ts`, `paneFold.test.ts`, `paneRail.test.ts`, `pruneSidebarTree.test.ts`, `recentSessions.test.ts`, `searchLoad.test.ts`, `sessionRank.test.ts`, `treeFilter.test.ts`, `treeShare.test.ts`, `workspaceReducerWindow.test.ts`, `workspaceStore.test.ts` | W1.2 | – | – | – | – |
| `tests/unit/` | `activeTabsService.test.ts`, `claudeSessionTracker.test.ts`, `sessionActions.test.ts`, `trackerAccounts.test.ts` | – | – | C1 | – | – |
| `tests/unit/architecture/` | `claudeStartsWithAccount.test.ts` | W1.4 | – | – | – | – |
| `tests/unit/architecture/` | `codeSize.allow.json`, `contractCoverage.test.ts`, `looseGuards.test.ts`, `pathArgs.test.ts` | W1.1 | – | – | – | – |
| `tests/unit/architecture/` | `privacyGated.test.ts` | W1.5 | – | – | – | – |
| `tests/unit/` | `chatService.test.ts`, `chatSessionProcess.test.ts`, `chatSpawnError.test.ts`, `claudeRename.test.ts`, `processIsolation.test.ts`, `processTree.test.ts` | – | A | – | – | – |
| `tests/unit/` | `claudeProjectsSource.test.ts`, `privacyStatus.test.ts`, `sessionCatalog.test.ts` | W1.3 | – | – | – | – |
| `tests/unit/` | `claudeUsage.test.ts` | – | – | B2 | – | – |
| `tests/unit/` | `container.test.ts` | W1.4 | – | C2 | – | – |
| `tests/unit/continuity/` | `interruptedWork.test.ts` | – | – | C1 | – | – |
| `tests/unit/desk/` | `desk.test.ts`, `deskWorld.ts`, `memoryDesk.test.ts`, `sentMessages.test.ts`, `slackDesk.test.ts` | – | – | C2 | – | – |
| `tests/unit/driving/` | `sessionDriver.test.ts`, `terminalTurns.test.ts` | – | – | C1 | – | – |
| `tests/unit/` | `env.test.ts`, `pluginService.test.ts`, `settingsSchema.test.ts`, `settingsScope.test.ts`, `settingsService.test.ts`, `statusBarRegistry.test.ts` | W1.4 | – | – | – | – |
| `tests/unit/` | `gitService.test.ts`, `privacyDomain.test.ts` | W1.5 | – | – | – | – |
| `tests/unit/knowledge/` | `digesterGate.test.ts`, `knowledgeService.test.ts` | – | – | C2 | – | – |
| `tests/unit/` | `newGenerator.test.ts` | W1.1 | – | – | – | – |
| `tests/unit/privacy/` | `exportService.test.ts`, `retentionSweeper.test.ts` | – | – | C2 | – | – |
| `tests/unit/privacy/` | `purgeService.test.ts` | W1.3 | – | C2 | – | – |
| `tests/unit/proactive/` | `engine.test.ts` | – | – | C2 | – | – |
| `tests/unit/residents/` | `deskTools.test.ts`, `fullIds.test.ts`, `regentPrompt.test.ts`, `regentRealCalls.test.ts`, `resumeLine.test.ts` | – | – | C2 | – | – |
| `tests/unit/schedule/` | `scheduleService.test.ts` | – | – | C1 | – | – |
| `tests/unit/` | `sessionMenuItems.test.ts` | – | – | – | – | E2 |
| `tests/unit/` | `terminalService.test.ts` | W1.5 | A | – | – | – |
| `tests/unit/` | `workspaceReducer.test.ts` | W1.2 | – | – | – | E2 |

## New files (131)

The first owner creates the file. Files with a later owner start as a compiling stub, or are complete and get their callers later.

| Folder | Files | 1 | 2a | 2b | 2c | 3 |
| --- | --- | --- | --- | --- | --- | --- |
| `docs/adr/` | `0029-other-providers-behind-one-adapter.md` | W1.6 | – | – | – | – |
| `docs/architecture/` | `providers.md` | W1.4 | – | – | – | F |
| `src/main/app/` | `providersContainer.ts` | W1.4, W1.5 | A | – | – | – |
| `src/main/chat/` | `claudeChat.ts`, `claudeHandover.ts` | – | A | – | – | – |
| `src/main/ipc/handlers/` | `providers.ts` | W1.5 | – | C1 | – | – |
| `src/main/providers/acp/` | `acpClient.ts`, `acpGuards.ts`, `acpProcess.ts`, `acpTypes.ts` | W1.6 | – | – | – | – |
| `src/main/providers/antigravity/` | `acpEngine.ts`, `acpEvents.ts`, `acpForms.ts` | – | – | B1 | – | – |
| `src/main/providers/antigravity/` | `chat.ts`, `conversations.ts`, `index.ts` | W1.4 | – | B1 | – | – |
| `src/main/providers/antigravity/` | `launch.ts`, `probe.ts`, `usage.ts` | W1.4 | – | B2 | – | – |
| `src/main/providers/claude/` | `claudeAdapter.ts` | W1.4 | A | – | – | – |
| `src/main/providers/claude/` | `claudeLaunch.ts` | – | A | – | – | – |
| `src/main/providers/codex/` | `index.ts` | W1.4 | – | – | – | – |
| `src/main/providers/` | `conversationSync.ts` | W1.5 | – | C1 | – | – |
| `src/main/providers/` | `helperAccess.ts` | W1.5 | – | C2 | – | – |
| `src/main/providers/journal/` | `journal.ts`, `types.ts` | W1.3 | – | – | – | – |
| `src/main/providers/` | `registry.ts`, `types.ts` | W1.4 | – | – | – | – |
| `src/main/sessions/` | `handover.ts` | – | – | C1 | – | – |
| `src/main/sessions/` | `providerSwitch.ts` | W1.5 | – | C1 | – | – |
| `src/main/sources/` | `sessionSource.ts` | W1.3 | – | – | – | – |
| `src/main/statusBar/antigravityUsage/` | `plugin.ts` | W1.4 | – | B2 | – | – |
| `src/main/statusBar/antigravityUsage/` | `present.ts` | – | – | B2 | – | – |
| `src/main/store/` | `providerStore.ts` | W1.3 | – | – | – | – |
| `src/renderer/features/chat/` | `AgentChip.tsx`, `QuietNotice.tsx`, `TurnEnding.tsx` | – | – | – | – | E1 |
| `src/renderer/features/dialogs/` | `ProviderSwitchDialog.tsx` | – | – | – | – | E2 |
| `src/renderer/features/settings/sections/` | `ProvidersSection.tsx` | – | – | – | – | D |
| `src/renderer/features/sidebar/` | `ProviderStartMenu.tsx` | – | – | – | – | E2 |
| `src/renderer/features/statusBar/` | `StatusBarItemButton.tsx` | – | – | – | – | D |
| `src/renderer/state/` | `providerSwitchStore.ts` | W1.5 | – | – | – | E2 |
| `src/renderer/state/` | `providersStore.ts` | W1.5 | – | – | – | – |
| `src/renderer/styles/` | `38-providers.css` | W1.6 | – | – | – | E2 |
| `src/renderer/styles/` | `53-settings-providers.css` | W1.6 | – | – | – | D |
| `src/renderer/ui/` | `ProviderBadge.tsx` | W1.6 | – | – | – | – |
| `src/shared/` | `antigravityScreen.ts` | – | – | B2 | – | – |
| `src/shared/` | `chatFold.ts` | W1.2 | – | – | – | – |
| `src/shared/domain/` | `chatEvents.ts`, `provider.ts` | W1.2 | – | – | – | – |
| `src/shared/ipc/contract/` | `app.ts`, `chat.ts`, `helpers.ts`, `remote.ts`, `sessions.ts`, `terminals.ts` | W1.1 | – | – | – | – |
| `src/shared/ipc/contract/` | `providers.ts` | W1.5 | – | – | – | – |
| `src/shared/` | `screenProfiles.ts` | W1.2 | – | B2 | – | – |
| `src/shared/settings/` | `providers.ts` | W1.4 | – | – | – | – |
| `tests/agy-compat/` | `agyCompat.test.ts`, `liveAgy.ts`, `verified.json` | – | – | – | – | F |
| `tests/component/` | `agentChip.test.tsx`, `antigravityChat.test.tsx` | – | – | – | – | E1 |
| `tests/component/fake/` | `providers.ts` | W1.5 | – | – | – | F |
| `tests/component/` | `providerBadge.test.tsx` | W1.6 | – | – | – | – |
| `tests/component/` | `providerNewSession.test.tsx`, `providerSwitchDialog.test.tsx`, `providerTabs.test.tsx` | – | – | – | – | E2 |
| `tests/component/` | `providersSettings.test.tsx`, `severalMeters.test.tsx` | – | – | – | – | D |
| `tests/component/ui/` | `agentChip.ui.test.tsx`, `antigravityChat.ui.test.tsx` | – | – | – | – | E1 |
| `tests/component/ui/` | `newSessionMenu.ui.test.tsx`, `providerSwitchDialog.ui.test.tsx`, `providerTabs.ui.test.tsx` | – | – | – | – | E2 |
| `tests/component/ui/` | `providersSettings.ui.test.tsx`, `severalMeters.ui.test.tsx` | – | – | – | – | D |
| `tests/contract/clauses/` | `providers.ts` | W1.5 | – | C1 | – | – |
| `tests/e2e/` | `providers.spec.ts` | – | – | – | – | F |
| `tests/fixtures/agy/` | `acp-capacity-503-silent-then-deny.jsonl`, `acp-handshake-and-errors.jsonl`, `acp-load-after-lost-turn.jsonl`, `acp-load-terminal-session.jsonl`, `acp-permission-allow-deny-command.jsonl`, `acp-thought-question-auto-steer-image.jsonl`, `terminal-idle-working-permission.txt`, `usage.json` | W1.6 | – | – | – | – |
| `tests/fixtures/` | `fake-agy.mjs` | W1.6 | – | B1 | – | – |
| `tests/fixtures/` | `fake-codex.mjs` | W1.6 | – | – | – | – |
| `tests/integration/` | `providerStore.test.ts` | W1.3 | – | – | – | – |
| `tests/integration/providers/` | `antigravityChat.test.ts`, `importConversations.test.ts`, `providerEnv.test.ts`, `switchProvider.test.ts`, `terminalToChat.test.ts` | – | – | – | J | – |
| `tests/unit/` | `antigravityUsagePlugin.test.ts` | – | – | B2 | – | – |
| `tests/unit/architecture/` | `agyPrintDenied.test.ts` | W1.6 | – | – | – | – |
| `tests/unit/architecture/` | `contractText.ts` | W1.1 | – | – | – | – |
| `tests/unit/architecture/` | `handoverOnlyByPopup.test.ts` | – | – | C1 | – | – |
| `tests/unit/architecture/` | `helpersReadGated.test.ts` | – | – | C2 | – | – |
| `tests/unit/providers/` | `acpClient.test.ts`, `acpGuards.test.ts`, `fakeAgy.test.ts` | W1.6 | – | – | – | – |
| `tests/unit/providers/` | `acpEvents.test.ts`, `acpForms.test.ts`, `antigravityConversations.test.ts`, `antigravityEngine.test.ts` | – | – | B1 | – | – |
| `tests/unit/providers/` | `antigravityLaunch.test.ts`, `antigravityScreen.test.ts`, `antigravityUsage.test.ts` | – | – | B2 | – | – |
| `tests/unit/providers/` | `chatFold.test.ts`, `providerDomain.test.ts` | W1.2 | – | – | – | – |
| `tests/unit/providers/` | `claudeChat.test.ts`, `claudeHandover.test.ts`, `claudeLaunch.test.ts` | – | A | – | – | – |
| `tests/unit/providers/` | `codexStub.test.ts`, `providerSettings.test.ts`, `registry.test.ts` | W1.4 | – | – | – | – |
| `tests/unit/providers/` | `conversationSync.test.ts`, `helperAccess.test.ts`, `sessionStart.test.ts` | W1.5 | – | – | – | – |
| `tests/unit/providers/` | `handover.test.ts`, `providerSwitch.test.ts` | – | – | C1 | – | – |
| `tests/unit/providers/` | `journal.test.ts` | W1.3 | – | – | – | – |
| `tests/unit/providers/` | `residentProviders.test.ts`, `utilityProvider.test.ts` | – | – | C2 | – | – |
| `tests/unit/providers/` | `screenProfiles.test.ts` | W1.2 | – | B2 | – | – |
| `config/vitest/` | `agy-compat.config.ts` | – | – | – | – | F |
