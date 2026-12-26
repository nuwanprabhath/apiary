/**
 * Watches each test page from Node. Code that never returns stops every timer in its page, Vitest's
 * test timeout with them, so nothing in the page can end or report it: the run would wait for ever.
 */
import type { Page } from 'playwright'

type Watched = Pick<Page, 'evaluate' | 'close' | 'isClosed'>

const EVERY = 15_000
/** Far above the longest task of a page on the nightly's starved machine. */
const SILENT_FOR = 90_000

const files = new WeakMap<Watched, string>()

export interface WatchOptions {
  /** Where the page is, for the message (pageStack.ts). */
  whereItIs?: () => Promise<string>
  say?: (line: string) => void
  /** For a browser that does not even close its page. */
  giveUp?: () => void
  every?: number
  silentFor?: number
}

/** Closes the page once it has run no code for `silentFor`, which ends the run, and says what it was running. */
export function watchPage(page: Watched, file: string, { whereItIs = () => Promise.resolve(''), say = (line) => { process.stderr.write(line) }, giveUp = () => process.exit(1), every = EVERY, silentFor = SILENT_FOR }: WatchOptions = {}): void {
  const known = files.has(page)
  files.set(page, file)
  if (known) return
  let asking = false
  let silent = 0
  const answered = (): void => { asking = false; silent = 0 }
  const timer = setInterval(() => {
    if (page.isClosed()) { clearInterval(timer); return }
    if (asking) silent += every
    else {
      asking = true
      page.evaluate('0').then(answered, answered)
    }
    if (silent < silentFor) return
    clearInterval(timer)
    say(`\nStuck: the page running ${files.get(page) ?? file} has run no code for ${String(silentFor / 1000)} s: something in it never returns. Closing it.\n`)
    const last = setTimeout(() => { say('The browser does not answer either: ending the run.\n'); giveUp() }, silentFor)
    whereItIs().catch((e: unknown) => `  where it is could not be asked: ${String(e)}`).then((where) => {
      say(`${where}\n`)
      return page.close()
    }).then(() => { clearTimeout(last) }, (e: unknown) => { say(`It could not be closed: ${String(e)}\n`) })
  }, every)
  timer.unref()
}
