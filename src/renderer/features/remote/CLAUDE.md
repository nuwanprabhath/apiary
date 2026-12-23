# src/renderer/features/remote

Read with root CLAUDE.md and `docs/proposals/2026-10-10-remote-access.md`. The window-side UI of
remote access: the work machine is somewhere else, main runs ssh and opens its window.

- `RemoteView` (mounted by `RemoteRoot` in `App`, below the title bar) owns the `openRemoteDialog`
  event and `document.title`, and reads the connection status from `state/remoteStatusStore.ts` (one
  `createIpcStore`: `remoteStatusNow` on mount, so a reloaded window still shows its banner, then
  `remoteStatus`; `onRemoteReconnected` in `state/remote.ts` follows the same store). The dialog works
  in any window; the banner and the title only in a remote window (`remoteHost()` in
  `state/windowParams.ts`, from `remote=` in the URL). The banner sits in an `ErrorBoundary compact`,
  the dialog in a `DialogBoundary` (`features/dialogs`).
- A connect still running after a moment shows "Connecting to <host>…" in every window, whoever
  asked (menu or dialog): main sends the list (`remoteConnecting`,
  `main/remote/connectingNotice.ts`) and `useConnectingNotice` keeps one notification per host.
- Escape closes the connect dialog even while a connect runs, and that is a cancel to the person: a
  later success only opens (and focuses) the window they asked for, a later failure is a notification
  (`surfaceLateRemoteFailure`), never written into the gone dialog (`useStillOpen`).
- `RemoteDialog`: one host field checked with the contract's own `isRemoteHost`; the "Hosts" list is main's
  (`main/remote/hostDirectory.ts`: recent, ssh config, Tailscale, each with a probed status):
  opening the dialog asks `loadRemoteHosts(true)` and rows update on `remoteHostsChanged`; a click
  fills the field, a double-click connects. A failure
  stays in the dialog, whole (`remoteFailureText` strips only Electron's IPC wrapper).
- The pairing code: a `pairingError` rejection from `remoteConnect` (`shared/domain/remote.ts`) makes
  the dialog show a "Pairing code" field and send it as `remoteConnect`'s second argument. Main keeps
  a code that worked (`safeStorage`, never sent back here). The work machine's side (who is connected,
  Disconnect all, the code) is `features/settings/sections/RemoteAccessSetting.tsx`.
- `StartRemoteOffer` (rendered once, under the dialog's error): when a connect failed as "not
  accepting remote connections" and a probe made after it says `stopped`, or a double-clicked row
  is `stopped`, it offers `remoteStartAndConnect`. Only listed hosts are probed, so a typed host
  that is in no list gets no offer.
- `RemoteBanner`: in the layout's flow, so it pushes content down. Reconnect asks main for a fresh
  window and closes this one; "Close window" is `window.close()` (no IPC for it).
  When the refusal names two versions (`versionGap`, `shared/domain/remoteVersions.ts`; any version difference is refused)
  the banner says which each machine runs and which to update. It offers no update button: every `update*` channel of a
  remote window is the work machine's (`main/remote/scopes.ts`), so nothing here can start this machine's update.
- A call that fails only because the connection is gone (`isLostWithConnection`, `state/remote.ts`) gets no "Unexpected error"
  notification: `ui/notifications.tsx` logs it, for every such call at once. A failed action that names itself (`surface`) still shows.
- `RemoteBadge`: drawn by `features/titleBar/TitleBar` for every title bar we draw (custom and Mac).
- Pets are not mounted in a remote window (`App`); they belong to the machine the person sits at.
- Tests: `tests/component/remote.test.tsx`, `tests/component/remoteLost.test.tsx`, scenarios in `tests/component/ui/remote.ui.test.tsx`.
