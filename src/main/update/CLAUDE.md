# Updating

Read with root CLAUDE.md; this covers the update checker, capability detection and the release
metadata it depends on. See also root CLAUDE.md's "Versioning, changelog, commits" for the release
process that produces the artifacts this code consumes.

`src/main/update/` checks GitHub Releases and offers what it finds. The shape of it is decided by
one fact, in `capability.ts`: **Squirrel.Mac will only replace a bundle whose signature satisfies
the running app's designated requirement, and Apiary is unsigned.** So an unsigned macOS build can
never install an update in place — it downloads the .dmg, verifies it, and opens it for the user.
Linux AppImage can install itself; a .deb cannot (it needs root). The capability is decided up
front rather than discovered at install time, because the alternative is failing *after* a
download.

The day a Developer ID certificate exists, `hasDeveloperIdSignature()` returns true, macOS becomes
`auto`, and nothing else has to change.

**On Linux the assisted download is the `.deb`, never the AppImage** (`pickInstaller`). Only a
.deb installation takes the assisted path — an AppImage run updates itself — and for a long time it
was handed the AppImage: a different packaging from the one it came from, which on Ubuntu 22.04+
does not even start without libfuse2. A release with no `.deb` is an error, not a fallback.

Two things are easy to break from outside the code:

- **The release must contain `latest-mac.yml` / `latest-linux.yml`.** They are what an installed
  app reads to discover a version; a release without them is invisible to every existing install.
  electron-builder generates them because `electron-builder.yml` declares a `publish` provider, and
  `.github/workflows/release.yml` uploads them alongside the installers.
- **The macOS `zip` target must stay.** `latest-mac.yml` names it, and Squirrel installs from it —
  a release with only a .dmg describes a file that is not there.

The service (`updateService.ts`) keeps every rule — when to check, what to offer, what a skip
means — behind an injected `UpdateBackend`, so `tests/unit/updateService.test.ts` can drive
the whole state machine with a stub and a fake clock. That matters more here than elsewhere: the
real path cannot be exercised without publishing a release, so whatever is not tested there is not
tested at all. `APIARY_FAKE_UPDATE` / `APIARY_FAKE_UPDATE_MODE` do the same job for the E2E suite.

## Install always takes the newest release

The scheduled check can be hours old, and on a day with several releases it is out of date. So
before any fetch (`download`, `prepareInstall`, the `auto` staged download) the service asks the feed
again (`moveToNewest`): a newer release moves the offer (`availableVersion`) and an installer already
downloaded for the older one is dropped, so the person installs once, whatever is latest. A failed
look goes on with the offered version. `installAndRestart` does not look again: its password prompt
is for the file just verified.

**A version already installed on disk is never offered or downloaded.** `check` and `moveToNewest`
read the installed version first (`checkInstalled`) and compare the feed with it when it is newer than
the running one; the "is installed. Restart to use it." banner shows instead. While a download or an
install runs (`busy`), `check` and `download` do nothing: an install lasts as long as its copy.

## Install and restart (the assisted path can install)

On an `assisted` installation the banner's primary button is Install and restart:
`UpdateService.prepareInstall` downloads and verifies the installer (without opening it), asks the
backend whether sudo needs a password, and either installs at once or waits in `needs-password`
for `installAndRestart(password)`. Install is refused unless the status is in that downloaded-for-
install state and the file still hashes to the sha512 it was verified against (`stillVerified`). The
rules are in the service; the platform work is `platformInstaller.ts`, and every command and script
it runs is a pure function in `installCommands.ts`.

- **Ubuntu (.deb).** `sudo -n true` says whether a password is needed, which is also true while
  sudo's credentials are only cached. So with no password apt runs under `sudo -n` (`-k` would
  drop that cache and read an empty password); if sudo wants one after all (the cache expired), the
  outcome is `password-required` and the banner asks without saying anything was refused. With a
  password, `sudo -S -k -p '' apt-get install -y --allow-downgrades <deb>` runs while Apiary is
  still running; a refused password is
  told from an apt failure by sudo's exit and stderr (`isPasswordRefusal`), nothing more. On
  success the .deb is deleted, then the restart.
- **Restart survives systemd.** The maintainer starts Apiary with `systemd-run --user --collect`;
  stopping that unit kills its whole cgroup, so `app.relaunch()` would die with it. When
  the process's own cgroup file puts it under the user manager (`systemdUserUnit`), the new
  instance gets its own transient unit (`systemd-run --user --collect --setenv=…` for the display,
  bus and `APIARY_*` variables); otherwise a `setsid -f` helper. Either is a `sh -c` that waits for
  the old pid to exit (the single-instance lock), then `exec`s `process.execPath`, which apt
  replaced in place, with the original arguments (`--user-data-dir=` included; Chromium adds its
  internal switches only to child processes).
- **macOS (.dmg).** An app run from `/AppTranslocation/` (a quarantined copy macOS made read-only)
  is refused before any password is asked, with what to do instead. `macHelper.ts` writes a helper
  (`macInstallScript`) to a fresh 0700 temp dir and starts it detached (under `sudo -S` only when the
  bundle or its folder is not writable). It works in two halves:
  - **While Apiary runs** (the banner says it is installing) it mounts the .dmg, `ditto`s the new app
    beside the old and runs `xattr -cr` on the copy, then writes `ready` to the `status` file in its
    dir. A failure there (or ten minutes without a word) is a failed install in the banner: Apiary
    never quits, nothing is replaced, the .dmg is kept for Try again.
  - **After the quit** only two renames (with a way back), the result file and the relaunch are left.
    A running bundle must not be replaced, so it waits for the pid, up to 60 s. It swaps only if
    Apiary wrote the `go` file right before quitting (`restart()`): an Apiary that crashed or was
    closed during the copy installs nothing. Apiary removing the dir calls the helper off.
  The staged copy is removed however it ends; one left by a killed helper is removed by the next.
  The .dmg is deleted only on success. The one-line result file under userData is read and deleted by
  the next start (`restorePreviousInstall`): a failure shows in the banner with the kept .dmg; a
  success says nothing. The downloaded .dmg still gets `setQuarantine`.
- **An old Apiary opened during the swap** (from the Dock, in the moment after the quit) would hold
  the single-instance lock while its bundle is replaced under it. So before anything is restored,
  `replacedAtStart` compares this process with the bundle on disk and starts that one when it is
  newer. When the disk still holds this version but the restart reason
  (`peekRestartReason`, under 2 minutes old) says an update is under way, it waits up to 30 s for the swap or for the helper's failure. The one it starts carries
  `HANDED_OVER_SWITCH` and never hands over, so it cannot loop. It is never asked later: once windows
  are open the banner offers the restart.
- **Where the password goes.** Only to sudo's stdin (`runWithInput`, `launchHelper` in
  `main/exec`). Never into argv, a file, a log line or `UpdateStatusPayload`;
  `tests/unit/platformInstaller.test.ts` runs an install with a known password and checks the log
  and every status. The renderer clears it from React state as soon as it is sent.
- **A remote window** drives the work machine's updater (every `update*` channel is `remote`), so
  its password goes to the work machine's sudo over the paired connection.
- `APIARY_FAKE_UPDATE_FILE` makes the fake backend "download" a real installer, so the real install
  path can run in a test.

## Old installers are deleted

`installerCleanup.ts` says which downloads are no use any more: older than a release that took over the
offer, skipped, already installed, and at start all that is not newer than this Apiary and all but the
newest of the rest. The file on offer or kept for a retry stays. `downloadedInstallers.ts` is the only
way one is deleted, and only with proof that Apiary downloaded it: a plain file, a release installer's
exact name, in the download folder, and on a Mac the quarantine value `setQuarantine` wrote (its third
field is `Apiary`; a browser's names the browser), on Linux a record of that very file, kept
under userData (a .deb downloaded before the record existed has no proof, so it stays).
On a Mac the same rule unmounts their disk images first: one opened from the banner to drag Apiary over
stays mounted, under /Volumes, even once its file is gone (`mountedImages.ts`, never forced).
A fake update gets no shelf: the folder would be the person's own Downloads.

## The command-line update (`apiary --update`)

For a terminal, an SSH shell with nobody at the desktop say: `cliUpdate.ts` checks the same feed,
downloads and verifies the same `.deb`, and runs `sudo apt-get install` attached to the terminal
(`exec/runInTerminal.ts`), so sudo asks for the password there and Apiary never sees it. Then it
starts the running Apiary again as it was started: `runningApiary.ts` reads its pid from the
profile's `SingletonLock` link and its arguments, environment and cgroup from `/proc`, and the
relaunch is `relaunchCommand`, Install and restart's own, started before the old one is stopped
(SIGTERM, SIGKILL after 30 s). With `--background`, an Apiary that was not running is started in
the background (`startCommand`). Linux `.deb` only: an AppImage and a Mac update from the banner.

- **It is not Apiary.** `--update` holds no single-instance lock and starts no services, so it
  runs beside the Apiary it updates; `index.ts` runs it before `start()` and exits.
- **Chromium rewrites its main process's title**, so `/proc/<pid>/cmdline` is one string joined by
  spaces, not NUL-separated words (`commandLineWords`). Read as one word, the restart ran with no
  arguments and, in the Docker bed, failed Chromium's sandbox with no `--no-sandbox`.
- `tests/unit/cliUpdate.test.ts` drives every branch; `tests/update/updateDeb.test.ts` runs it for
  real: a background Apiary with no display, then `apiary --update` from a shell with none.

## The background service (`apiary --install-service`)

`backgroundService.ts` writes the user unit apiary.service under ~/.config/systemd/user (`ExecStart=… --background`,
`Restart=on-failure`, `WantedBy=default.target`), enables and starts it, and runs `loginctl
enable-linger` so it outlives a logout and starts at boot; polkit may refuse linger over SSH, and
then it says to run it with sudo. With remote access off it refuses: a background Apiary would quit.

- **Chromium moves its main process into a scope of its own** (`app-apiary-<pid>.scope`), so the
  service is found on the parent: the process that ran Apiary again with no display stays in
  `apiary.service` (`RunningApiary.parentCgroup`, and `process.ppid` in `platformInstaller.ts`).
  An update of a service-run Apiary is then `systemctl --user restart apiary.service`
  (`relaunchCommand`), so systemd keeps managing the new version. Seen under real systemd in Docker:
  read from the process's own cgroup, the update started the new version in a unit of its own and
  the service went inactive.
- The Docker beds have no systemd; the install, and the update restarting the service, were run by
  hand in a privileged systemd container. `tests/unit/backgroundService.test.ts` pins the steps.

## The feed is signed

`releaseSignature.ts` holds the Ed25519 public key and `verifyFeedSignature`. `check()` in
`electronUpdaterBackend.ts` fetches `latest-mac.yml` / `latest-linux.yml` and the release asset
`<feed>.sig` and refuses ("This update could not be verified") unless the signature verifies;
`latest` (whose file hashes `downloadInstaller` trusts) is set only after that. The release's
publish job runs `scripts/sign-release.mjs` with the `release` environment's `RELEASE_SIGNING_KEY`,
and fails when it is missing or is not the pair of the public key. A new key means a new public
key in the app and a new release. [ADR-0023](../../../docs/adr/0023-update-feeds-are-signed.md).
