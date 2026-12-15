import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '@shared/errors'
export interface LoginItemDeps {
  platform: NodeJS.Platform
  packaged: boolean
  /** `process.env.APPIMAGE ?? process.execPath`. */
  exePath: string
  /** Apiary runs as an AppImage (`process.env.APPIMAGE` is set). */
  appImage: boolean
  /** What the operating system's login item says now (macOS, Windows). */
  getOpenAtLogin: () => boolean
  homeDir: string
  configHome: string | undefined
  setLoginItemSettings: (s: { openAtLogin: boolean }) => void
  writeText: (file: string, text: string) => void
  /** The file's text, or `null` when it is not there. */
  readText: (file: string) => string | null
  removeFile: (file: string) => void
}

/** The line that says Apiary wrote the entry, so turning the setting off never removes someone else's file. */
const MARKER = 'X-Apiary-Autostart=true'

/**
 * The path as the `Exec` value: quoted with `"`, backtick, `$` and `\` escaped, then the whole
 * value escaped as a Desktop Entry string (every `\` doubled), and `%` doubled so it is not a field code.
 */
function execValue(path: string): string {
  const quoted = '"' + path.replace(/["`$\\]/g, (c) => '\\' + c) + '"'
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
}

/** An AppImage is mounted nosuid, so its sandbox helper can never be SUID; the deb's is. */
export function autostartEntry(exePath: string, appImage = false): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Apiary',
    'Comment=Browse and resume Claude Code sessions',
    'Exec=' + execValue(exePath) + (appImage ? ' --no-sandbox' : ''),
    'X-GNOME-Autostart-enabled=true',
    MARKER,
    'Terminal=false',
    '',
  ].join('\n')
}

/**
 * Makes the operating system start Apiary at login (or stop). A dev run changes nothing. At startup
 * the macOS/Windows login item is set only when it differs, so one added by hand is kept.
 */
export function applyLoginItem(openAtLogin: boolean, d: LoginItemDeps, o: { startup?: boolean } = {}): void {
  if (!d.packaged) return
  if (d.platform === 'darwin' || d.platform === 'win32') {
    if (o.startup === true && d.getOpenAtLogin() === openAtLogin) return
    d.setLoginItemSettings({ openAtLogin })
    return
  }
  if (d.platform !== 'linux') return
  const base = d.configHome !== undefined && d.configHome !== '' ? d.configHome : join(d.homeDir, '.config')
  const file = join(base, 'autostart', 'apiary.desktop')
  if (openAtLogin) {
    d.writeText(file, autostartEntry(d.exePath, d.appImage))
    return
  }
  const existing = d.readText(file)
  if (existing !== null && existing.split(/\r?\n/).includes(MARKER)) d.removeFile(file)
}

/** Applies the setting now and on every change; a failure is logged and Apiary carries on. */
export function startLoginItem(o: {
  settings: { get: () => { openAtLogin: boolean }; onChange: (fn: (next: { openAtLogin: boolean }, prev: { openAtLogin: boolean }) => void) => unknown }
  packaged: boolean
  setLoginItemSettings: LoginItemDeps['setLoginItemSettings']
  getOpenAtLogin: LoginItemDeps['getOpenAtLogin']
  files: Pick<LoginItemDeps, 'writeText' | 'readText' | 'removeFile'>
  log: Parameters<typeof safeApplyLoginItem>[2]
}): void {
  const deps: LoginItemDeps = {
    platform: process.platform, packaged: o.packaged, exePath: process.env.APPIMAGE ?? process.execPath, appImage: process.env.APPIMAGE !== undefined,
    homeDir: homedir(), configHome: process.env.XDG_CONFIG_HOME,
    setLoginItemSettings: o.setLoginItemSettings, getOpenAtLogin: o.getOpenAtLogin,
    ...o.files,
  }
  safeApplyLoginItem(o.settings.get().openAtLogin, deps, o.log, { startup: true })
  o.settings.onChange((next, prev) => {
    if (next.openAtLogin !== prev.openAtLogin) safeApplyLoginItem(next.openAtLogin, deps, o.log)
  })
}

/** `applyLoginItem` for a caller that must carry on when the folder or file cannot be written. */
export function safeApplyLoginItem(openAtLogin: boolean, d: LoginItemDeps, log: { warn: (message: string, data: Record<string, unknown>) => void }, o: { startup?: boolean } = {}): void {
  try {
    applyLoginItem(openAtLogin, d, o)
  } catch (error) {
    log.warn('Could not apply "Start Apiary when I log in"', { openAtLogin, error: errorMessage(error) })
  }
}
