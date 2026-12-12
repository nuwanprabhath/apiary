import type { GlabRunner, PipelineReads } from './ports'
import { pipelinesQuery, restJob, toPipelineNow, type PipelineNow } from './glabQueries'

export type GlabExec = (bin: string, args: string[], o?: { env?: Record<string, string> }) => Promise<{ stdout: string }>

const ID = '(?:\\d+|[A-Za-z0-9_.%-]+)'
const QUERY_STRING = '(?:\\?[A-Za-z0-9_=&%.,\\[\\]-]*)?'
/** The only REST reads the feature makes. */
const READ_PATHS: RegExp[] = [
  new RegExp(`^/projects/${ID}/pipelines/\\d+(?:/jobs)?${QUERY_STRING}$`),
  new RegExp(`^/projects/${ID}/pipeline_schedules/\\d+/pipelines${QUERY_STRING}$`),
  new RegExp(`^/projects/${ID}/jobs(?:/\\d+)?${QUERY_STRING}$`),
  new RegExp(`^/projects/${ID}/runners${QUERY_STRING}$`),
]
const METHOD_TRICK = /(^|\s)-(X|-method|f|F|-field|-raw-field)\b/

interface Batch<T> {
  ids: number[]
  waiters: Array<{ resolve: (v: T) => void; reject: (e: unknown) => void }>
}

/** Every glab process the feature starts: at most `maxProcs` at once, one batched poll per project. */
export class GlabQueue implements GlabRunner, PipelineReads {
  private active = 0
  private readonly waiting: Array<() => void> = []
  private readonly pending = new Map<string, Batch<PipelineNow[] | null>>()
  private readonly running = new Set<string>()
  private readonly pendingGql = new Map<string, { project: string; query: string; vars: Record<string, string | number>; waiters: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> }>()
  private readonly maxProcs: number

  constructor(private readonly o: { exec: GlabExec; glabPath: string; maxProcs?: number; now?: () => number; readEnv?: Record<string, string> }) {
    this.maxProcs = o.maxProcs ?? 2
  }

  private async slot<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxProcs) await new Promise<void>((r) => this.waiting.push(r))
    this.active += 1
    try {
      return await run()
    } finally {
      this.active -= 1
      this.waiting.shift()?.()
    }
  }

  private readOpts(): { env?: Record<string, string> } | undefined {
    return this.o.readEnv === undefined ? undefined : { env: this.o.readEnv }
  }

  private async json(args: string[]): Promise<unknown> {
    const { stdout } = await this.slot(() => this.o.exec(this.o.glabPath, args, this.readOpts()))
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
      const result = await this.json(args)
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
      const data = (await this.json(args)) as { data?: { project?: Record<string, unknown> | null } } | null
      const nodes = data?.data?.project ?? {}
      const found = Object.values(nodes).flatMap((n) => toPipelineNow(project, n) ?? [])
      for (const w of batch.waiters) w.resolve(found)
    } catch (e) {
      for (const w of batch.waiters) w.reject(e)
    } finally {
      this.running.delete(project)
    }
  }

  get(path: string): Promise<unknown> {
    if (METHOD_TRICK.test(path) || !READ_PATHS.some((re) => re.test(path))) return Promise.reject(new Error(`glab read refused: ${path}`))
    return this.json(['api', path])
  }

  async ciJob(op: 'retry' | 'cancel', project: string, jobId: number): Promise<string> {
    const { stdout } = await this.slot(() => this.o.exec(this.o.glabPath, ['ci', op, String(jobId), '-R', project]))
    return stdout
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
