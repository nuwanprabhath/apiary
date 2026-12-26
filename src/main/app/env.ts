import { isRecord } from '@shared/guards'
import { parseLaunchMode } from './launchMode'

/**
 * Reads a test-only environment variable, but never in a packaged build.
 *
 * `APIARY_*` hooks (and `ELECTRON_RENDERER_URL`) exist so the E2E suite can point the app at
 * fixture data, a fake updater, or a stand-in binary. A packaged app has no such need, and
 * anything that can set a launched process's environment (`launchctl setenv`, a `.desktop` file,
 * a wrapper script) could otherwise use one to redirect the config root, disable the real
 * updater, or — `ELECTRON_RENDERER_URL` — load an arbitrary remote page with the full preload
 * bridge. `--safe-theme` / `APIARY_SAFE_THEME` are deliberately not read through this: they
 * are a user recovery path, not a test hook.
 *
 * The one packaged exception is a marked test build (`isTestBuild`): the Ubuntu e2e installs a real
 * .deb with apt, which is packaged, and needs the fake updater. Releases never carry the marker
 * (`tests/unit/architecture/noTestBuildMarker.test.ts`, and a check of the built .deb in `release.yml`).
 */
export function readTestEnv(name: string, env: NodeJS.ProcessEnv, isPackaged: boolean, testBuild = false): string | undefined {
  return isPackaged && !testBuild ? undefined : env[name]
}

/** Whether the app's own `package.json` carries `"apiaryTestBuild": true` (`-c.extraMetadata.apiaryTestBuild=true`). */
export function isTestBuild(appPackageJson: unknown): boolean {
  return isRecord(appPackageJson) && appPackageJson.apiaryTestBuild === true
}

/** Every test-only override and launch flag, computed once so the test surface is one type. */
export interface RuntimeEnv {
  /** Overrides `resolveConfigRoot()` — a fixture's `~/.claude` in E2E. */
  configRoot: string | undefined
  /** Overrides the default `userData/apiary.db` path. */
  dbPath: string | undefined
  /** A session id to report as "live" without a real Claude process — see `detectLive`. */
  fakeLive: string | undefined
  /** Substitutes a fake `code` binary; an empty string simulates VS Code not being found. */
  codePathOverride: string | undefined
  /** Points the GitLab plugin's `glab` calls at a stand-in binary. */
  glabPath: string | undefined
  /** `true` to start a fresh profile on the original theme rather than the real default. */
  defaultThemeOriginal: boolean
  /** `--safe-theme` / `APIARY_SAFE_THEME=1` — a user recovery path, always honoured (not gated by
   *  `isPackaged`, unlike everything else here). */
  safeTheme: boolean
  /** Pretends a release exists, for driving the update banner end-to-end with no network. */
  fakeUpdate: string | undefined
  /** Which platform/packaging shape `fakeUpdate` should pretend to be. */
  fakeUpdateMode: string | undefined
  /** A real installer `fakeUpdate` downloads (a copy, verified by its sha512), so Install and restart runs for real. */
  fakeUpdateFile: string | undefined
  /** Keeps every window off-screen, for a test run that must not steal focus. */
  headless: boolean
  /** The Vite dev server origin, when running unbuilt. */
  rendererUrl: string | undefined
  /** Answers the folder picker with this path instead of opening the native dialog — E2E only:
   *  a native dialog cannot be driven by Playwright, and would land on the user's screen. */
  pickFolder: string | undefined
  /** Answers the pet export dialog with this path (test only). */
  petExportPath: string | undefined
  /** Answers the pet import dialog with this path (test only). */
  petImportPath: string | undefined
  /** Forces a window chrome (`custom`, `mac`, `system`) — E2E only, so the Windows/Linux title bar
   *  and its menu can be driven on any machine. */
  windowChrome: string | undefined
  /** JSON for the renderer's test seams (`renderer/state/testSeams.ts`), passed to every window in
   *  its URL — component-style speed-ups an e2e spec may want (pets' scenes in seconds). */
  rendererSeams: string | undefined
  /** How long a window closed while others stay open keeps its layout (`closeGraceMs` in windowManager.ts), in ms —
   *  E2E only, so "closed on purpose" can be shown without waiting out the real minute. */
  closeGraceMs: number | undefined
  /** JSON the Claude usage plugin shows instead of calling Anthropic, with a stand-in sign-in and consent — test-only (the README screenshot); never set when packaged. */
  fakeUsage: string | undefined
  /** `ssh -F <file>` for remote connections — test-only (the Docker SSH test bed); never set when packaged. */
  sshConfig: string | undefined
  /** The `tailscale` CLI for the remote host list; empty means none — test-only, so a test never starts the real Tailscale; never set when packaged. */
  tailscalePath: string | undefined
  /** `APIARY_OS_SCHEDULER=on|off`: whether a scheduled message also gets an OS job (launchd, systemd, `at`). Unset: on, except in a headless (test) run, which must not leave jobs on the machine. */
  osScheduler: 'on' | 'off' | undefined
  /** The model a scheduled message's OS job and headless chat use — test-only (the Haiku acceptance test); production uses the session's own. */
  scheduleModel: string | undefined
  /** `APIARY_SLACK_API`: the base URL of Slack's Web API — test-only (a stand-in server); never set when packaged. Default `https://slack.com/api`. */
  slackApi: string | undefined
  /** `APIARY_PROACTIVE_TICK_MS`: how often the pipeline watcher loops and how long the engine batches signals, in ms (default 30000 each) — test-only, so a spec need not wait out half a minute twice; never set when packaged. */
  proactiveTickMs: number | undefined
  /** `APIARY_PREVIEW_PROVIDERS=1`: providers not released yet can be switched on — development and test only; never when packaged. */
  previewProviders: boolean
  /** `APIARY_NO_PATH_PROVIDERS=1`: a provider with no program path set is "not found", with no search of `PATH` — test-only; never when packaged. */
  noPathProviders: boolean
  /** `--background`: services and remote server with no window (`app/launchMode.ts`). A launch flag, honoured when packaged. */
  background: boolean
  /** `--update`: the command-line update (`app/launchMode.ts`). A launch flag, honoured when packaged. */
  update: boolean
  /** `--install-service` / `--uninstall-service` (`app/launchMode.ts`). A launch flag, honoured when packaged. */
  service: 'install' | 'uninstall' | null
}

function positiveInt(raw: string | undefined): number | undefined {
  const n = raw === undefined ? NaN : Number(raw)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

function onOff(raw: string | undefined): 'on' | 'off' | undefined {
  return raw === 'on' || raw === 'off' ? raw : undefined
}

/** Pure: `argv`, `env` and `isPackaged` are passed in so a unit test needs no `electron`. */
export function parseRuntimeEnv(env: NodeJS.ProcessEnv, argv: string[], isPackaged: boolean, testBuild = false): RuntimeEnv {
  const test = (name: string): string | undefined => readTestEnv(name, env, isPackaged, testBuild)
  return {
    configRoot: test('APIARY_CONFIG_ROOT'),
    dbPath: test('APIARY_DB_PATH'),
    fakeLive: test('APIARY_FAKE_LIVE'),
    codePathOverride: test('APIARY_CODE_PATH'),
    glabPath: test('APIARY_GLAB_PATH'),
    defaultThemeOriginal: test('APIARY_DEFAULT_THEME') === 'original',
    safeTheme: argv.includes('--safe-theme') || env.APIARY_SAFE_THEME === '1',
    fakeUpdate: test('APIARY_FAKE_UPDATE'),
    fakeUpdateMode: test('APIARY_FAKE_UPDATE_MODE'),
    fakeUpdateFile: test('APIARY_FAKE_UPDATE_FILE'),
    headless: test('APIARY_HEADLESS') === '1',
    rendererUrl: test('ELECTRON_RENDERER_URL'),
    pickFolder: test('APIARY_PICK_FOLDER'),
    petExportPath: test('APIARY_PET_EXPORT_PATH'),
    petImportPath: test('APIARY_PET_IMPORT_PATH'),
    windowChrome: test('APIARY_WINDOW_CHROME'),
    rendererSeams: test('APIARY_RENDERER_SEAMS'),
    fakeUsage: test('APIARY_FAKE_USAGE'),
    sshConfig: test('APIARY_SSH_CONFIG'),
    tailscalePath: test('APIARY_TAILSCALE_PATH'),
    closeGraceMs: positiveInt(test('APIARY_CLOSE_GRACE_MS')),
    osScheduler: onOff(test('APIARY_OS_SCHEDULER')),
    scheduleModel: test('APIARY_SCHEDULE_MODEL'),
    slackApi: test('APIARY_SLACK_API'),
    proactiveTickMs: positiveInt(test('APIARY_PROACTIVE_TICK_MS')),
    previewProviders: test('APIARY_PREVIEW_PROVIDERS') === '1',
    noPathProviders: test('APIARY_NO_PATH_PROVIDERS') === '1',
    background: parseLaunchMode(argv).background,
    update: parseLaunchMode(argv).update,
    service: parseLaunchMode(argv).service,
  }
}
