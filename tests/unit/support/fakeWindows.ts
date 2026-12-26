/** Electron's windows, as far as `WindowManager` and the menu use them: each opens, loads and takes the focus in memory. */
import { EventEmitter } from 'node:events'

class FakeContents extends EventEmitter {
  readonly sent: { channel: string; args: unknown[] }[] = []
  constructor(readonly id: number) { super() }
  send(channel: string, ...args: unknown[]): void { this.sent.push({ channel, args }) }
  setWindowOpenHandler(): void {}
  getURL(): string { return 'file:///index.html' }
}

const bounds = { x: 0, y: 0, width: 1400, height: 900 }
const open: FakeWindow[] = []
let made = 0

export class FakeWindow extends EventEmitter {
  static getAllWindows(): FakeWindow[] { return [...open] }
  static closeAll(): void { for (const win of FakeWindow.getAllWindows()) win.close() }

  readonly webContents: FakeContents
  /** Its page has drawn, so it can be told things and hold a dialog. */
  drawn = false
  /** Kept off the screen, as a headless run keeps its own. */
  hidden = false
  constructor() {
    super()
    made += 1
    this.webContents = new FakeContents(made)
    open.push(this)
  }

  async loadFile(): Promise<void> {
    await new Promise((resolve) => { setImmediate(resolve) })
    this.drawn = true
    this.emit('ready-to-show')
  }

  focus(): void { this.emit('focus') }
  show(): void { this.hidden = false; this.emit('focus') }
  close(): void {
    open.splice(open.indexOf(this), 1)
    this.emit('closed')
  }

  getBounds(): typeof bounds { return bounds }
  setMenuBarVisibility(): void {}
  isMaximized(): boolean { return false }
  isFullScreen(): boolean { return false }
  isMinimized(): boolean { return false }
  isVisible(): boolean { return !this.hidden }
  isDestroyed(): boolean { return !open.includes(this) }
}
