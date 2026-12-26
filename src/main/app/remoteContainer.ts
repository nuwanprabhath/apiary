import { BrowserWindow, shell, webContents } from 'electron'
import { IPC } from '@shared/api'
import type { RemoteStatus } from '@shared/domain/remote'
import { fireAndForget } from '../log/fireAndForget'
import type { PtyManager } from '../pty/ptyManager'
import { createExec, type ExecFn } from '../exec/run'
import { HostDirectory, TAILSCALE_PATHS } from '../remote/hostDirectory'
import { PairingStore } from '../remote/pairingStore'
import { makePrivateDir, pathExists, readSshConfigFile, removePrivateDir } from '../remote/privateDir'
import { RemoteClientService, type RemoteClientDeps } from '../remote/remoteClientService'
import { RemoteConnection } from '../remote/remoteConnection'
import { RemoteServer } from '../remote/remoteServer'
import { RemoteWindows } from '../remote/remoteWindows'
import { SavedPairingCodes, type CodeCipher } from '../remote/savedPairingCodes'
import { SSH_EXEC_TIMEOUT_MS } from '../remote/sshCommand'
import { sshExec, startSshTunnel } from '../remote/sshTunnel'
import { VirtualContentsRegistry } from '../remote/virtualContents'
import { createBridges } from '../remote/bridges'
import { CallbackPorts } from '../remote/signInCallback'
import type { VsCodeService } from '../vscode/vscodeService'
import type { WindowManager } from '../windows/windowManager'
import type { WindowLayoutRecord } from '../windows/sessionLayoutStore'
import { raiseWindow } from '../windows/appWindows'
import { broadcast } from '../windows/broadcast'
import { sendEvent } from '../windows/sendEvent'

/**
 * Remote access's part of the composition root (docs/proposals/2026-10-10-remote-access.md). The
 * `construct-in-container` rule allows exactly `container.ts` and this file to build long-lived objects.
 *
 * Two phases, because the session services sit between them. The work machine's side (the server
 * and the windows it serves) is built before the services, whose status-bar item lists the server's
 * clients. The home machine's side (the router, the host list, the client) is built after, because
 * opening a remote file in VS Code needs the services' resolver.
 */

interface RemoteSettings {
  get(): { remoteAccessPairing: boolean }
  patch(change: { remoteAccess: boolean }): unknown
}

/** What a window whose `ptyData` was dropped gets: a full reset, then the rendered screen, in one event. */
export function resyncPtyTo(
  pty: { snapshot(id: string): Promise<{ data: string } | null> },
  ptyId: string,
  window: { send(channel: string, ...args: unknown[]): void },
): void {
  fireAndForget(pty.snapshot(ptyId).then((snapshot) => {
    if (snapshot !== null) window.send(IPC.ptyData.channel, ptyId, '\u001bc' + snapshot.data)
  }), 'remote')
}

export interface ServingInputs {
  homeDir: string
  host: string
  appVersion: string
  pairingFile: string
  settings: RemoteSettings
  layouts: () => readonly WindowLayoutRecord[]
  openWindows: () => ReadonlySet<number>
}

/** The work machine's side: what other machines connect to. */
export function createRemoteServing(inputs: ServingInputs): {
  virtualContents: VirtualContentsRegistry
  remotePairing: PairingStore
  remoteServer: RemoteServer
  /** The session services' VS Code resolver, once they exist (the server answers `resolve` with it). */
  /** And the ptys, whose screens resync a connection that dropped terminal output. */
  useVsCode: (vscode: Pick<VsCodeService, 'resolveFolder' | 'resolveMentionedFile'>, pty?: Pick<PtyManager, 'snapshot' | 'onLink'>) => void
} {
  const virtualContents = new VirtualContentsRegistry()
  const remotePairing = new PairingStore(inputs.pairingFile, () => inputs.settings.get().remoteAccessPairing)
  let vscode: Pick<VsCodeService, 'resolveFolder' | 'resolveMentionedFile'> | null = null
  let pty: Pick<PtyManager, 'snapshot'> | null = null
  const notReady = (): never => { throw new Error('Not ready yet.') }
  // The sign-in callbacks a home machine may relay here: those of links this machine's terminals opened.
  const callbacks = new CallbackPorts()
  const remoteServer = new RemoteServer({
    homeDir: inputs.homeDir, host: inputs.host, appVersion: inputs.appVersion,
    registry: virtualContents, layouts: inputs.layouts, openWindows: inputs.openWindows, pairing: remotePairing,
    // Home machines reconnect by themselves, so "Disconnect all" also stops new connections.
    turnOff: () => { inputs.settings.patch({ remoteAccess: false }) },
    resyncPty: (ptyId, window) => { if (pty !== null) resyncPtyTo(pty, ptyId, window) },
    callbacks,
    vscode: {
      resolveFolder: (terminal) => (vscode ?? notReady()).resolveFolder(terminal),
      resolveMentionedFile: (terminal, mention) => (vscode ?? notReady()).resolveMentionedFile(terminal, mention),
    },
  })
  remoteServer.subscribe((clients) => { broadcast(IPC.remoteClientsChanged, clients) })
  remoteServer.subscribeState((state) => { broadcast(IPC.remoteServerStateChanged, state) })
  return { virtualContents, remotePairing, remoteServer, useVsCode: (v, p) => { vscode = v; pty = p ?? null; p?.onLink((_id, url) => { callbacks.note(url) }) } }
}

export interface ConnectingInputs {
  homeDir: string
  host: string
  appVersion: string
  vsCodePath: string | null
  sshConfig: string | undefined
  /** `APIARY_TAILSCALE_PATH`: undefined looks in `TAILSCALE_PATHS`, empty means there is no Tailscale. */
  tailscalePath: string | undefined
  hostsFile: string
  pairingCodesFile: string
  windowManager: Pick<WindowManager, 'open'>
}

/**
 * Everything the home side reaches outside this process: ssh, the `tailscale` CLI, sockets, temp
 * folders and the keychain. The app passes `realConnectingOutside`; the contract loopback passes stubs
 * and so runs this file's own wiring (the broadcasts, `onConnected`, `probe`) rather than a copy of it.
 */
export interface ConnectingOutside {
  /** Runs the `tailscale` CLI for the host list. */
  tailscaleExec: ExecFn
  /** Runs the host probe over ssh. */
  probeExec: ExecFn
  /** Runs short ssh commands for a connect (the work machine's home, starting Apiary there). */
  sshExec: ExecFn
  startTunnel: RemoteClientDeps['startTunnel']
  connect: RemoteClientDeps['connect']
  cipher: CodeCipher
  makeTempDir: RemoteClientDeps['makeTempDir']
  removeDir: RemoteClientDeps['removeDir']
  socketExists: RemoteClientDeps['socketExists']
  /** How long a connect waits for an Apiary it started; the defaults when empty. */
  startWait: Pick<RemoteClientDeps, 'startWaitMs' | 'startPollMs'>
}

/** The real outside world: ssh through the login shell, the `tailscale` CLI, Electron's safeStorage. */
export function realConnectingOutside(host: string, cipher: CodeCipher): ConnectingOutside {
  return {
    // The macOS app's binary can ignore SIGTERM and stay in the Dock; SIGKILL ends it.
    tailscaleExec: createExec({ timeoutMs: 3000, scope: 'remote', killSignal: 'SIGKILL' }),
    probeExec: sshExec(6000),
    sshExec: sshExec(SSH_EXEC_TIMEOUT_MS),
    startTunnel: startSshTunnel,
    connect: (path, options) => RemoteConnection.connect(path, { ...options, client: host }),
    cipher,
    makeTempDir: makePrivateDir, removeDir: removePrivateDir, socketExists: pathExists,
    startWait: {},
  }
}

/** The home machine's side: connecting to other machines and showing their windows here. */
export function createRemoteConnecting(inputs: ConnectingInputs, outside: ConnectingOutside): {
  remoteWindows: RemoteWindows
  hostDirectory: HostDirectory
  remoteClient: RemoteClientService
} {
  const bridge = createBridges({ vsCodePath: () => inputs.vsCodePath, openExternal: (url) => shell.openExternal(url) })
  const windowOf = (id: number): BrowserWindow | undefined => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.id === id)
  const remoteWindows = new RemoteWindows((id) => webContents.fromId(id) ?? null, bridge, {
    raise: (id) => {
      const win = windowOf(id)
      if (win !== undefined) raiseWindow(win)
    },
    isFocused: (id) => windowOf(id)?.isFocused() === true,
  })
  const hostDirectory = new HostDirectory({
    file: inputs.hostsFile, homeDir: inputs.homeDir, readText: readSshConfigFile, sshConfig: inputs.sshConfig,
    exec: outside.tailscaleExec, probeExec: outside.probeExec, now: () => Date.now(),
    tailscaleClis: inputs.tailscalePath === undefined ? TAILSCALE_PATHS : inputs.tailscalePath === '' ? [] : [inputs.tailscalePath],
  })
  hostDirectory.subscribe((hosts) => { broadcast(IPC.remoteHostsChanged, hosts) })
  const remoteClient = new RemoteClientService({
    appVersion: inputs.appVersion, sshConfig: inputs.sshConfig, exec: outside.sshExec, startTunnel: outside.startTunnel,
    connect: outside.connect,
    pairingCodes: new SavedPairingCodes(inputs.pairingCodesFile, outside.cipher),
    makeTempDir: outside.makeTempDir, removeDir: outside.removeDir, socketExists: outside.socketExists,
    openWindow: (host, layout) => inputs.windowManager.open({ remote: { host, layout } }),
    focusWindow: (id) => { windowOf(id)?.focus() },
    windows: remoteWindows,
    sendStatus: (id, status: RemoteStatus) => { sendEvent(webContents.fromId(id), IPC.remoteStatus, status) },
    onConnected: (host) => { hostDirectory.connected(host) },
    onConnecting: (hosts) => { broadcast(IPC.remoteConnecting, hosts) },
    probe: (host) => hostDirectory.probeNow(host),
    ...outside.startWait,
  })
  return { remoteWindows, hostDirectory, remoteClient }
}
