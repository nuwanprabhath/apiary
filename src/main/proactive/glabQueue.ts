import { GITLAB_PROJECT_SEGMENT } from '@shared/domain/proactive'
import { GITLAB_READ_SHAPES, isGitlabFileRead, isGitlabPipelineRead, isGitlabTraceRead } from '@shared/gitlabReads'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { GlabRunner, PipelineReads } from './ports'
import { pipelineErrorsOf, pipelineErrorsQuery, pipelinesQuery, rec, restJob, toPipelineNow, type PipelineNow } from './glabQueries'

export interface GlabExecOptions {
  env?: Record<string, string>
  timeoutMs?: number
}
export type GlabExec = (bin: string, args: string[], o?: GlabExecOptions) => Promise<{ stdout: string }>

const POLL_TIMEOUT_MS = 30_000
const READ_TIMEOUT_MS = 15_000
const CI_TIMEOUT_MS = 30_000
const OWN_RETRIES_KEPT = 200

const ID = GITLAB_PROJECT_SEGMENT
const QUERY_STRING = '(?:\\?[A-Za-z0-9_=&%.,\\[\\]-]*)?'
/** The only REST reads the feature makes: what `gitlab_read` offers, and the job list the watchers page through. */
const READ_PATHS: RegExp[] = [...GITLAB_READ_SHAPES.map((x) => x.path), `/projects/${ID}/jobs`].map((path) => new RegExp(`^${path}${QUERY_STRING}$`))
const TRACE_LINES = 300
const METHOD_TRICK = /(^|\s)-(X|-method|f|F|-field|-raw-field)\b/
const CLIMBING = /\.\.|%2e/i
const mayRead = (path: string): boolean => !METHOD_TRICK.test(path) && !CLIMBING.test(path) && READ_PATHS.some((re) => re.test(path))

interface Batch {
  ids: number[]
  waiters: Array<{ resolve: (v: PipelineNow[] | null) => void; reject: (e: unknown) => void }>
}

interface GqlBatch {
  project: string
  query: string
  vars: Record<string, string | number>
  waiters: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }>
}

/**
 * Every glab process the feature starts: at most `maxProcs` at once, one batched poll per project.
 * `get` reads under the maintainer's login; `agentGet` is the one that runs under the agents'
 * read-only token (`readEnv`), for Regent's `gitlab_read` tool.
 */
export class GlabQueue implements GlabRunner, PipelineReads {
  private active = 0
  private readonly waiting: Array<() => void> = []
  private readonly pending = new Map<string, Batch>()
  private readonly running = new Set<string>()
  private readonly pendingGql = new Map<string, GqlBatch>()
  /** Invalidated by: never stale, bounded to the last OWN_RETRIES_KEPT retries (oldest dropped). */
  private readonly ownRetries = new Set<string>()
  private readonly maxProcs: number

  constructor(private readonly o: { exec: GlabExec; glabPath: string; maxProcs?: number; now?: () => number; readEnv?: () => Promise<Record<string, string>> }) {
    this.maxProcs = o.maxProcs ?? 2
  }

  /** A freed slot goes straight to the first waiter, so nobody arriving in between can take it. */
  private async slot<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxProcs) await new Promise<void>((r) => this.waiting.push(r))
    else this.active += 1
    try {
      return await run()
    } finally {
      const next = this.waiting.shift()
      if (next === undefined) this.active -= 1
      else next()
    }
  }

  private async json(args: string[], timeoutMs: number, env?: Record<string, string>): Promise<unknown> {
    const { stdout } = await this.slot(() => this.o.exec(this.o.glabPath, args, env === undefined ? { timeoutMs } : { env, timeoutMs }))
    return JSON.parse(stdout) as unknown
  }

  /** Calls for the same project, query and variables in one tick share a process; a project still being polled answers `null`. */
  graphql(project: string, query: string, variables: Record<string, string | number>): Promise<unknown> {
    if (this.running.has(project)) return Promise.resolve(null)
    const key = JSON.stringify([project, query, variables])
    return new Promise((resolve, reject) => {
      const have = this.pendingGql.get(key)
      if (have !== undefined) { have.waiters.push({ resolve, reject }); return }
      this.pendingGql.set(key, { project, query, vars: variables, waiters: [{ resolve, reject }] })
      queueMicrotask(() => { void this.flushGql(key) })
    })
  }

  private async flushGql(key: string): Promise<void> {
    const entry = this.pendingGql.get(key)
    if (entry === undefined) return
    this.pendingGql.delete(key)
    if (this.running.has(entry.project)) { for (const w of entry.waiters) w.resolve(null); return }
    this.running.add(entry.project)
    try {
      const args = ['api', 'graphql', '-f', `query=${entry.query}`]
      for (const [k, v] of Object.entries(entry.vars)) args.push('-F', `${k}=${String(v)}`)
      const result = await this.json(args, POLL_TIMEOUT_MS)
      for (const w of entry.waiters) w.resolve(result)
    } catch (e) {
      for (const w of entry.waiters) w.reject(e)
    } finally {
      this.running.delete(entry.project)
    }
  }

  /** The current state of pipelines, one batched query per project per tick; `null` while that project's previous poll runs. */
  pipelines(project: string, ids: number[]): Promise<PipelineNow[] | null> {
    if (this.running.has(project)) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      let batch = this.pending.get(project)
      if (batch === undefined) {
        batch = { ids: [], waiters: [] }
        this.pending.set(project, batch)
        queueMicrotask(() => { void this.flushPipelines(project) })
      }
      for (const id of ids) if (!batch.ids.includes(id)) batch.ids.push(id)
      batch.waiters.push({ resolve, reject })
    })
  }

  private async flushPipelines(project: string): Promise<void> {
    const batch = this.pending.get(project)
    if (batch === undefined) return
    this.pending.delete(project)
    if (this.running.has(project)) { for (const w of batch.waiters) w.resolve(null); return }
    this.running.add(project)
    try {
      const args = ['api', 'graphql', '-f', `query=${pipelinesQuery(batch.ids)}`, '-F', `path=${project}`]
      const answer = rec(await this.json(args, POLL_TIMEOUT_MS))
      const nodes = rec(rec(answer?.data)?.project) ?? {}
      const found = Object.values(nodes).flatMap((n) => toPipelineNow(project, n) ?? [])
      for (const w of batch.waiters) w.resolve(found)
    } catch (e) {
      for (const w of batch.waiters) w.reject(e)
    } finally {
      this.running.delete(project)
    }
  }

  private read(path: string, env?: Record<string, string>): Promise<unknown> {
    if (!mayRead(path)) return Promise.reject(new Error(`glab read refused: ${path}`))
    return this.json(['api', path], READ_TIMEOUT_MS, env)
  }

  private async readText(path: string, env?: Record<string, string>): Promise<string> {
    if (!mayRead(path)) throw new Error(`glab read refused: ${path}`)
    const { stdout } = await this.slot(() => this.o.exec(this.o.glabPath, ['api', path], env === undefined ? { timeoutMs: READ_TIMEOUT_MS } : { env, timeoutMs: READ_TIMEOUT_MS }))
    return stdout
  }

  /** Only a job log's last lines come back, with a note that it was cut. */
  private async readTrace(path: string, env?: Record<string, string>): Promise<string> {
    const log = await this.readText(path, env)
    const lines = log.split('\n')
    return lines.length <= TRACE_LINES ? log : `[cut: the last ${String(TRACE_LINES)} of ${String(lines.length)} lines]\n${lines.slice(-TRACE_LINES).join('\n')}`
  }

  /** Regent's own reads, under the maintainer's login. */
  get(path: string): Promise<unknown> {
    return this.read(path)
  }

  /** Why GitLab made no jobs for a failed pipeline, which only GraphQL says (REST's `yaml_errors` is null then); the pipeline as it came when there is nothing to add. */
  private async withRejection(read: unknown, env?: Record<string, string>): Promise<unknown> {
    const pipeline = rec(read)
    const project = typeof pipeline?.web_url === 'string' ? /^https?:\/\/[^/]+\/(.+?)\/-\/pipelines\/\d+$/.exec(pipeline.web_url)?.[1] : undefined
    if (pipeline?.status !== 'failed' || typeof pipeline.id !== 'number' || project === undefined) return read
    try {
      const answer = await this.json(['api', 'graphql', '-f', `query=${pipelineErrorsQuery(pipeline.id)}`, '-F', `path=${project}`], READ_TIMEOUT_MS, env)
      const errors = pipelineErrorsOf(answer)
      return errors.length === 0 ? read : { ...pipeline, error_messages: errors }
    } catch (e) {
      log.info('proactive', 'could not read why a pipeline failed', { error: errorMessage(e).slice(0, 120) })
      return read
    }
  }

  /** The `gitlab_read` tool's reads, under the agents' read-only token. `whole`: all of a job log, not only its last lines. */
  async agentGet(path: string, o?: { whole: boolean }): Promise<unknown> {
    const env = await this.o.readEnv?.()
    const useEnv = env === undefined || Object.keys(env).length === 0 ? undefined : env
    if (isGitlabTraceRead(path)) return o?.whole === true ? this.readText(path, useEnv) : this.readTrace(path, useEnv)
    if (isGitlabFileRead(path)) return this.readText(path, useEnv)
    const read = await this.read(path, useEnv)
    return isGitlabPipelineRead(path) ? this.withRejection(read, useEnv) : read
  }

  async ciJob(op: 'retry' | 'cancel', project: string, jobId: number): Promise<string> {
    const { stdout } = await this.slot(() => this.o.exec(this.o.glabPath, ['ci', op, String(jobId), '-R', project], { timeoutMs: CI_TIMEOUT_MS }))
    if (op === 'retry') {
      this.ownRetries.add(`${project}\u0000${String(jobId)}`)
      if (this.ownRetries.size > OWN_RETRIES_KEPT) {
        const oldest = this.ownRetries.values().next()
        if (oldest.done !== true) this.ownRetries.delete(oldest.value)
      }
    }
    return stdout
  }

  /** True when Apiary itself retried this job (so the retry is not the person's). */
  isOwnRetry(project: string, jobId: number): boolean {
    return this.ownRetries.has(`${project}\u0000${String(jobId)}`)
  }

  async job(project: string, jobId: number): Promise<{ id: number; name: string; status: string; userName: string | null; pipelineId: number } | null> {
    const base = `/projects/${encodeURIComponent(project)}`
    const first = restJob(await this.get(`${base}/jobs/${String(jobId)}`))
    if (first === null) return null
    if (!first.retried) return first
    const list = await this.get(`${base}/pipelines/${String(first.pipelineId)}/jobs?include_retried=false&per_page=100`)
    const newest = Array.isArray(list) ? list.flatMap((j) => restJob(j, first.pipelineId) ?? []).filter((j) => j.name === first.name).sort((a, b) => b.id - a.id)[0] : undefined
    return newest ?? first
  }
}
