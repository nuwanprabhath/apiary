# src/main/keyring: a locked login keyring

Read with root CLAUDE.md. Linux only. Electron's `safeStorage` keeps its key in the login keyring,
which Ubuntu unlocks at a desktop sign-in. After a reboot with nobody signed in, it is locked, and a
`safeStorage` call opens a password box that no one can see: with no display it never settles, not
even once the keyring is unlocked (seen on Electron 45.8.2, GNOME keyring 50).

- `keyringLock.ts`: `keyringIsLocked` asks over D-Bus (`busctl`), which opens no box. `KeyringLock`
  holds back every request until it is unlocked, polling; only with no display, since a box on a
  screen works. One is built in `app/keyringContainer.ts` and goes under the one `CodeCipher`.
- `unlockKeyring.ts`: the request a desktop sign-in sends to the daemon's control socket.
- `askToUnlock.ts`, `readSecret.ts`: the question in the terminal, for `apiary --background`
  (`index.ts`, before the single-instance lock, so it also serves an Apiary already running) and
  `apiary --update` (`update/cliUpdate.ts`).

Rules:

- **Never call `safeStorage` except through `safeStorageCipher(lock, …)`**, or a locked keyring hangs it.
- **A stored secret is read only after `CodeCipher.ready()`** or when `available()` is true. "Locked"
  is not "cannot be decrypted": the latter drops the secret.
- **The password goes to the socket and nowhere else**: no log line, no argument, no environment.

With no display, the first secret read takes about 25 s even when the keyring is unlocked: Chromium
asks `xdg-desktop-portal`, whose GTK backend cannot open a display, and a D-Bus call times out (0.4 s
without the portal installed, 25.3 s with it, Ubuntu 26.04). Do not turn the portal off to save the
wait: it can hold the key the stored secrets are sealed with. `launchEnv` refuses meanwhile, and
remote access is already up.
