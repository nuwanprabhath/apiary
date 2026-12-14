/** What decides whether closing a window asks first. */
export interface CloseAsk {
  /** The app is quitting (Cmd+Q, File → Quit): nothing asks, as a browser's Quit does not. */
  quitting: boolean
  /** A window showing another machine: closing it closes nothing there. */
  remote: boolean
  /** The person already said yes to this window's close. */
  confirmed: boolean
  /** `confirmCloseWindowWithTabs`. */
  setting: boolean
  /** Tabs the window last reported. */
  tabs: number
  /** Its page is running and answering: a crashed or hung page could never show the question, and the window would not close. */
  pageAnswers: boolean
}

/** Whether closing the window waits for the person to confirm: a window with two tabs or more, as a browser asks. */
export function asksBeforeClosing(a: CloseAsk): boolean {
  return !a.quitting && !a.remote && !a.confirmed && a.setting && a.tabs >= 2 && a.pageAnswers
}

/** What `CloseGuard` needs of a window: Electron's `BrowserWindow` has all of it. */
export interface GuardedWindow {
  readonly webContents: { readonly id: number; send(channel: string, ...args: unknown[]): void; isCrashed(): boolean }
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown
  on(event: 'unresponsive' | 'responsive' | 'closed', listener: () => void): unknown
  close(): void
  isDestroyed(): boolean
}

export interface CloseGuardDeps {
  isQuitting: () => boolean
  /** `confirmCloseWindowWithTabs`, read at each close. */
  setting: () => boolean
  /** Tabs the window last reported (`TabRegistry.countIn`). */
  tabs: (windowNumber: number) => number
  /** Main tells the page to ask (`IPC.windowCloseRequested`), with its tab count. */
  ask: (win: GuardedWindow, tabs: number) => void
  log: (message: string, data: Record<string, unknown>) => void
}

/** Holds back a window's close until the person confirms it (`asksBeforeClosing`). */
export class CloseGuard {
  /** `webContents.id`s whose close was confirmed: their next `close` goes through. */
  private readonly confirmed = new Set<number>()

  constructor(private readonly deps: CloseGuardDeps) {}

  watch(win: GuardedWindow, windowNumber: number, remote: boolean): void {
    const id = win.webContents.id
    let pageAnswers = true
    win.on('unresponsive', () => { pageAnswers = false })
    win.on('responsive', () => { pageAnswers = true })
    win.on('closed', () => { this.confirmed.delete(id) })
    win.on('close', (event) => {
      const tabs = this.deps.tabs(windowNumber)
      const ask = asksBeforeClosing({
        quitting: this.deps.isQuitting(), remote, confirmed: this.confirmed.has(id), setting: this.deps.setting(), tabs,
        pageAnswers: pageAnswers && !win.webContents.isCrashed(),
      })
      if (!ask) return
      event.preventDefault()
      this.deps.log('close held to ask', { number: windowNumber, tabs })
      this.deps.ask(win, tabs)
    })
  }

  /** The person confirmed (`windowCloseConfirm`): the window closes without asking again. */
  confirm(win: GuardedWindow): void {
    if (win.isDestroyed()) return
    this.confirmed.add(win.webContents.id)
    win.close()
  }
}
