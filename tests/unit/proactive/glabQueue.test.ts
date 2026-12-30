import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CodeCipher } from '../../../src/main/fs/codeCipher'
import { log } from '../../../src/main/log/logger'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { GlabQueue, type GlabExec } from '../../../src/main/proactive/glabQueue'
import { GITLAB_READ_EXAMPLES } from '@shared/gitlabReads'
import { fixture } from './gitlabFixtures'

interface Call { bin: string; args: string[]; env?: Record<string, string>; timeoutMs?: number; release: (stdout: string) => void }

const TOKEN_ENV = async (): Promise<Record<string, string>> => ({ GITLAB_TOKEN: 'agent' })

function harness(maxProcs?: number, readEnv: () => Promise<Record<string, string>> = TOKEN_ENV) {
  const calls: Call[] = []
  let inFlight = 0
  let peak = 0
  const exec: GlabExec = (bin, args, o) => new Promise((resolve) => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    calls.push({ bin, args, env: o?.env, timeoutMs: o?.timeoutMs, release: (stdout) => { inFlight -= 1; resolve({ stdout }) } })
  })
  const queue = new GlabQueue({ exec, glabPath: '/bin/glab', maxProcs, readEnv })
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
  it('get refuses a path outside the allowlist, method tricks and path climbing', async () => {
    const h = harness()
    const bad = ['/projects/', '/projects/1/variables', '/user', '/projects/1/pipelines/2/retry', '/projects/1/jobs/2 -X POST', '/projects/1/jobs/2?x=1 --method DELETE', '/projects/1/jobs/2 --field a=b', '/projects/1/jobs/../../user', '/projects/1/jobs/%2e%2E/x', '/projects/%2E%2e/jobs/2', '/projects/g/p/runners', '/projects/g%2F../runners', '/projects/%252e%252e/runners', '/projects/g%2Fp%2F/runners', '/projects/g%20p/runners']
    for (const path of bad) {
      await expect(h.queue.get(path)).rejects.toThrow(/refused/)
      await expect(h.queue.agentGet(path)).rejects.toThrow(/refused/)
    }
    expect(h.calls).toHaveLength(0)
  })
  it('get accepts a numeric id or a project path of any depth with only %2F escaped, and merge request and pipeline-list reads', async () => {
    const h = harness()
    const paths = ['/projects/12/runners', '/projects/g%2Fp/runners', '/projects/g%2Fsub%2Fp/jobs/3', '/projects/12/pipelines', '/projects/12/merge_requests/9']
    for (const [i, path] of paths.entries()) {
      const p = h.queue.get(path)
      expect(h.call(i).args).toEqual(['api', path])
      h.call(i).release('[]')
      await p
    }
  })
  it('reads a runner and its jobs by id, and no other runners path', async () => {
    const h = harness()
    for (const [i, path] of ['/runners/42', '/runners/42/jobs?status=running&per_page=5'].entries()) {
      const p = h.queue.agentGet(path)
      await vi.waitFor(() => expect(h.calls).toHaveLength(i + 1))
      expect(h.call(i).args).toEqual(['api', path])
      h.call(i).release('[]')
      await p
    }
    for (const path of ['/runners', '/runners/all', '/runners/42/reset_authentication_token']) await expect(h.queue.agentGet(path)).rejects.toThrow(/refused/)
    expect(h.calls).toHaveLength(2)
  })
  it.each(GITLAB_READ_EXAMPLES.map((x) => x.replace(/ \(.*$/, '')))('runs what gitlab_read offers: %s', async (path) => {
    const h = harness()
    const p = h.queue.agentGet(path)
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    expect(h.call(0).args).toEqual(['api', path])
    h.call(0).release('[]')
    await p
  })
  it('a failed pipeline carries why GitLab rejected it, read under the same token; without a reason, or when that read fails, it is as it came', async () => {
    const h = harness()
    const failed = { id: 32, status: 'failed', yaml_errors: null, web_url: 'https://gitlab.com/g/sub/p/-/pipelines/32' }
    /** Reads the pipeline, answers glab with each of `outputs` in turn, and gives the answer and the calls made. */
    const read = async (...outputs: string[]): Promise<{ answer: unknown; args: string[][] }> => {
      const n = h.calls.length
      const p = h.queue.agentGet('/projects/g%2Fsub%2Fp/pipelines/32')
      for (const [i, out] of outputs.entries()) {
        await vi.waitFor(() => expect(h.calls).toHaveLength(n + i + 1))
        h.call(n + i).release(out)
      }
      return { answer: await p, args: h.calls.slice(n).map((c) => c.args) }
    }
    const said = (nodes: unknown[]): string => JSON.stringify({ data: { project: { pipeline: { errorMessages: { nodes } } } } })
    const raw = JSON.stringify(failed)
    const why = await read(raw, said([{ content: '`CLAUDE_MODEL` input: not allowed' }]))
    expect(why.answer).toEqual({ ...failed, error_messages: ['`CLAUDE_MODEL` input: not allowed'] })
    expect(why.args[1]?.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(why.args[1]?.at(-1)).toBe('path=g/sub/p')
    expect((await read(raw, said([]))).answer).toEqual(failed)
    expect((await read(raw, 'not json')).answer).toEqual(failed)
    expect((await read(JSON.stringify({ ...failed, status: 'success' }))).args).toHaveLength(1)
  })
  it('a job log comes back whole when part of it is asked for, else its last lines', async () => {
    const h = harness()
    const log = Array.from({ length: 400 }, (_, i) => `l${String(i)}`).join('\n')
    for (const [i, whole] of [true, false].entries()) {
      const p = h.queue.agentGet('/projects/1/jobs/2/trace', { whole })
      await vi.waitFor(() => expect(h.calls).toHaveLength(i + 1))
      h.call(i).release(log)
      expect(String(await p).includes('l0\n')).toBe(whole)
    }
  })
  it('a raw file comes back as its text, whatever it holds', async () => {
    const h = harness()
    const p = h.queue.agentGet('/projects/g%2Fp/repository/files/README.md/raw?ref=main')
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    h.call(0).release('# Title\nnot json')
    expect(await p).toBe('# Title\nnot json')
  })
  it('get runs under the maintainer login, agentGet under the read-only token', async () => {
    const h = harness()
    const a = h.queue.get('/projects/1/jobs/2')
    const b = h.queue.agentGet('/projects/1/jobs/3')
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
    expect(h.call(0).env).toBeUndefined()
    expect(h.call(1).env).toEqual({ GITLAB_TOKEN: 'agent' })
    h.call(0).release('[]')
    h.call(1).release('[]')
    await Promise.all([a, b])
  })
  it('agentGet asks for the token on each call, and with none set changes nothing', async () => {
    let token: Record<string, string> = {}
    const h = harness(undefined, async () => token)
    const first = h.queue.agentGet('/projects/1/jobs/3')
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    expect(h.call(0).env).toBeUndefined()
    h.call(0).release('[]')
    await first
    token = { GITLAB_TOKEN: 'set later' }
    const second = h.queue.agentGet('/projects/1/jobs/4')
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
    expect(h.call(1).env).toEqual({ GITLAB_TOKEN: 'set later' })
    h.call(1).release('[]')
    await second
  })
  it('agentGet runs without the token env when the stored token cannot be decrypted', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const dir = mkdtempSync(join(tmpdir(), 'glab-token-'))
    const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
    const cipher: CodeCipher = { ready: async () => true, available: async () => true, encrypt: async (t) => t, decrypt: async () => { throw new Error('sealed by another build') } }
    const token = new AgentToken(store, cipher)
    await token.set('glpat-readonly-1234')
    const h = harness(undefined, () => token.env())
    const read = h.queue.agentGet('/projects/1/jobs/3')
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    expect(h.call(0).env).toBeUndefined()
    h.call(0).release('[]')
    await read
    warn.mockRestore()
  })
  it('ciJob runs glab ci retry under the plain env', async () => {
    const h = harness()
    const p = h.queue.ciJob('retry', 'g/p', 7)
    expect(h.call(0).args).toEqual(['ci', 'retry', '7', '-R', 'g/p'])
    expect(h.call(0).env).toBeUndefined()
    h.call(0).release('done')
    expect(await p).toBe('done')
  })
  it('remembers the jobs it retried itself, a bounded set', async () => {
    const h = harness(1000)
    expect(h.queue.isOwnRetry('g/p', 7)).toBe(false)
    const first = h.queue.ciJob('retry', 'g/p', 7)
    h.call(0).release('')
    await first
    expect(h.queue.isOwnRetry('g/p', 7)).toBe(true)
    expect(h.queue.isOwnRetry('g/other', 7)).toBe(false)
    for (let i = 0; i < 200; i++) {
      const p = h.queue.ciJob('retry', 'g/p', 1000 + i)
      h.call(i + 1).release('')
      await p
    }
    expect(h.queue.isOwnRetry('g/p', 7)).toBe(false)
    expect(h.queue.isOwnRetry('g/p', 1199)).toBe(true)
  })
  it('a cancel is not remembered as a retry', async () => {
    const h = harness()
    const p = h.queue.ciJob('cancel', 'g/p', 9)
    h.call(0).release('')
    await p
    expect(h.queue.isOwnRetry('g/p', 9)).toBe(false)
  })
  it('hands a freed slot straight to the waiter, so a caller arriving at once cannot make a third', async () => {
    const h = harness()
    const first = ['/projects/1/jobs/1', '/projects/1/jobs/2', '/projects/1/jobs/3'].map((p) => h.queue.get(p))
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
    h.call(0).release('[]')
    const late: Array<Promise<unknown>> = []
    for (let i = 0; i < 12; i++) {
      await Promise.resolve()
      late.push(h.queue.get(`/projects/1/jobs/${String(10 + i)}`))
    }
    await vi.waitFor(() => expect(h.calls.length).toBeGreaterThanOrEqual(3))
    expect(h.peak()).toBe(2)
    for (let i = 1; i < 15; i++) {
      await vi.waitFor(() => expect(h.calls.length).toBeGreaterThan(i))
      h.call(i).release('[]')
    }
    await Promise.all([...first, ...late])
    expect(h.peak()).toBe(2)
  })
  it('gives polls 30 s, reads 15 s and ciJob 30 s', async () => {
    const h = harness(10)
    const g = h.queue.pipelines('g/p', [1])
    const r = h.queue.get('/projects/1/jobs/2')
    const c = h.queue.ciJob('cancel', 'g/p', 2)
    await vi.waitFor(() => expect(h.calls).toHaveLength(3))
    const timeout = (first: string): number | undefined => h.calls.find((x) => x.args[0] === first)?.timeoutMs
    expect(timeout('api')).toBe(15_000)
    expect(timeout('ci')).toBe(30_000)
    expect(h.calls.find((x) => x.args[1] === 'graphql')?.timeoutMs).toBe(30_000)
    h.calls.forEach((x) => x.release('{}'))
    await Promise.all([g, r, c])
  })
  it('an answer whose project is not an object is no pipelines, not characters', async () => {
    const h = harness()
    const p = h.queue.pipelines('g/p', [1])
    await vi.waitFor(() => expect(h.calls).toHaveLength(1))
    h.call(0).release('{"data":{"project":"abcdef"}}')
    expect(await p).toEqual([])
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

