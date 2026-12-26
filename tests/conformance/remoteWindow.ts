/** A window of this Mac's Apiary that shows a work machine: both are real, with the socket between them and only ssh left out. */
import { join } from 'node:path'
import { vi } from 'vitest'
import type { ApiaryApi } from '@shared/api'
import type { ChatPush } from '@shared/domain/chat'
import type { Container } from '../../src/main/app/container'
import { registerIpc } from '../../src/main/ipc'
import { UNCHECKED_SENDERS } from '../../src/main/ipc/ipcSenderGuard'
import { RemoteConnection } from '../../src/main/remote/remoteConnection'
import { registerBroadcastSkip, registerBroadcastTargets } from '../../src/main/windows/broadcast'
import { must } from '../fixtures/must'
import { fakeContents, loopback } from '../integration/support/electronLoopback'
import { KITS } from './kits'
import { closeApiary, openApiary, type ConformanceWorld } from './world'

export interface RemoteWindow {
  /** What the window's page calls. */
  api: ApiaryApi
  /** This Mac's own Apiary: it knows every agent and has no program of any. */
  home: Container
  /** What the window was told of the chats it shows. */
  pushes: ChatPush[]
}

const serve = (c: Container) => registerIpc({
  ...c, senderPolicy: UNCHECKED_SENDERS, settings: c.settingsService, state: c.ipcState, router: c.remoteWindows,
  schedules: c.schedules.service, proactive: c.proactive.service, slack: null,
  saveHeapSnapshots: null, onAutoImportIntervalChange: null, sessionLayoutStore: null, layoutFlushCoordinator: null,
  windowNumberFor: () => 1, requireWindowWidth: null, confirmWindowClose: null, pickFolder: null,
  theme: { store: c.themeStore, safeMode: false, generator: c.themeGenerator },
  pets: { store: c.petStore, service: c.petService, placement: c.petPlacement, actions: (keys) => c.service.latestActions(keys), exportPath: null, importPath: null },
})

/** Runs `test` in a window that shows `world`. Its file mocks `electron` with `electronLoopback.ts`. */
export async function inRemoteWindow(world: ConformanceWorld, test: (window: RemoteWindow) => Promise<void>): Promise<void> {
  const work = world.c
  const home = openApiary(join(world.home, 'home-mac'), KITS)
  // The calls of the one window go to the handlers registered last: this Mac's.
  const [workIpc, homeIpc] = [serve(work), serve(home)]
  const { remoteServer, virtualContents } = work
  remoteServer.attachDispatcher(workIpc.dispatcher)
  await remoteServer.start()
  const connection = await RemoteConnection.connect(must(remoteServer.socketPath, 'a socket'), { appVersion: '0.0.0' })
  const disposers = [registerBroadcastTargets(() => virtualContents.list()), registerBroadcastSkip(home.remoteWindows.skipsBroadcast)]
  try {
    home.remoteWindows.bind(fakeContents.id, connection, 1, 'work-box')
    await vi.waitFor(() => { must(virtualContents.list()[0], 'the window on the work machine') })
    await import('../../src/preload/index')
    const api = must(loopback.exposedApi, 'the bridge')
    const pushes: ChatPush[] = []
    disposers.push(api.onChatChanged((push) => { pushes.push(push) }))
    await test({ api, home, pushes })
  } finally {
    for (const dispose of disposers) dispose()
    home.remoteWindows.unbind(fakeContents.id)
    connection.close()
    await remoteServer.stop()
    homeIpc.dispose()
    workIpc.dispose()
    await closeApiary(home)
  }
}
