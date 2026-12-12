import { describe, expect, it, vi } from 'vitest'
import { GlabQueue, type GlabExec } from '../../../src/main/proactive/glabQueue'
import { fixture } from './gitlabFixtures'

interface Call { bin: string; args: string[]; env?: Record<string, string>; release: (stdout: string) => void }

function harness(maxProcs?: number) {
  const calls: Call[] = []
  let inFlight = 0
  let peak = 0
  const exec: GlabExec = (bin, args, o) => new Promise((resolve) => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    calls.push({ bin, args, env: o?.env, release: (stdout) => { inFlight -= 1; resolve({ stdout }) } })
  })
  const queue = new GlabQueue({ exec, glabPath: '/bin/glab', maxProcs, readEnv: { GITLAB_TOKEN: 'agent' } })
  const call = (i: number): Call => {
    const c = calls[i]
    if (c === undefined) throw new Error(`no call ${String(i)}`)
    return c
  }
  return { calls, queue, peak: () => peak, call }
}

const answer = JSON.stringify({ data: { project: { p0: (fixture('graphql-pipelines') as { data: { project: { p0: unknown } } }).data.project.p0 } } })

describe('GlabQueue', () => {
  it('three graphql calls for one project in one tick are one process', async () => {
    const h = harness()
    const all = Promise.all([1, 2, 3].map(() => h.queue.graphql('g/p', 'query', { path: 'g/p' })))
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(1)
    h.call(0).release('{"ok":1}')
    expect(await all).toEqual([{ ok: 1 }, { ok: 1 }, { ok: 1 }])
  })
  it('pipelines of one project in one tick are one query, and come back converted', async () => {
    const h = harness()
    const a = h.queue.pipelines('g/p', [3181677892])
    const b = h.queue.pipelines('g/p', [3188134984])
    await Promise.resolve()
    await Promise.resolve()
    expect(h.calls).toHaveLength(1)
    expect(h.call(0).args.join(' ')).toContain('p1: pipeline')
    h.call(0).release(answer)
    expect((await a)?.[0]?.status).toBe('failed')
    expect(await b).toHaveLength(1)
  })
  it('never has more than 2 processes in flight across five projects', async () => {
    const h = harness()
    const polls = ['a/1', 'a/2', 'a/3', 'a/4', 'a/5'].map((p) => h.queue.pipelines(p, [1]))
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
    for (let done = 0; done < 5; done++) {
      await vi.waitFor(() => expect(h.calls.length).toBeGreaterThan(done))
      h.call(done).release('{}')
    }
    await Promise.all(polls)
    expect(h.peak()).toBe(2)
  })
  it('get runs glab api with no method flag', async () => {
    const h = harness()
    const p = h.queue.get('/projects/1/pipelines/2/jobs')
    expect(h.call(0).args).toEqual(['api', '/projects/1/pipelines/2/jobs'])
    h.call(0).release('[]')
    expect(await p).toEqual([])
  })
  it('get refuses a path outside the allowlist and method tricks', async () => {
    const h = harness()
    for (const path of ['/projects/1', '/user', '/projects/1/pipelines/2/retry', '/projects/1/jobs/2 -X POST', '/projects/1/jobs/2?x=1 --method DELETE', '/projects/1/jobs/2 --field a=b']) {
      await expect(h.queue.get(path)).rejects.toThrow(/refused/)
    }
    expect(h.calls).toHaveLength(0)
  })
  it('ciJob runs glab ci retry under the plain env', async () => {
    const h = harness()
    const p = h.queue.ciJob('retry', 'g/p', 7)
    expect(h.call(0).args).toEqual(['ci', 'retry', '7', '-R', 'g/p'])
    expect(h.call(0).env).toBeUndefined()
    h.call(0).release('done')
    expect(await p).toBe('done')
  })
  it('a poll of a project whose previous poll is still running is skipped', async () => {
    const h = harness()
    const first = h.queue.pipelines('g/p', [1])
    await Promise.resolve()
    await Promise.resolve()
    expect(await h.queue.pipelines('g/p', [1])).toBeNull()
    h.call(0).release('{}')
    await first
  })
  it('job follows a retried job to the newest of its name', async () => {
    const h = harness()
    const p = h.queue.job('g/p', 5)
    h.call(0).release(JSON.stringify({ id: 5, name: 'build', status: 'failed', retried: true, pipeline: { id: 9 } }))
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
    expect(h.call(1).args[1]).toContain('/pipelines/9/jobs?include_retried=false')
    h.call(1).release(JSON.stringify([{ id: 8, name: 'build', status: 'running', user: { username: 'me' } }, { id: 6, name: 'other', status: 'success' }]))
    expect(await p).toMatchObject({ id: 8, userName: 'me' })
  })
})

