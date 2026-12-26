/**
 * Where a page that no longer answers is, asked over the debugger: the calls it is in, and whether the
 * browser's processes work at all. The debugger has to be on before the page gets stuck.
 */
import type { CDPSession, Page } from 'playwright'

type Paused = { callFrames: { functionName: string; location: { scriptId: string; lineNumber: number; columnNumber?: number } }[] }

const SAMPLES = 3
const PATIENCE = 5000

/** One pause of the page's code, as `inner (file:line) < outer (file:line)`; null when it runs none that can be paused. */
async function onePause(session: CDPSession, files: ReadonlyMap<string, string>): Promise<string | null> {
  const paused = new Promise<Paused | null>((resolve) => {
    session.once('Debugger.paused', (e) => { resolve(e) })
    AbortSignal.timeout(PATIENCE).addEventListener('abort', () => { resolve(null) }, { once: true })
  })
  session.send('Debugger.pause').catch(() => undefined)
  const at = await paused
  if (at === null) return null
  session.send('Debugger.resume').catch(() => undefined)
  return at.callFrames.slice(0, 25).map((f) => {
    const file = files.get(f.location.scriptId) ?? 'a script with no file'
    return `${f.functionName || '(anonymous)'} (${file}:${String(f.location.lineNumber + 1)}:${String((f.location.columnNumber ?? 0) + 1)})`
  }).join(' < ')
}

/** The CPU time each browser process used so far, in seconds. */
async function cpuTimes(browser: CDPSession): Promise<Map<string, number>> {
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo')
  return new Map(processInfo.map((p) => [`${p.type} ${String(p.id)}`, p.cpuTime]))
}

/** Turns the debugger on for `page`; what it returns says, later, where the page is. */
export async function watchStack(page: Page): Promise<() => Promise<string>> {
  const session = await page.context().newCDPSession(page)
  // A paused call names its script by number only; the file comes once, as the script is loaded.
  const files = new Map<string, string>()
  session.on('Debugger.scriptParsed', ({ scriptId, url }) => {
    if (url !== '') files.set(scriptId, url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''))
  })
  await session.send('Debugger.enable')
  return async () => {
    const browser = await page.context().browser()?.newBrowserCDPSession()
    const before = browser && await cpuTimes(browser)
    const started = Date.now()
    const stacks: (string | null)[] = []
    for (let i = 0; i < SAMPLES; i++) stacks.push(await onePause(session, files))
    const lines = stacks.some((s) => s !== null)
      ? stacks.map((s, i) => `  look ${String(i + 1)}: ${s ?? 'no code to pause'}`)
      : ['  no code to pause: it is in the browser\'s own work (layout, style), waits in it, or is frozen']
    if (browser && before) {
      const seconds = (Date.now() - started) / 1000
      const used = [...await cpuTimes(browser)].map(([name, t]) => `${name}: ${(t - (before.get(name) ?? 0)).toFixed(2)} s`)
      lines.push(`  CPU time in the ${seconds.toFixed(2)} s of looking: ${used.join(', ')}`)
    }
    return lines.join('\n')
  }
}
