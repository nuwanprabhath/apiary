# Packaging

Maintainer-facing build and packaging internals, moved out of the user-facing README. See root
[`CLAUDE.md`](../CLAUDE.md)'s "Versioning, changelog, commits" for the release process this feeds
into, and [`src/main/update/CLAUDE.md`](../src/main/update/CLAUDE.md) for why the artifacts listed
here (`latest-*.yml`, the macOS `zip` target) matter to the in-app updater.

Prebuilt artifacts for macOS (arm64) and Linux (x64) are attached to each
[GitHub release](https://github.com/nuwanprabhath/apiary/releases), built by
`.github/workflows/ci.yml` (Linux) and `.github/workflows/mac.yml` (macOS), at the same time as
the checks on the same commit. A `v*` tag starts `.github/workflows/release.yml`, which takes those
files from the runs that passed on the tagged commit, checks each against its update feed, signs the
feeds and publishes. There is no automated x64 macOS build: GitHub's Intel Mac runners have become
too unreliable to carry. To build locally instead:

    npm run dist

On macOS this produces a `.dmg` for **your machine's own architecture only**
(arm64 on Apple Silicon, x64 on Intel), under `release/`. On Linux it
produces an `.AppImage` plus `.deb` (x64). `npm run dist` runs `npm run build`
(`electron-vite build`) and then `scripts/dist.mjs`, which invokes `electron-builder`. Neither script
rebuilds the native modules: `better-sqlite3` and `node-pty` ship N-API prebuilds that load under
Electron as they are ([testing.md](testing.md)). The only rebuild step is `electron-builder`'s own
`npmRebuild`, which is what the cross-arch notes below are about.

`config/build/electron-builder.yml` itself declares both `arm64` and `x64` as mac dmg
targets, but `npm run dist` deliberately scopes the actual build to the host
arch (via `scripts/dist.mjs`) rather than building both by default. Building
the *other* mac arch means `@electron/rebuild`/`electron-builder` cross-compile
`better-sqlite3`'s native binding for that arch, which goes through
node-gyp's Python toolchain — and on a modern Python (3.12+, which removed
`distutils`) without `setuptools` installed, that cross-arch compile fails
with `ModuleNotFoundError: No module named 'distutils'`. Rather than have
`npm run dist` fail on a fresh machine for an arch nobody asked for, the
default is host-arch-only, which works with no extra setup. `dist:mac:arm64`
and `dist:mac:x64` go through the same `scripts/dist.mjs` dispatcher as
`dist` (passing the requested arch as an argument), so they get the same
single-arch `--config` narrowing rather than relying on electron-builder's
own `--arm64`/`--x64` flags, which do **not** scope the build on their own —
see the implementation note in `scripts/dist.mjs` for why. `dist:mac:all`
and `dist:linux` invoke `electron-builder` directly against
`config/build/electron-builder.yml`, since neither passes an arch flag that needs
narrowing (`--arm64 --x64` matches the file's own `arch: [arm64, x64]`
already; `--linux` doesn't touch `mac` at all).

    npm run dist:mac:arm64   # arm64 only — verified, both locally and via CI, see below
    npm run dist:mac:x64     # x64 only — requires setuptools/distutils on an arm64 host, see below
    npm run dist:mac:all     # both, in one electron-builder invocation — not run on this machine (would hit the same x64 gap)
    npm run dist:linux       # AppImage + deb (must run on Linux) — verified via CI, see below

**`dist:mac:arm64` — verified.** Produces `release/Apiary-<version>-arm64.dmg` and
`release/mac-arm64/Apiary.app`, with `release/builder-debug.yml` showing only
an `arm64:` key (no `x64:`) — confirming the arch narrowing works the same
way `dist` itself does. Also the artifact the release workflow's macOS leg
produces and attaches to each GitHub release.

**`dist:mac:x64` — fails on an arm64 dev machine**, for the same `distutils`
reason as plain `dist`'s x64 leg (see above): `@electron/rebuild`
cross-compiling `better-sqlite3` for x64 hits `node-gyp failed to rebuild ...
ModuleNotFoundError: No module named 'distutils'` before electron-builder
ever reaches the packaging step, and no x64 artifact is produced. This is a
cross-compile toolchain gap, not a scripting bug — running this same script
natively on an actual x64 Mac never hits it at all (nothing to cross-compile
for), which is exactly why the release workflow originally built this leg on
a native x64 GitHub runner rather than cross-compiling from the arm64 one —
see that workflow's comments for why it's no longer in CI. Not fixed here:
this typically needs Homebrew-managed Python's PEP 668 guard overridden (or a
`setuptools` install) to install cross-compile tooling, which is a
machine-level choice left to whoever runs this, not something to do silently
as part of a build.

Packaging has the same `spawn-helper` executable-bit problem as install does,
but `postinstall` doesn't run during packaging and electron-builder's
`asarUnpack` copy step (native modules can't load from inside an asar, so
`better-sqlite3` and `node-pty` are unpacked) is itself a known way to drop
the bit. `config/build/electron-builder.yml` wires an `afterPack` hook
(`build/afterPack.cjs`) that reuses the same fix, applied to node-pty as it
sits inside the packaged app's `app.asar.unpacked` directory, so packaged
installs don't regress a bug already fixed for local installs.

**Linux artifacts are verified.** `dist:linux` runs successfully on the
release workflow's `ubuntu-24.04` runner and produces both a real
`.AppImage` and `.deb`, attached to each GitHub release — the `linux:`
section of `config/build/electron-builder.yml` has actually been exercised on Linux, not
just configured. Installing and launching the result on a real Linux
desktop (as opposed to just the CI runner successfully packaging it) has
not been separately confirmed.

**AppImage sandboxing on Ubuntu 24.04+.** The `.deb` ships a custom
`afterInstall` script (`build/linux-after-install.sh`) that always sets the
SUID bit on `chrome-sandbox`, so it works out of the box even where
unprivileged user namespaces are restricted (Ubuntu 24.04's
`kernel.apparmor_restrict_unprivileged_userns=1`). The AppImage can't use
that fix — AppImages are mounted `nosuid`, so a SUID sandbox helper never
works there regardless of permissions. On an affected system the AppImage
will abort on launch with a `SUID sandbox helper binary ... not configured
correctly` error; run it with `--no-sandbox`, or install the `.deb` instead. For the same reason
the autostart entry written for an AppImage runs it with `--no-sandbox`; the `.deb`'s entry runs
the bare path.

**The `.deb` declares ALSA.** `deb.depends` in `config/build/electron-builder.yml` is electron-builder's default
list plus `libasound2t64 | libasound2`: the Electron binary needs `libasound.so.2`, and a minimal
Ubuntu 26.04 failed to start Apiary without it.

**Codesigning check before ever launching a packaged build**: run
`codesign --verify --deep --strict release/mac-arm64/Apiary.app` first. An
invalid signature makes macOS kill the app at launch with an "Apiary quit
unexpectedly" dialog rather than a useful error.

## Bundled programs (`resources/`)

`resources/residents/mra` is the MR desk resident's program (Python 3, standard library only, MIT;
see its `README.md`). `extraResources` in `config/build/electron-builder.yml` copies `resources/residents` to
`<resources>/residents` in the packaged app (minus `__pycache__` and the Python tests), outside the
asar so `python3` can read it. Main finds it through one function, `resolveResourcesDir`
(`src/main/app/resourcesDir.ts`): `process.resourcesPath` when packaged, `<repo>/resources` in
development. `index.ts` passes the result in as `resourcesDir` and the container hands it to the
resident kinds; nothing else computes it. `npm run test:mra` runs the Python tests.

## Start at login

Settings → General → "Start Apiary when I log in" (`openAtLogin`) works only in a packaged build
(`src/main/app/loginItem.ts`). On macOS and Windows it is `app.setLoginItemSettings`. On Linux it
writes `~/.config/autostart/apiary.desktop` (or under `XDG_CONFIG_HOME`), pointing at the AppImage
(with `--no-sandbox`) when there is one, else the installed binary; off removes it if Apiary wrote
it. At startup the macOS/Windows login item is set only when it differs from the wanted value, so
one added by hand survives. The file is for the desktop session,
not app state, so it is not a `JsonStore` and not in `docs/environment.md`.

`tests/remote/autostart/run.sh <path-to.deb>` checks it on `ubuntu:26.04`: it installs the `.deb`,
starts Apiary once with the setting on, validates the entry with `desktop-file-validate`, then runs
`dex` as a session would and waits for an `apiary` process that is still running 10 s later, stopping at the first failed check.
The container gets `SYS_ADMIN` so Apiary runs with Chromium's SUID sandbox, and no libasound is
installed by hand, so the `.deb`'s Depends must pull it in. It needs Docker, is not run in CI and
removes its container, image and labelled volumes when it ends. Docker has no label filter for the
build cache, so that is left for Docker's own garbage collection.

## Releasing

`node scripts/release.mjs` does the whole release and prints each step: it refuses unless you are
on `main` with a clean tree and `package.json`'s version equals the newest `CHANGELOG.md` heading,
lists tags that have no GitHub release (and stops, unless `--allow-gap`), asks before pushing
(unless `--yes`), pushes the commit to `release/<version>`, waits for CI there, then moves `main` and
the tag to it, watches the release run, and checks the release is not a draft and has its eight
assets (dmg, zip, AppImage, deb, and `latest-mac.yml` and `latest-linux.yml` with their signatures).
It re-runs failed jobs, at most twice (eight times, about two hours, when all that failed is jobs with
no machine), only when none of them reached a test or a check: GitHub found
no machine for the job, a download ran out of time, or the log shows a download error (`Response code
5xx`, `ETIMEDOUT`, `ECONNRESET`). `--dry-run` prints the plan and
performs nothing. An agent passes `--yes` only when the maintainer asked for the release.
