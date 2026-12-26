/**
 * Watches the whole run from Node. A test page can also wait for ever where no test limit counts: while a
 * test file is loaded, or between two files. Its timers run, so pageWatch.ts sees a healthy page.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { relative } from 'node:path'
import type { Page } from 'playwright'
import type { Reporter, TestModule, TestSpecification } from 'vitest/node'

/** Above the longest limit of one component test, with its hooks. */
const SILENT_FOR = 5 * 60_000

type Followed = Pick<Page, 'frames' | 'close' | 'isClosed' | 'setViewportSize'>

const path = (url: string): string => url.replace(/^https?:\/\/[^/]+/, '')

const requests = new Set<string>()

/** Middleware for the test server: keeps the requests it has not answered yet, those of a page's first file too. */
export function followRequest(req: Pick<IncomingMessage, 'url'>, res: Pick<ServerResponse, 'once'>, next: () => void): void {
  const url = req.url ?? ''
  requests.add(url)
  res.once('close', () => { requests.delete(url) })
  next()
}

const sizing = new Map<Followed, string>()

/** Keeps the size asked for `page` until the browser has set it: the one call Vitest makes between two files, and it has no limit. */
export function followPage(page: Followed): void {
  if (sizing.has(page)) return
  sizing.set(page, '')
  const setSize = page.setViewportSize.bind(page)
  page.setViewportSize = async (size) => {
    sizing.set(page, `; the window was never set to ${String(size.width)}x${String(size.height)}`)
    await setSize(size)
    sizing.set(page, '')
  }
}

function pageLine(page: Followed, i: number): string {
  const inside = page.frames().slice(1).map((f) => path(f.url())).join(', ') || 'no test frame'
  return `  page ${String(i + 1)}: ${page.isClosed() ? 'closed' : inside}${sizing.get(page) ?? ''}\n`
}

export interface RunWatchOptions { silentFor?: number; say?: (line: string) => void; giveUp?: () => void }

/** Ends a run in which nothing began or ended for `silentFor`, and says what every file and page was at. */
export function runWatch({ silentFor = SILENT_FOR, say = (line) => { process.stderr.write(line) }, giveUp = () => process.exit(1) }: RunWatchOptions = {}): Reporter {
  const left = new Map<string, string>()
  let timer: NodeJS.Timeout | undefined
  const stuck = (): void => {
    const begun = [...left].filter(([, state]) => state !== 'waiting')
    say(`\nStuck: nothing began or ended in this run for ${String(silentFor / 1000)} s. ${String(left.size)} file(s) did not end.\n`)
    say(begun.length > 0 ? begun.map(([file, state]) => `  ${file}: ${state}\n`).join('') : `  none of them has begun: ${[...left.keys()].slice(0, 10).join(', ')}\n`)
    const pages = [...sizing.keys()]
    say(pages.map(pageLine).join(''))
    say(`  requests the test server has not answered: ${[...requests].slice(0, 10).join(', ') || 'none'}\n`)
    timer = setTimeout(() => { say('Closing the pages did not end the run: ending it.\n'); giveUp() }, silentFor / 5)
    for (const page of pages) page.close().catch((e: unknown) => { say(`  a page could not be closed: ${String(e)}\n`) })
  }
  const heard = (): void => { clearTimeout(timer); timer = setTimeout(stuck, silentFor); timer.unref() }
  const mark = (file: string, state: string): void => { left.set(relative(process.cwd(), file), state); heard() }
  const file = (state: string) => (m: TestModule): void => { mark(m.moduleId, state) }
  return {
    onTestRunStart: (specs: readonly TestSpecification[]) => { left.clear(); for (const s of specs) mark(s.moduleId, 'waiting') },
    onTestModuleQueued: file('being loaded'),
    onTestModuleCollected: file('loaded'),
    onTestCaseReady: (t) => { mark(t.module.moduleId, `in "${t.fullName}"`) },
    onTestCaseResult: (t) => { mark(t.module.moduleId, `after "${t.fullName}"`) },
    onTestModuleEnd: (m) => { left.delete(relative(process.cwd(), m.moduleId)); heard() },
    onTestRunEnd: () => { clearTimeout(timer) },
  }
}
