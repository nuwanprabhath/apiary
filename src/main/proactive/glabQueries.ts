export interface JobNow {
  id: number
  name: string
  status: string
  stage: string
  queuedMs: number | null
  runMs: number | null
  tags: string[]
  manual: boolean
  userName: string | null
  pipelineId: number
  retried: boolean
  /** When it began waiting for a runner (queued_at, else created), or null. */
  queuedAt: number | null
}

export interface PipelineNow {
  project: string
  id: number
  status: string
  ref: string
  createdAt: number
  finishedAt: number | null
  jobs: JobNow[]
}

const PIPELINE_FRAGMENT = 'fragment P on Pipeline { id status ref createdAt finishedAt user { username } jobs(first: 100) { nodes { id name status stage { name } queuedDuration duration tags manualJob retried queuedAt createdAt startedAt finishedAt pipeline { id } } } }'

/** One aliased `pN: pipeline(id: …)` per watched pipeline, so a project costs one call. */
export function pipelinesQuery(ids: number[]): string {
  const fields = ids.map((id, i) => `p${String(i)}: pipeline(id: "gid://gitlab/Ci::Pipeline/${String(id)}") { ...P }`).join(' ')
  return `query($path: ID!) { project(fullPath: $path) { ${fields} } }\n${PIPELINE_FRAGMENT}`
}

export const pipelineErrorsQuery = (id: number): string =>
  `query($path: ID!) { project(fullPath: $path) { pipeline(id: "gid://gitlab/Ci::Pipeline/${String(id)}") { errorMessages { nodes { content } } } } }`

/** The messages of a `pipelineErrorsQuery` answer. */
export function pipelineErrorsOf(answer: unknown): string[] {
  const nodes = rec(rec(rec(rec(rec(answer)?.data)?.project)?.pipeline)?.errorMessages)?.nodes
  return Array.isArray(nodes) ? nodes.flatMap((n) => { const content = rec(n)?.content; return typeof content === 'string' ? [content] : [] }) : []
}

export function rec(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : null
}

/** The number after the last `/` of a GraphQL id, or a plain number. */
function numericId(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string') return null
  const n = Number(v.split('/').pop())
  return Number.isFinite(n) ? n : null
}

function ms(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : t
}

function seconds(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) : null
}

function lower(v: unknown): string | null {
  return typeof v === 'string' ? v.toLowerCase() : null
}

function userOf(v: unknown): string | null {
  const u = rec(v)
  return u !== null && typeof u.username === 'string' ? u.username : null
}

function tagStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []
}

function gqlJob(raw: unknown, fallbackPipeline: number, userName: string | null): JobNow | null {
  const j = rec(raw)
  if (j === null) return null
  const id = numericId(j.id)
  const status = lower(j.status)
  if (id === null || status === null || typeof j.name !== 'string') return null
  const stage = rec(j.stage)
  return {
    id, name: j.name, status, stage: typeof stage?.name === 'string' ? stage.name : '',
    queuedMs: seconds(j.queuedDuration), runMs: seconds(j.duration), tags: tagStrings(j.tags),
    manual: j.manualJob === true, userName, pipelineId: numericId(rec(j.pipeline)?.id) ?? fallbackPipeline,
    retried: j.retried === true, queuedAt: ms(j.queuedAt) ?? ms(j.createdAt),
  }
}

/** A GraphQL `Pipeline` node (ids are gids, statuses upper case, durations in seconds). */
export function toPipelineNow(project: string, node: unknown): PipelineNow | null {
  const p = rec(node)
  if (p === null) return null
  const id = numericId(p.id)
  const status = lower(p.status)
  const createdAt = ms(p.createdAt)
  if (id === null || status === null || createdAt === null) return null
  const userName = userOf(p.user)
  const nodes = rec(p.jobs)?.nodes
  const jobs = Array.isArray(nodes) ? nodes.flatMap((n) => gqlJob(n, id, userName) ?? []) : []
  return { project, id, status, ref: typeof p.ref === 'string' ? p.ref : '', createdAt, finishedAt: ms(p.finishedAt), jobs }
}

/** A REST job: `/projects/:id/jobs/:jobId` or an element of a pipeline's job list. */
export function restJob(raw: unknown, fallbackPipeline = 0): JobNow | null {
  const j = rec(raw)
  if (j === null) return null
  const id = numericId(j.id)
  const status = lower(j.status)
  if (id === null || status === null || typeof j.name !== 'string') return null
  return {
    id, name: j.name, status, stage: typeof j.stage === 'string' ? j.stage : '',
    queuedMs: seconds(j.queued_duration), runMs: seconds(j.duration), tags: tagStrings(j.tag_list),
    manual: j.when === 'manual' || status === 'manual', userName: userOf(j.user),
    pipelineId: numericId(rec(j.pipeline)?.id) ?? fallbackPipeline, retried: j.retried === true,
    queuedAt: ms(j.queued_at) ?? ms(j.created_at),
  }
}

/** The REST twin of `toPipelineNow`: a pipeline object and its jobs list. */
export function fromRest(project: string, pipeline: unknown, jobs: unknown): PipelineNow | null {
  const p = rec(pipeline)
  if (p === null) return null
  const id = numericId(p.id)
  const status = lower(p.status)
  const createdAt = ms(p.created_at)
  if (id === null || status === null || createdAt === null) return null
  const list = Array.isArray(jobs) ? jobs.flatMap((j) => restJob(j, id) ?? []) : []
  return { project, id, status, ref: typeof p.ref === 'string' ? p.ref : '', createdAt, finishedAt: ms(p.finished_at), jobs: list }
}
