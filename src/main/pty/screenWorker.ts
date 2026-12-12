import { parentPort } from 'node:worker_threads'
import { LocalScreens } from './screen'
import type { FromScreenWorker, PublishedScreen, ToScreenWorker } from './screenClient'

/**
 * Every pty's headless terminal, run off the main process's main thread (see `ScreenBuffers`).
 *
 * Publishes the plain screen and typed input of each pty whose grid changed, at most every 100 ms:
 * the activity classifier reads them on a 500 ms cadence, so fresher copies would only cost main
 * the time to receive them.
 */
const PUBLISH_MS = 100

const toMain = (message: FromScreenWorker): void => { parentPort?.postMessage(message) }
const dirty = new Set<string>()
let lastPublish = 0
let seen = 0
let publishTimer: ReturnType<typeof setTimeout> | null = null

const screens = new LocalScreens((id) => {
  dirty.add(id)
  if (publishTimer !== null) return
  publishTimer = setTimeout(publish, Math.max(0, lastPublish + PUBLISH_MS - Date.now()))
})

function publish(): void {
  publishTimer = null
  lastPublish = Date.now()
  const published: PublishedScreen[] = []
  for (const id of dirty) if (screens.has(id)) published.push({ id, text: screens.read(id), typed: screens.typedInput(id) })
  dirty.clear()
  if (published.length > 0) toMain({ t: 'screens', seen, screens: published })
}

parentPort?.on('message', (message: ToScreenWorker) => {
  seen += 1
  if (message.t !== 'snapshot') {
    screens.apply(message)
    return
  }
  void screens.snapshot(message.id).then((snap) => { toMain({ t: 'snapshot', req: message.req, snap }) })
})

toMain({ t: 'ready' })
