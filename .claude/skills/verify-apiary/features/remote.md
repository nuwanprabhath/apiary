# Remote windows

A window on this machine showing another machine's Apiary over SSH (or Tailscale SSH): its sidebar,
transcripts, chats and terminals. Remote windows have a coloured title bar and a `remote-badge`.

## Sub-features

- The dialog: the host field (`remote-host`, `remote-host-hint` when it is not a host name),
  `remote-connect`, `remote-cancel`, and the known hosts (`remote-hosts`, only when there are any:
  one `remote-host-row` each, from recent connections, `~/.ssh/config` and Tailscale, each with a
  `remote-host-status`). `remote-pairing-*` appears only once the work machine asks for a pairing
  code; `remote-offer` / `remote-start` only for a host where Apiary is not running, to start it
  there and connect. A failure shows `remote-error`.
- Each known host has `remote-host-forget-<name>` ("Remove from this list"): it leaves recent
  connections and is hidden from ssh config and Tailscale (`hidden` in `remote-hosts.json`) until
  it is connected to again.
- A connect still running after a moment shows a notification "Connecting to <host>…" in every
  window until it ends (`src/main/remote/connectingNotice.ts`). A version mismatch says which side
  to update, in the dialog and in the banner of a window whose machine was updated.
- The work machine's side, in Settings → General of a local window (a remote window shows
  `remote-access-readonly` instead): `setting-remote-access`, `setting-remote-pairing`
  and its code (`remote-pairing-code`, `remote-pairing-new`, `remote-pairing-copy`), the connected
  clients (`remote-clients`, `remote-disconnect-all`), and `remote-server-failure` when another
  Apiary already serves.
- In a remote window: the banner (`remote-banner`; while reconnecting `remote-banner-attempt`, once
  disconnected `remote-reconnect`), the settings machine switch (`settings-machine-switch`,
  `settings-machine-remote`, `settings-machine-this`; viewing the work machine hides this computer's
  own settings such as the close confirm and login item), and clicking an Active row raises the
  window already showing that tab. Closing a remote window never asks first, whatever its tabs.
- A remote window's Settings → All agents and each agent's page show and edit the work machine's.

## How to get to it (user POV)

File → Open Remote Session → a known host (listed with its status), or Other Host… for a new one.

## Driving it with launchApiary

Launch with `sshConfig` pointing at a throwaway config (`Host work-box` / `HostName
work-box.invalid`), then send `apiary:open-remote-dialog` to the window; proof: a `remote-host-row`
for work-box whose status turns to "unreachable". See `drives/features.verify.ts`.

For the slow connect, give the host `ProxyCommand sleep 25` (no packet leaves the machine),
double-click its `remote-host-row`, and expect the notification, then its removal and
`remote-error` (`drives/features-1-121.verify.ts`).

## Gotchas

- `drives/features-2-1-remote.verify.ts` joins one app to itself: a preload makes `os.homedir()` a
  throwaway folder, so the socket is not the real one, and `ssh` is a script that links that socket. It
  shows where File → New Session in Folder starts beside a remote window: in this machine's last window.
- Everything else of a connected remote window needs a second machine or the Docker SSH bed
  (`npm run test:remote`): the banner, the pairing ask in the dialog, the offer to
  start Apiary there, the connected clients and the machine switch.
- Without `sshConfig` the dev app reads the maintainer's real `~/.ssh/config` and probes those hosts
  over ssh (HOME is not isolated in a dev launch).
- Do not tick `setting-remote-access` in a drive without that preload: it binds the real `~/.apiary/remote.sock`.
