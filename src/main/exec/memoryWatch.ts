import { readFile } from 'node:fs/promises'
import { log } from '../log/logger'
import type { LiveProcess, ProcessOwner } from './processIsolation'
import type { ExecFn } from './run'

/**
 * systemd-oomd kills when the user manager's memory pressure ("full", avg10) stays over its limit
 * (50% for 20 s on Ubuntu). Warning at 20% leaves time to stop something before it does: on
 * 2026-12-09 pressure went from under 10% to 79% inside a minute.
 */
export const PRESSURE_WARN = 20
/** Below this nothing is building, and the watch samples slowly. */
const PRESSURE_CALM = 5
export const SLOW_MS = 60_000
export const FAST_MS = 10_000
/** One warning per this long, however long the pressure lasts. */
export const WARN_COOLDOWN_MS = 10 * 60_000
/** A calm sample is logged once per this many, so the log shows how memory grew before a kill. */
const LOG_EVERY = 5
const HEAVIEST_SHOWN = 5
/** Main's V8 heap this close to `heap_size_limit` is a warning: past the limit main dies with an out-of-memory abort. */
const HEAP_WARN_RATIO = 0.85

export interface ProcessMemory { owner: ProcessOwner; mb: number }
export interface MemorySample {
  at: number
  /** The `full avg10` memory pressure in percent, of the user's systemd manager when Apiary runs under one; null where there is none (macOS). */
  pressure: number | null
  /** Apiary's own processes (main, renderers, GPU), in MB. */
  apiaryMb: number
  /** Each process Apiary started, with everything it started, heaviest first. */
  processes: ProcessMemory[]
  /** Main's V8 heap in use and its limit, in MB. */
  mainHeap: { usedMb: number; limitMb: number }
  /** Main's memory outside its V8 heap (Buffers and other native allocations V8 is told about), in MB. */
  mainExternalMb: number
  /** Each worker thread's own V8 heap in use, in MB; main's heap never counts these. */
  threads: { name: string; mb: number }[]
  /**
   * Main's private memory in MB, compressed and swapped pages included (macOS: the footprint
   * Activity Monitor shows). Far above `mainHeap` means memory main freed is still held:
   * 1.1 GB against a 20 MB heap after reading whole transcripts at once.
   */
  mainPrivateMb: number | null
  /** True when `pressure` is at `PRESSURE_WARN` or above. */
  pressureHigh: boolean
  /** True when `mainHeap` is at `HEAP_WARN_RATIO` of its limit. */
  heapNearLimit: boolean
  /** The working set in MB of each renderer process (one per window), by pid. */
  windows: { pid: number; mb: number }[]
}

export interface MemoryWatchDeps {
  platform: NodeJS.Platform
  live: () => LiveProcess[]
  exec: ExecFn
  /** Apiary's own memory in KB (`app.getAppMetrics()`). */
  apiaryKb: () => number
  /** `v8.getHeapStatistics()`, in bytes. */
  heap: () => { used_heap_size: number; heap_size_limit: number }
  /** `process.memoryUsage().external`, in bytes. */
  externalBytes: () => number
  /** Each worker thread's heap in use (`threadHeaps`). */
  threadHeaps: () => Promise<{ name: string; usedBytes: number }[]>
  /** `process.getProcessMemoryInfo()`'s `private`, in KB; null where it fails. */
  privateKb: () => Promise<number | null>
  /** Each renderer process's working set in KB (`app.getAppMetrics()` entries of type Tab). */
  windowKb: () => { pid: number; kb: number }[]
  readText?: (path: string) => Promise<string | null>
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => () => void
}

/** `full avg10=79.07 avg60=…` from a PSI file, or null. */
export function fullAvg10(psi: string): number | null {
  const line = psi.split('\n').find((l) => l.startsWith('full '))
  const m = line === undefined ? null : /avg10=([\d.]+)/.exec(line)
  return m === null ? null : Number(m[1])
}

/** The user manager's cgroup (`/user.slice/…/user@1000.service`) from `/proc/self/cgroup`, or null outside one. */
export function userManagerCgroup(procSelfCgroup: string): string | null {
  const line = procSelfCgroup.split('\n').find((l) => l.startsWith('0::'))
  const m = line === undefined ? null : /^0::(.*\/user@\d+\.service)(\/|$)/.exec(line)
  return m?.[1] ?? null
}

/** RSS in KB of each root pid with all its descendants, from `ps -A -o pid=,ppid=,rss=`. */
export function treeKb(ps: string, roots: readonly number[]): Map<number, number> {
  const children = new Map<number, number[]>()
  const rss = new Map<number, number>()
  for (const line of ps.split('\n')) {
    const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number)
    if (pid === undefined || ppid === undefined || kb === undefined || !Number.isFinite(pid) || !Number.isFinite(kb)) continue
    rss.set(pid, kb)
    children.set(ppid, [...(children.get(ppid) ?? []), pid])
  }
  const out = new Map<number, number>()
  for (const root of roots) {
    let total = 0
    const seen = new Set<number>()
    const stack = [root]
    while (stack.length > 0) {
      const pid = stack.pop()
      if (pid === undefined || seen.has(pid)) continue
      seen.add(pid)
      total += rss.get(pid) ?? 0
      stack.push(...(children.get(pid) ?? []))
    }
    out.set(root, total)
  }
  return out
}

const readOrNull = async (path: string): Promise<string | null> => {
  try { return await readFile(path, 'utf8') } catch { return null }
}

/**
 * Watches memory so the residents can act before the system kills something: samples the user
 * manager's pressure and each process Apiary started (its scope's `memory.current` when it runs
 * in one, else its process tree's RSS), every minute, or every 10 s while pressure builds. Over
 * `PRESSURE_WARN` it tells `onPressure` listeners, at most once per `WARN_COOLDOWN_MS`; and it
 * logs a sample now and then, every sample under pressure, so a kill can be explained after.
 */
export class MemoryWatch {
  private readonly listeners = new Set<(sample: MemorySample) => void>()
  private readonly readText: (path: string) => Promise<string | null>
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => () => void
  private userCgroup: string | null | undefined
  private lastWarn = Number.NEGATIVE_INFINITY
  private count = 0

  constructor(private readonly deps: MemoryWatchDeps) {
    this.readText = deps.readText ?? readOrNull
    this.now = deps.now ?? Date.now
    this.setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => { clearTimeout(t) } })
  }

  onPressure(listener: (sample: MemorySample) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Samples now and then on its own schedule; returns how to stop. */
  start(): () => void {
    let stopped = false
    let cancel: () => void = () => {}
    const loop = (): void => {
      void this.tick().then((sample) => {
        if (stopped) return
        const calm = sample === null || sample.pressure === null || sample.pressure < PRESSURE_CALM
        cancel = this.setTimer(loop, calm ? SLOW_MS : FAST_MS)
      })
    }
    cancel = this.setTimer(loop, SLOW_MS)
    return () => { stopped = true; cancel() }
  }

  /** One sample, logged and warned about as the schedule would; null when sampling failed. */
  async tick(): Promise<MemorySample | null> {
    let sample: MemorySample
    try { sample = await this.sample() } catch { return null }
    const pressed = sample.pressure !== null && sample.pressure >= PRESSURE_CALM
    if (pressed || this.count++ % LOG_EVERY === 0) {
      log.info('memory', 'sample', {
        pressure: sample.pressure, apiaryMb: sample.apiaryMb,
        mainHeap: `${String(sample.mainHeap.usedMb)}/${String(sample.mainHeap.limitMb)}MB`,
        mainExternalMb: sample.mainExternalMb, mainPrivateMb: sample.mainPrivateMb,
        threads: sample.threads.map((t) => `${t.name}=${String(t.mb)}MB`).join(' '),
        windows: sample.windows.map((w) => `${String(w.pid)}=${String(w.mb)}MB`).join(' '),
        heaviest: sample.processes.slice(0, HEAVIEST_SHOWN).map((p) => `${p.owner.kind}:${p.owner.ref.slice(0, 12)}=${String(p.mb)}MB`).join(' '),
      })
    }
    const high = sample.pressureHigh
    if ((high || sample.heapNearLimit) && sample.at - this.lastWarn >= WARN_COOLDOWN_MS) {
      this.lastWarn = sample.at
      if (high) log.warn('memory', 'pressure high', { pressure: sample.pressure })
      if (sample.heapNearLimit) log.warn('memory', 'main heap near its limit', { usedMb: sample.mainHeap.usedMb, limitMb: sample.mainHeap.limitMb })
      for (const l of [...this.listeners]) {
        try { l(sample) } catch { log.warn('memory', 'a pressure listener failed', {}) }
      }
    }
    return sample
  }

  async sample(): Promise<MemorySample> {
    const linux = this.deps.platform === 'linux'
    if (linux && this.userCgroup === undefined) this.userCgroup = userManagerCgroup((await this.readText('/proc/self/cgroup')) ?? '')
    const base = this.userCgroup ?? null
    const pressure = linux ? fullAvg10((await this.readText(base !== null ? `/sys/fs/cgroup${base}/memory.pressure` : '/proc/pressure/memory')) ?? '') : null
    const live = this.deps.live()
    const mbOf = new Map<number, number>()
    const unscoped: number[] = []
    for (const p of live) {
      const bytes = p.unit !== null && base !== null ? await this.readText(`/sys/fs/cgroup${base}/app.slice/${p.unit}.scope/memory.current`) : null
      if (bytes !== null && Number.isFinite(Number(bytes.trim()))) mbOf.set(p.pid, Math.round(Number(bytes.trim()) / 1048576))
      else unscoped.push(p.pid)
    }
    if (unscoped.length > 0) {
      const kb = treeKb(await this.deps.exec('ps', ['-A', '-o', 'pid=,ppid=,rss='], '/'), unscoped)
      for (const pid of unscoped) mbOf.set(pid, Math.round((kb.get(pid) ?? 0) / 1024))
    }
    const processes = live.map((p) => ({ owner: p.owner, mb: mbOf.get(p.pid) ?? 0 })).sort((a, b) => b.mb - a.mb)
    const h = this.deps.heap()
    const mainHeap = { usedMb: Math.round(h.used_heap_size / 1048576), limitMb: Math.round(h.heap_size_limit / 1048576) }
    const windows = this.deps.windowKb().map((w) => ({ pid: w.pid, mb: Math.round(w.kb / 1024) }))
    const heapNearLimit = h.heap_size_limit > 0 && h.used_heap_size / h.heap_size_limit >= HEAP_WARN_RATIO
    const pressureHigh = pressure !== null && pressure >= PRESSURE_WARN
    const toMb = (bytes: number): number => Math.round(bytes / 1048576)
    const threads = (await this.deps.threadHeaps()).map((t) => ({ name: t.name, mb: toMb(t.usedBytes) }))
    const privateKb = await this.deps.privateKb()
    return {
      at: this.now(), pressure, pressureHigh, apiaryMb: Math.round(this.deps.apiaryKb() / 1024), processes, mainHeap, heapNearLimit, windows,
      mainExternalMb: toMb(this.deps.externalBytes()), threads, mainPrivateMb: privateKb === null ? null : Math.round(privateKb / 1024),
    }
  }
}
