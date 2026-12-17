import { describe, expect, it } from 'vitest'
import { detect } from '../../../src/main/proactive/anomalies'
import { pipelinesQuery, toPipelineNow } from '../../../src/main/proactive/glabQueries'
import { firstJob, fixture, loadPipeline } from './gitlabFixtures'

const base = () => ({ p90QueueMs: 120_000, medianRunMs: 600_000, at: 0 })

describe('pipeline anomalies', () => {
  it('a job queued past its p90 with no matching online runner is stuck, with the runner fact', () => {
    const now = loadPipeline('stuck')
    const d = detect(null, now, base, () => false, now.createdAt + 3_600_000)
    expect(d.find((x) => x.kind === 'pipelineStuck')?.facts).toMatchObject({ runnerOnline: false })
  })
  it('with no history, stuck means 15 minutes queued', () => {
    const now = loadPipeline('stuck')
    expect(detect(null, now, () => null, () => null, now.createdAt).some((x) => x.kind === 'pipelineStuck')).toBe(true)
  })
  describe('normal queueing', () => {
    const zero = () => ({ p90QueueMs: 0, medianRunMs: 600_000, at: 0 })
    const pending = (queuedMs: number) => {
      const p = loadPipeline('stuck')
      return { p, now: { ...p, jobs: [{ ...firstJob(p), status: 'pending', queuedMs }] } }
    }
    const stuck = (queuedMs: number, online: boolean | null, b = zero) => {
      const { p, now } = pending(queuedMs)
      return detect(null, now, b, () => online, p.createdAt).some((x) => x.kind === 'pipelineStuck')
    }
    it('a p90 of zero never fires after one minute: the limit is at least five', () => {
      expect(stuck(60_000, false)).toBe(false)
      expect(stuck(6 * 60_000, false)).toBe(true)
    })
    it('with a matching runner online the limit is raised to fifteen minutes', () => {
      expect(stuck(6 * 60_000, true)).toBe(false)
      expect(stuck(16 * 60_000, true)).toBe(true)
    })
  })
  it('a job running more than twice its median overruns, once', () => {
    const p = loadPipeline('release-board-failed')
    const job = { ...firstJob(p), status: 'running', runMs: 1_300_000 }
    const before = { ...p, status: 'running', finishedAt: null, jobs: [{ ...job, runMs: 1_100_000 }] }
    const now = { ...before, jobs: [job] }
    expect(detect(before, now, base, () => null, p.createdAt).map((x) => x.kind)).toEqual(['pipelineOverrun'])
    expect(detect(now, now, base, () => null, p.createdAt)).toEqual([])
    expect(detect(null, now, () => null, () => null, p.createdAt)).toEqual([])
  })
  it('a manual job holding later stages blocks, once', () => {
    const p = loadPipeline('release-board-failed')
    const manual = { ...firstJob(p), status: 'manual', manual: true, stage: 'deploy' }
    const later = { ...firstJob(p), id: firstJob(p).id + 1, status: 'created', manual: false, stage: 'release' }
    const now = { ...p, status: 'manual', finishedAt: null, jobs: [manual, later] }
    const d = detect({ ...now, status: 'running' }, now, base, () => null, p.createdAt)
    expect(d).toEqual([expect.objectContaining({ kind: 'pipelineBlocked', facts: { job: manual.name, stage: 'deploy', jobs: manual.name } })])
    expect(detect(now, now, base, () => null, p.createdAt)).toEqual([])
  })
  it('every manual job is named, comma-joined', () => {
    const p = loadPipeline('release-board-failed')
    const a = { ...firstJob(p), status: 'manual', manual: true, stage: 'deploy', name: 'deploy-a' }
    const b = { ...a, id: a.id + 1, name: 'deploy-b' }
    const later = { ...a, id: a.id + 2, status: 'created', manual: false, stage: 'release', name: 'rel' }
    const now = { ...p, status: 'manual', finishedAt: null, jobs: [a, b, later] }
    const d = detect({ ...now, status: 'running' }, now, base, () => null, p.createdAt)
    expect(d[0]?.facts).toMatchObject({ job: 'deploy-a', jobs: 'deploy-a,deploy-b' })
  })
  it('a manual job with nothing after it blocks nothing', () => {
    const p = loadPipeline('release-board-failed')
    const manual = { ...firstJob(p), status: 'manual', manual: true, stage: 'deploy' }
    const done = { ...firstJob(p), id: manual.id + 1, status: 'success', manual: false, stage: 'build' }
    const now = { ...p, status: 'manual', finishedAt: null, jobs: [manual, done] }
    expect(detect({ ...now, status: 'running' }, now, base, () => null, p.createdAt)).toEqual([])
  })
  it('a pending job whose queued time GitLab has not filled is measured from when it was queued', () => {
    const p = loadPipeline('stuck')
    const job = { ...firstJob(p), status: 'pending', queuedMs: null, queuedAt: p.createdAt, tags: [] }
    const now = { ...p, jobs: [job] }
    const d = detect(null, now, base, () => null, p.createdAt + 3_600_000)
    expect(d.map((x) => x.kind)).toEqual(['pipelineStuck'])
    expect(d[0]?.facts).toMatchObject({ queuedMin: 60, limitMin: 5 })
    expect(detect(null, now, base, () => null, p.createdAt + 60_000)).toEqual([])
    const noStamp = { ...now, jobs: [{ ...job, queuedAt: null }] }
    expect(detect(null, noStamp, base, () => null, p.createdAt + 3_600_000).map((x) => x.kind)).toEqual(['pipelineStuck'])
  })
  it('failed and finished fire once, on the change', () => {
    const failed = loadPipeline('release-board-failed')
    const running = { ...failed, status: 'running', finishedAt: null }
    expect(detect(running, failed, base, () => null, failed.finishedAt ?? 0).map((x) => x.kind)).toEqual(expect.arrayContaining(['pipelineFailed', 'pipelineFinished']))
    expect(detect(failed, failed, base, () => null, failed.finishedAt ?? 0)).toEqual([])
  })
})

describe('GraphQL conversion', () => {
  const recorded = fixture('graphql-pipelines') as { data: { project: Record<string, unknown> } }
  it('converts the recorded answer: lower-case status, bridge and build ids, null tags, seconds to ms', () => {
    const p = toPipelineNow('g/p', recorded.data.project.p0)
    expect(p).toMatchObject({ id: 3181677892, status: 'failed', ref: 'dev/1.0.13' })
    const bridge = p?.jobs.find((j) => j.name === 'cypress-offline-node-2')
    expect(bridge).toMatchObject({ id: 18863283591, status: 'success', tags: [], queuedMs: 355, runMs: 1_299_000, manual: false })
    expect(p?.jobs.find((j) => j.id === 18852922940)?.pipelineId).toBe(3181677892)
  })
  it('the query is one aliased pipeline per id behind one fragment', () => {
    const q = pipelinesQuery([3181677892, 3188134984])
    expect(q).toContain('p0: pipeline(id: "gid://gitlab/Ci::Pipeline/3181677892") { ...P }')
    expect(q).toContain('p1: pipeline(id: "gid://gitlab/Ci::Pipeline/3188134984") { ...P }')
    expect(q.match(/fragment P on Pipeline/g)).toHaveLength(1)
  })
  it('refuses what is not a pipeline', () => {
    expect(toPipelineNow('g/p', null)).toBeNull()
    expect(toPipelineNow('g/p', { id: 'x' })).toBeNull()
  })
})
