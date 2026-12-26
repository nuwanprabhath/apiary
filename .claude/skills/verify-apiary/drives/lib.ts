import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from '@playwright/test'

/**
 * Whatever a drive makes the app do, nothing reaches the maintainer's screen: no window is shown, no
 * system notification is sent, and a native dialog the drive has not answered itself is an error.
 * Every launch and relaunch is covered, since both go through this one function. `--headed` turns it off.
 */
async function keepOffScreen(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow, dialog, Notification }) => {
    BrowserWindow.prototype.show = () => {}
    Notification.prototype.show = () => {}
    for (const name of ['showOpenDialog', 'showSaveDialog', 'showMessageBox', 'showErrorBox'] as const) {
      dialog[name] = (() => { throw new Error(`dialog.${name} would open on the screen: answer it in the drive`) }) as never
    }
  })
}
const launch = _electron.launch.bind(_electron)
_electron.launch = async (options) => {
  const app = await launch(options)
  if (process.env.APIARY_HEADED !== '1') await keepOffScreen(app)
  return app
}

/**
 * Where a drive's proof goes: `.verify/evidence/<run>/`, outside anything a cleanup or a
 * Playwright run deletes. `verify.sh` names the run; a drive started some other way gets a
 * timestamp.
 */
export function evidenceDir(): string {
  const run = process.env.VERIFY_RUN ?? new Date().toISOString().replace(/[:.]/g, '-')
  const dir = resolve(import.meta.dirname, '../../../../.verify/evidence', run)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** A screenshot of the window, or of one region of it, saved as evidence. */
export async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<string> {
  const path = join(evidenceDir(), `${name}.png`)
  await page.screenshot({ path, clip, animations: 'disabled' })
  return path
}

/** Measured state saved next to the screenshots, so a proof carries numbers, not only pictures. */
export function note(name: string, data: unknown): string {
  const path = join(evidenceDir(), `${name}.json`)
  writeFileSync(path, JSON.stringify(data, null, 2))
  return path
}
