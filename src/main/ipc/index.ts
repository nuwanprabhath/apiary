import type { BrowserWindow, WebContents } from 'electron'
import type { AppService } from '../appService'
import type { ChatService } from '../chat/chatService'
import type { PluginService } from '../plugins/pluginService'
import type { IpcState } from './ipcState'
import type { UpdateService } from '../update/updateService'
import type { SessionLayoutStore } from '../windows/sessionLayoutStore'
import type { LayoutFlushCoordinator } from '../windows/layoutFlushCoordinator'
import type { TabRegistry } from '../windows/tabRegistry'
import type { ActiveTabsService } from '../terminals/activeTabsService'
import type { SenderPolicy } from './ipcSenderGuard'
import type { SettingsService } from '../settings/settingsService'
import { createDispatcher, registerAll, type CallRouter, type Dispatcher, type Handlers, type Listeners } from './registrar'
import { sessionsHandlers } from './handlers/sessions'
import { terminalsHandlers } from './handlers/terminals'
import { gitHandlers } from './handlers/git'
import { settingsHandlers } from './handlers/settings'
import { tabsHandlers } from './handlers/tabs'
import { pluginsHandlers } from './handlers/plugins'
import { chatHandlers } from './handlers/chat'
import { updateHandlers } from './handlers/update'
import { logHandlers } from './handlers/log'
import type { HeapSnapshots } from '@shared/domain/log'
import { appChromeHandlers } from './handlers/appChrome'
import { themeHandlers, type ThemeDeps } from './handlers/theme'
import { petsHandlers, type PetDeps } from './handlers/pets'
import { spellingHandlers } from './handlers/spelling'
import { contextMenuHandlers } from './handlers/contextMenu'
import type { RemoteClientService } from '../remote/remoteClientService'
import { remoteConnectHandlers } from './handlers/remoteConnect'
import { foldersHandlers } from './handlers/folders'
import type { FolderBrowser } from '../folders/folderBrowser'
import { remoteHostsHandlers } from './handlers/remoteHosts'
import { remoteClientsHandlers } from './handlers/remoteClients'
import { libraryStateHandlers } from './handlers/libraryState'
import { accountsHandlers } from './handlers/accounts'
import { residentsHandlers } from './handlers/residents'
import { appWindowsHandlers } from './handlers/appWindows'
import { scheduleHandlers } from './handlers/schedule'
import { proactiveHandlers } from './handlers/proactive'
import type { ProactiveService } from '../proactive/proactiveService'
import { slackHandlers } from './handlers/slack'
import { playbooksHandlers, type PlaybooksIpc } from './handlers/playbooks'
import { privacyHandlers, type PrivacyIpc } from './handlers/privacy'
import { providersHandlers } from './handlers/providers'
import type { SlackBridge } from '../slack/slackBridge'
import type { ScheduleService } from '../schedule/scheduleService'
import type { ResidentService } from '../residents/residentService'
import type { AccountService } from '../accounts/accountService'
import type { LibraryStateService } from '../library/libraryStateService'
import type { HostDirectory } from '../remote/hostDirectory'
import type { PairingStore } from '../remote/pairingStore'
import type { RemoteServer } from '../remote/remoteServer'
import type { SpellingService } from '../spelling/spellingService'

export interface IpcDeps {
  service: AppService
  /** Saves heap snapshots of main and its threads, for Settings → Diagnostics (`exec/heapSnapshots.ts`). */
  saveHeapSnapshots: (() => Promise<HeapSnapshots>) | null
  /** Chat mode and the plugins have services of their own, which their handlers call directly. */
  chat: ChatService
  plugins: PluginService
  /** Built in the container; see `IpcState`. */
  state: IpcState
  /** The single owner of `settings.json` — see `settings/settingsService.ts`. */
  settings: SettingsService
  /** The sessions library's arrangement and reading preferences (`library-state.json`). */
  library: LibraryStateService
  /** The Claude accounts (`accounts.json`) and each session's account. */
  accounts: AccountService
  /** The resident agents (`residents/residentService.ts`), built in the container. */
  residents: ResidentService
  /** Scheduled messages (`schedule/scheduleService.ts`), built in the container. */
  schedules: ScheduleService
  /** Proactive Regent's offers, goals and rules (`proactive/proactiveService.ts`), built in the container. */
  proactive: ProactiveService
  /** The playbooks service and launch, built in `app/playbooksContainer.ts`. */
  playbooks: PlaybooksIpc
  slack: SlackBridge | null
  /** The privacy gate and service (`app/privacyContainer.ts`). */
  privacy: PrivacyIpc | null
  spelling: SpellingService
  /** The in-app folder browser a remote window uses instead of the native picker; built in the container. */
  folderBrowser: FolderBrowser
  onAutoImportIntervalChange: ((intervalMinutes: number | null) => void) | null
  /** Null where there is no updater at all (a dev run, or a platform without one). */
  updater: UpdateService | null
  /** Null where the store has not been constructed yet (mirrors `updater` above). */
  sessionLayoutStore: SessionLayoutStore | null
  /** Told about every incoming `reportLayout` so `before-quit` can wait for a specific window's. */
  layoutFlushCoordinator: LayoutFlushCoordinator | null
  /** Where every window's open tabs are recorded, for the Active section. Null where the registry
   *  has not been constructed yet, mirroring `sessionLayoutStore` above. */
  tabRegistry: TabRegistry | null
  /** Maps the sending window's `webContents.id` to the window number `reportTabs` should file
   *  under, so `TabRegistry` (keyed by window number, same as `SessionLayoutStore`) never has to
   *  know about webContents ids at all. Populated in `main/index.ts`, next to where a window's
   *  number is minted. */
  windowNumberFor: ((webContentsId: number) => number | null) | null
  /** Raises a window's minimum width to what its panes need, widening it if narrower
   *  (`WindowManager.requireWidth`). Null where there is no real window to size. */
  requireWindowWidth: ((win: BrowserWindow, width: number) => void) | null
  /** Closes the window whose person confirmed it (`WindowManager.confirmClose`). */
  confirmWindowClose: ((win: BrowserWindow) => void) | null
  /** Classifies each open tab for the Active section; built in the container with what it reads. */
  activeTabs: ActiveTabsService
  /** The native folder picker, over the asking window. Resolves null when cancelled. Injected so
   *  this module does not own the dialog (or its E2E stand-in, `APIARY_PICK_FOLDER`). `title` names
   *  what the folder is for; the picker says a session starts when it is left out. */
  pickFolder: ((sender: WebContents, title?: string) => Promise<string | null>) | null
  /** Where the app's own renderer is expected to be loaded from. Required, so the
   *  check cannot be forgotten: a test harness that calls handlers without a frame passes
   *  `UNCHECKED_SENDERS` (see `ipcSenderGuard.ts`); anything else rejects a message with no frame. */
  senderPolicy: SenderPolicy
  /** The theme store, safe-mode flag and generator — constructed in `main/index.ts` before
   *  windows exist, since a window reads its theme synchronously as it loads. */
  theme: ThemeDeps
  /** The pet store and service, built in the container. */
  pets: PetDeps
  // The remote-access deps are required, `null` where the feature does not exist, so index.ts cannot leave one out.
  /** Routes a window showing a work machine's calls (`remote/remoteWindows.ts`); none where remote windows do not exist. */
  router: CallRouter | null
  /** The home side of remote access (`remote/remoteClientService.ts`); none where remote windows do not exist. */
  remoteClient: RemoteClientService | null
  /** Candidate hosts for a remote connection; none where remote windows do not exist. */
  hostDirectory: HostDirectory | null
  /** The work machine's end of remote access and its pairing code; none where remote access does not exist. */
  remoteServer: RemoteServer | null
  remotePairing: PairingStore | null
}

/**
 * The composition root for every IPC channel: merges each domain's `Pick<Handlers, …>` slice
 * (`ipc/handlers/*.ts`) into one object satisfying the full `Handlers` type, so a channel with no
 * handler is a compile error, and hands it to the registrar.
 */
export function registerIpc(
  deps: IpcDeps,
): { dispose: () => void; resetTheme: (route: string) => void; dispatcher: Dispatcher } {
  const { service } = deps

  const terminals = terminalsHandlers({ service, state: deps.state })
  const sessions = sessionsHandlers({ service, renameDeps: terminals.renameDeps, pickFolder: deps.pickFolder })
  const git = gitHandlers({ service })
  const settingsIpc = settingsHandlers(deps)
  const tabs = tabsHandlers(deps)
  const plugins = pluginsHandlers({ plugins: deps.plugins })
  const chat = chatHandlers({ chat: deps.chat })
  const update = updateHandlers(deps)
  const logIpc = logHandlers({ saveHeapSnapshots: deps.saveHeapSnapshots })
  const theme = themeHandlers(deps.theme)
  const appChrome = appChromeHandlers({ requireWindowWidth: deps.requireWindowWidth, confirmWindowClose: deps.confirmWindowClose })
  const pets = petsHandlers(deps.pets)
  const spelling = spellingHandlers(deps.spelling)
  const contextMenu = contextMenuHandlers()
  const remoteConnectIpc = remoteConnectHandlers({ remoteClient: deps.remoteClient })
  const folders = foldersHandlers({ service, folderBrowser: deps.folderBrowser })
  const remoteHostsIpc = remoteHostsHandlers({ hosts: deps.hostDirectory })
  const remoteClientsIpc = remoteClientsHandlers({ server: deps.remoteServer, pairing: deps.remotePairing })
  const libraryStateIpc = libraryStateHandlers(deps.library)
  const accountsIpc = accountsHandlers(deps.accounts, deps.chat, service)
  const residentsIpc = residentsHandlers(deps.residents, deps.pickFolder, deps.folderBrowser)
  const appWindowsIpc = appWindowsHandlers()
  const scheduleIpc = scheduleHandlers(deps.schedules)
  const slackIpc = slackHandlers(deps.slack)
  const proactiveIpc = proactiveHandlers(deps.proactive)
  const playbooksIpc = playbooksHandlers(deps.playbooks)
  const privacyIpc = privacyHandlers(deps.privacy)
  const providersIpc = providersHandlers({ service })

  const handlers: Handlers = {
    ...sessions,
    ...terminals.handlers,
    ...git,
    ...settingsIpc,
    ...tabs.handlers,
    ...plugins,
    ...chat.handlers,
    ...update,
    ...logIpc.handlers,
    ...theme.handlers,
    ...appChrome.handlers,
    ...pets.handlers,
    ...spelling,
    ...remoteConnectIpc,
    ...folders.handlers,
    ...remoteHostsIpc,
    ...remoteClientsIpc,
    ...libraryStateIpc,
    ...accountsIpc,
    ...residentsIpc,
    ...appWindowsIpc.handlers,
    ...scheduleIpc,
    ...slackIpc,
    ...proactiveIpc,
    ...playbooksIpc,
    ...privacyIpc,
    ...providersIpc,
  }
  const listeners: Listeners = {
    ...terminals.listeners,
    ...chat.listeners,
    ...tabs.listeners,
    ...logIpc.listeners,
    ...theme.listeners,
    ...appChrome.listeners,
    ...pets.listeners,
    ...contextMenu.listeners,
    ...folders.listeners,
  }

  // Local windows reach it through `registerAll`'s sender check; the remote server calls it directly.
  const dispatcher = createDispatcher(handlers, listeners)
  const disposeRegistry = registerAll(handlers, listeners, deps.senderPolicy, dispatcher, deps.router)

  return {
    dispose: () => {
      disposeRegistry()
      terminals.dispose()
      tabs.dispose()
      appWindowsIpc.dispose()
      theme.dispose()
    },
    resetTheme: theme.reset,
    dispatcher,
  }
}
