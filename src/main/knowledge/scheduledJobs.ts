import { stat } from 'node:fs/promises'
import { isRecord } from '@shared/guards'
import { DAY_MS } from '@shared/time'
import { MAX_LINE_LENGTH } from '../search/indexer'
import { decodeEntry } from '../transcript/claudeEntry'
import { MAX_LINE_BYTES, forEachLine } from '../transcript/jsonlLines'
import { nextCronTime } from './cronTime'

/** A job the session scheduled for itself with Claude Code's CronCreate and has not deleted. */
export interface ScheduledJob {
  id: string
  schedule: string
  recurring: boolean
  /** False: it lives only while that claude runs ("session-only"). */
  durable: boolean
  prompt: string
  /** After this it no longer fires: a one-shot's time, or a recurring session job's expiry. Null when that cannot be told. */
  endsAtMs: number | null
}

const PROMPT_SHOWN = 160
/** Claude Code drops a recurring session job this long after it was made. */
const RECURRING_LIFE_MS = 7 * DAY_MS

/** The jobs that can still fire at `now`; one whose end is unknown is kept. */
export function liveJobs(jobs: readonly ScheduledJob[], now: number): ScheduledJob[] {
  return jobs.filter((j) => j.endsAtMs === null || j.endsAtMs > now)
}

interface CronCall { cron: string; recurring: boolean; prompt: string }

function endOf(call: CronCall, durable: boolean, timestamp: string | undefined): number | null {
  const madeAt = timestamp === undefined ? NaN : Date.parse(timestamp)
  if (Number.isNaN(madeAt)) return null
  if (!call.recurring) return nextCronTime(call.cron, madeAt)
  return durable ? null : madeAt + RECURRING_LIFE_MS
}

/**
 * The jobs a transcript's CronCreate calls made, minus those a CronDelete removed, in the order made,
 * fed line by line. The id comes from the call's result (`toolUseResult.id`); a call with no result
 * yet is not listed.
 */
class JobTally {
  /** The Cron calls still waiting for their result, by tool use id. */
  private readonly pending = new Map<string, { create: CronCall } | { deleteId: string }>()
  private readonly jobs = new Map<string, ScheduledJob>()

  list(): ScheduledJob[] { return [...this.jobs.values()] }

  add(line: string): void {
    // Only a Cron call, or a result while one waits for its result, is decoded: the rest of a long transcript is skipped.
    const waiting = this.pending.size > 0 && line.includes('"tool_result"')
    if (line.length > MAX_LINE_LENGTH || !(line.includes('"Cron') || waiting)) return
    const entry = decodeEntry(line)
    const content = entry?.message?.content
    if (entry === null || content === undefined || typeof content === 'string') return
    for (const block of content) {
      if (block.type === 'tool_use' && block.id !== undefined && isRecord(block.input)) {
        const input = block.input
        if (block.name === 'CronCreate' && typeof input.cron === 'string') {
          this.pending.set(block.id, { create: { cron: input.cron, recurring: input.recurring !== false, prompt: typeof input.prompt === 'string' ? input.prompt : '' } })
        }
        if (block.name === 'CronDelete' && typeof input.id === 'string') this.pending.set(block.id, { deleteId: input.id })
      }
      if (block.type === 'tool_result' && block.toolUseId !== undefined) {
        const asked = this.pending.get(block.toolUseId)
        this.pending.delete(block.toolUseId)
        if (asked === undefined || block.isError) continue
        if ('deleteId' in asked) { this.jobs.delete(asked.deleteId); continue }
        const call = asked.create
        const result = entry.type === 'user' ? entry.toolUseResult : undefined
        if (result?.id === undefined) continue
        this.jobs.set(result.id, {
          id: result.id, schedule: result.humanSchedule ?? call.cron, recurring: call.recurring, durable: result.durable,
          prompt: call.prompt.replace(/\s+/g, ' ').slice(0, PROMPT_SHOWN),
          endsAtMs: endOf(call, result.durable, entry.timestamp),
        })
      }
    }
  }
}

interface FileRecord {
  /** The file as last read; null before the first whole read and after a failed one. */
  stamp: { ino: number; size: number; mtimeMs: number } | null
  /** Where the next read starts: just past the last whole line. */
  offset: number
  tally: JobTally
  /** The jobs at the end of the last read that finished. */
  known: ScheduledJob[]
  queue: Promise<unknown>
}

/**
 * Each transcript's scheduled jobs, kept between calls because the work log asks every 10 s and a
 * transcript runs to tens of megabytes. A call costs one `stat`; only bytes the file gained are read.
 * Invalidated by the file's inode, size and mtime: grown, it is read on from the last whole line;
 * replaced, shrunk or rewritten at the same size, it is read again from the top.
 */
export class ScheduledJobReader {
  private readonly records = new Map<string, FileRecord>()

  constructor(private readonly readLines: typeof forEachLine = forEachLine) {}

  /** Every job made and not deleted. Rejects when the file cannot be read. */
  jobs(file: string): Promise<ScheduledJob[]> {
    const record = this.records.get(file) ?? { stamp: null, offset: 0, tally: new JobTally(), known: [], queue: Promise.resolve() }
    this.records.set(file, record)
    // One read of a file at a time, so two callers never feed the tally the same bytes.
    const read = record.queue.then(() => this.catchUp(file, record))
    record.queue = read.catch(() => { restart(record) })
    return read
  }

  /** What the last finished read found, without touching the disk; none before the first. */
  lastKnown(file: string): ScheduledJob[] { return this.records.get(file)?.known ?? [] }

  private async catchUp(file: string, record: FileRecord): Promise<ScheduledJob[]> {
    const { ino, size, mtimeMs } = await stat(file)
    const last = record.stamp
    if (last !== null && last.ino === ino && last.size === size && last.mtimeMs === mtimeMs) return record.known
    if (last === null || last.ino !== ino || size <= last.size) restart(record)
    const { nextOffset } = await this.readLines(file, { start: record.offset, end: size, maxLineBytes: MAX_LINE_BYTES }, (line) => { record.tally.add(line) })
    record.stamp = { ino, size, mtimeMs }
    record.offset = nextOffset
    record.known = record.tally.list()
    return record.known
  }
}

/** Reads the file from the top next time. `known` stays until that read ends. */
function restart(record: FileRecord): void {
  record.stamp = null
  record.offset = 0
  record.tally = new JobTally()
}
