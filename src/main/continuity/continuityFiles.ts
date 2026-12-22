import { join } from 'node:path'
import { isRecord } from '@shared/guards'
import { JsonStore } from '../fs/jsonStore'
import { wasInterrupted, type InterruptedEntry, type RestartReason, type StoppedJob, type StoppedTask, type WorkLog } from './interruptedWork'

const VERSION = 1

const isStringValue = (v: unknown): v is string => typeof v === 'string'

function taskOf(raw: unknown): StoppedTask | null {
  if (!isRecord(raw) || (raw.kind !== 'shell' && raw.kind !== 'agent') || !isStringValue(raw.description)) return null
  return { kind: raw.kind, description: raw.description, command: isStringValue(raw.command) ? raw.command : null }
}

function jobOf(raw: unknown): StoppedJob | null {
  if (!isRecord(raw) || !isStringValue(raw.id) || !isStringValue(raw.schedule) || !isStringValue(raw.prompt)) return null
  return { id: raw.id, schedule: raw.schedule, prompt: raw.prompt }
}

function logEntryOf(raw: unknown): InterruptedEntry | null {
  if (!isRecord(raw) || !isStringValue(raw.id)) return null
  if (raw.kind !== 'terminal' && raw.kind !== 'chat' && raw.kind !== 'resident') return null
  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(taskOf).filter((t): t is StoppedTask => t !== null) : []
  return {
    id: raw.id, kind: raw.kind,
    residentId: isStringValue(raw.residentId) ? raw.residentId : null,
    midTurn: raw.midTurn === true,
    tasks,
    question: isStringValue(raw.question) ? raw.question : null,
    // Absent in a log written before jobs were kept.
    jobs: Array.isArray(raw.jobs) ? raw.jobs.map(jobOf).filter((j): j is StoppedJob => j !== null) : [],
  }
}

type LogFile = { log: WorkLog | null }

export function workLogStore(file: string): JsonStore<LogFile> {
  return new JsonStore<LogFile>({
    file, version: VERSION,
    parse: (raw) => {
      if (!isRecord(raw) || !isRecord(raw.log) || typeof raw.log.takenAt !== 'number' || !Array.isArray(raw.log.entries)) return { log: null }
      return { log: { takenAt: raw.log.takenAt, entries: raw.log.entries.map(logEntryOf).filter((e): e is InterruptedEntry => e !== null) } }
    },
    fallback: () => ({ log: null }),
  })
}

export function readWorkLog(file: string): WorkLog | null { return workLogStore(file).load().log }

type ReasonFile = { restart: RestartReason | null }

function reasonStore(file: string): JsonStore<ReasonFile> {
  return new JsonStore<ReasonFile>({
    file, version: VERSION,
    parse: (raw) => {
      const r = isRecord(raw) ? raw.restart : null
      if (!isRecord(r) || r.reason !== 'update' || !isStringValue(r.from) || !isStringValue(r.to) || typeof r.at !== 'number') return { restart: null }
      return { restart: { reason: 'update', from: r.from, to: r.to, at: r.at } }
    },
    fallback: () => ({ restart: null }),
  })
}

/** Writes `restart-reason.json` before an update quits Apiary (also from `apiary --update`'s own process). */
export function writeRestartReason(file: string, reason: RestartReason): void {
  reasonStore(file).save({ restart: reason })
}

/**
 * What `apiary --update`, a process of its own beside the running Apiary, needs of continuity: to
 * mark the restart as an update's, and how many sessions the running one logged as mid-work
 * (one that only has scheduled jobs is idle, so it is not counted as working).
 */
export function cliContinuity(userData: string): { markUpdateRestart: (from: string, to: string) => void; interruptedCount: () => number } {
  return {
    markUpdateRestart: (from, to) => { writeRestartReason(join(userData, 'restart-reason.json'), { reason: 'update', from, to, at: Date.now() }) },
    interruptedCount: () => readWorkLog(join(userData, 'interrupted-work.json'))?.entries.filter(wasInterrupted).length ?? 0,
  }
}

/** The update restart no start has taken yet, left in place; null when there is none. */
export function peekRestartReason(userData: string): RestartReason | null {
  return reasonStore(join(userData, 'restart-reason.json')).load().restart
}

/** Reads `restart-reason.json` once and clears it, so a later start does not read it again. */
export function takeRestartReason(file: string): RestartReason | null {
  const store = reasonStore(file)
  const { restart } = store.load()
  if (restart !== null) store.save({ restart: null })
  return restart
}
