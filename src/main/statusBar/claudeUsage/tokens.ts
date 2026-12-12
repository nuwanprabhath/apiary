import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { parseLimitHit, type LimitHit } from './limitHits'
import { costForTokens, hasPricing } from './pricing'

export interface TokenBreakdown {
  input: number
  output: number
  cacheRead: number
  cacheCreate: number
}

export interface DayUsage extends TokenBreakdown {
  /** Local date, YYYY-MM-DD. */
  date: string
  /** USD; only models with a known price. */
  costUsd: number
}

export interface MonthUsage extends TokenBreakdown {
  /** Local month, YYYY-MM. */
  month: string
  costUsd: number
}

export interface TokenStats {
  /** The last 7 local days, oldest first, every day present. */
  days: DayUsage[]
  /** The last 6 local months, oldest first, every month present. */
  months: MonthUsage[]
  /** Over the 7 days. */
  totals: TokenBreakdown
  totalCostUsd: number
  /** Some usage came from a model with no known price, so cost is understated. */
  hasUnpricedModel: boolean
  byModel: Record<string, TokenBreakdown & { requests: number; costUsd?: number }>
  computedAt: number
}

interface Bucket {
  dayMs: number
  model: string
  tokens: TokenBreakdown
  requests: number
}

/** What one file contributed. Replaced whole when the file is rewritten. */
interface FileState {
  mtimeMs: number
  size: number
  /** Bytes consumed: the end of the last line taken. */
  offset: number
  hits: LimitHit[]
  /** Per local day and model, the entries this file was first to see. */
  buckets: Map<string, Bucket>
  /** Dedupe key to timestamp, for the entries counted here. */
  owned: Map<string, number>
  /** Keys another file had already counted; they come back here if that file is rewritten. */
  skipped: Map<string, number>
  seq: number
}

/** Reads bytes [start, end) of a file. */
export type RangeReader = (file: string, start: number, end: number) => AsyncIterable<Buffer>

const readRange: RangeReader = (file, start, end) => createReadStream(file, { start, end: end - 1 })

const DAYS = 7
const MONTHS = 6

/**
 * Token usage per message from Claude Code's transcripts (`<config>/projects/<slug>/*.jsonl`) —
 * the claude-usage-stats extension's aggregator. A file that only grew is read from where the last
 * pass stopped; one that shrank or changed otherwise is read again from 0 and only its own
 * contributions are replaced. Totals are kept as sums per day and model, not per message, and
 * messages are de-duplicated by message id + request id, because a resumed or forked session copies
 * earlier messages into its own file. Concurrent `compute()` calls share one pass.
 *
 * It runs on the main process, so it yields between files: the first pass over a large library
 * reads a lot, and a burst of it must not stall input routing (the search-index lesson in
 * src/main/search/CLAUDE.md). Only lines containing `"usage"` are parsed.
 */
export class TokenAggregator {
  /** Invalidated by the file's size and mtime: a larger file is read on from `offset`, any other change drops it. */
  private readonly files = new Map<string, FileState>()
  /** Invalidated by `release`, and by the window moving past the entry. Which file counted a key. */
  private readonly owners = new Map<string, string>()
  private inflight: Promise<TokenStats> | undefined

  constructor(
    private readonly projectsDir: string,
    private readonly now: () => Date = () => new Date(),
    private readonly read: RangeReader = readRange,
  ) {}

  compute(): Promise<TokenStats> {
    this.inflight ??= this.run().finally(() => { this.inflight = undefined })
    return this.inflight
  }

  private async run(): Promise<TokenStats> {
    const today = this.now()
    const dayStart = startOfLocalDay(today)
    dayStart.setDate(dayStart.getDate() - (DAYS - 1))
    const monthStart = new Date(today.getFullYear(), today.getMonth() - (MONTHS - 1), 1)
    const windowMs = monthStart.getTime()

    const live = new Set<string>()
    const queue = await listJsonlFiles(this.projectsDir)
    for (let i = 0; ; i++) {
      if (i === queue.length) {
        // A file that left (deleted, or out of the window) hands back the messages others skipped
        // because it counted them first; those files are read again in this same pass.
        const departed = [...this.files.keys()].filter((f) => !live.has(f))
        const again = departed.flatMap((f) => this.release(f)).filter((f) => live.delete(f))
        if (again.length === 0) break
        queue.push(...again)
      }
      const file = queue[i]
      if (file === undefined) break
      let info
      try { info = await stat(file) } catch { continue }
      // Untouched since before the window: it cannot hold a line inside it.
      if (info.mtimeMs < windowMs) continue
      live.add(file)
      let state = this.files.get(file)
      if (state !== undefined && state.mtimeMs === info.mtimeMs && state.size === info.size) continue
      if (state !== undefined && info.size <= state.size) {
        for (const other of this.release(file)) queue.push(other)
        state = undefined
      }
      state ??= { mtimeMs: 0, size: 0, offset: 0, hits: [], buckets: new Map(), owned: new Map(), skipped: new Map(), seq: 0 }
      this.files.set(file, state)
      await this.readNew(file, state, info.size, windowMs)
      state.mtimeMs = info.mtimeMs
      state.size = info.size
      await new Promise((r) => { setImmediate(r) })
    }
    this.prune(windowMs)
    return this.aggregate(dayStart.getTime(), windowMs)
  }

  /** Drops a file's contributions; returns the files that had skipped a key it counted (they are dropped too, to be read again). */
  private release(file: string): string[] {
    const state = this.files.get(file)
    this.files.delete(file)
    if (state === undefined) return []
    for (const key of state.owned.keys()) this.owners.delete(key)
    const again: string[] = []
    for (const [other, o] of this.files) {
      if ([...state.owned.keys()].some((k) => o.skipped.has(k))) again.push(other)
    }
    return again.flatMap((other) => [other, ...this.release(other)])
  }

  private prune(windowMs: number): void {
    for (const [file, state] of this.files) {
      for (const [key, at] of state.owned) {
        if (at >= windowMs) continue
        state.owned.delete(key)
        if (this.owners.get(key) === file) this.owners.delete(key)
      }
      for (const [key, at] of state.skipped) if (at < windowMs) state.skipped.delete(key)
      for (const [key, b] of state.buckets) if (b.dayMs < windowMs) state.buckets.delete(key)
    }
  }

  /** The limit hits Claude Code recorded in the transcripts the last `compute()` read. */
  limitHits(): LimitHit[] {
    return [...this.files.values()].flatMap((f) => f.hits)
  }

  private async readNew(file: string, state: FileState, size: number, windowMs: number): Promise<void> {
    const sessionId = basename(file, '.jsonl')
    const take = (line: string): 'skipped' | 'counted' | 'unparsed' => {
      if (line.length > MAX_LINE || !line.includes('"usage"')) return 'skipped'
      let obj: Record<string, unknown>
      try { obj = JSON.parse(line) as Record<string, unknown> } catch { return 'unparsed' }
      this.count(file, state, obj, sessionId, windowMs)
      return 'counted'
    }
    let consumed = state.offset
    let pending: Buffer[] = []
    let carry = 0
    let discarding = false
    if (size > state.offset) {
      for await (const chunk of this.read(file, state.offset, size)) {
        let from = 0
        for (;;) {
          const nl = chunk.indexOf(0x0a, from)
          if (nl === -1) {
            carry += chunk.length - from
            if (!discarding) pending.push(chunk.subarray(from))
            if (carry > MAX_LINE * 4) { discarding = true; pending = [] }
            break
          }
          if (!discarding) {
            pending.push(chunk.subarray(from, nl))
            take(Buffer.concat(pending).toString('utf8').replace(/\r$/, ''))
          }
          consumed += carry + (nl - from) + 1
          pending = []
          carry = 0
          discarding = false
          from = nl + 1
        }
      }
    }
    // A last line with no newline yet counts only once it parses; otherwise the next pass reads it again.
    if (carry > 0 && !discarding && take(Buffer.concat(pending).toString('utf8')) === 'counted') consumed += carry
    state.offset = consumed
  }

  private count(file: string, state: FileState, obj: Record<string, unknown>, sessionId: string, windowMs: number): void {
    const hit = parseLimitHit(obj, sessionId)
    if (hit !== null) state.hits.push(hit)
    const message = (obj.message ?? {}) as Record<string, unknown>
    const usage = message.usage as Record<string, unknown> | undefined
    if (usage === undefined || typeof obj.timestamp !== 'string') return
    const epochMs = Date.parse(obj.timestamp)
    if (!Number.isFinite(epochMs) || epochMs < windowMs) return
    const key = typeof message.id === 'string'
      ? `${message.id}:${typeof obj.requestId === 'string' ? obj.requestId : ''}`
      : `uuid:${typeof obj.uuid === 'string' ? obj.uuid : `${file}:${String(state.seq++)}`}`
    const owner = this.owners.get(key)
    if (owner !== undefined) {
      if (owner !== file) state.skipped.set(key, epochMs)
      return
    }
    this.owners.set(key, file)
    state.owned.set(key, epochMs)
    const model = typeof message.model === 'string' ? message.model : 'unknown'
    const dayMs = startOfLocalDay(new Date(epochMs)).getTime()
    const id = `${String(dayMs)}|${model}`
    const bucket = state.buckets.get(id) ?? { dayMs, model, tokens: zero(), requests: 0 }
    state.buckets.set(id, bucket)
    addTo(bucket.tokens, {
      input: num(usage.input_tokens),
      output: num(usage.output_tokens),
      cacheRead: num(usage.cache_read_input_tokens),
      cacheCreate: num(usage.cache_creation_input_tokens),
    })
    bucket.requests++
  }

  private aggregate(dayStartMs: number, monthStartMs: number): TokenStats {
    const dayMap = new Map<string, DayUsage>()
    for (let i = 0; i < DAYS; i++) {
      const d = new Date(dayStartMs)
      d.setDate(d.getDate() + i)
      dayMap.set(localDateKey(d), { date: localDateKey(d), ...zero(), costUsd: 0 })
    }
    const monthMap = new Map<string, MonthUsage>()
    for (let i = 0; i < MONTHS; i++) {
      const d = new Date(monthStartMs)
      d.setMonth(d.getMonth() + i)
      monthMap.set(localMonthKey(d), { month: localMonthKey(d), ...zero(), costUsd: 0 })
    }
    const totals = zero()
    let totalCostUsd = 0
    let hasUnpricedModel = false
    const byModel: TokenStats['byModel'] = {}

    for (const { buckets } of this.files.values()) {
      for (const b of buckets.values()) {
        if (b.dayMs < monthStartMs) continue
        const cost = costForTokens(b.model, b.tokens)
        if (cost === undefined) hasUnpricedModel = true
        const at = new Date(b.dayMs)
        const month = monthMap.get(localMonthKey(at))
        if (month !== undefined) { addTo(month, b.tokens); month.costUsd += cost ?? 0 }
        if (b.dayMs < dayStartMs) continue
        const day = dayMap.get(localDateKey(at))
        if (day !== undefined) { addTo(day, b.tokens); day.costUsd += cost ?? 0 }
        addTo(totals, b.tokens)
        totalCostUsd += cost ?? 0
        const m = (byModel[b.model] ??= { ...zero(), requests: 0, ...(hasPricing(b.model) ? { costUsd: 0 } : {}) })
        addTo(m, b.tokens)
        m.requests += b.requests
        if (m.costUsd !== undefined) m.costUsd += cost ?? 0
      }
    }
    return {
      days: [...dayMap.values()],
      months: [...monthMap.values()],
      totals, totalCostUsd, hasUnpricedModel, byModel,
      computedAt: this.now().getTime(),
    }
  }
}

const zero = (): TokenBreakdown => ({ input: 0, output: 0, cacheRead: 0, cacheCreate: 0 })

function addTo(target: TokenBreakdown, t: TokenBreakdown): void {
  target.input += t.input
  target.output += t.output
  target.cacheRead += t.cacheRead
  target.cacheCreate += t.cacheCreate
}

export function sumTokens(t: TokenBreakdown): number {
  return t.input + t.output + t.cacheRead + t.cacheCreate
}

async function listJsonlFiles(projectsDir: string): Promise<string[]> {
  const out: string[] = []
  let dirs
  try { dirs = await readdir(projectsDir, { withFileTypes: true }) } catch { return out }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue
    const files = await ignoreErrorsAsync(() => readdir(join(projectsDir, dir.name)), 'an unreadable project folder is skipped')
    for (const f of files ?? []) {
      if (f.endsWith('.jsonl')) out.push(join(projectsDir, dir.name, f))
    }
  }
  return out
}

/** A line longer than this is a pasted file or an image, not a usage record — skipped unparsed. */
const MAX_LINE = 1_000_000

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function startOfLocalDay(d: Date): Date {
  const copy = new Date(d)
  copy.setHours(0, 0, 0, 0)
  return copy
}

function localDateKey(d: Date): string {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function localMonthKey(d: Date): string {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
