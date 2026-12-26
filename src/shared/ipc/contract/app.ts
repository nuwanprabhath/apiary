/**
 * The IPC channels of the app itself: themes, pets, settings, the library, Claude accounts, plugins
 * and the status bar, the update, the diagnostic log, tabs and windows, spelling, and the menus and
 * window chrome.
 */
import { invoke, send, invokeLoose, sendLoose, event, sync, local } from '../define'
import type { AppWindowInfo } from '../../domain/appWindows'
import { str, num, bool, any, obj, opaque, record, anyStr, opt, nullable, arr, tuple } from '../guards'
import type { SessionId, TerminalRef } from '../../domain/ids'
import {
  isTabTransfer, isWindowLayoutReport, type TabTransfer, type ReportedTab, type WindowLayoutReport,
  type ActiveTabPayload,
} from '../../domain/tabs'
import { isEditCommand, type ContextMenuRequest, type EditCommand } from '../../domain/contextMenu'
import type { NewSessionInfo } from '../../domain/session'
import type { AppSettingsPayload } from '../../domain/settings'
import { isLibraryPatch, type LibraryPatch, type LibrarySnapshot } from '../../libraryState'
import {
  isAccountId, isAccountLabel, isSignInTokenOrNull, type AccountId, type AccountsState,
} from '../../domain/accounts'
import type { HeapSnapshots, LogLevel, LogScope, LogStatusPayload, WindowMemory } from '../../domain/log'
import {
  isInstallRequest, type InstallOutcome, type InstallRequest, type PrepareInstallResult, type UpdateStatusPayload,
} from '../../domain/update'
import type { PluginInfoPayload, PluginBarItem as PluginBarItemPayload } from '../../domain/plugins'
import type { StatusBarItem, StatusBarPanel } from '../../domain/statusBar'
import type { AppMenuNode } from '../../domain/windowChrome'
import type { ThemeSpec } from '../../theme/spec'
import type { SavedTheme, ThemeOptions, ThemeGenerateResult, ThemeState } from '../../theme/state'
import type { PetPatch, PetRecord, PetsState } from '../../pets/state'
import type { VoiceContext } from '../../pets/prompt'
import { isPetPatch, isVoiceContext } from '../../pets/ipcGuards'
import { sessionIdArg, terminalRefArg, point, isReportedTab, machineSettingsPatch } from '../argGuards'

export const APP_IPC = {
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
  /** Move a pet to another of this machine's windows by number (the pet menu's "Move to", the numbers from `appWindows`).
   *  Main refuses a number that is not a live local window: false, nothing changes. True when it moved. */
  petMoveTo: invoke<[id: string, window: number], boolean>('apiary:pet-move-to', tuple(str, num)),
} as const
