# Working on Apiary

Apiary is an Electron 45 + React 19 + strict-TS desktop app for browsing, searching and resuming
coding agents' sessions (Claude Code, Antigravity, and Codex and OpenCode as previews) across folders and git worktrees. This file is the map, the commands, the rules
with what enforces each, and the recipes. The reasons live next to the code: a nested `CLAUDE.md`
in that folder (it loads when you read a file there), or `docs/architecture/*.md` for topics that
span main and renderer. Index at the end.

## Map

- `src/main/`: the Electron main process, everything that touches the machine. `app/container.ts`
  (`createContainer`, `createServices`) builds every long-lived object; `appService.ts` is a facade.
- `src/renderer/`: React, no Node. Stores and commands in `state/` are the only code that touches
  `window.apiary`; stores are built with `createIpcStore`.
- `src/shared/`: types, guards and pure helpers for both sides. `shared/ipc/contract/<area>.ts` declares
  every channel; `ApiaryApi`, the preload bridge and main's handler types derive from it.
- Tests: `tests/unit`, `tests/integration`, `tests/component` (Chromium, `fakeApiary.ts`),
  `tests/contract` (one spec run on the fake and on real main), `tests/e2e`. See [`tests/CLAUDE.md`](tests/CLAUDE.md).
- `config/`: the tool configs (tests, lint, build), one line each in [`config/README.md`](config/README.md).

| Area | Main | Shared | Renderer | Tests |
| --- | --- | --- | --- | --- |
| IPC | `main/ipc/registrar.ts`, `main/ipc/handlers/`, `app/ipcStateContainer.ts` | `shared/ipc/` | `preload/index.ts` (generated), commands in `state/` | `unit/ipc*`, `contract/bridgeContract.ts` (clauses in `contract/clauses/`) |
| Sessions, scan, store | `app/servicesContainer.ts` (`createServices`), `app/watcherContainer.ts`, `main/sources/`, `main/scanner/`, `main/sessions/`, `main/store/` ([CLAUDE.md](src/main/store/CLAUDE.md)) | `shared/domain/session.ts` | `state/treeStore.ts` | `integration/sessionStore.test.ts`, `e2e/sidebar*.spec.ts` |
| Terminals, ptys | `main/pty/` ([CLAUDE.md](src/main/pty/CLAUDE.md)), `main/terminals/` | `shared/domain/pty.ts` | `features/terminal/`, `state/ptyBus.ts` | `unit/screenSnapshot*`, `e2e/terminal*.spec.ts` |
| Windows, tabs, layouts, following | `main/windows/` | `shared/domain/tabs.ts`, `shared/activity.ts` | `features/workspace/` (store, reducer, `useSessionFollowing.ts`), `features/pane/useShellTerminals.ts`, `state/layout.ts` | `unit/workspace*`, `e2e/{multiWindow,detachTab,sessionFollowing}.spec.ts`; docs: [windows-and-tabs](docs/architecture/windows-and-tabs.md), [activity](docs/architecture/activity.md), [session-following](docs/architecture/session-following.md) |
| Search | `main/search/` ([CLAUDE.md](src/main/search/CLAUDE.md)) | `shared/treeFilter.ts` | `state/useSessionTreeCache.ts` | `unit/searchLoad.test.ts`, `e2e/search.spec.ts` |
| Message mentions (file names, `#12`/`!34` reference links, their hover card, also on pipeline links) | `main/git/gitService.ts` (`repoWebLocation`, `forgeRefDetails`), `main/git/forgeRefDetails.ts` | `shared/mentions/` ([CLAUDE.md](src/shared/mentions/CLAUDE.md)), `shared/domain/forgeRef.ts` | `ui/message/mentionMarkup.ts`, `ui/message/FileMentions.tsx`, `state/mentions.ts`, `features/references/` ([CLAUDE.md](src/renderer/features/references/CLAUDE.md)) | `unit/mentions.test.ts`, `unit/forgeRefDetails.test.ts`, `integration/repoWebLocation.test.ts`, `component/referenceLinks.test.tsx`, `component/referencesFeature.test.tsx`, `component/fileMentions.test.tsx` |
| Knowledge (refs, topic digests) | `main/knowledge/` ([CLAUDE.md](src/main/knowledge/CLAUDE.md)) | `shared/domain/residents.ts` | none | `unit/knowledge/`, `integration/knowledge/`, `integration/searchRefs.test.ts` |
| Chat mode | `main/chat/` ([CLAUDE.md](src/main/chat/CLAUDE.md)) | `shared/domain/chat.ts`, `shared/chatTimeline.ts` | `features/chat/` ([CLAUDE.md](src/renderer/features/chat/CLAUDE.md)), `state/chatStore.ts` | `unit/chat*`, `e2e/transcriptChat.spec.ts`; doc: [chat](docs/architecture/chat.md) |
| Driving sessions (send, start, watch) | `main/driving/` ([CLAUDE.md](src/main/driving/CLAUDE.md)), `app/drivingContainer.ts` | none | none | `unit/driving/`, `integration/driving/` |
| Providers (Claude, Antigravity, Codex, OpenCode behind one adapter; their journals) | `main/providers/` ([CLAUDE.md](src/main/providers/CLAUDE.md)), `main/sessions/providerSwitch.ts`, `app/providersContainer.ts` | `shared/providers/` (one descriptor each), `shared/domain/provider.ts`, `shared/settings/providers.ts` | `state/providersStore.ts`, `state/providerSwitchStore.ts`, `features/dialogs/ProviderSwitchDialog.tsx`, the agent chip in `features/chat/AgentChip.tsx` | `unit/providers/`, `integration/providerWiring.test.ts`, `integration/providers/` and `integration/fakeAgy.test.ts` (on `tests/fixtures/fake-agy.mjs`), `conformance/` (every agent, on stand-ins), `e2e/providers.spec.ts`, `tests/agy-compat/` (live, opt-in); doc: [providers](docs/architecture/providers.md) |
| Claude accounts | `main/accounts/` ([CLAUDE.md](src/main/accounts/CLAUDE.md)) | `shared/domain/accounts.ts` | `state/accountsStore.ts`, `state/accountSwitch.ts`, `features/settings/sections/AccountsSection.tsx` | `unit/accounts/`, `integration/accountLaunch.test.ts`, `e2e/accounts.spec.ts`; [ADR-0020](docs/adr/0020-per-session-accounts-are-linked-config-folders.md) |
| Locked login keyring (Linux, no display) | `main/keyring/` ([CLAUDE.md](src/main/keyring/CLAUDE.md)), `app/keyringContainer.ts`, `main/remote/safeStorageCipher.ts` | none | none | `unit/keyring/`, `unit/accounts/signIn.test.ts`, `unit/slack/slackStore.test.ts` |
| Resident agents | `main/residents/` ([CLAUDE.md](src/main/residents/CLAUDE.md)), `main/residents/residentTickets.ts` | `shared/domain/residents.ts` | `state/residentsStore.ts`, `state/residentChat.ts`, `state/residentSettings.ts`, `state/residentPopup.ts`, `features/residents/` ([CLAUDE.md](src/renderer/features/residents/CLAUDE.md)), `features/residents/scout/`, `features/workspace/useOpenSessionRequests.ts` | `unit/residents/`, `integration/residents/`, `component/openSessionRequested.test.tsx`, `component/residentBadge.test.tsx`, `component/residentPopup.test.tsx`; [ADR-0021](docs/adr/0021-resident-agents-get-tools-over-a-token-scoped-local-mcp-server.md) |
| Scheduled messages | `main/schedule/` ([CLAUDE.md](src/main/schedule/CLAUDE.md)), `app/scheduleContainer.ts` | `shared/domain/schedule.ts` | `features/schedule/` ([CLAUDE.md](src/renderer/features/schedule/CLAUDE.md)), `state/scheduleStore.ts` | `unit/schedule/`, `component/schedule.test.tsx`, `e2e/live/scheduledMessage.spec.ts` |
| Playbooks (saved ways of working that sessions follow) | `main/playbooks/` ([CLAUDE.md](src/main/playbooks/CLAUDE.md)), `app/playbooksContainer.ts`; escalations to Regent: `main/escalations/`, `app/escalationsContainer.ts`, `main/residents/mcp/escalationTools.ts` | `shared/playbooks/`, `shared/domain/escalation.ts` | `state/playbooksStore.ts` | `unit/playbooks/`, `unit/playbooksStore.test.ts`, `contract/clauses/playbooks.ts` |
| Regent's desk over Slack (tasks, approvals, status) | `main/desk/` ([CLAUDE.md](src/main/desk/CLAUDE.md)), `app/regentRecordContainer.ts` | `shared/domain/regentMessages.ts` | `features/residents/proactive/SentMessages.tsx` | `unit/desk/`, `integration/desk/`; doc: [slack-desk](docs/architecture/slack-desk.md) |
| Memory resilience (a scope per child, kill causes, resident restart, pressure warnings) | `app/memoryContainer.ts`, `main/exec/processIsolation.ts`, `main/exec/memoryWatch.ts`, `main/residents/residentRecovery.ts`, `main/desk/memoryDesk.ts`, `app/previousRun.ts` | none | none | `unit/processIsolation.test.ts`, `unit/memoryWatch.test.ts`, `unit/desk/memoryDesk.test.ts`, `unit/residents/residentRecovery.test.ts`, `integration/processKill.test.ts`; doc: [memory-resilience](docs/architecture/memory-resilience.md); [ADR-0025](docs/adr/0025-each-long-lived-child-runs-in-its-own-systemd-scope.md) |
| Sessions carrying on after an update (work log, restart reason, start-time resume) | `main/continuity/` ([CLAUDE.md](src/main/continuity/CLAUDE.md)), `app/continuityContainer.ts` | none | none | `unit/continuity/`, `unit/updateService.test.ts`, `unit/cliUpdate.test.ts` |
| Proactive Regent (signals, presence, offers, goals, routines) | `main/proactive/` ([CLAUDE.md](src/main/proactive/CLAUDE.md)), `app/proactiveContainer.ts` | `shared/domain/proactive.ts`, `shared/settings/proactiveSettings.ts` | `features/residents/proactive/`, `state/proactiveStore.ts`, `state/proactiveCommands.ts` | `unit/proactive/`, `contract/clauses/proactive.ts`, `component/proactiveTabs.test.tsx`; doc: [proactive-regent](docs/architecture/proactive-regent.md); [ADR-0028](docs/adr/0028-proactive-regent-acts-only-after-yes.md) |
| Slack connection | `main/slack/` ([CLAUDE.md](src/main/slack/CLAUDE.md)), `app/slackContainer.ts` | `shared/domain/slack.ts` | none | `unit/slack/`, `contract/clauses/slack.ts`; doc: [slack](docs/slack.md) |
| Privacy (strict mode, consents, retention, purge, export) | `main/privacy/` ([CLAUDE.md](src/main/privacy/CLAUDE.md)), `app/privacyContainer.ts`, `app/privacyTargetsContainer.ts` | `shared/domain/privacy.ts` | `features/settings/sections/PrivacySection.tsx`, `state/privacyStore.ts` | `unit/privacy/`, `integration/privacy/`, `unit/architecture/privacyGated.test.ts`; [ADR-0024](docs/adr/0024-gdpr-strict-mode-and-per-feature-consent.md) |
| Pets | `main/pets/` ([CLAUDE.md](src/main/pets/CLAUDE.md)) | `shared/pets/` ([CLAUDE.md](src/shared/pets/CLAUDE.md)) | `features/pets/` ([CLAUDE.md](src/renderer/features/pets/CLAUDE.md)), `state/petsStore.ts` | `unit/pet*`, `e2e/pets.spec.ts` |
| Themes | `main/theme/` | `shared/theme/` ([CLAUDE.md](src/shared/theme/CLAUDE.md)) | `theme/`, `state/themeStore.ts` | `unit/theme*`, `e2e/themes.spec.ts` |
| Settings | `main/settings.ts`, `main/settings/settingsService.ts`, `main/app/loginItem.ts` ([CLAUDE.md](src/main/CLAUDE.md)) | `shared/settings/schema.ts` | `features/settings/`, `state/settingsStore.ts` | `unit/settings*`, `e2e/settings.spec.ts` |
| Plugins, status bar | `main/plugins/` ([CLAUDE.md](src/main/plugins/CLAUDE.md)), `main/statusBar/` ([CLAUDE.md](src/main/statusBar/CLAUDE.md)) | `shared/domain/plugins.ts`, `shared/domain/statusBar.ts` | `features/statusBar/`, `state/statusBarStore.ts` | `integration/pluginBar.test.ts`, `unit/statusBarRegistry.test.ts` |
| Updater, log, git | `main/update/` ([CLAUDE.md](src/main/update/CLAUDE.md)), `main/log/` ([CLAUDE.md](src/main/log/CLAUDE.md)), `main/git/` | `shared/domain/update.ts`, `shared/redact.ts`, `shared/domain/git.ts` | `features/update/`, `features/git/`, `state/updateStore.ts` | `unit/updateService*`, `integration/branchOps.test.ts` |
| Processes, JSON files | `main/exec/`, `main/fs/jsonStore.ts` ([CLAUDE.md](src/main/CLAUDE.md)) | none | none | `unit/spawnLoginShell.test.ts`, `unit/jsonStore.test.ts` |

## Commands

| Task | Command |
| --- | --- |
| Run / build | `npm start` / `npm run build` |
| Typecheck (both tsconfigs) | `npm run typecheck` |
| Lint everything (incl. layer rules, dead code and the architecture tests) / autofix | `npm run lint` / `npm run lint:fix` |
| Unit + integration | `npm test` (`npm run test:unit`, `npm run test:integration`) |
| Component (Chromium) | `npm run test:component` |
| UI audit and screenshots (`ui-review/index.html`) | `npm run ui:review` |
| E2E (builds first; CI runs all of it) / a one-minute smoke run | `npm run test:e2e` / `npm run test:e2e:smoke` |
| Chosen tests or suites on GitHub instead of here (committed work only; [how](docs/testing.md#chosen-checks-on-github)) | `npm run test:ci -- <test files, or words such as lint, component, e2e, done>` |
| Generate a stub | `npm run new -- <ipc\|store\|feature\|service> <name>` |
| Debt totals | `npm run lint:debt` |

One test per layer (why e2e needs `--no-deps`: [`tests/CLAUDE.md`](tests/CLAUDE.md)):

```sh
npm test -- tests/unit/x.test.ts
npm run test:integration -- tests/integration/x.test.ts
npm run test:component -- tests/component/x.test.tsx
npm run build && npx playwright test --config config/playwright/e2e.config.ts tests/e2e/x.spec.ts --project=parallel --no-deps
```

No command rebuilds a native module ([`docs/testing.md`](docs/testing.md)), so any order works after `npm ci`.

## Never

- Push, tag or release without asking the maintainer.
- Add AI attribution to a commit or PR; `.husky/commit-msg`, `.husky/pre-push` and CI reject it.
- Let the renderer supply a filesystem path that main acts on.
- Grow a baseline or an allowlist to make a check pass (see "Guard layer").
- Set `APIARY_CADENCE_DEFER` to release with quality skills due, unless the maintainer asks for it.

## Definition of done

- `npm run typecheck && npm run lint` pass.
- A test in the cheapest layer that proves the change fails without it and passes with it: `npm test`
  for main/shared, `npm run test:component` for the renderer, an e2e spec only for real wiring.
- A change a person sees has its states in a UI scenario that passes the UI audit, and its
  screenshots have been looked at (`.claude/skills/ui-review/SKILL.md`).
- Version bumped and a new `CHANGELOG.md` section added, in a Conventional Commit.

## Versioning, changelog, commits

- **Every change bumps the version and adds its own `CHANGELOG.md` section.** Never reuse a version
  or batch changes: every commit's version is published. Patch or minor per SemVer; the maintainer
  decides major. Bump with `npm version <x.y.z> --no-git-tag-version` (it updates `package.json` and
  `package-lock.json`); `tests/unit/architecture/versionConsistency.test.ts` fails if they or the newest changelog heading disagree.
- Subject: `type(scope): X.Y.Z — summary`, at most 150 characters (`config/lint/commitlint.config.js`).
- `CHANGELOG.md` is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) (`### Added`, `### Changed`,
  `### Fixed`, `### Security`); a version that did not ship everywhere is annotated on its heading.
- `npm run release` pushes the commit to `release/<version>`, where CI runs every check and builds the
  installers at once (this Mac does the macOS half beside it, `scripts/mac-local.mjs`, unless `--ci-only`), then moves `main` and a `v*` tag to it; the tag starts
  `.github/workflows/release.yml`, which only signs and publishes them. Dependabot PRs get their bump from CI
  (`scripts/dependabot-bump.mjs`); do not hand-bump them. `npm run audit` gates CI and the release,
  and runs daily on main (`.github/workflows/audit.yml`), keeping one open `security-audit` issue
  while it fails.

## Rules and what enforces them

When a check fires, its message names the replacement. The `apiary/*` rules are in
`eslint/sanctioned.js` (named here without the prefix); each allows only its sanctioned homes.

| Rule | Enforced by | If it fires |
| --- | --- | --- |
| Processes start only in `main/exec` | `no-raw-subprocess` | `createExec` (short-lived) or `spawnLoginShell` (long-lived claude/shell) |
| A terminal starts through `spawnPty`, which hands on what its program printed last: node-pty's own `spawn` lost it on a busy Linux machine, seen for two weeks as flaky tests | `terminal-via-spawn-pty`; `tests/unit/spawnPty.test.ts` | `spawnPty` in `src/main/pty/spawnPty.ts` |
| Every `claude` Apiary starts runs under its session's account (`CLAUDE_CONFIG_DIR` for an added one, nothing for main) | `tests/unit/architecture/claudeStartsWithAccount.test.ts` | `AccountService.launchEnv(account)`, passed as the pty `env` or `spawnLoginShell`'s `extraEnv` |
| Every `claude` Apiary starts in a project asks for that project's playbooks (a login is the one exception) | `tests/unit/architecture/claudeStartsWithPlaybooks.test.ts` | call the playbook launch's `prepare` in the function that builds the command, and pass its `extra` on |
| User text reaches a spawned `claude` after `--` | types: `LoginShellCommand` is `{ bin, flags, positional }` and `loginShellInvocation` inserts the `--`; `tests/unit/loginShell.test.ts` | pass the text as `positional`, fixed options as `flags` |
| A path is confined to a directory by real path | `confine-via-real-path`; `tests/unit/confine.test.ts` | `realPathInside` in `main/fs/confine.ts` |
| The OS keychain (`safeStorage`) is reached through the one `CodeCipher`, which waits for a locked login keyring | `keychain-via-cipher` | the container's cipher; `ready()` before reading a stored secret ([`main/keyring/`](src/main/keyring/CLAUDE.md)) |
| Ref names come from git as full refnames; the short form (`%(refname:short)`, `--abbrev-ref`, `symbolic-ref --short`) is never parsed | `no-short-refnames`; `tests/integration/branchOps.test.ts` (a clone with its remote HEAD set) | `listRefsArgs`, `parseRefRows`, `branchFromRef` in `main/git/refs.ts` |
| Persisted state is written only through `main/fs`; every userData JSON file is a `JsonStore` | `no-raw-state-write`; `tests/unit/architecture/persistedStores.test.ts` | `JsonStore` in `main/fs/jsonStore.ts`; `moveFile` (`main/fs`) for a file that is not app state; list a new file in the test |
| Everything Apiary keeps in userData has a row in `docs/environment.md`'s table (remote access, Slack and Slack's files were each left out) | `tests/unit/architecture/userDataDocumented.test.ts` (every `join(…userData, '<name>')` in `src/main`) | build the path in `main/app/containerPaths.ts` and add the row: owner and what it holds |
| A remote window's call never acts on the work machine's screen: a handler using `shell`, `dialog`, `clipboard` or `BrowserWindow` is not `remote` | `tests/unit/architecture/remoteScopes.test.ts` | scope it `local`, `bridged` or `unavailable` in `main/remote/scopes.ts` |
| IPC goes through the contract and registrar | `ipc-through-registrar`; types (a channel with no handler or fake does not compile) | `npm run new -- ipc <name>` |
| The IPC sender check fails closed (a missing sender frame is rejected); only test harnesses opt out | `IpcDeps.senderPolicy` is required (type); `no-unchecked-senders-in-app`; `tests/unit/ipcRegistrar.test.ts` | pass the `TrustedRendererConfig`; `UNCHECKED_SENDERS` is for tests |
| Main to renderer events use `broadcast` / `sendEvent` | `send-through-windows`; `EventSpec` types | `main/windows/` helpers |
| Everything handed to the IPC registrar is required (`X \| null` where it does not exist), so `index.ts` cannot leave one out | `tests/unit/architecture/ipcDepsRequired.test.ts`; types | add the member as `name: T \| null` and pass it in `index.ts` and the test harnesses |
| A `src/main/<folder>` with a nested `CLAUDE.md`, a `main/app/<name>Container.ts` and a `docs/architecture/*.md` are each named in the map above | `tests/unit/architecture/subsystemDocsMapped.test.ts` | add the row, or name it in its owning row |
| Long-lived objects are built in the container; `AppService` stays a facade | `construct-in-container`; `appServiceDelegates` test | `main/app/container.ts`, or a subsystem's own `main/app/<name>Container.ts` factory it calls (`remoteContainer.ts`, `knowledgeContainer.ts`, `residentsContainer.ts`); put logic in the owning service |
| Layers point down (main: app, ipc, services, infra; renderer: features, then state and ui) | dependency-cruiser `main-infra-stays-down`, `main-services-below-ipc`, `main-ipc-below-app`, `renderer-ui-and-state-below-features`, `renderer-features-below-app` | inject the dependency, or move the shared piece down a layer |
| A main folder imports only the folders its row allows, and every folder has a row | dependency-cruiser `main-domain-edges`, built from `MAIN_EDGES` in `config/lint/.dependency-cruiser.cjs` (a cycle outside `MAIN_PEER_GROUPS` throws); `tests/unit/architecture/mainEdgesCoverFolders.test.ts` | move the shared piece down (`exec`, `util`, `fs`) or inject it; a new folder adds its row |
| A handler validates and delegates; no fs, process or store | dependency-cruiser `ipc-handlers-are-adapters` | move the work into a service in `main/<domain>/` |
| A feature is imported only through its `index.ts`; no cycles; no orphan files | dependency-cruiser `renderer-feature-public-face`, `no-circular`, `no-orphans` | export from `index.ts`, lift the shared piece, or delete the file |
| An operator has a space on each side (`const x = (…)`, never `const x =(…)`): no formatter runs, and five 1.109 tasks shipped the squeezed form | ESLint `space-infix-ops` | `npm run lint:fix` |
| One import line per module (a separate `import type` line is fine) | ESLint `no-duplicate-imports` | merge them into one statement |
| Imports respect the process: no `electron`/`node:*` in renderer or shared, no renderer in main | ESLint `no-restricted-imports`; `tsc` | `window.apiary`, or move the helper to `src/shared/` |
| Components never touch `window.apiary` | `bridge-via-state`; `no-void-bridge-call` | a store or command in `src/renderer/state/` |
| Shared renderer state comes from a store factory, never a hand-rolled listener set | `stores-via-factory` | `createIpcStore` (main owns it), `createLocalStore` (in memory, per window), `state/uiState.ts` (saved); `state/CLAUDE.md` "Which store" |
| A test seam is a field of `state/testSeams.ts`, never a `globalThis.__apiary*` global; inert when packaged | `no-global-seams`; `env.ts` `APIARY_RENDERER_SEAMS` | `TestSeams` + `testSeams()`; `setTestSeams` in a test |
| No `setInterval` in components | `no-polling-in-features` | a push event, or one shared timer in `state/` |
| A pane reads its own workspace slice | `workspace-via-selector` | `useWorkspaceSelector`, `usePaneWorkspace` |
| Text pasted into a terminal goes through `pasteText`, which strips ESC (SEC-6) | `paste-via-terminal-paste`; `tests/component/terminalNativePaste.test.tsx` | `pasteText` / `routeNativePaste` in `features/terminal/terminalPaste.ts` |
| Renderer storage goes through `state/uiState.ts` | `no-raw-storage` | `uiState.ts` |
| The renderer asks which system it runs on only through `ui/platform.ts`, when it needs to know (never once at import); component tests run as a Mac wherever they run | `platform-via-ui` (renderer and component tests); `tests/component/setup.ts` | `isMac()`, `isLinux()`, `primaryModifier(e)`; `asLinux()` from `tests/component/platform.ts` in a test |
| A `role="button"` on a non-button is focusable and key-operable | `role-button-is-operable` | a real `<button>`, or `tabIndex={0}` plus `onKeyDown` for Enter and Space |
| Icons, widget roles, drags, outside-click close come from `ui/` | `icons-from-ui`, `roles-via-primitives`, `drag-via-use-resize-drag`, `outside-dismiss-via-ui` | the primitive in `src/renderer/ui/` |
| Something that appears on its own never takes focus from a text field; a field the person asked for takes it with one helper, never `autoFocus`, and opens with its text selected | `focus-unless-typing`, `focus-ref-is-stable` (no focus call in an inline `ref` arrow, which re-runs every render); `transcriptChat` and `focusAskedFor` component tests, `tests/component/residentPopupInput.test.tsx` | `focusUnlessTyping` / `ref={focusAskedFor}` in `ui/focusUnlessTyping.ts`, or a `useCallback` ref |
| Branded ids are minted where data enters | `branded-ids-from-source`; types | carry the id; brand the field in its shared type |
| No swallowed errors; one error-to-text helper; no `as unknown as` | `no-silent-catch`, `error-message-helper`, `no-cast-through-unknown` | `background`/`surface` (renderer), `fireAndForget`, `ignoreErrors` (expected and harmless: say why), `errorMessage`, a type guard from `@shared/guards` |
| Every IPC guard proves its declared types | `invoke`/`send` types; `looseGuards` test | `invokeLoose` plus a named validator and an allowlist entry |
| A path argument crossing IPC has a main-side validator | `pathArgs` test | validate in the service; record it in the allowlist |
| Every channel has a contract clause, or a reasoned exemption (never debt); an event the fake emits is never exempt | `contractCoverage` test | add the clause under `tests/contract/clauses/`; it runs on the fake and on real main |
| A component test's `fake.emit` sends the event's real payload (a chat update is a `ChatPush`, a pty id a `PtyId`) | types: `emit<K>(event: K, ...args: PayloadOf<K>)` in `tests/component/fake/state.ts` | build the payload the contract declares; `chatPush` for a chat state |
| The fake `window.apiary` refuses what main refuses, and hands out copies | the fake runs each call through the contract's own guard and `structuredClone`s what crosses; `contract/clauses/misc.ts` | change `tests/component/fake/<area>.ts` and its clause together |
| Per-id state is one record, not parallel maps; a callback checks its object is still the id's occupant | `perIdState` test | one record type and one `Map<string, Record>`, as `PtyEntry` in `main/pty/ptyManager.ts` |
| A cache says what invalidates it, and its entries carry that key; per-event work is throttled | `tests/unit/architecture/cacheInvalidation.test.ts` | a doc comment "Invalidated by …" on the field; a stamp on the entry (see `WorktreeResolver`) |
| One definition per helper, constant and regex | `duplicateSymbols` test (same name, same body, same regex literal) | import the first definition (`@shared/guards`, `@shared/errors`, `@shared/text`, `@shared/domain/ids`); the failure names the home |
| Outside text in a resident's prompt (a session's words, a title, a topic) is fenced only by the fence helpers, so nothing inside can close the fence | `untrusted-fence-via-helper`; `tests/unit/untrustedFence.test.ts` | `fenceLine` / `fenceBlock` / `withoutFences` and `UNTRUSTED_OPEN`/`UNTRUSTED_CLOSE` in `shared/text.ts` |
| Mounted components cannot blank the window | `errorBoundaries` test (App's layout and `DialogHost`); `regionBoundaries` component test | wrap where it is rendered: `ErrorBoundary compact` (a bar), `fallback={null}` (a decorative layer), `DialogBoundary` (a dialog) |
| Automatic processing that sends data off the machine goes through `PrivacyGate` | `tests/unit/architecture/privacyGated.test.ts` | `gate.allows(feature)`; a new feature is a `PRIVACY_FEATURES` entry with its disclosure |
| An e2e spec that exercises a feature privacy mode holds (on in every fresh profile) seeds its consent; twice a held feature failed specs as a bare timeout (the plugin bar, Linux spelling) | a failed spec prints what the run held and the fix (`explainHeld` in `tests/e2e/helpers.ts`, from `PrivacyStatus.held`); `tests/unit/privacyGate.test.ts` | `launchApiary({ settings: consenting('<feature>') })` |
| A proactive Regent turn acts only through an approved offer or a rule; its shell is removed | `tests/unit/proactive/gate.test.ts`, `tests/unit/proactive/turnGuard.test.ts`, `tests/integration/proactive/actOnlyAfterYes.test.ts` | route the write through `gate.ts`'s `allows` and the `Executor`; never widen what `hookDecision` (and its mirror `resources/residents/regent/turn-guard.mjs`) lets through |
| Every key of a learned rule's scope is either matched by the gate or refuses: a key the gate never read gave a rule wider reach than it said, three times in 1.109 (`jobPattern`, `failureKind`, `scheduleId`) | types: `SCOPE_ON_CALL` in `main/proactive/gate.ts` and `SCOPE_NARROWS` in `shared/domain/proactive.ts` are `Record<keyof RuleScope, …>` | add the key's entry to both |
| Apiary never reads Claude Code's sign-in, and never calls Anthropic's endpoints with it | `claude-sign-in-never-read`; `tests/unit/claudeUsageCommand.test.ts` | ask the installed program, as `src/main/statusBar/claudeUsage/usageCommand.ts` does with `/usage`; [ADR-0030](docs/adr/0030-claude-usage-is-asked-of-claude-code.md) |
| The renderer writes settings only through the settings store; a control that saves at once is an `INSTANT_SETTINGS` key, so the dialog's Save never puts back its old value | `settings-write-via-store`; `INSTANT_SETTINGS` type on `saveInstantSetting`; `tests/component/residentsSettings.test.tsx` | `saveSettingsDraft` (Save) or `saveInstantSetting` (`state/settingsStore.ts`), and the key in `INSTANT_SETTINGS` |
| Settings are declared once | `SETTINGS` schema; `settingsSchema` test; the renderer mirror (`state/settingsStore.ts`) is derived from it | one entry in `shared/settings/schema.ts`, plus its control |
| The version is the same in `package.json`, `package-lock.json` and the newest changelog heading | `tests/unit/architecture/versionConsistency.test.ts` | `npm version <x.y.z> --no-git-tag-version`, then a new changelog section |
| What a tab shows is `TabView`, never a retyped `'transcript' \| 'terminal'` | `tab-view-type` | `TabView` from `@shared/domain/tabs` |
| A time written into text an agent or person reads is local with its offset, never a UTC ISO string (reported twice: the 1.113 local-times work, then a notify refusal it missed) | `local-time-in-text` | `agentTime(ms)` from `src/shared/time.ts`; keep ISO for what is stored |
| Log scopes are known | `LogScope` type | add the scope in `shared/domain/log.ts` |
| A source comment carries a fact that still holds, never history (an Apiary version, a review id); narration and apologies go, the code that needed them is renamed or reshaped | `tests/unit/architecture/commentHistory.test.ts`; the `trim-comments` skill on every agent branch before it merges (`agent-orchestration` review step) | keep the fact, drop the history; `CHANGELOG.md` and git hold the rest |
| Renderer-only packages are `devDependencies`; one `@keyframes` name; no raw control bytes | `dependencyPlacement`, `cssKeyframes`, `noControlBytes` tests | move the package; rename the animation; write `\u001b` |
| What a person sees is not broken: no clipped labels, cut-off controls, overlaps, controls side by side off each other's centre line, filled rows that touch, see-through popups, browser-default controls, bullets in chrome; every class used is styled | UI audit (`tests/component/ui/audit.ts`) in every UI scenario; `classesDefined` test; Stop hook (a renderer change needs a scenario) | a scenario in `tests/component/ui/` with `reviewUi`; `npm run ui:review`; `.claude/skills/ui-review/SKILL.md` |
| Text of any length leaves a popup a sane size, its buttons in reach (an unnamed session's title was its whole first prompt: the layout picker spanned the window, Remove pushed its buttons off the screen) | `title-via-session-title`; UI audit `runaway-text`; `tests/component/longText.test.tsx` and `tests/component/ui/longText.ui.test.tsx` (a new popup that names something joins `LONG_STATES`) | `sessionTitle` from `@shared/sessionTitle`; `NameText` (`ui/NameText.tsx`) for a name in a popup; `tooltip()` from `@shared/text` for a free-text `title=` |
| An animation that never ends has a still counterpart: no continuous motion when Apiary draws without the GPU (`<html data-motion>`, `src/renderer/state/motion.ts`) | `tests/unit/architecture/reducedMotionCss.test.ts` | a `:root[data-motion="reduced"] <selector> { animation: none; … }` rule beside the animation, keeping a still cue; never a `prefers-reduced-motion` copy |
| An animation never changes a CSS custom property, which restyles the page on every frame (the orbit animations, a folded pane's glow) | `tests/unit/architecture/compositedAnimations.test.ts` | animate `translate`, `rotate`, `scale` or `opacity`; `BorderGlow` is the pattern for a turning ring |
| A capability a provider declares is read by the code it should stop (Fork and moving a session were both offered for an agent declared unable to) | `tests/unit/architecture/capabilitiesAreRead.test.ts` | read it where it stops something, in main and on screen, or delete it |
| What an agent can do is what its adapter declares less what its running program said it cannot (main read the table, the windows the report, and the two disagreed) | `capabilities-via-registry` | `registry.capabilities(id)`, injected as `Pick<ProviderRegistry, 'capabilities'>`; `useCapabilities` on screen |
| Code asks what is so of an agent, never which one it is: 18 comparisons with an id, reported by two drift audits in a row, would have taken the next agent for "not Claude" | `no-agent-by-id` | `registry.capabilities(id)` / `useCapabilities`, a part of its adapter, or a fact of its descriptor (`keepsOwnFiles`, `helpersReadFreely` in `src/shared/providers/`) |
| A window a headless run keeps off the screen stays off it (the menu's New Session showed one over the maintainer's work, and its update check still would have) | `windows-come-forward-by-raise` | `raiseWindow(win)` in `src/main/windows/appWindows.ts` |
| A text names an agent only where the code is that agent's alone (Regent and the chat said what Claude would do about a session of Codex) | `agent-named-by-descriptor` | `PROVIDERS[id].text` (`src/shared/providers/`), or no name: "the agent", "the session" |
| A program is not found only when the shell cannot find it: exit 126 and 127 are also those of a program that is there (Claude, Antigravity and Codex were each called missing) | `missing-program-by-exit` | `programMissing` of a `spawnLoginShell` exit, `isProgramMissing(e)` of a run (`src/main/providers/program/programRuns.ts`) |
| What engines share is written once: a sentence in two agents' folders is a second copy of what they do, and eleven were, with the start of a chat | `tests/unit/architecture/enginesShareTheirWords.test.ts` | words in `src/main/providers/program/words.ts`, starting and stopping a chat in `src/main/providers/program/programChat.ts`, a refusal in `src/main/providers/agentAdapter.ts` |
| Apiary's journals of other agents' conversations have one writer | `one-journal-writer` | `service.conversations` (`trim`, `ensureText`), which also stops a load under way |
| What a terminal's status means is decided once, for every status (`shell` was read as busy, so a finished session kept spinning) | types: `MEANS` in `shared/domain/pty.ts` is a `Record` of every status; `terminal-status-by-question` | `isReplying`, `isAtPrompt`, `isCutOffByStop` |
| The fake `agy` refuses what the real one refuses (a bad shape; a session, mode or option it does not have; an answer to nothing) and runs a tool only when the answer allows it, so a wrong message cannot pass | the fake records each refusal in `FAKE_AGY_STATE`; `inWorld()` in `tests/conformance/world.ts`, `tests/e2e/providers.spec.ts` and `tests/integration/fakeAgy.test.ts` check the record | fix what Apiary sends; change `tests/fixtures/fake-agy-rules.mjs` only for what the real `agy` or ACP shows |
| Every released provider has a live check with a recorded version, or a `preview` label; only a live run in which every case ran and passed records an `agy` version | `scripts/provider-compat.mjs` (`PROVIDER_CHECKS`), read by `npm run release`; `tests/unit/release.test.ts` | add the provider's row; run its live check |
| Each `apiary/*` rule still fires | `tests/unit/architecture/sanctionedRules.test.ts` | add a case for a new rule |
| A CSS variable a stylesheet uses is defined (by a stylesheet, a theme or code) | `tests/unit/architecture/cssVarsDefined.test.ts` | a token from `styles/00-tokens.css` (`--muted`, `--text`, …) |
| Colour, radius, height, padding, gap come from tokens | stylelint `declaration-property-value-disallowed-list` | spacing `--space-*`, icons `--icon-size-*` / `--icon-button-size-*` / `--dot-size-*`, `--radius-*`, `--control-*`, the `.btn` layer (`styles/00-tokens.css`, [`src/renderer/CLAUDE.md`](src/renderer/CLAUDE.md)) |
| File and function size (400 / 120 lines), and never met by joining lines: a file holds at most 16,000 characters of code however it is broken | ESLint `max-lines`, `max-lines-per-function`; `tests/unit/architecture/codeSize.test.ts` | split by responsibility (a subsystem's own module); folding statements onto one line lowers no count |
| Tests wait on conditions and import `@shared/` | `no-test-sleep`, `shared-alias-in-tests` | `vi.waitFor`, `expect.poll`, `stays` for "nothing happens"; the alias |
| A test never opens Finder, a browser or another app on the maintainer's screen | `electron-via-launch-helper`; `tests/e2e/diagnostics.spec.ts` | `launchApiary`, or `launchElectron` in `tests/e2e/launchElectron.ts`; `openedOutside(app)` reads what was asked for |
| A test waits at least 5 s for what it expects; a shorter wait only inside a retried `toPass` (eight waits of 1 to 3 s failed on busy machines and in the slow nightly) | `no-short-test-wait` | drop the timeout; the defaults are 5 s, 15 s in e2e, 8 s for `until` |
| A test never checks one timed run (a busy machine stretches it): it counts the work, or times the fastest of several runs | `timing-via-fastest-run` | count calls, bytes or allocations; `fastestMs` in `tests/fixtures/timing.ts` |
| No dead code; docs name real paths, symbols and links; a disable comment says why and is needed | knip ratchet (`npm run lint:dead`); `scripts/check-doc-refs.mjs` (`npm run lint:md`); ESLint `reportUnusedDisableDirectives`, stylelint `reportNeedlessDisables` | delete it; fix the doc (a new file it names must be tracked first: `git add` it); add `-- <reason>`; drop a disable nothing needs |
| The bundled resident programs (`resources/residents/<name>/`, Python) pass their own tests, and their duty window (`in_active_hours`) agrees with `isOnDuty` | `lint:residents` (`scripts/test-residents.mjs`) in `npm run lint`: CI's lint job, `.husky/pre-push`, the Stop hook; `tests/integration/residentScheduleParity.test.ts` | fix the program or its test; `npm run test:mra` / `npm run test:tka` run one |
| Lint on each edit; no stop with a red typecheck or lint; the Stop hook runs every step of `npm run lint` | `.claude/hooks/lint-edited.mjs`, `.claude/hooks/definition-of-done.mjs`, `tests/unit/architecture/stopHookCoversLint.test.ts` | fix what it prints; a new lint step gets its counterpart in the hook |
| A behaviour change has a test that fails without it: the branch's changed unit, integration and component tests run against the base's `src/`, and at least one must fail | `.claude/hooks/testsFailOnBase.mjs` (Stop hook) | write the test from the requirement, see it fail on the old code, then fix; a pure refactor says why in `No-Red-Test-Reason:` |
| A commit is made on a branch, never on a detached HEAD (rebase and cherry-pick excepted); look at an old file with `git show <rev>:<path>` | `.husky/pre-commit` | `git switch <branch>` or `git switch -c <name>` |
| Agent worktrees run the git hooks too (husky's hook folder is generated, not committed) | `scripts/agents/run-agent.sh` installs it before an agent starts | run `npx husky` in a worktree made by hand |
| Commit hygiene; a reason trailer stays on one line however long (git drops a wrapped one) | `.husky/pre-commit` (lint-staged), `.husky/commit-msg` (commitlint, no AI attribution; `tests/integration/commitMessages.test.ts`), `.husky/pre-push` (typecheck, lint, `test:unit`; nothing for a `release/**` or `ci/**` branch or a commit CI passed; `tests/integration/prePush.test.ts`) | fix, never `--no-verify` |
| No commit publishes the name of one of the maintainer's machines (a work host name reached tests in 1.50 and 1.51, and a 1.112 changelog draft) | `.husky/pre-commit` runs `scripts/private-words-gate.mjs` against the names in `<git common dir>/info/private-words` (never committed, shared by worktrees) and this machine's host name; `tests/unit/privateWordsGate.test.ts` | a neutral name (`work-laptop`, `home-mac`) |
| No commit leaves under a test fixture's identity (`@example.com`) or with AI attribution, even one whose hooks did not run (an agent's worktree, a rebase) | `scripts/pushed-commits-gate.mjs` in `.husky/pre-push` and CI's lint job; `tests/unit/pushedCommitsGate.test.ts`; for Claude sessions, the maintainer's user-level `attribution` setting and a PreToolUse hook that blocks the trailer | unset `git config --local user.*`, then reword or `--reset-author` the commits |
| A test never touches the repository it is run from: every test config drops `GIT_DIR` and its kin first, which `git bisect run` and worktree hooks export | `tests/unit/architecture/testConfigsDropGitEnv.test.ts` | make the config's first line import `tests/fixtures/outerGitEnv.ts` |
| A push to `main` of a commit CI has not passed meets CI's coverage thresholds (`config/vitest/unit.config.ts`) with a 0.25 margin before it leaves (Linux CI reads about 0.12 lower) | `.husky/pre-push` runs `APIARY_COVERAGE_MARGIN=0.25 npm run test:coverage` instead of `test:unit` for it | add tests for the new code, then push again; or let `npm run release` have CI judge it on a `release/` branch |
| The e2e suite does not grow: its test count is a budget | `tests/unit/architecture/e2eBudget.test.ts` against `tests/e2e/budget.json` | move a renderer-only test to `tests/component`, or merge or remove one (`.claude/skills/prune-tests/SKILL.md`); the maintainer raises the budget |
| A release passes every check on Linux and macOS, the whole e2e suite with `@serial` included, and publishes the very files built beside them | `.github/workflows/ci.yml` and `mac.yml` on `release/**` and `main`, or `scripts/mac-local.mjs` for the macOS half; `scripts/release-artifacts.mjs` picks the runs and checks the files; `tests/unit/architecture/releasePipeline.test.ts`, `tests/unit/releaseArtifacts.test.ts`, `tests/unit/macShare.test.ts` | fix the spec or the code in a new commit, then `npm run release` again |
| The quality skills run on a cadence: `trim-comments`, `correct`, `maintain-verify-apiary`, `architecture-drift`, `prune-tests`, each after so many commits or days (`docs/quality-cadence.json`) | `scripts/quality-cadence.mjs`: a release tag is refused while one is due (`.husky/pre-push`), a push to main and every session start say which are due; `tests/unit/qualityCadence.test.ts` | run the skill; its last step is `node scripts/quality-cadence.mjs done <skill>` |
| A release tag goes only on a commit CI has passed, with its installers still held (14 days) | `.husky/pre-push` runs `scripts/release-ci-gate.mjs` for a `v*` tag, and `release.yml` looks again before it signs; `tests/unit/releaseCiGate.test.ts` | `npm run release`, which does it in order |
| Ask the maintainer to release only once nothing is left to fold in: every open issue and pull request (Dependabot's too) is fixed or answered, no quality skill is due, and Apiary has been checked against the installed version of every released provider (`npm run test:claude-compat`, real Haiku; `npm run test:agy-compat`, real Antigravity). Asked twice with one still open (#35, #45) | `npm run release -- --check` lists them and fails while any remain; `scripts/release.mjs` refuses a release in that state unless `--allow-open`; `tests/unit/release.test.ts` | fix each, or tell the maintainer which stay open and why, then pass `--allow-open` |
| A release folds in what the nightlies found: no tag while a nightly issue (`nightly-e2e`, `nightly-slow`, `nightly-clock`, `nightly-budget`) is open. Before releasing, read the nightly runs since the last release, fix each failure or flake at its cause, and close its issue from the fix's commit | `scripts/release-ci-gate.mjs` (`nightlyVerdict`) in `.husky/pre-push` for a `v*` tag; `tests/unit/releaseCiGate.test.ts` | `gh issue list --label nightly-e2e` (and the others), `gh run view <id> --log-failed`; commit the fix with `Closes #N` |

## Judgment calls

Nothing fails when these are broken; the reason is in the linked doc.

- The renderer never supplies a path that main acts on; main resolves it from an id it trusts
  ([boundaries](docs/architecture/boundaries.md), [ADR-0001](docs/adr/0001-renderer-never-supplies-a-path.md)).
- A working directory comes from the session JSONL `cwd`, never the directory name.
- Git's prose is not an interface: use `--porcelain` and `--`, never parse errors.
- A pty belongs to main, never spawn over a live id, a late view gets a rendered snapshot
  ([windows-and-tabs](docs/architecture/windows-and-tabs.md)). Activity reads the rendered screen
  ([activity](docs/architecture/activity.md)).
- A rescan never writes `cwd_override` or `project_path` ([`src/main/store/CLAUDE.md`](src/main/store/CLAUDE.md)).
- Layout changes go through `tidyLayout` ([`src/renderer/state/CLAUDE.md`](src/renderer/state/CLAUDE.md)).
- A pet and a theme are data; `validatePet` and `validateTheme` are the only way in; no
  `backdrop-filter` ([`src/shared/pets/CLAUDE.md`](src/shared/pets/CLAUDE.md), [`src/shared/theme/CLAUDE.md`](src/shared/theme/CLAUDE.md)).
- A missing setting over IPC means unchanged; changing a default needs `SETTINGS_VERSION` and a
  migration ([`src/main/CLAUDE.md`](src/main/CLAUDE.md)).
- The diagnostic log never gets conversation content ([`src/main/log/CLAUDE.md`](src/main/log/CLAUDE.md)).
- A release ships `latest-*.yml` and keeps the macOS `zip` target ([`src/main/update/CLAUDE.md`](src/main/update/CLAUDE.md)).
- Comments say why, not what. Tests are statements about behaviour. A helper both sides need lives
  in `src/shared/`. Measure before fixing ([`docs/debugging.md`](docs/debugging.md)).

## Guard layer

The lint baselines (`config/lint/eslint-suppressions.json`, `config/lint/stylelint-suppressions.json`,
`config/lint/.dependency-cruiser-known-violations.json`, `config/lint/.knip-baseline.json`) are **empty, and
`tests/unit/architecture/baselinesEmpty.test.ts` keeps them empty**. 1.34.0 grandfathered 450-odd
violations into them as "shrink-only", and three releases later not one had been fixed; the 1.38
cleanup fixed them all. The `tests/unit/architecture/*.allow.json` allowlists hold reasoned exceptions, never
debt, and only shrink.

- A new violation is a bug to fix, not an entry to add. Never `--suppress`, never run a `:baseline`
  script to hide one, never add to an allowlist by hand.
- The maintainer adopting a new rule that existing code breaks either fixes the sites in the same
  change, or baselines them by changing `tests/unit/architecture/baselinesEmpty.test.ts` on purpose, with the plan to empty it.
- A disable comment says why and must be needed (ESLint `reportUnusedDisableDirectives`, stylelint
  `reportNeedlessDisables`); `lintDisables.allow.json` counts them per file.
- Why: [ADR-0011](docs/adr/0011-sanctioned-ways-with-shrink-only-baselines.md).
- A new rule is an entry in `eslint/sanctioned.js` (files, allow, a message naming the replacement)
  and a case in `tests/unit/architecture/sanctionedRules.test.ts`. Apply `.claude/skills/correct/SKILL.md`.

## How to add…

Generators write stubs that fail until finished, never ones that are green and wrong.

- **An IPC call.** `npm run new -- ipc <name> --group <area>` adds the contract entry, handler, fake and contract
  clause stubs. Then fill each: guard and result in `shared/ipc/contract/<area>.ts`, the handler (validate,
  delegate to a service), the fake (mirror every event main emits), the clause in
  `tests/contract/clauses/<area>.ts`, and a command in `state/`.
- **A store.** `npm run new -- store <name> --fetch <call> [--event <onCall>]`: `state/<name>Store.ts`
  on `createIpcStore`, and a test stub. Commands follow one policy from `state/policy.ts`.
- **A feature.** `npm run new -- feature <name>`: `features/<name>/` with `index.ts`, an
  `ErrorBoundary`-wrapped root, a `CLAUDE.md` stub and a component test stub.
- **A main service.** `npm run new -- service <name>`: `main/<name>/<name>Service.ts` with injected
  deps. Build it in `createContainer`; add its class to `construct-in-container`.
- **A setting.** One entry in `SETTINGS` (`shared/settings/schema.ts`): guard, default, range. The
  type, defaults, merge and fake derive from it. Add the control in `features/settings/`
  and its `SettingEntry`, whose `control` the search results draw too. Changing an existing default
  also needs a migration ([`src/main/CLAUDE.md`](src/main/CLAUDE.md)).
- **A mirrored (library) preference.** Something that describes the sessions (how they are arranged
  or read) rather than the screen: one entry in `LIBRARY_STATE` (`shared/libraryState.ts`), read with
  `useLibraryState`, written with `updateLibraryState`. A remote window then shows the work
  machine's. Never a `uiState` field ([library-state](docs/architecture/library-state.md)).
- **A working animation, or a colour for one.** An id and its entry in
  `src/shared/domain/busyAnimation.ts` (label, description, the colours it offers), its view in
  `src/renderer/ui/BusyGlyph.tsx`, and its CSS in `src/renderer/styles/35-busy.css` with a
  `:root[data-motion="reduced"]` still frame; the orbit engine there draws any dots-on-a-circle
  variation from per-dot variables. The `Record`s make a missing piece a compile error;
  `tests/component/busyAnimation.test.tsx` and `tests/component/motion.test.tsx` cover every id.
- **A session-bar plugin.** A factory in `BUILTIN_PLUGINS` (`main/plugins/builtin.ts`); pass it what
  it needs in `PluginService`. See [`src/main/plugins/CLAUDE.md`](src/main/plugins/CLAUDE.md).
- **A status-bar item, a theme token or effect, a log line.** [`src/main/statusBar/CLAUDE.md`](src/main/statusBar/CLAUDE.md),
  [`src/shared/theme/CLAUDE.md`](src/shared/theme/CLAUDE.md), [`src/main/log/CLAUDE.md`](src/main/log/CLAUDE.md).
- **A test.** Component tests drive the renderer against `fakeApiary.ts`; update the fake first. e2e
  specs use `launchApiary` and `Harness` from `tests/e2e/helpers.ts`; tag `@serial` for the
  clipboard, focus or timing, and `@smoke` only for a main path. [`tests/CLAUDE.md`](tests/CLAUDE.md).

## Where the rest lives

- Nested `CLAUDE.md`: next to the code under `src/main/`, `src/renderer/` and `src/shared/`, and in
  `tests/`; the map above links each one.
- [`docs/architecture/`](docs/architecture/README.md): topics spanning main and renderer.
- [`docs/environment.md`](docs/environment.md): every `APIARY_*` variable (parsed once in
  `src/main/app/env.ts`, `undefined` when packaged) and every userData file.
- [`docs/testing.md`](docs/testing.md), [`docs/debugging.md`](docs/debugging.md),
  [`docs/packaging.md`](docs/packaging.md).
- [`docs/adr/`](docs/adr/README.md): decisions with a rejected alternative, each naming its check.
- `docs/history/`, `docs/superpowers/`, `docs/reviews/`: history. The code wins where they differ.
- `.claude/skills/`: `verify-apiary` (and `maintain-verify-apiary`, the audit that keeps its feature map true), `blast-radius`, `correct`, `trim-comments`, `architecture-drift`, `prune-tests` (measure the suite, cut tests that catch nothing new, report before and after), `ui-review`
  (designing UI, the UI audit and the screenshot review), and
  `agent-orchestration` (running Haiku, Sonnet or Opus agents in worktrees with `scripts/agents/run-agent.sh`).
- [`CONTRIBUTING.md`](CONTRIBUTING.md): the human onboarding path and the linter breakdown.
