/**
 * The IPC channels of remote access: connecting to a work machine, and a work machine serving its home machines.
 */
import { invoke, event } from '../define'
import { bool, opt, tuple } from '../guards'
import {
  isPairingCode, isRemoteHost, type RemoteClientInfo, type RemoteHost, type RemoteServerState, type RemoteStatus,
} from '../../domain/remote'

export const REMOTE_IPC = {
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
  /** Takes a host off the Open Remote Session list (the ssh config and Tailscale are never edited); `remoteHostsChanged` follows. */
  remoteForgetHost: invoke<[host: string], void>('apiary:remote-forget-host', tuple(isRemoteHost)),
} as const
