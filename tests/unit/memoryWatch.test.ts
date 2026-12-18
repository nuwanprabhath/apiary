import { describe, expect, it } from 'vitest'
import {
  FAST_MS, MemoryWatch, PRESSURE_WARN, SLOW_MS, WARN_COOLDOWN_MS, fullAvg10, treeKb, userManagerCgroup, type MemorySample,
} from '../../src/main/exec/memoryWatch'
import type { LiveProcess } from '../../src/main/exec/processIsolation'

const USER = '/user.slice/user-1000.slice/user@1000.service'
const psi = (full: number): string => `some avg10=${String(full + 5)} avg60=1.00 avg300=0.50 total=1\nfull avg10=${full.toFixed(2)} avg60=0.80 avg300=0.40 total=1\n`

/** A Linux watch over `files` (path to text) and a `ps` table, on a clock the test moves. */
function watch(o: { files: Record<string, string>; ps?: string; live: LiveProcess[]; platform?: NodeJS.Platform; heap?: { used_heap_size: number; heap_size_limit: number }; privateKb?: number | null }) {
  const clock = { now: 0 }
  const timers: { fn: () => void; ms: number }[] = []
  const w = new MemoryWatch({
    platform: o.platform ?? 'linux',
    live: () => o.live,
    exec: () => Promise.resolve(o.ps ?? ''),
    apiaryKb: () => 800 * 1024,
    heap: () => o.heap ?? { used_heap_size: 500 * 1048576, heap_size_limit: 4096 * 1048576 },
    windowKb: () => [{ pid: 77, kb: 300 * 1024 }],
    externalBytes: () => 7 * 1048576,
    threadHeaps: () => Promise.resolve([{ name: 'search', usedBytes: 12 * 1048576 }, { name: 'screen', usedBytes: 5 * 1048576 }]),
    privateKb: () => Promise.resolve(o.privateKb === undefined ? 1130 * 1024 : o.privateKb),
    readText: (path) => Promise.resolve(o.files[path] ?? null),
    now: () => clock.now,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return () => {} },
  })
  return { w, clock, timers, files: o.files }
}

describe('memory watch', () => {
  it("reads the user manager's full avg10 pressure, the measure systemd-oomd kills on, and each scope's own memory", async () => {
    const { w } = watch({
      files: {
        '/proc/self/cgroup': `0::${USER}/app.slice/app-apiary-2272268.scope\n`,
        [`/sys/fs/cgroup${USER}/memory.pressure`]: psi(31.5),
        [`/sys/fs/cgroup${USER}/app.slice/apiary-resident-regent-aaaaaa.scope/memory.current`]: String(9 * 1024 ** 3),
      },
      ps: '  10   1  2048\n  11  10  1024\n',
      live: [
        { pid: 5, owner: { kind: 'resident', ref: 'regent' }, unit: 'apiary-resident-regent-aaaaaa' },
        { pid: 10, owner: { kind: 'terminal', ref: 'claude:s1' }, unit: null },
      ],
    })
    const sample = await w.sample()
    expect(sample.pressure).toBe(31.5)
    expect(sample.apiaryMb).toBe(800)
    expect(sample.processes).toEqual([
      { owner: { kind: 'resident', ref: 'regent' }, mb: 9216 },
      { owner: { kind: 'terminal', ref: 'claude:s1' }, mb: 3 },
    ])
  })

  it('warns once when pressure crosses the line, again only after the cooldown, and samples faster while it builds', async () => {
    const files: Record<string, string> = { '/proc/self/cgroup': `0::${USER}\n`, [`/sys/fs/cgroup${USER}/memory.pressure`]: psi(2) }
    const { w, clock, timers } = watch({ files, live: [] })
    const warned: MemorySample[] = []
    w.onPressure((s) => warned.push(s))
    w.start()
    expect(timers.at(-1)?.ms).toBe(SLOW_MS)
    timers.at(-1)?.fn()
    await expect.poll(() => timers.length).toBe(2)
    expect(timers.at(-1)?.ms).toBe(SLOW_MS)
    files[`/sys/fs/cgroup${USER}/memory.pressure`] = psi(PRESSURE_WARN + 1)
    await w.tick()
    clock.now = 60_000
    await w.tick()
    expect(warned.map((s) => s.pressure)).toEqual([PRESSURE_WARN + 1])
    clock.now = WARN_COOLDOWN_MS
    await w.tick()
    expect(warned).toHaveLength(2)
    timers.at(-1)?.fn()
    await expect.poll(() => timers.length).toBe(3)
    expect(timers.at(-1)?.ms).toBe(FAST_MS)
  })

  it("samples main's heap and each window's memory, and warns once per cooldown when the heap is at 85% of its limit", async () => {
    const heap = { used_heap_size: 3482 * 1048576, heap_size_limit: 4096 * 1048576 }
    const { w, clock } = watch({ files: {}, live: [], heap })
    const warned: MemorySample[] = []
    w.onPressure((s) => warned.push(s))
    const first = await w.tick()
    expect(first?.mainHeap).toEqual({ usedMb: 3482, limitMb: 4096 })
    expect(first?.windows).toEqual([{ pid: 77, mb: 300 }])
    expect(warned).toHaveLength(1)
    clock.now = 60_000
    await w.tick()
    expect(warned).toHaveLength(1)
    clock.now = WARN_COOLDOWN_MS
    await w.tick()
    expect(warned).toHaveLength(2)
    heap.used_heap_size = 1000 * 1048576
    clock.now = 3 * WARN_COOLDOWN_MS
    await w.tick()
    expect(warned).toHaveLength(2)
  })

  it("counts what main's heap leaves out: memory outside it, each worker thread's heap, and the private memory freed pages still hold", async () => {
    const { w } = watch({ files: {}, live: [], heap: { used_heap_size: 20 * 1048576, heap_size_limit: 4096 * 1048576 } })
    const sample = await w.tick()
    expect(sample?.mainExternalMb).toBe(7)
    expect(sample?.threads).toEqual([{ name: 'search', mb: 12 }, { name: 'screen', mb: 5 }])
    expect(sample?.mainPrivateMb).toBe(1130)
    const unknown = await watch({ files: {}, live: [], privateKb: null }).w.tick()
    expect(unknown?.mainPrivateMb).toBeNull()
  })

  it('outside a user manager it reads the system pressure; on macOS there is none and process trees come from ps', async () => {
    const linux = watch({ files: { '/proc/self/cgroup': '0::/system.slice/x.service\n', '/proc/pressure/memory': psi(7) }, live: [] })
    expect((await linux.w.sample()).pressure).toBe(7)
    const mac = watch({ platform: 'darwin', files: {}, ps: '20 1 4096\n21 20 4096\n22 1 999999\n', live: [{ pid: 20, owner: { kind: 'chat', ref: 's' }, unit: null }] })
    const sample = await mac.w.sample()
    expect(sample.pressure).toBeNull()
    expect(sample.processes).toEqual([{ owner: { kind: 'chat', ref: 's' }, mb: 8 }])
  })

  it('parses PSI, cgroup paths and process trees', () => {
    expect(fullAvg10(psi(79.07))).toBe(79.07)
    expect(fullAvg10('garbage')).toBeNull()
    expect(userManagerCgroup(`0::${USER}/app.slice/app-apiary-1.scope\n`)).toBe(USER)
    expect(userManagerCgroup('0::/user.slice/user-1000.slice/session-3.scope\n')).toBeNull()
    expect(treeKb('1 0 10\n2 1 20\n3 2 30\n4 0 40\n', [2, 4, 99])).toEqual(new Map([[2, 50], [4, 40], [99, 0]]))
  })
})
