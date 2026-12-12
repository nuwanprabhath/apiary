import type { Baseline } from './baselines'
import type { JobNow, PipelineNow } from './glabQueries'

export const NO_HISTORY_STUCK_MS = 15 * 60_000

export interface Detected {
  kind: 'pipelineStuck' | 'pipelineOverrun' | 'pipelineBlocked' | 'pipelineFailed' | 'pipelineFinished'
  job?: JobNow
  facts: Record<string, string | number | boolean>
}

const ENDED = ['success', 'failed', 'canceled', 'skipped']
const min = (ms: number): number => Math.round(ms / 60_000)

/** What changed between two looks at a pipeline; each anomaly fires once, on the change. */
export function detect(
  prev: PipelineNow | null,
  now: PipelineNow,
  base: (job: string) => Baseline | null,
  runnersOnline: (job: JobNow) => boolean | null,
  nowMs: number,
): Detected[] {
  const out: Detected[] = []
  const was = (id: number): JobNow | undefined => prev?.jobs.find((j) => j.id === id)
  for (const job of now.jobs) {
    const b = base(job.name)
    if (job.status === 'pending' && job.queuedMs !== null) {
      const limit = b?.p90QueueMs ?? NO_HISTORY_STUCK_MS
      if (job.queuedMs >= limit && (was(job.id)?.queuedMs ?? 0) < limit) {
        const online = runnersOnline(job)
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
  const manual = now.jobs.find((j) => j.manual && j.status === 'manual')
  if (manual !== undefined && now.status === 'manual' && prev?.status !== 'manual') {
    out.push({ kind: 'pipelineBlocked', job: manual, facts: { job: manual.name, stage: manual.stage } })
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
