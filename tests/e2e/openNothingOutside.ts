import type { ElectronApplication } from '@playwright/test'

/**
 * Nothing a test clicks may open Finder, a browser or another app on the maintainer's screen: a drive
 * that saved a heap snapshot did. What was asked for is kept, for a test to read (`openedOutside`).
 */
export async function openNothingOutside(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__apiaryOpenedOutside = opened
    shell.showItemInFolder = (path) => { opened.push(path) }
    shell.openPath = (path) => { opened.push(path); return Promise.resolve('') }
    shell.openExternal = (url) => { opened.push(url); return Promise.resolve() }
  })
}

/** Every path and address the app asked the system to open since it was launched. */
export async function openedOutside(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__apiaryOpenedOutside as string[])
}
