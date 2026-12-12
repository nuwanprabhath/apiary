import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { ScreenBuffers } from '../../src/main/pty/screen'
import type { FromScreenWorker, ScreenWorkerPort, ToScreenWorker } from '../../src/main/pty/screenClient'
import { log } from '../../src/main/log/logger'

/** A stand-in worker that records what main posts and lets the test answer. */
class FakeWorker extends EventEmitter implements ScreenWorkerPort {
  posted: ToScreenWorker[] = []
  terminated = false
  /** The `message` listeners attached when `unref` was called. */
  listenersAtUnref: number | null = null
  postMessage(message: ToScreenWorker): void { this.posted.push(structuredClone(message)) }
  terminate(): void { this.terminated = true }
  unref(): void { this.listenersAtUnref = this.listenerCount('message') }
  reply(message: FromScreenWorker): void { this.emit('message', message) }
}

function withFake(): { screens: ScreenBuffers; worker: FakeWorker } {
  const worker = new FakeWorker()
  const screens = new ScreenBuffers({ workerPath: 'fake', startWorker: () => worker })
  return { screens, worker }
}

const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

afterEach(() => { vi.restoreAllMocks() })

describe('ScreenBuffers with a screen worker', () => {
  it('lets go of the worker only after listening to it', () => {
    const { worker } = withFake()
    // A Worker that gains a `message` listener after `unref` is held again, and keeps Node running.
    expect(worker.listenersAtUnref).toBe(1)
  })

  it('posts one message per turn, each pty\'s chunks joined, and parses nothing on main', async () => {
    const { screens, worker } = withFake()
    for (let i = 0; i < 300; i += 1) screens.write(`p${String(i % 3)}`, 'x')
    expect(worker.posted).toEqual([])
    await turn()
    expect(worker.posted).toEqual([{ t: 'write', batch: [['p0', 'x'.repeat(100)], ['p1', 'x'.repeat(100)], ['p2', 'x'.repeat(100)]] }])
    // Main has no emulator of its own: until the worker publishes, the screen is blank.
    expect(screens.read('p0')).toBe('')
  })

  it('applies a resize or a dispose after the writes that came before it', () => {
    const { screens, worker } = withFake()
    screens.write('p', 'before')
    screens.resize('p', 80, 24)
    screens.write('p', 'after')
    screens.dispose('p')
    expect(worker.posted).toEqual([
      { t: 'write', batch: [['p', 'before']] },
      { t: 'resize', id: 'p', cols: 80, rows: 24 },
      { t: 'write', batch: [['p', 'after']] },
      { t: 'dispose', id: 'p' },
    ])
  })

  it('answers read and typedInput synchronously from the last publish, and forgets a disposed pty', () => {
    const { screens, worker } = withFake()
    screens.write('p', 'hello')
    worker.reply({ t: 'ready' })
    worker.reply({ t: 'screens', seen: worker.posted.length, screens: [{ id: 'p', text: 'hello', typed: 'draft' }] })
    expect(screens.read('p')).toBe('hello')
    expect(screens.typedInput('p')).toBe('draft')

    screens.dispose('p')
    // A publish already on its way when the pty went is stale.
    worker.reply({ t: 'screens', seen: worker.posted.length, screens: [{ id: 'p', text: 'hello', typed: 'draft' }] })
    expect(screens.read('p')).toBe('')
    expect(screens.typedInput('p')).toBeNull()
  })

  it('drops a screen the worker published for a pty before it applied that pty\'s dispose', async () => {
    const { screens, worker } = withFake()
    screens.resize('p', 80, 24)
    screens.write('p', 'old claude')
    await turn()
    worker.reply({ t: 'ready' })
    const seenBeforeRespawn = worker.posted.length
    // A respawn on the same id: the kill disposes the screen, the new pty sizes it again.
    screens.dispose('p')
    screens.resize('p', 80, 24)
    worker.reply({ t: 'screens', seen: seenBeforeRespawn, screens: [{ id: 'p', text: 'Do you want to proceed?', typed: 'half-typed' }] })
    expect(screens.read('p')).toBe('')
    expect(screens.typedInput('p')).toBeNull()
    worker.reply({ t: 'screens', seen: worker.posted.length, screens: [{ id: 'p', text: 'new claude', typed: '' }] })
    expect(screens.read('p')).toBe('new claude')
  })

  it('asks the worker for a snapshot, after posting the writes before it', async () => {
    const { screens, worker } = withFake()
    screens.write('p', 'abc')
    const pending = screens.snapshot('p')
    expect(worker.posted).toEqual([{ t: 'write', batch: [['p', 'abc']] }, { t: 'snapshot', req: 1, id: 'p' }])
    worker.reply({ t: 'snapshot', req: 1, snap: { data: 'abc', cols: 120, rows: 40 } })
    expect(await pending).toEqual({ data: 'abc', cols: 120, rows: 40 })
  })
})

describe('ScreenBuffers falling back to the main thread', () => {
  it('replays everything in-process when the worker fails before it is running, and logs once', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    const { screens, worker } = withFake()
    screens.resize('p', 40, 5)
    screens.write('p', 'kept across the fallback')
    const pending = screens.snapshot('p')
    worker.emit('error', new Error('cannot load'))
    worker.emit('exit', 1)

    expect(worker.terminated).toBe(true)
    expect((await pending)?.data).toContain('kept across the fallback')
    expect(screens.read('p')).toContain('kept across the fallback')
    screens.write('p', '\r\nand later output')
    await screens.snapshot('p')
    expect(screens.read('p')).toContain('and later output')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe('pty')
  })

  it('keeps working at each pty\'s size when a running worker exits', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    const { screens, worker } = withFake()
    screens.resize('p', 30, 4)
    worker.reply({ t: 'ready' })
    worker.emit('exit', 1)
    screens.write('p', 'after the exit')
    const snap = await screens.snapshot('p')
    expect({ cols: snap?.cols, rows: snap?.rows }).toEqual({ cols: 30, rows: 4 })
    expect(screens.read('p')).toBe(['after the exit', '', '', ''].join('\n'))
  })

  it('emulates in-process when no worker is built beside it', async () => {
    const screens = new ScreenBuffers({ workerPath: join(process.cwd(), 'no-such-screenWorker.js') })
    screens.write('p', 'local')
    await screens.snapshot('p')
    expect(screens.read('p').split('\n')[0]).toBe('local')
  })
})

describe('ScreenBuffers on the real worker thread', () => {
  let dir: string
  let workerPath: string

  beforeAll(async () => {
    // Inside the repo so the bundle's imports resolve from node_modules, as in searchWorker.test.ts.
    mkdirSync(join(process.cwd(), 'node_modules', '.cache'), { recursive: true })
    dir = mkdtempSync(join(process.cwd(), 'node_modules', '.cache', 'apiary-screenworker-'))
    workerPath = join(dir, 'screenWorker.mjs')
    await build({
      entryPoints: [join(process.cwd(), 'src/main/pty/screenWorker.ts')],
      outfile: workerPath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
    })
  }, 20000)

  afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

  it('publishes the screen and answers a snapshot from the worker', async () => {
    const warn = vi.spyOn(log, 'warn')
    const screens = new ScreenBuffers({ workerPath })
    screens.resize('p', 40, 3)
    screens.write('p', 'one\r\n')
    screens.write('p', 'two')
    await vi.waitFor(() => { expect(screens.read('p')).toBe('one\ntwo\n') })
    const snap = await screens.snapshot('p')
    expect(snap?.data).toContain('two')
    expect({ cols: snap?.cols, rows: snap?.rows }).toEqual({ cols: 40, rows: 3 })
    expect(await screens.snapshot('never-seen')).toBeNull()
    screens.dispose('p')
    expect(screens.read('p')).toBe('')
    expect(warn).not.toHaveBeenCalled()
  })
})
