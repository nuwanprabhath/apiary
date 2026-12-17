import type { Baseline } from './baselines'
import type { JobNow, PipelineNow } from './glabQueries'

export const NO_HISTORY_STUCK_MS = 15 * 60_000
/** The least a job may queue before it counts as stuck, whatever its history says. */
const MIN_STUCK_MS = 5 * 60_000

export interface Detected {
  kind: 'pipelineStuck' | 'pipelineOverrun' | 'pipelineBlocked' | 'pipelineFailed' | 'pipelineFinished'
  job?: JobNow
  facts: Record<string, string | number | boolean>
}

const ENDED = ['success', 'failed', 'canceled', 'skipped']
const min = (ms: number): number => Math.round(ms / 60_000)

/** Pending jobs GitLab has not given a queued time yet are measured from when they were queued. */
export function withQueuedFor(p: PipelineNow, nowMs: number): PipelineNow {
  if (!p.jobs.some((j) => j.status === 'pending' && j.queuedMs === null)) return p
  return { ...p, jobs: p.jobs.map((j) => (j.status === 'pending' && j.queuedMs === null ? { ...j, queuedMs: Math.max(0, nowMs - (j.queuedAt ?? p.createdAt)) } : j)) }
}

/** What changed between two looks at a pipeline; each anomaly fires once, on the change. */
export function detect(
  prev: PipelineNow | null,
  now: PipelineNow,
  base: (job: string) => Baseline | null,
  runnersOnline: (job: JobNow) => boolean | null,
  nowMs: number,
): Detected[] {
  now = withQueuedFor(now, nowMs)
  const out: Detected[] = []
  const was = (id: number): JobNow | undefined => prev?.jobs.find((j) => j.id === id)
  for (const job of now.jobs) {
    const b = base(job.name)
    if (job.status === 'pending' && job.queuedMs !== null) {
      const online = runnersOnline(job)
      // A job whose history queues near zero still waits a while normally; a matching runner that is online is probably busy, not gone.
      const learned = Math.max(b?.p90QueueMs ?? NO_HISTORY_STUCK_MS, MIN_STUCK_MS)
      const limit = online === true ? Math.max(learned, NO_HISTORY_STUCK_MS) : learned
      if (job.queuedMs >= limit && (was(job.id)?.queuedMs ?? 0) < limit) {
        out.push({
          kind: 'pipelineStuck', job,
          facts: { job: job.name, queuedMin: min(job.queuedMs), limitMin: min(limit), ...(online === null ? {} : { runnerOnline: online }), tags: job.tags.join(',') },
        })
      }
    }
    if (job.status === 'running' && job.runMs !== null && b !== null && job.runMs > 2 * b.medianRunMs && (was(job.id)?.runMs ?? 0) <= 2 * b.medianRunMs) {
      out.push({ kind: 'pipelineOverrun', job, facts: { job: job.name, runMin: min(job.runMs), medianMin: min(b.medianRunMs) } })
    }
  }
  const manual = now.jobs.filter((j) => j.manual && j.status === 'manual')
  const first = manual[0]
  const holdsLater = first !== undefined && now.jobs.some((j) => (j.status === 'created' || j.status === 'manual') && j.stage !== first.stage)
  if (first !== undefined && holdsLater && now.status === 'manual' && prev?.status !== 'manual') {
    out.push({ kind: 'pipelineBlocked', job: first, facts: { job: first.name, stage: first.stage, jobs: manual.map((j) => j.name).join(',') } })
  }
  const finished = ENDED.includes(now.status) && prev !== null && !ENDED.includes(prev.status)
  if (finished && now.status === 'failed') {
    out.push({ kind: 'pipelineFailed', facts: { pipeline: now.id, failedJobs: now.jobs.filter((j) => j.status === 'failed' && !j.retried).length } })
  }
  if (finished) {
    out.push({ kind: 'pipelineFinished', facts: { pipeline: now.id, status: now.status, minutes: min((now.finishedAt ?? nowMs) - now.createdAt) } })
  }
  return out
}
