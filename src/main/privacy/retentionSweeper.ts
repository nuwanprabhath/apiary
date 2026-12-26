import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { PurgeTarget } from './purgeService'

/** One journal of a non-Claude chat: `<journals>/<provider>/<folder slug>/<session id>.jsonl`. */
export interface JournalFile { id: SessionId; provider: string; slug: string; name: string; file: string }

export interface TrimmableJournals {
  /** `<userData>/journals`. */
  dir: string
  isOpen: (id: SessionId) => boolean
  /** Whether text is still being written to it, so that erasing must stop that even when it holds none yet. */
  isLoading: (id: SessionId) => boolean
  /** Cuts the journal to its head; the session stays listed. */
  trim: (journal: Pick<JournalFile, 'id' | 'provider'>) => Promise<void>
}

function entriesOf(dir: string): Dirent[] {
  try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] }
}

const foldersOf = (dir: string): string[] => entriesOf(dir).filter((e) => e.isDirectory()).map((e) => e.name)

/** Real files and folders only, so a link planted in there leads nowhere. */
export function journalFilesIn(dir: string): JournalFile[] {
  return foldersOf(dir).flatMap((provider) => foldersOf(join(dir, provider)).flatMap((slug) => entriesOf(join(dir, provider, slug))
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .map((e) => ({ id: asSessionId(e.name.slice(0, -'.jsonl'.length)), provider, slug, name: e.name, file: join(dir, provider, slug, e.name) }))))
}

/** Anything but the title lines a journal keeps after a trim. */
const holdsText = (file: string): boolean =>
  readFileSync(file, 'utf8').split('\n').some((line) => line !== '' && !line.startsWith('{"type":"ai-title"'))

/** Trims the journals not written since `unusedSince` (all of them when null); an open chat's is left and counted. */
export async function trimJournals(journals: TrimmableJournals, unusedSince: number | null): Promise<{ trimmed: SessionId[]; open: number }> {
  const trimmed: SessionId[] = []
  let open = 0
  for (const { id, provider, file } of journalFilesIn(journals.dir)) {
    if (unusedSince !== null && statSync(file).mtimeMs >= unusedSince) continue
    if (!holdsText(file) && !journals.isLoading(id)) continue
    if (journals.isOpen(id)) { open++; continue }
    await journals.trim({ id, provider })
    trimmed.push(id)
  }
  return { trimmed, open }
}

/** The sweeper's step; `after` runs when something was trimmed. */
export function journalRetention(journals: TrimmableJournals, after: () => Promise<void>): { trimUnusedSince(cutoffMs: number): Promise<number> } {
  return {
    trimUnusedSince: async (cutoffMs) => {
      const { trimmed, open } = await trimJournals(journals, cutoffMs)
      if (open > 0) log.info('privacy', 'open chats kept their journals', { open })
      if (trimmed.length > 0) await after()
      return trimmed.length
    },
  }
}

/** The erase item: trims every journal, and fails naming how many open chats were left. */
export function journalPurgeTarget(journals: TrimmableJournals, after: () => Promise<void>): PurgeTarget {
  return {
    paths: [journals.dir],
    run: async () => {
      const { trimmed, open } = await trimJournals(journals, null)
      if (trimmed.length > 0) await after()
      if (open > 0) throw new Error(`${String(open)} open ${open === 1 ? 'chat was' : 'chats were'} left alone. Close ${open === 1 ? 'it' : 'them'} and erase again.`)
    },
  }
}

const RETENTION_DAY_MS = 24 * 60 * 60 * 1000
export const FIRST_SWEEP_MS = 60_000
export const SWEEP_EVERY_MS = RETENTION_DAY_MS
const AWAITING_KEPT_MS = RETENTION_DAY_MS
/** A resident folder no setting names is removed only after nothing in it changed for this long. */
const ORPHAN_GRACE_MS = 7 * RETENTION_DAY_MS

export const SWEEP_STEPS = [
  'missingDigests', 'oldDigests', 'pastedImages', 'scheduledLogs', 'residentHistory', 'residentProgramData', 'slackAwaiting', 'orphanResidents', 'proactiveData', 'escalations', 'regentSessions', 'providerJournals',
] as const
export type SweepStep = (typeof SWEEP_STEPS)[number]
/** How many things each step removed; `failed` and `skipped` steps removed nothing. */
export type SweepReport = Record<SweepStep, number | 'failed' | 'skipped'>

export interface RetentionSweeperDeps {
  settings: () => { dataRetentionDays: number; residents: { id: string }[] }
  knowledge: { forgetMissing(live: Set<string>): number; forgetOlderThan(cutoffMs: number): number } | null
  /** Ids of sessions that exist and are not archived. */
  liveSessionIds: () => Set<string>
  images: { pruneOlderThan(cutoffMs: number, referenced: (sinceMs: number) => Promise<Set<string>>): Promise<number> }
  /** Image file names a live transcript last modified at or after `sinceMs` still names. */
  referencedImages: (sinceMs: number) => Promise<Set<string>>
  scheduled: { pruneFinished(cutoffMs: number): number }
  residentsDir: string
  residentSpace: {
    pruneHistoryOlderThan(id: string, cutoffMs: number): number
    removeOrphans(dir: string, liveIds: Set<string>, untouchedSinceMs: number): Promise<string[]>
  }
  /** What residents' own programs keep (Scout's ticket store), pruned by the programs themselves. */
  residentPrograms: { pruneOlderThanDays(days: number): Promise<number> }
  /** null where the awaiting list is not reachable from here (it lives in the Slack store). */
  slackAwaiting: { dropOlderThan(cutoffMs: number): number } | null
  /** Proactive Regent's files, bounded by the store's own compaction at the retention in force; null where there are none. */
  proactive: { compact(): number } | null
  /** Sessions' escalations to Regent; retention is absolute, open ones included. */
  escalations: { pruneOlderThan(cutoffMs: number): number } | null
  /** The sessions Regent watches with no task and the messages it sent; a watch goes when it had no news since the cutoff. */
  regentSessions: { pruneOlderThan(cutoffMs: number): number } | null
  /** Journals of non-Claude chats not written within the retention lose their text. */
  journals: { trimUnusedSince(cutoffMs: number): Promise<number> } | null
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

export interface RetentionSweeper {
  start(): void
  stop(): void
  runOnce(): Promise<SweepReport>
}

/**
 * Enforces `dataRetentionDays` on what Apiary keeps of its own, strict mode or not. Every step is
 * isolated, and only counts are logged.
 */
export function createRetentionSweeper(deps: RetentionSweeperDeps): RetentionSweeper {
  let timer: unknown = null
  let running = false

  const steps = (cutoff: number): Record<SweepStep, (() => Promise<number>) | null> => ({
    missingDigests: deps.knowledge === null ? null : async () => deps.knowledge?.forgetMissing(deps.liveSessionIds()) ?? 0,
    oldDigests: deps.knowledge === null ? null : async () => deps.knowledge?.forgetOlderThan(cutoff) ?? 0,
    pastedImages: async () => deps.images.pruneOlderThan(cutoff, deps.referencedImages),
    scheduledLogs: async () => deps.scheduled.pruneFinished(cutoff),
    residentHistory: async () => deps.settings().residents
      .reduce((n, r) => n + deps.residentSpace.pruneHistoryOlderThan(r.id, cutoff), 0),
    residentProgramData: async () => deps.residentPrograms.pruneOlderThanDays(deps.settings().dataRetentionDays),
    slackAwaiting: deps.slackAwaiting === null ? null : async () => deps.slackAwaiting?.dropOlderThan(deps.now() - AWAITING_KEPT_MS) ?? 0,
    proactiveData: deps.proactive === null ? null : async () => deps.proactive?.compact() ?? 0,
    escalations: deps.escalations === null ? null : async () => deps.escalations?.pruneOlderThan(cutoff) ?? 0,
    regentSessions: deps.regentSessions === null ? null : async () => deps.regentSessions?.pruneOlderThan(cutoff) ?? 0,
    providerJournals: deps.journals === null ? null : async () => deps.journals?.trimUnusedSince(cutoff) ?? 0,
    orphanResidents: async () => (await deps.residentSpace.removeOrphans(
      deps.residentsDir, new Set(deps.settings().residents.map((r) => r.id)), deps.now() - ORPHAN_GRACE_MS,
    )).length,
  })

  const runOnce = async (): Promise<SweepReport> => {
    const cutoff = deps.now() - deps.settings().dataRetentionDays * RETENTION_DAY_MS
    const report = {} as SweepReport
    for (const [step, run] of Object.entries(steps(cutoff)) as [SweepStep, (() => Promise<number>) | null][]) {
      if (run === null) { report[step] = 'skipped'; continue }
      try {
        report[step] = await run()
      } catch (e) {
        report[step] = 'failed'
        log.warn('privacy', 'a retention step failed', { step, error: errorMessage(e) })
      }
    }
    log.info('privacy', 'retention sweep', report)
    return report
  }

  const schedule = (ms: number): void => {
    timer = deps.setTimer(() => {
      if (running) { schedule(SWEEP_EVERY_MS); return }
      running = true
      void runOnce().finally(() => {
        running = false
        if (timer !== null) schedule(SWEEP_EVERY_MS)
      })
    }, ms)
  }

  return {
    start: () => { if (timer === null) schedule(FIRST_SWEEP_MS) },
    stop: () => {
      if (timer !== null) deps.clearTimer(timer)
      timer = null
    },
    runOnce,
  }
}
