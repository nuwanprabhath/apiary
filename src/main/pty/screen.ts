import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import type { PtySnapshot } from '@shared/api'
import { readTypedInput, type ScreenLine } from '@shared/typedInput'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { log } from '../log/logger'
import { ScreenClient, type ScreenWorkerPort, type ToScreenWorker, type WaitingSnapshot } from './screenClient'

/**
 * A headless terminal per pty, so the app can read what is *on the screen* rather than what was
 * sent to it.
 *
 * Claude Code is a full-screen TUI: it repaints in place, positions words by jumping the cursor
 * (`ESC[12G` between words rather than a space), moves up to redraw earlier lines, and rewrites its
 * footer several times a second. In the raw byte stream "Do you want to proceed?" is never
 * contiguous, and its newlines are not screen lines, so "the last twelve lines" can reach back
 * across the whole session. Feeding the bytes to a terminal emulator and reading its grid fixes
 * both, and each chunk is written once, as it arrives.
 */

/** Used until the real pty reports its size, and by `renderScreen` for recorded fixtures. */
const DEFAULT_COLS = 120
const DEFAULT_ROWS = 40

/**
 * Lines of history a live pty's screen keeps, so a view attaching late can be handed the
 * conversation above the prompt and not only the prompt. The status classifier is unaffected:
 * it reads the viewport, which in a headless terminal nobody scrolls always sits at the bottom.
 */
const LIVE_SCROLLBACK = 1000

function createTerminal(cols = DEFAULT_COLS, rows = DEFAULT_ROWS, scrollback = 0): Terminal {
  return new Terminal({ cols, rows, scrollback, allowProposedApi: true })
}

/** What a view needs to paint a pty's screen as it is. Defined in `shared/` because the renderer
 *  receives it over IPC. */
export type ScreenSnapshot = PtySnapshot

function readScreen(term: Terminal): string {
  const buf = term.buffer.active
  const lines: string[] = []
  for (let i = 0; i < term.rows; i += 1) {
    // `true` trims trailing whitespace, which the grid is otherwise padded with to full width.
    lines.push(buf.getLine(buf.viewportY + i)?.translateToString(true) ?? '')
  }
  return lines.join('\n')
}

/** The viewport as runs of dim and not-dim text: what `readTypedInput` needs to tell Claude Code's
 *  dim placeholder hint from typed text. */
function readStyledScreen(term: Terminal): ScreenLine[] {
  const buf = term.buffer.active
  const lines: ScreenLine[] = []
  for (let i = 0; i < term.rows; i += 1) {
    const line = buf.getLine(buf.viewportY + i)
    const runs: ScreenLine = []
    for (let x = 0; line !== undefined && x < line.length; x += 1) {
      const cell = line.getCell(x)
      // A wide character's second cell has width 0 and no text of its own.
      if (cell === undefined || cell.getWidth() === 0) continue
      const text = cell.getChars() || ' '
      const dim = cell.isDim() !== 0
      const last = runs.at(-1)
      if (last?.dim === dim) last.text += text
      else runs.push({ text, dim })
    }
    lines.push(runs)
  }
  return lines
}

/** `renderScreen`, keeping which text is dim: for the typed-input fixtures. */
export async function renderStyledScreen(raw: string, cols = DEFAULT_COLS, rows = DEFAULT_ROWS): Promise<ScreenLine[]> {
  const term = createTerminal(cols, rows)
  await new Promise<void>((resolve) => { term.write(raw, resolve) })
  const lines = readStyledScreen(term)
  term.dispose()
  return lines
}

/**
 * Renders a whole captured stream in one go and returns the resulting screen.
 *
 * For tests and fixtures. The running app uses `ScreenBuffers` instead, which keeps a terminal
 * alive per pty rather than replaying everything each time it is asked.
 */
export async function renderScreen(raw: string, cols?: number, rows?: number): Promise<string> {
  const term = createTerminal(cols, rows)
  await new Promise<void>((resolve) => { term.write(raw, resolve) })
  const screen = readScreen(term)
  term.dispose()
  return screen
}


/**
 * One live headless terminal per pty id, written to as output arrives. Runs in the screen worker;
 * on main only when the worker could not run (see `ScreenBuffers`).
 */
export class LocalScreens {
  /** One record per pty id: the size to create its terminal at, and the terminal once output has
   *  arrived. A record and not one map per field, so `dispose` cannot miss one. */
  private screens = new Map<string, {
    size: { cols: number; rows: number } | null
    live: { term: Terminal; serializer: SerializeAddon } | null
  }>()

  /** `onChange` hears an id whose grid may have changed: after a write is parsed, or a resize. */
  constructor(private readonly onChange: (id: string) => void = () => undefined) {}

  /**
   * Keeps a pty's screen the same shape as the real terminal showing it.
   *
   * Claude Code lays its boxes out to the width it is given, so a 200-column session in a
   * 120-column grid re-wraps every line, and a wrap mid-phrase breaks an exact match.
   */
  resize(id: string, cols: number, rows: number): void {
    const screen = this.screens.get(id) ?? { size: null, live: null }
    screen.size = { cols, rows }
    this.screens.set(id, screen)
    if (screen.live === null) return
    screen.live.term.resize(cols, rows)
    this.onChange(id)
  }

  /** Feeds a chunk to the pty's screen, creating it at the pty's last known size on first use. */
  write(id: string, data: string): void {
    const screen = this.screens.get(id) ?? { size: null, live: null }
    if (screen.live === null) {
      const term = createTerminal(screen.size?.cols, screen.size?.rows, LIVE_SCROLLBACK)
      const serializer = new SerializeAddon()
      term.loadAddon(serializer)
      screen.live = { term, serializer }
      this.screens.set(id, screen)
    }
    screen.live.term.write(data, () => { this.onChange(id) })
  }

  /**
   * The pty's screen and history as escape sequences that repaint it, at the size it was drawn at.
   *
   * This, not the raw byte stream, is what a view attaching to a running pty is given. The bytes
   * were produced at whatever widths the session had over its life, by a program that places each
   * word with an absolute cursor column; replayed into a pane of a different width they land in
   * the wrong columns and overwrite one another. Measured on recorded Claude sessions viewed at a
   * narrower width, the raw replay garbled 156 lines across the recordings — this garbled none,
   * provided the view paints it at `cols`×`rows` and only *then* resizes (serializing after
   * narrowing left a few characters stranded at the wrap edge). `tests/unit/screenSnapshot.test.ts`
   * holds that measurement.
   *
   * Waits for writes still queued in the emulator, so the snapshot includes everything received.
   */
  async snapshot(id: string): Promise<ScreenSnapshot | null> {
    const live = this.screens.get(id)?.live
    if (!live) return null
    const { term, serializer } = live
    await new Promise<void>((resolve) => { term.write('', resolve) })
    return { data: serializer.serialize(), cols: term.cols, rows: term.rows }
  }

  /** Whether `id` has a terminal, i.e. has printed something since its last dispose. */
  has(id: string): boolean {
    return Boolean(this.screens.get(id)?.live)
  }

  /**
   * What is on `id`'s screen now, as plain text lines. Empty for a pty with no screen, which reads
   * the same as a blank one to every caller.
   *
   * `Terminal.write` is asynchronous, so a chunk written just now may not be in the grid yet;
   * the classifier wants what a person could see.
   */
  read(id: string): string {
    const live = this.screens.get(id)?.live
    return live ? readScreen(live.term) : ''
  }

  /** What is typed in Claude Code's input box on `id`'s screen, or null (see `readTypedInput`). */
  typedInput(id: string): string | null {
    const live = this.screens.get(id)?.live
    return live ? readTypedInput(readStyledScreen(live.term), live.term.cols) : null
  }

  dispose(id: string): void {
    this.screens.get(id)?.live?.term.dispose()
    this.screens.delete(id)
  }

  /** Applies one message of the worker protocol, in order; a snapshot request is answered by the caller. */
  apply(message: ToScreenWorker): void {
    if (message.t === 'write') for (const [id, data] of message.batch) this.write(id, data)
    else if (message.t === 'resize') this.resize(message.id, message.cols, message.rows)
    else if (message.t === 'dispose') this.dispose(message.id)
  }
}

export interface ScreenBuffersOptions {
  /** Where the built worker is. Defaults to `screenWorker.js` beside this bundle, where
   *  electron-vite emits it; `null` emulates in-process. */
  workerPath?: string | null
  /** Starts the worker; tests stand one in. */
  startWorker?: (path: string) => ScreenWorkerPort
}

function bundledWorkerPath(): string | null {
  // Unset when this module is bundled as CommonJS (the benchmark harness); there is no worker then.
  const url: unknown = import.meta.url
  if (typeof url !== 'string' || !url.startsWith('file:')) return null
  return join(dirname(fileURLToPath(url)), 'screenWorker.js')
}

function startThread(path: string): ScreenWorkerPort {
  const worker = new Worker(path)
  // The screens never keep the process alive on their own.
  worker.unref()
  return worker
}

/**
 * The live screens of every pty, emulated on the screen worker's thread (`screenWorker.ts`), or
 * in-process when the worker cannot run.
 *
 * Parsing a burst of TUI output costs about 12 ms per terminal per slice, and with 20 terminals
 * catching up those slices ran back to back on main: event-loop delay up to 374 ms, delaying the
 * keystrokes of every window, which main routes. `read` and `typedInput` answer from what the
 * worker last published (at most 100 ms old); `snapshot` asks the worker.
 */
export class ScreenBuffers {
  private client: ScreenClient | null = null
  private local: LocalScreens | null = null

  constructor(options: ScreenBuffersOptions = {}) {
    const path = options.workerPath === undefined ? bundledWorkerPath() : options.workerPath
    const start = options.startWorker ?? startThread
    if (path === null || (options.startWorker === undefined && !existsSync(path))) {
      if (path !== null) log.warn('pty', 'screen worker not found; terminal screens are emulated on the main thread', { path })
      this.local = new LocalScreens()
      return
    }
    try {
      this.client = new ScreenClient(start(path), (replay, waiting) => { this.fallBack(replay, waiting) })
    } catch (error) {
      log.warn('pty', 'screen worker failed to start; terminal screens are emulated on the main thread', { error })
      this.local = new LocalScreens()
    }
  }

  private fallBack(replay: ToScreenWorker[], waiting: WaitingSnapshot[]): void {
    const local = new LocalScreens()
    for (const message of replay) local.apply(message)
    this.client = null
    this.local = local
    for (const w of waiting) void local.snapshot(w.id).then(w.resolve)
  }

  resize(id: string, cols: number, rows: number): void {
    if (this.client) this.client.resize(id, cols, rows)
    else this.local?.resize(id, cols, rows)
  }

  write(id: string, data: string): void {
    if (this.client) this.client.write(id, data)
    else this.local?.write(id, data)
  }

  /** See `LocalScreens.snapshot`. */
  async snapshot(id: string): Promise<ScreenSnapshot | null> {
    if (this.client) return this.client.snapshot(id)
    return this.local?.snapshot(id) ?? null
  }

  read(id: string): string {
    if (this.client) return this.client.read(id)
    return this.local?.read(id) ?? ''
  }

  typedInput(id: string): string | null {
    if (this.client) return this.client.typedInput(id)
    return this.local?.typedInput(id) ?? null
  }

  dispose(id: string): void {
    if (this.client) this.client.dispose(id)
    else this.local?.dispose(id)
  }
}
