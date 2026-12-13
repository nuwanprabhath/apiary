import { randomUUID } from 'node:crypto'
import type { ActionEvent, Signal, SubjectRef } from '@shared/domain/proactive'
import { subjectKey } from '@shared/domain/proactive'
import { errorMessage } from '@shared/errors'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import { detect, NO_HISTORY_STUCK_MS, withQueuedFor, type Detected } from '../anomalies'
import type { Baselines } from '../baselines'
import { restJob, type JobNow, type PipelineNow } from '../glabQueries'
import type { SignalSink } from '../ports'

export const DUE_TODAY_MS = 2 * 60_000
export const OTHER_MS = 10 * 60_000
const BACKOFF_START_MS = 60_000
const BACKOFF_MAX_MS = 10 * 60_000
const RUNNERS_TTL_MS = 2 * 60_000
const LOOP_MS = 30_000

export interface PipelineSource {
  pipelines(project: string, ids: number[]): Promise<PipelineNow[] | null>
  get(path: string): Promise<unknown>
}

export interface PipelinesDeps {
  queue: PipelineSource
  baselines: Baselines
  sink: SignalSink
  onUserAction: (e: ActionEvent) => void
  owner: () => string | null
  /** How often the watcher loops; 30 s unless a test sets it. */
  loopMs?: number
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  allowed: () => boolean
  isOwnRetry: (project: string, jobId: number) => boolean
}

interface Item {
  subject: SubjectRef
  dueToday: boolean
  nextAt: number
  failures: number
  unknown: boolean
  last: PipelineNow | null
}

const SIGNAL_KINDS: Record<Detected['kind'], Signal['kind']> = {
  pipelineStuck: 'pipelineStuck', pipelineOverrun: 'pipelineOverrun', pipelineBlocked: 'pipelineBlocked',
  pipelineFailed: 'pipelineFailed', pipelineFinished: 'pipelineFinished',
}

function projectOf(s: SubjectRef): string | null {
  return s.type === 'pipeline' || s.type === 'schedule' ? s.project : null
}

/** Watches pipelines (and the latest run of a schedule): one batched call per project per poll. */
export class PipelinesWatcher {
  private readonly items = new Map<string, Item>()
  private timer: unknown = null
  /** Invalidated by: age over RUNNERS_TTL_MS, per project. */
  private readonly runners = new Map<string, { at: number; list: unknown[] }>()

  constructor(private readonly d: PipelinesDeps) {}

  watch(subject: SubjectRef, dueToday: boolean): void {
    if (projectOf(subject) === null) return
    const key = subjectKey(subject)
    const have = this.items.get(key)
    if (have !== undefined) { have.dueToday = dueToday; return }
    this.items.set(key, { subject, dueToday, nextAt: this.d.now(), failures: 0, unknown: false, last: null })
    this.arm()
  }

  unwatch(subject: SubjectRef): void {
    this.items.delete(subjectKey(subject))
    if (this.items.size === 0 && this.timer !== null) {
      this.d.clearTimer(this.timer)
      this.timer = null
    }
  }

  private arm(): void {
    if (this.timer !== null) return
    this.timer = this.d.setTimer(() => {
      this.timer = null
      fireAndForget(this.tick().finally(() => { if (this.items.size > 0) this.arm() }), 'proactive')
    }, this.d.loopMs ?? LOOP_MS)
  }

  tick(): Promise<void> {
    return this.poll(false)
  }

  /** After a sleep: polls every project once; only changes from the state before the sleep are emitted. */
  settle(): Promise<void> {
    return this.poll(true)
  }

  private async poll(all: boolean): Promise<void> {
    if (!this.d.allowed()) return
    const now = this.d.now()
    const due = [...this.items.values()].filter((i) => all || i.nextAt <= now)
    const byProject = new Map<string, Item[]>()
    for (const item of due) {
      const p = projectOf(item.subject)
      if (p !== null) byProject.set(p, [...(byProject.get(p) ?? []), item])
    }
    const schedules = new Map<string, Promise<number | null>>()
    await Promise.all([...byProject].map(([project, items]) => this.pollProject(project, items, schedules)))
  }

  private latestOfSchedule(project: string, id: number, cache: Map<string, Promise<number | null>>): Promise<number | null> {
    const key = `${project}:${String(id)}`
    let p = cache.get(key)
    if (p === undefined) {
      p = this.d.queue.get(`/projects/${encodeURIComponent(project)}/pipeline_schedules/${String(id)}/pipelines?per_page=1&sort=desc`)
        .then((r) => {
          const first: unknown = Array.isArray(r) ? r[0] : null
          const pid = typeof first === 'object' && first !== null && 'id' in first ? first.id : null
          return typeof pid === 'number' ? pid : null
        })
      cache.set(key, p)
    }
    return p
  }

  private async pollProject(project: string, items: Item[], schedules: Map<string, Promise<number | null>>): Promise<void> {
    if (!this.d.allowed()) return
    const wanted: Array<{ item: Item; id: number }> = []
    for (const item of items) {
      const s = item.subject
      try {
        const id = s.type === 'pipeline' ? s.id : s.type === 'schedule' ? await this.latestOfSchedule(project, s.id, schedules) : null
        if (id === null) item.nextAt = this.d.now() + this.interval(item)
        else wanted.push({ item, id })
      } catch (e) {
        log.warn('proactive', 'schedule lookup failed', { project, error: errorMessage(e) })
        this.failed(item, this.d.now())
      }
    }
    if (wanted.length === 0) return
    try {
      const found = await this.d.queue.pipelines(project, [...new Set(wanted.map((w) => w.id))])
      if (found === null) return
      const now = this.d.now()
      for (const { item, id } of wanted) {
        const pipeline = found.find((p) => p.id === id)
        if (pipeline === undefined) this.failed(item, now)
        else await this.apply(item, pipeline, now)
      }
    } catch (e) {
      log.warn('proactive', 'pipeline poll failed', { project, error: errorMessage(e) })
      for (const { item } of wanted) this.failed(item, this.d.now())
    }
  }

  private interval(item: Item): number {
    return item.dueToday ? DUE_TODAY_MS : OTHER_MS
  }

  private failed(item: Item, now: number): void {
    item.failures += 1
    item.nextAt = now + Math.min(BACKOFF_START_MS * 2 ** (item.failures - 1), BACKOFF_MAX_MS)
    if (item.unknown) return
    item.unknown = true
    if (item.dueToday) this.emit(item.subject, 'goalItemChanged', { unknown: true }, now)
  }

  private async apply(item: Item, pipeline: PipelineNow, now: number): Promise<void> {
    item.failures = 0
    item.unknown = false
    item.nextAt = now + this.interval(item)
    const prev = item.last
    item.last = withQueuedFor(pipeline, now)
    const project = pipeline.project
    await this.userRetries(prev, pipeline, now)
    await this.warmBaselines(project, pipeline)
    const online = await this.runnersFor(project, item.last)
    const found = detect(prev, pipeline, (job) => this.d.baselines.get(project, job), (job) => online(job), now)
    const subject: SubjectRef = { type: 'pipeline', project, id: pipeline.id }
    for (const f of found) this.emit(f.job === undefined ? subject : { type: 'job', project, id: f.job.id }, SIGNAL_KINDS[f.kind], f.facts, now)
  }

  /**
   * A new job with the name of an earlier retried one is only a candidate: the pipeline's user is its
   * creator, so the job's own user decides, and a retry Apiary made itself is never the person's.
   */
  private async userRetries(prev: PipelineNow | null, now: PipelineNow, at: number): Promise<void> {
    const owner = this.d.owner()
    if (prev === null || owner === null) return
    for (const job of now.jobs) {
      if (prev.jobs.some((j) => j.id === job.id)) continue
      const earlier = now.jobs.filter((j) => j.name === job.name && j.id < job.id && j.retried).sort((x, y) => y.id - x.id)[0]
      if (earlier === undefined || !prev.jobs.some((j) => j.id === earlier.id)) continue
      if (this.d.isOwnRetry(now.project, earlier.id)) continue
      if ((await this.jobUser(now.project, job.id)) !== owner) continue
      this.d.onUserAction({ id: randomUUID(), at, kind: 'jobRetried', subject: { type: 'job', project: now.project, id: job.id } })
    }
  }

  private async jobUser(project: string, jobId: number): Promise<string | null> {
    try {
      return restJob(await this.d.queue.get(`/projects/${encodeURIComponent(project)}/jobs/${String(jobId)}`))?.userName ?? null
    } catch (e) {
      log.warn('proactive', 'job lookup failed', { project, error: errorMessage(e) })
      return null
    }
  }

  private async warmBaselines(project: string, pipeline: PipelineNow): Promise<void> {
    const names = new Set(pipeline.jobs.filter((j) => j.status === 'pending' || j.status === 'running').map((j) => j.name))
    await Promise.all([...names].map(async (name) => {
      try {
        await this.d.baselines.warm(project, name)
      } catch (e) {
        log.warn('proactive', 'baseline load failed', { project, error: errorMessage(e) })
      }
    }))
  }

  /** Asks for online runners only when a pending job is already past its limit. */
  private async runnersFor(project: string, pipeline: PipelineNow): Promise<(job: JobNow) => boolean | null> {
    const late = pipeline.jobs.some((j) => j.status === 'pending' && (j.queuedMs ?? 0) >= (this.d.baselines.get(project, j.name)?.p90QueueMs ?? NO_HISTORY_STUCK_MS))
    if (!late) return () => null
    const list = await this.onlineRunners(project)
    if (list === null) return () => null
    return (job) => list.some((r) => {
      const rec = typeof r === 'object' && r !== null ? Object.fromEntries(Object.entries(r)) : {}
      if (rec.online === false) return false
      const tagList: unknown[] | null = Array.isArray(rec.tag_list) ? rec.tag_list : null
      return tagList === null || job.tags.every((t) => tagList.includes(t))
    })
  }

  private async onlineRunners(project: string): Promise<unknown[] | null> {
    const cached = this.runners.get(project)
    if (cached !== undefined && this.d.now() - cached.at < RUNNERS_TTL_MS) return cached.list
    try {
      const r = await this.d.queue.get(`/projects/${encodeURIComponent(project)}/runners?status=online`)
      const list: unknown[] = Array.isArray(r) ? r : []
      this.runners.set(project, { at: this.d.now(), list })
      return list
    } catch (e) {
      log.warn('proactive', 'runner lookup failed', { project, error: errorMessage(e) })
      return null
    }
  }

  private emit(subject: SubjectRef, kind: Signal['kind'], facts: Signal['facts'], at: number): void {
    const baseImportance = kind === 'goalItemChanged' ? 'important' : 'minor'
    this.d.sink({ id: randomUUID(), kind, at, subject, baseImportance, facts })
  }

}
