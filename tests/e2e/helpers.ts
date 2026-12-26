import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeSession, type FixtureOptions } from '../fixtures/makeSession'
import { git, makeRepoWithWorktree } from '../fixtures/gitRepo'
import { FAKE_PROVIDER_SETTINGS } from '../fixtures/fakeProviders'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { launchElectron } from './launchElectron'
import { checkFakePrograms, processTable, type ProcessRow } from './providerPrograms'
import type { PrivacyConsents, PrivacyFeature } from '@shared/domain/privacy'

export interface Harness {
  app: ElectronApplication
  page: Page
  /** Throwaway config/profile root for this run — needed to relaunch against the same profile. */
  home: string
  /** Root directory scanned for project folders — pass to `makeSession` to add fixture sessions after launch. */
  projectsRoot: string
  /** cwd of the fixture session in the first plain (non-git) project folder, "work-a". */
  workdir: string
  /** cwd of the fixture session in the second plain (non-git) project folder, "work-b". */
  workdirB: string
  /** Where the stand-in `code` binary (see `codePath`) records the folders it was asked to open. */
  vsCodeLog: string
  /** Root of the fixture git repo, "repo-c" — has its own session plus a nested worktree. */
  repoRoot: string
  /** A `git worktree add` checkout of repoRoot, nested under it in the tree. */
  worktreeDir: string
  /** A second worktree of repoRoot, present only when `secondWorktree` was asked for. */
  worktreeDirB: string | null
  /**
   * The extras this harness was launched with (before `launchEnv`'s own process-env filtering and
   * headless/theme/git defaults are applied) — everything `launchApiary` passed as fixture hooks
   * (`APIARY_CODE_PATH`, `APIARY_GLAB_PATH`, `APIARY_FAKE_*`, and so on). A relaunch rebuilds its
   * environment from this (TEST-8), so a relaunched app keeps behaving like the one it replaced
   * instead of silently falling back to real VS Code / glab detection.
   */
  env: Record<string, string>
  /** Extra Electron/Chromium switches this harness was launched with; a relaunch keeps them too. */
  electronArgs: string[]
  /** Opens a second app window through the real File > New Window menu item. */
  newWindow(): Promise<Page>
  close(): Promise<void>
}

/**
 * Test runs keep the app's window off-screen unless asked not to.
 *
 * The suite takes minutes, and a run that flashes windows and steals focus the whole time makes
 * the machine unusable while it happens. Set `APIARY_HEADED=1` to watch a run — which is worth
 * doing when a test fails in a way that is easier to see than to read.
 */
function headlessEnv(): Record<string, string> {
  return process.env.APIARY_HEADED === '1' ? {} : { APIARY_HEADLESS: '1' }
}

/**
 * An isolated git identity and config, so the app's own git operations (`git merge --no-edit` in
 * `branchOps.ts`, in particular) never touch the developer's real `~/.gitconfig` (TEST-9). Without
 * this, a merge spec passes or fails depending on whether the machine running it has
 * `commit.gpgsign` on — the specs work around this per call with `-c commit.gpgsign=false` for
 * their *own* fixture-building git commands, but the app's merge runs with whatever the machine's
 * global config says, since it is not the test process invoking git.
 *
 * `GIT_CONFIG_NOSYSTEM` additionally keeps a machine-wide `/etc/gitconfig` from leaking in.
 */
function isolatedGitEnv(home: string): Record<string, string> {
  const gitconfig = join(home, '.gitconfig-e2e')
  writeFileSync(gitconfig, [
    '[user]', '\tname = Test', '\temail = test@example.com',
    '[init]', '\tdefaultBranch = main',
    '[commit]', '\tgpgsign = false',
    '[tag]', '\tgpgsign = false',
    '',
  ].join('\n'))
  return { GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' }
}

/**
 * The environment to launch Electron with.
 *
 * `ELECTRON_RUN_AS_NODE` has to go. Anything that runs Electron's binary as a plain Node
 * interpreter sets it, and it is inherited by everything started from that shell afterwards — at
 * which point every launch here dies with "Process failed to launch", because the app starts as
 * Node and `electron` exports no `BrowserWindow`. Cheap to rule out once, and the failure it
 * causes looks nothing like its cause.
 */
function launchEnv(home: string, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k !== 'ELECTRON_RUN_AS_NODE' && v !== undefined) env[k] = v
  }
  // The suite is written against the original look; a spec that wants the real first-run default
  // passes APIARY_DEFAULT_THEME: '' (see themes.spec.ts).
  return { ...env, APIARY_DEFAULT_THEME: 'original', ...isolatedGitEnv(home), ...extra, ...headlessEnv() }
}

/** The repository root, which holds the built app's `package.json` and `out/`. */
const APP_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
/** The stand-in login shell and the default stand-in `claude`. */
const SHELL_FIXTURES = join(APP_DIR, 'tests', 'fixtures', 'shell')

/**
 * What to launch: the built app in `out/` through Electron, or — when `APIARY_E2E_EXECUTABLE` is
 * set (only by the opt-in packaged smoke, `npm run test:packaged`, TEST-7) — that packaged binary,
 * which has the app baked in and so takes no `'.'` argument.
 */
function launchTarget(userDataDir: string, electronArgs: string[]): { args: string[]; executablePath?: string } {
  const executablePath = process.env.APIARY_E2E_EXECUTABLE
  const args = [`--user-data-dir=${userDataDir}`, ...electronArgs]
  // The app by its own path, not `.`: a runner started from another folder (the verify skill's
  // config) made Electron look for the app there and raise a native "Error launching app" dialog.
  if (executablePath === undefined || executablePath === '') return { args: [...args, APP_DIR] }
  return { args, executablePath }
}

/**
 * A packaged app ignores every `APIARY_*` hook (see `readTestEnv`), so the ones above isolate
 * nothing there: no fixture config root, no headless window. What it does honour is the same
 * thing a real install does: `CLAUDE_CONFIG_DIR` for the Claude config root, and `HOME`. Point
 * both at the throwaway home (its database already lands in the `--user-data-dir`), so the
 * packaged smoke never reads the developer's `~/.claude` or writes outside the temp tree.
 */
function packagedIsolationEnv(home: string, configRoot: string): Record<string, string> {
  const exe = process.env.APIARY_E2E_EXECUTABLE
  if (exe === undefined || exe === '') return {}
  return { HOME: home, CLAUDE_CONFIG_DIR: configRoot }
}

/** Resolves true once `proc` has exited, or false if it is still running after `ms`. */
function exitedWithin(proc: ChildProcess, ms: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true)
  return new Promise((resolve) => {
    // eslint-disable-next-line apiary/no-test-sleep -- a deadline on a process exit, resolved early by the 'exit' event below, not a sleep
    const timer = setTimeout(() => { resolve(false) }, ms)
    proc.once('exit', () => { clearTimeout(timer); resolve(true) })
  })
}

/**
 * Quits the app and makes sure its process is gone.
 *
 * Playwright's `app.close()` resolves when its own connection to the app closes, which is not the
 * same as the process exiting — and an instance that outlived its test stayed alive until the
 * whole worker ended. Over a full run they piled up (26 at once, measured), each a Dock icon and a
 * share of the CPU the tests after it were timed against. A process still running 5s after the
 * quit is reported under the test that left it and killed.
 */
async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process()
  await app.close()
  if (await exitedWithin(proc, 5000)) return
  let where = 'outside a test'
  try { where = test.info().titlePath.join(' › ') } catch { /* not inside a test */ }
  console.warn(`[e2e] Apiary (pid ${String(proc.pid)}) was still running 5s after quitting, in ${where}; killing it`)
  proc.kill('SIGKILL')
  await exitedWithin(proc, 5000)
}

/** The processes the app started, read while it still runs; `undefined` when it has no pid. */
function runningPrograms(app: ElectronApplication): { root: number; rows: ProcessRow[] } | undefined {
  const root = app.process().pid
  return root === undefined ? undefined : { root, rows: processTable() }
}

/** The `providers` the app saved in a profile's settings file, or `undefined` when it saved none. */
function savedProviders(settingsFile: string): unknown {
  if (!existsSync(settingsFile)) return undefined
  return (JSON.parse(readFileSync(settingsFile, 'utf8')) as { providers?: unknown }).providers
}

/**
 * Starts a trace on a freshly launched (or relaunched) app's context, so a failure has more to
 * show than a stack trace (TEST-10). Cheap to always run: tracing overhead is on the order of a
 * few percent, and `stopTracingAndScreenshot` below discards it on a pass.
 */
async function startTracing(app: ElectronApplication): Promise<void> {
  // The load benchmark turns it off: over minutes its screenshots grew to 1–6 GB per run in the
  // temp folder, and the screencast is work inside the app being measured.
  if (process.env.APIARY_E2E_NO_TRACE === '1') return
  await app.context().tracing.start({ screenshots: true, snapshots: true })
}

/**
 * Stops the current app's trace, keeping it (plus a screenshot) only if the test that owns it did
 * not pass — a green run has nothing worth keeping, and every one of them would otherwise leave a
 * `trace.zip` in `test-results/`. Called before the app closes, since both a trace and a
 * screenshot need it still running. Not inside a test (a helper called from outside `test()`,
 * or a harness whose test has already torn down) is treated as a pass: nothing to attach it to.
 */
/**
 * Settings that allow `features` as if the person had (Settings → Privacy). Privacy mode is on in
 * every fresh profile, so a spec exercising a feature it holds seeds this:
 * `launchApiary({ settings: consenting('spellDictionaries') })`.
 */
export function consenting(...features: PrivacyFeature[]): { privacyConsents: PrivacyConsents } {
  return { privacyConsents: Object.fromEntries(features.map((f) => [f, { grantedAt: Date.now(), source: 'user' }])) }
}

/**
 * A held feature fails a spec far from its cause: a dictionary that never loads, a plugin that
 * never answers, a timeout. So a failed spec says what privacy mode held, and how to allow it.
 */
async function explainHeld(page: Page): Promise<void> {
  const held = await page.evaluate(() => window.apiary.privacyStatus().then((s) => s.held)).catch(() => [] as PrivacyFeature[])
  if (held.length === 0) return
  const fix = `Privacy mode held ${held.join(', ')} in this run. If the spec exercises it, launch with \`settings: consenting(${held.map((f) => `'${f}'`).join(', ')})\` (tests/e2e/helpers.ts).`
  test.info().annotations.push({ type: 'privacy-held', description: fix })
  console.error(fix)
}

async function stopTracingAndScreenshot(app: ElectronApplication, page: Page): Promise<void> {
  let failed = false
  try { failed = test.info().status !== test.info().expectedStatus } catch { /* not inside a test */ }
  if (!failed) {
    await app.context().tracing.stop().catch(() => {})
    return
  }
  await explainHeld(page)
  await app.context().tracing.stop({ path: test.info().outputPath('trace.zip') }).catch(() => {})
  await page.screenshot({ path: test.info().outputPath('failure.png') }).catch(() => {})
}

/**
 * Launches Apiary against a throwaway config root seeded with four sessions spread across
 * three distinct project groups: two unrelated plain folders (work-a, work-b) and a git repo
 * (repo-c) with a real worktree (repo-c-wt) nested under it. This shape is what makes the
 * grouping and collapse specs able to tell "grouped correctly" apart from "flattened" or
 * "collapsed everything".
 *
 * `extraSessions`, when given, adds further fixture sessions *before* the app launches, so the
 * app's own startup scan picks them up the same way it picks up the standard four. A session
 * written to disk only after launch is picked up either by the filesystem watcher's debounced
 * rescan, or by clicking "Refresh" in the UI, which now triggers a real rescan of disk (not just
 * a re-fetch of whatever the store already holds). Each entry names its project `slug`; `cwd` is
 * derived from the slug and created automatically (the caller cannot know `home`, the throwaway
 * root this function creates, ahead of time), so `cwd` is omitted from `FixtureOptions` here.
 */
export async function launchApiary(
  opts: {
    extraSessions?: Array<Omit<FixtureOptions, 'cwd'> & { slug: string }>
    withMissingCwd?: boolean
    /**
     * Adds a second worktree of repo-c, so the nested level is a list of two and can be
     * rearranged. It has to exist before launch: the tree's git topology is resolved by the
     * startup scan, and a worktree added afterwards is not picked up by Refresh.
     */
    secondWorktree?: boolean
    /**
     * Scan this Claude config root instead of the fixture home — the live specs point it at the
     * real `~/.claude` so a real `claude` and the app see the same sessions. The database stays in
     * the throwaway home either way, so nothing about the user's own Apiary is touched.
     */
    configRoot?: string
    /**
     * Gives the fixture repo a GitLab `origin`, so the merge-request plugin has something to work
     * from. Opt-in: the git toolbar specs rely on repo-c having no remote of its own.
     */
    gitlabRemote?: boolean
    /**
     * Adds a session in the repo whose *recorded* branch is not the branch the folder is on now —
     * a session started weeks ago, on a branch since switched away from. The two were both
     * labelled "Branch" and contradicted each other; see sidebarBranch.spec.ts.
     */
    staleBranchSession?: boolean
    /** A stand-in `glab` for the merge-request plugin (see tests/fixtures/bin/fake-glab.sh). */
    glabPath?: string
    /**
     * A stand-in `code` binary (see tests/fixtures/bin/fake-code.sh), substituted for real
     * detection so the "Open in VS Code" button's spawn never launches a real editor. Empty
     * string simulates VS Code not being found at all; omitted behaves the same way, so specs
     * that do not care about this feature never see the button.
     */
    codePath?: string
    /** An ssh config for remote access to read instead of `~/.ssh/config` (`APIARY_SSH_CONFIG`). */
    sshConfig?: string
    /**
     * Overrides the repo-c fixture session's title — used to give it a `!<iid>` reference so the
     * MR-status lookup (mrStatus.spec.ts) has something to resolve against a real GitLab remote.
     */
    sessionTitle?: string
    /** Makes the stand-in `glab` report no merge requests, or fail outright. */
    glabEmpty?: boolean
    glabFails?: boolean
    /** Makes it report a merged merge request rather than an open one. */
    glabMerged?: boolean
    fakeLiveSessionId?: string
    /**
     * Pretend a release of this version exists, so the update banner can be driven without a
     * network or a packaged build. `updateMode` picks which capability is simulated: 'assisted'
     * (an unsigned mac build — download and open), 'auto' (an AppImage — install and restart), or
     * 'deb' (a Linux .deb — downloaded, but nothing on the desktop can open it), or 'installed'
     * (a .deb already installed on disk, so the banner only offers Restart).
     */
    fakeUpdate?: string
    updateMode?: 'assisted' | 'auto' | 'deb' | 'installed'
    /** Extra Chromium/Electron switches — the theme benchmark uses `--disable-gpu`. */
    electronArgs?: string[]
    /** Start a fresh profile on the real first-run theme instead of the original look. */
    realDefaultTheme?: boolean
    /**
     * The `claudeBin` setting to seed the fresh profile with (TEST-9), so a spec that clicks
     * Resume or New Session never spawns whatever `claude` happens to be on the machine running
     * the suite. Omitted (the default): a generated stand-in that just execs the login shell —
     * exactly what most specs used to set up by hand through the Settings UI, now the default
     * for every harness instead of three separate copies of the same helper. `null`: leave the
     * setting unset, so the app falls back to real `PATH` detection — for the opt-in `live/`
     * specs, which need the genuine `claude`. A string: a caller-supplied path (already written
     * and made executable by the caller), for a spec that wants its own stand-in from the start.
     */
    claudeBin?: string | null
    /** What the native folder picker answers (`APIARY_PICK_FOLDER`) — the dialog itself cannot be driven. */
    pickFolder?: string
    /** Which title bar windows get (`APIARY_WINDOW_CHROME`): drives the custom one on any OS. */
    windowChrome?: 'custom' | 'mac' | 'system'
    /** Further environment for the app (a stand-in server's `APIARY_SLACK_API`, a fake's world file); a relaunch keeps it. */
    extraEnv?: Record<string, string>
    /** Further settings to seed the fresh profile with, alongside `claudeBin`. */
    settings?: Record<string, unknown>
    /** Files to write into the fresh `--user-data-dir` before launch, by path in it (the load benchmark seeds `session-layout.json`). */
    userDataFiles?: Record<string, string | Buffer>
  } = {},
): Promise<Harness> {
  // realpath the root up front: on macOS os.tmpdir() is under /var, a symlink to /private/var,
  // while git resolves absolute paths (--show-toplevel, --git-common-dir) to the real path.
  // Canonicalizing here keeps our expectations and the app's own resolveProject() comparable
  // (see tests/unit/worktreeResolver.test.ts, which follows the same pattern).
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-e2e-')))
  const projects = join(home, 'projects')
  mkdirSync(projects, { recursive: true })

  const workdir = join(home, 'work-a')
  mkdirSync(workdir)
  const workdirB = join(home, 'work-b')
  mkdirSync(workdirB)
  const { repoRoot, worktreeDir } = makeRepoWithWorktree(home)
  if (opts.gitlabRemote === true) {
    git(repoRoot, 'remote', 'add', 'origin', 'git@gitlab.com:ternandsparrow/paratoo-fdcp.git')
  }
  let worktreeDirB: string | null = null
  if (opts.secondWorktree === true) {
    worktreeDirB = join(home, 'repo-c-wt2')
    git(repoRoot, 'worktree', 'add', '-q', '-b', 'feature/wt2', worktreeDirB)
  }

  makeSession(projects, '-work-a', {
    sessionId: STD.csv.id,
    cwd: workdir,
    title: STD.csv.title,
    firstPrompt: STD.csv.firstPrompt,
    extraLines: [
      JSON.stringify({
        sessionId: STD.csv.id,
        cwd: workdir,
        gitBranch: 'main',
        isSidechain: true,
        version: '2.1.246',
        type: 'assistant',
        uuid: 'side1',
        timestamp: '2026-09-01T10:00:30.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'subagent side note' }] },
      }),
    ],
  })
  makeSession(projects, '-work-b', {
    sessionId: STD.switcher.id,
    cwd: workdirB,
    title: STD.switcher.title,
  })
  makeSession(projects, '-repo-c', {
    sessionId: STD.repoRoot.id,
    cwd: repoRoot,
    gitBranch: 'main',
    title: opts.sessionTitle ?? STD.repoRoot.title,
  })
  makeSession(projects, '-repo-c-wt', {
    sessionId: STD.worktree.id,
    cwd: worktreeDir,
    gitBranch: 'feature/wt',
    title: STD.worktree.title,
  })

  if (worktreeDirB !== null) {
    makeSession(projects, '-repo-c-wt2', {
      sessionId: '66666666-6666-6666-6666-666666666666',
      cwd: worktreeDirB,
      gitBranch: 'feature/wt2',
      title: 'Second worktree session',
    })
  }

  if (opts.staleBranchSession === true) {
    makeSession(projects, '-repo-c-stale', {
      sessionId: '77777777-7777-7777-7777-777777777777',
      cwd: repoRoot,
      gitBranch: 'dev/1.0.12',
      title: 'Session from an older branch',
    })
  }

  for (const { slug, ...o } of opts.extraSessions ?? []) {
    const cwd = join(home, slug.replace(/^-+/, '') || slug)
    mkdirSync(cwd, { recursive: true })
    makeSession(projects, slug, { ...o, cwd })
  }

  if (opts.withMissingCwd === true) {
    // Uses a session id distinct from the four standard fixture sessions above (and thus from
    // '33333333-...', which belongs to the "-repo-c" session) — reusing an id here would collide
    // in the session store, since sessionId is the unique key across scan and import.
    makeSession(projects, '-gone', {
      sessionId: '55555555-5555-5555-5555-555555555555',
      cwd: '/definitely/not/here',
      title: 'Orphaned worktree session',
    })
  }

  const vsCodeLog = join(home, 'vscode-log.txt')

  // Seed the fresh profile's settings.json with a claudeBin stand-in *before* launch, so Resume
  // and New Session never reach whatever `claude` happens to be on the machine running the suite
  // (TEST-9) — the default for every harness, replacing three separate copies of a helper that
  // set this up by hand through the Settings UI after launch. `${SHELL:-/bin/bash}` mirrors
  // `resumeCommand.ts`'s own fallback, so this stays hermetic even where $SHELL is unset (CI).
  const userDataDir = join(home, 'userdata')
  let claudeBin: string | null
  if (opts.claudeBin === null) {
    claudeBin = null
  } else if (opts.claudeBin !== undefined) {
    claudeBin = opts.claudeBin
  } else {
    claudeBin = join(SHELL_FIXTURES, 'fake-claude-shell.sh')
  }
  // Every terminal and chat starts through `$SHELL -l`, which read the developer's own profile (nvm
  // and the rest): 0.4 s a start on an idle Mac, up to 39 s on a loaded one, and specs timed out
  // waiting for a claude to start. A stand-in named `bash` runs bash with the throwaway home, so only
  // the shells change, never Electron's `HOME` (the macOS keychain is found through it). A real
  // `claude` (`claudeBin: null`) keeps the real shell, which is what puts it on PATH. One committed
  // file, never one written per launch: a virus scanner checks each new script the first time it runs
  // (291 ms against 27 ms for a known one, 877 ms against 78 ms with 24 starting at once).
  // The Claude usage plugin asks for consent in a dialog on first launch (ADR-0019); left on, that
  // dialog would sit over every spec's window. Only statusBar.spec turns it on, to test the question.
  mkdirSync(userDataDir, { recursive: true })
  const seeded = { ...(claudeBin !== null ? { claudeBin } : {}), plugins: { 'claude-usage': false }, providers: FAKE_PROVIDER_SETTINGS, ...opts.settings }
  // Before the app starts: a spec may seed no program but the fakes (tests/e2e/providerPrograms.ts).
  try {
    checkFakePrograms(seeded.providers)
  } catch (e) {
    rmSync(home, { recursive: true, force: true })
    throw e
  }
  writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify(seeded))
  for (const [name, content] of Object.entries(opts.userDataFiles ?? {})) {
    mkdirSync(dirname(join(userDataDir, name)), { recursive: true })
    writeFileSync(join(userDataDir, name), content)
  }

  const electronArgs = opts.electronArgs ?? []
  const env = launchEnv(home, {
    ...(opts.realDefaultTheme === true ? { APIARY_DEFAULT_THEME: '' } : {}),
    APIARY_CONFIG_ROOT: opts.configRoot ?? home,
    APIARY_DB_PATH: join(home, 'apiary.db'),
    APIARY_FAKE_LIVE: opts.fakeLiveSessionId ?? '',
    APIARY_FAKE_UPDATE: opts.fakeUpdate ?? '',
    APIARY_GLAB_PATH: opts.glabPath ?? '',
    APIARY_FAKE_GLAB_STATE_FILE: join(home, 'glab-state'),
    APIARY_FAKE_GLAB_EMPTY: opts.glabEmpty === true ? '1' : '',
    APIARY_FAKE_GLAB_FAIL: opts.glabFails === true ? '1' : '',
    APIARY_FAKE_GLAB_MERGED: opts.glabMerged === true ? '1' : '',
    APIARY_FAKE_UPDATE_MODE: opts.updateMode ?? 'assisted',
    // Empty when omitted — main/index.ts treats that as "VS Code not found" rather than
    // falling back to real detection, so a spec that never mentions VS Code never sees the
    // button and can never spawn a real editor by accident.
    APIARY_CODE_PATH: opts.codePath ?? '',
    // No Tailscale: under the fake HOME the macOS app's binary hangs with a Dock icon.
    APIARY_TAILSCALE_PATH: '',
    APIARY_NO_PATH_PROVIDERS: '1',
    ...(opts.pickFolder !== undefined ? { APIARY_PICK_FOLDER: opts.pickFolder } : {}),
    ...(opts.sshConfig !== undefined ? { APIARY_SSH_CONFIG: opts.sshConfig } : {}),
    ...(opts.windowChrome !== undefined ? { APIARY_WINDOW_CHROME: opts.windowChrome } : {}),
    APIARY_FAKE_CODE_LOG: vsCodeLog,
    ...(claudeBin !== null ? { SHELL: join(SHELL_FIXTURES, 'bash'), APIARY_E2E_HOME: home } : {}),
    ...packagedIsolationEnv(home, opts.configRoot ?? home),
    ...opts.extraEnv,
  })
  const app = await launchElectron({
    // Every launch gets its own Chromium profile dir under the throwaway `home` this call
    // already created, instead of sharing Electron's OS-default userData directory (and thus
    // the developer's real Apiary profile) across every test run and relaunch.
    ...launchTarget(userDataDir, electronArgs),
    env,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await startTracing(app)

  return {
    app,
    page,
    home,
    projectsRoot: projects,
    workdir,
    workdirB,
    vsCodeLog,
    repoRoot,
    worktreeDir,
    worktreeDirB,
    env,
    electronArgs,
    async newWindow(this: Harness) {
      // Driven through the actual menu item rather than by constructing a BrowserWindow here, so
      // the test exercises the path a user takes — including whatever the app does on the way.
      // `this.app`, not the `app` this harness was built with: a relaunch replaces it.
      await this.app.evaluate(({ Menu }) => {
        const menu = Menu.getApplicationMenu()
        const item = menu?.items
          .flatMap((i) => i.submenu?.items ?? [])
          .find((i) => i.label === 'New Window')
        if (item === undefined) throw new Error('File > New Window is missing from the menu')
        // Electron types `MenuItem.click` as the bare `Function` type, so calling it directly is
        // an unsafe call as far as the type checker is concerned; it takes no arguments here.
        ;(item.click as () => void)()
      })
      const opened = await this.app.waitForEvent('window')
      await opened.waitForLoadState('domcontentloaded')
      // Loaded is not listening: a tab handed to the window before its effects have subscribed
      // is lost. App marks the document once they all have (see `data-ready` in App.tsx).
      await opened.locator('html[data-ready="true"]').waitFor({ state: 'attached' })
      return opened
    },
    async close(this: Harness) {
      // Capture a trace/screenshot before the app that could still produce them goes away.
      await stopTracingAndScreenshot(this.app, this.page)
      // What the app started, and the providers it saved, are read while it runs and checked after
      // it is gone: no spec reaches a real agy (tests/e2e/providerPrograms.ts).
      const started = runningPrograms(this.app)
      const providers = savedProviders(join(home, 'userdata', 'settings.json'))
      // Likewise the current app: closing the one captured at launch left every relaunched
      // instance running until the worker exited.
      await closeApp(this.app)
      rmSync(home, { recursive: true, force: true })
      rmSync(workdir, { recursive: true, force: true })
      rmSync(workdirB, { recursive: true, force: true })
      checkFakePrograms(providers, started)
    },
  }
}

/**
 * Closes the harness's current Electron app and relaunches a fresh one against the same
 * `--user-data-dir` profile (so `localStorage` survives) and the same `APIARY_CONFIG_ROOT`/
 * `APIARY_DB_PATH` (so the same sessions/projects are scanned again). Mutates `h.app`/`h.page`
 * in place; `h.close()` still works afterwards and cleans up the one shared `home` directory.
 */
export async function relaunchApiary(h: Harness, extraEnv: Record<string, string> = {}): Promise<void> {
  await settleUiState(h.page)
  await closeApp(h.app)
  await launchAgainst(h, extraEnv)
}

/**
 * `relaunchApiary`, but the app is ended by a signal instead of a quit: SIGTERM is what
 * `apiary --update` sends the running Apiary, SIGKILL stands in for a crash or an out-of-memory kill.
 */
export async function relaunchApiaryAfterSignal(h: Harness, signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
  await settleUiState(h.page)
  const proc = h.app.process()
  proc.kill(signal)
  if (!(await exitedWithin(proc, 20_000))) {
    console.warn(`[e2e] Apiary (pid ${String(proc.pid)}) was still running 20s after ${signal}; killing it`)
    proc.kill('SIGKILL')
    await exitedWithin(proc, 5000)
  }
  await launchAgainst(h)
}

/** `relaunchApiary` with something done while the app is closed (an OS job that sends only then). */
export async function relaunchApiaryAfter(h: Harness, whileClosed: () => Promise<void>): Promise<void> {
  await settleUiState(h.page)
  await closeApp(h.app)
  await whileClosed()
  await launchAgainst(h)
}

/**
 * The same as `relaunchApiary`, except the app is quit the way a user on Linux or Windows quits
 * it: by clicking the last window's close button, rather than by Playwright's `app.close()`.
 *
 * The distinction is not cosmetic. Electron's ordering for that gesture is
 * `closed` -> `window-all-closed` -> `app.quit()` -> `before-quit`, so the window's own `closed`
 * handler runs *before* anything saves — which is how the saved session layout came to be deleted
 * and then written out empty on every quit but Cmd+Q, with `app.close()` never going near the
 * path. macOS keeps the app alive with no windows open, so `app.quit()` stands in for the Cmd+Q
 * that a mac user would follow the close with; the record has already been removed by then either
 * way, which is the part under test.
 */
export async function relaunchApiaryViaWindowClose(h: Harness): Promise<void> {
  await settleUiState(h.page)
  const tabs = await h.page.getByTestId('session-tab').count()
  await h.app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.close()
  })
  // A window with two or more tabs asks first (`CloseGuard`), as the X does for a person.
  if (tabs >= 2) {
    // The window is gone before the click returns, so its closing is the proof, not the click.
    const closed = h.page.waitForEvent('close')
    await h.page.getByTestId('window-close-confirm').click().catch(() => {})
    await closed
  }
  await h.app.evaluate(async ({ app, BrowserWindow }) => {
    await Promise.all(BrowserWindow.getAllWindows().map((win) => new Promise<void>((resolve) => {
      win.once('closed', () => { resolve() })
      if (win.isDestroyed()) resolve()
    })))
    app.quit()
    // Not awaited by the caller: the reply may never come back, because the main process can be
    // gone before it is sent. `app.close()` below is what actually waits for the exit.
  }).catch(() => {
    // The process exited before the evaluate could answer — which is the successful case.
  })
  await closeApp(h.app).catch(() => {})
  await launchAgainst(h)
}

/**
 * Quits the way Ubuntu's dock "Quit" does (and closing each window's X in turn): the windows close
 * one after another, each waiting for the last to be gone, with no app-level quit until none are
 * left. `gapMs` is the pause between closes — a few ms for the dock, longer for someone who closed
 * one window and carried on. Then relaunches against the same profile.
 */
export async function relaunchApiaryClosingEachWindow(h: Harness, gapMs = 0): Promise<void> {
  for (const page of h.app.windows()) await settleUiState(page)
  await h.app.evaluate(async ({ app, BrowserWindow }, gap) => {
    const windows = BrowserWindow.getAllWindows()
    for (const [i, win] of windows.entries()) {
      // Only between closes: the last window out keeps its record however long the quit takes.
      // eslint-disable-next-line apiary/no-test-sleep -- the pause between window closes IS the scenario (`gapMs`: someone who closed one window and carried on); it runs in the main process
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, gap))
      await new Promise<void>((resolve) => {
        win.once('closed', () => { resolve() })
        win.close()
      })
    }
    // Linux and Windows quit on `window-all-closed` already; a Mac stays running without this.
    app.quit()
  }, gapMs).catch(() => {
    // The process exited before the evaluate could answer — the successful case.
  })
  await closeApp(h.app).catch(() => {})
  await launchAgainst(h)
}

/**
 * Relaunches into `h.app`/`h.page` against the same profile, config root and database.
 *
 * Rebuilds the environment from `h.env` — the full environment the harness was launched (or last
 * relaunched) with — rather than a fresh, much smaller set of variables (TEST-8). The previous
 * version passed only `APIARY_CONFIG_ROOT`/`APIARY_DB_PATH`/`APIARY_FAKE_LIVE`, so a relaunched
 * app saw an *undefined* `APIARY_CODE_PATH`/`APIARY_GLAB_PATH`/claudeBin setup and fell back to
 * real VS Code/`glab`/`claude` detection on the developer's machine — behaviour that depends on
 * what happens to be installed, in specs that never meant to test that. `extraEnv` still wins
 * over everything `h.env` carries, and is folded into `h.env` itself so a *second* relaunch keeps
 * whatever the first one asked for, exactly like `electronArgs` below.
 */
async function launchAgainst(h: Harness, extraEnv: Record<string, string> = {}): Promise<void> {
  const env = { ...h.env, ...extraEnv }
  const app = await launchElectron({
    ...launchTarget(join(h.home, 'userdata'), h.electronArgs),
    env,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await startTracing(app)
  h.app = app
  h.page = page
  h.env = env
}

async function settleUiState(page: Page): Promise<void> {
  // Wait for the renderer to stop writing UI state before killing it. The state a relaunch is
  // meant to restore (selected session, sidebar width, pins) is written by an effect that runs
  // *after* the render the test just waited for — so "the title is on screen" does not yet mean
  // "the selection has been recorded". The app flushes localStorage to disk on quit (see the
  // before-quit handler in main/index.ts), which handles the disk side; this handles the JS side,
  // by waiting until two consecutive reads agree that nothing more is being written.
  let previous: string | null = null
  for (let i = 0; i < 20; i++) {
    const current = await page.evaluate(() => localStorage.getItem('apiary.ui'))
    if (i > 0 && current === previous) break
    previous = current
    // eslint-disable-next-line playwright/no-wait-for-timeout -- this loop *is* the polling mechanism (comparing successive reads for stability), not a single wait for a known condition
    await page.waitForTimeout(100)
  }
}

/** Imports every discovered session, bypassing the dialog. */
export async function importAll(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const all = await window.apiary.discovered()
    await window.apiary.importSessions(all.map((s) => s.sessionId), [])
  })
}

/**
 * Installs a counter on the `apiary:pty-kill` IPC channel, in addition to (not instead of) the
 * app's own handler, so this is the true signal for "was the PTY actually asked to die" —
 * unlike terminal *content*, which the resumed process can repaint identically after a remount
 * (an interactive CLI often redraws its whole screen on the resize a fresh mount triggers),
 * making content comparisons blind to a tab switch that silently tore the pty down and rebuilt
 * it. `ipcMain.on` supports multiple listeners on one channel, so this does not disturb the
 * production handler registered in `registerIpc`.
 */
export async function countPtyKillCalls(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as Record<string, unknown>
    g.__apiaryPtyKillCalls = 0
    ipcMain.on('apiary:pty-kill', () => {
      g.__apiaryPtyKillCalls = ((g.__apiaryPtyKillCalls as number | undefined) ?? 0) + 1
    })
  })
}

/** Reads the count installed by `countPtyKillCalls`. */
export async function ptyKillCallCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__apiaryPtyKillCalls as number ?? 0)
}

/**
 * Installs a counter on the `apiary:pty-resize` IPC channel, the same way `countPtyKillCalls`
 * does for `apiary:pty-kill`. `TerminalView`'s `ResizeObserver` calls this on every callback it
 * receives (via `window.apiary.ptyResize`), so a layout that oscillates between two sizes — the
 * `fit()`/`ResizeObserver` feedback loop this counter exists to catch — shows up as the count
 * climbing without bound instead of settling once the terminal's box stops changing.
 */
export async function countPtyResizeCalls(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as Record<string, unknown>
    g.__apiaryPtyResizeCalls = 0
    ipcMain.on('apiary:pty-resize', () => {
      g.__apiaryPtyResizeCalls = ((g.__apiaryPtyResizeCalls as number | undefined) ?? 0) + 1
    })
  })
}

/** Reads the count installed by `countPtyResizeCalls`. */
export async function ptyResizeCallCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__apiaryPtyResizeCalls as number ?? 0)
}

/**
 * A session row in the sidebar (tree, Pinned or Recent), by title.
 *
 * Scoped to `[data-testid="session-item"]` (`SessionRow`'s own testid) rather than the whole
 * `.sidebar`, for two reasons that both trip Playwright's strict mode on a bare `getByText`:
 * once a session is open it also appears in its column's tab strip, and once it is *running* it
 * also appears in the Active section — a second render with the same title
 * (`data-testid="active-tab-row"`, not `SessionRow`). Active has its own locators everywhere that
 * mean the Active row specifically; this one is for "the row in the list" — clicking one open, or
 * asserting the list's contents.
 */
export function sidebarSession(page: Page, title: string, options: { exact?: boolean } = {}): Locator {
  return page.locator('.sidebar').getByTestId('session-item').getByText(title, { exact: options.exact ?? true })
}

/**
 * Clicks a link whose navigation Apiary's guard cancels. A locator's `click` waits for that
 * navigation and never returns; its `noWaitAfter` is deprecated. The raw mouse sends the same real
 * click at the link's centre and waits for nothing.
 */
export async function clickCancelledLink(page: Page, link: Locator): Promise<void> {
  await link.scrollIntoViewIfNeeded()
  const box = await link.boundingBox()
  if (box === null) throw new Error('the link is not on screen')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/**
 * Clicks one of a session row's hover-revealed buttons (pin, split, remove).
 *
 * The buttons are `display: none` until the row is hovered — they and the session's age take
 * turns occupying the same strip at the end of the row — so a bare `.click()` fails its
 * actionability check before Playwright ever moves the mouse there. Hovering first is what a
 * person does too, so that is the honest way to reach them rather than a workaround.
 *
 * The hover and the click are retried *together*, because they are not independent: anything that
 * re-renders the sidebar between the two (a tree refresh, or the state change from the previous
 * click) can replace the row's DOM and take the hover with it, at which point the button is
 * `display: none` again and the pending click times out waiting for a node that will never become
 * visible. Retrying only the click cannot fix that — the hover has to happen again too.
 */
export async function clickRowAction(row: Locator, testId: string): Promise<void> {
  const wrap = row.locator('xpath=ancestor-or-self::div[contains(@class,"session-row-wrap")]')
  await expect(async () => {
    await wrap.hover({ timeout: 2000 })
    await wrap.getByTestId(testId).click({ timeout: 2000 })
  }).toPass({ timeout: 20000 })
}

/**
 * Pins a session row from its hover button, once. The pin button toggles, and `clickRowAction`
 * retries hover and click together: a click that took effect but threw afterwards (the row moves
 * into the pinned section and the node is replaced while a loaded machine is still finishing the
 * click) was clicked again by the retry, which unpinned the session. Each attempt first checks
 * whether the row is already pinned.
 */
export async function pinRow(row: Locator): Promise<void> {
  const wrap = row.locator('xpath=ancestor-or-self::div[contains(@class,"session-row-wrap")]')
  const button = wrap.getByTestId('pin-session-button')
  await expect(async () => {
    if ((await button.getAttribute('data-pinned', { timeout: 2000 })) === 'true') return
    await wrap.hover({ timeout: 2000 })
    await button.click({ timeout: 2000 })
    await expect(button).toHaveAttribute('data-pinned', 'true', { timeout: 2000 })
  }).toPass({ timeout: 20000 })
}

/** Asserts `check` holds for the whole of `ms`, for tests whose point is that something does *not*
 *  happen; the one implementation is `fixtures/stays.ts`. */
/**
 * How long a spec waits for a `claude` stand-in it wrote itself to start. macOS and a virus scanner check
 * each new script the first time it runs: 0.3 s when idle, over 30 s with four apps launching at once.
 */
export const FIRST_START_MS = 60_000

export { stays as expectStays } from '../fixtures/stays'

export { must } from '../fixtures/must'
