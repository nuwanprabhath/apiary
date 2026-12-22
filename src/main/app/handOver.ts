import { app } from 'electron'
import { join } from 'node:path'
import { HANDED_OVER_SWITCH } from '@shared/launchFlags'
import { peekRestartReason } from '../continuity/continuityFiles'
import { currentInstalledVersion } from '../update/createUpdater'
import { INSTALL_RESULT_FILE, peekLastInstall } from '../update/platformInstaller'
import { replacedAtStart } from '../update/replacedAtStart'

/**
 * On a Mac, an old Apiary opened while an update was replacing it starts the new one in its place;
 * true means this process must exit. The restart mark and the result file stay for the new one,
 * which resumes the interrupted sessions.
 */
export async function handOverToInstalled(): Promise<boolean> {
  if (process.platform !== 'darwin' || !app.isPackaged) return false
  const userData = app.getPath('userData')
  const replaced = await replacedAtStart({
    currentVersion: app.getVersion(),
    handedOver: process.argv.includes(HANDED_OVER_SWITCH),
    installedVersion: currentInstalledVersion,
    lastInstall: () => peekLastInstall(join(userData, INSTALL_RESULT_FILE)),
    pendingRestart: () => peekRestartReason(userData),
  })
  if (replaced) app.relaunch({ args: [...process.argv.slice(1), HANDED_OVER_SWITCH] })
  return replaced
}
