import { _electron, type ElectronApplication } from '@playwright/test'

/**
 * Nothing a test clicks may open Finder, a browser or another app on the maintainer's screen: a drive
 * that saved a heap snapshot did. What was asked for is kept, for a test to read (`openedOutside`).
 */
async function openNothingOutside(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__apiaryOpenedOutside = opened
    shell.showItemInFolder = (path) => { opened.push(path) }
    shell.openPath = (path) => { opened.push(path); return Promise.resolve('') }
    shell.openExternal = (url) => { opened.push(url); return Promise.resolve() }
  })
}

/** Starts Apiary for a test. The one way to: it can open nothing on the screen from its first moment. */
export async function launchElectron(options: Parameters<typeof _electron.launch>[0]): Promise<ElectronApplication> {
  const app = await _electron.launch(options)
  await openNothingOutside(app)
  return app
}

/** Every path and address the app asked the system to open since it was launched. */
export async function openedOutside(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__apiaryOpenedOutside as string[])
}
