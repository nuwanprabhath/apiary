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
    expect(d).toEqual([expect.objectContaining({ kind: 'pipelineBlocked', facts: { job: manual.name, stage: 'deploy' } })])
    expect(detect(now, now, base, () => null, p.createdAt)).toEqual([])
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
