import { homedir } from 'node:os'
import { isRecord } from '@shared/guards'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import type { ForgeItemDetails, ForgePipelineDetails, ForgePipelineJobs, ForgeRef, ForgeRefDetails, ForgeRefState } from '@shared/domain/forgeRef'
import { createExec } from '../exec/run'
import { log } from '../log/logger'

type ForgeExec = (file: string, args: string[], cwd: string) => Promise<string>

/** The `glab`/`gh` runner the app builds a `ForgeRefDetailsCache` with. */
export function createForgeExec(): ForgeExec {
  return createExec({ timeoutMs: 8000, maxBuffer: 2 * 1024 * 1024, scope: 'mr-status' })
}

const REF_SUMMARY_CHARS = 280
const FRESH_MS = 60 * 1000
const FAILED_MS = 20 * 1000

const nonEmptyText = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const names = (v: unknown, key: string): string[] =>
  (Array.isArray(v) ? v.flatMap((x: unknown) => (isRecord(x) && nonEmptyText(x[key]) !== null ? [String(x[key])] : [])) : [])
const time = (v: unknown): number | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t }
const countOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** The opening of a markdown description as one plain line: no images, comments, markup or line breaks. */
export function summaryOf(markdown: unknown): string {
  const text = (typeof markdown === 'string' ? markdown : '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1')
    .trim()
  return text.length <= REF_SUMMARY_CHARS ? text : `${text.slice(0, REF_SUMMARY_CHARS - 1).trimEnd()}…`
}

function gitlabState(v: unknown): ForgeRefState {
  return v === 'merged' ? 'merged' : v === 'closed' ? 'closed' : v === 'locked' ? 'locked' : 'open'
}

/** A GitLab issue or merge request as `glab api` prints it (REST v4). Null when it is not one. */
export function parseGitLab(ref: ForgeRef, stdout: string): ForgeItemDetails | null {
  const j: unknown = JSON.parse(stdout)
  if (!isRecord(j) || nonEmptyText(j.title) === null) return null
  const pipeline = isRecord(j.head_pipeline) ? nonEmptyText(j.head_pipeline.status) : isRecord(j.pipeline) ? nonEmptyText(j.pipeline.status) : null
  return {
    kind: ref.kind === 'mr' ? 'mr' : 'issue',
    iid: ref.iid,
    title: String(j.title),
    state: gitlabState(j.state),
    draft: j.draft === true || j.work_in_progress === true,
    author: isRecord(j.author) ? nonEmptyText(j.author.username) : null,
    assignees: names(j.assignees, 'username'),
    reviewers: names(j.reviewers, 'username'),
    labels: Array.isArray(j.labels) ? j.labels.filter((l): l is string => typeof l === 'string') : [],
    milestone: isRecord(j.milestone) ? nonEmptyText(j.milestone.title) : null,
    updatedAt: time(j.updated_at),
    comments: countOf(j.user_notes_count),
    sourceBranch: nonEmptyText(j.source_branch),
    targetBranch: nonEmptyText(j.target_branch),
    pipeline,
    summary: summaryOf(j.description),
  }
}

/** A GitHub issue (`/issues/N`, which a pull request also answers) or pull request (`/pulls/N`), as `gh api` prints it. */
export function parseGitHub(ref: ForgeRef, stdout: string): ForgeItemDetails | null {
  const j: unknown = JSON.parse(stdout)
  if (!isRecord(j) || nonEmptyText(j.title) === null) return null
  const pr = ref.kind === 'mr' || isRecord(j.pull_request)
  const merged = nonEmptyText(j.merged_at) !== null || (isRecord(j.pull_request) && nonEmptyText(j.pull_request.merged_at) !== null)
  return {
    kind: pr ? 'mr' : 'issue',
    iid: ref.iid,
    title: String(j.title),
    state: merged ? 'merged' : j.state === 'closed' ? 'closed' : j.locked === true ? 'locked' : 'open',
    draft: j.draft === true,
    author: isRecord(j.user) ? nonEmptyText(j.user.login) : null,
    assignees: names(j.assignees, 'login'),
    reviewers: names(j.requested_reviewers, 'login'),
    labels: names(j.labels, 'name'),
    milestone: isRecord(j.milestone) ? nonEmptyText(j.milestone.title) : null,
    updatedAt: time(j.updated_at),
    comments: countOf(j.comments),
    sourceBranch: isRecord(j.head) ? nonEmptyText(j.head.ref) : null,
    targetBranch: isRecord(j.base) ? nonEmptyText(j.base.ref) : null,
    pipeline: null,
    summary: summaryOf(j.body),
  }
}

/** The most failed and running jobs a card names. */
const JOBS_SHOWN = 8
/** `refs/merge-requests/1831/head`: GitLab's ref for a pipeline that ran for a merge request. */
const MR_REF = /^refs\/merge-requests\/(\d+)\/(?:head|merge|train)$/

/** Jobs as `{ status, name, stage?, allowFailure }`, folded into what the card shows. */
function jobsOf(list: Array<{ status: string; name: string; stage: string | null; allowFailure: boolean }>): ForgePipelineJobs {
  const counts = new Map<string, number>()
  for (const j of list) counts.set(j.status, (counts.get(j.status) ?? 0) + 1)
  return {
    counts: [...counts].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    failed: list.filter((j) => j.status === 'failed').slice(0, JOBS_SHOWN).map(({ name, stage, allowFailure }) => ({ name, stage, allowFailure })),
    running: list.filter((j) => j.status === 'running').slice(0, JOBS_SHOWN).map((j) => j.name),
  }
}

/** A GitLab pipeline (`projects/:id/pipelines/:id`) and its jobs (`…/jobs`, null when unread). */
export function parseGitLabPipeline(ref: ForgeRef, stdout: string, jobsStdout: string | null): ForgePipelineDetails | null {
  const j: unknown = JSON.parse(stdout)
  if (!isRecord(j) || nonEmptyText(j.status) === null) return null
  const gitRef = nonEmptyText(j.ref)
  const mr = gitRef === null ? null : MR_REF.exec(gitRef)?.[1]
  const jobs: unknown = jobsStdout === null ? null : JSON.parse(jobsStdout)
  return {
    kind: 'pipeline',
    id: ref.iid,
    status: String(j.status),
    name: nonEmptyText(j.name),
    ref: mr === undefined || mr === null ? gitRef : null,
    sha: nonEmptyText(j.sha),
    mr: mr === undefined || mr === null ? null : Number(mr),
    source: nonEmptyText(j.source),
    user: isRecord(j.user) ? nonEmptyText(j.user.username) : null,
    createdAt: time(j.created_at),
    finishedAt: time(j.finished_at),
    durationS: countOf(j.duration),
    jobs: !Array.isArray(jobs) ? null : jobsOf(jobs.flatMap((x: unknown) => (isRecord(x) && nonEmptyText(x.name) !== null && nonEmptyText(x.status) !== null
      ? [{ status: String(x.status), name: String(x.name), stage: nonEmptyText(x.stage), allowFailure: x.allow_failure === true }]
      : []))),
  }
}

/** A GitHub run's `status` and `conclusion` in GitLab's words. */
function githubStatus(status: unknown, conclusion: unknown): string {
  if (status !== 'completed') return status === 'in_progress' ? 'running' : 'pending'
  switch (conclusion) {
    case 'success': return 'success'
    case 'failure': case 'timed_out': case 'startup_failure': return 'failed'
    case 'cancelled': return 'canceled'
    case 'skipped': return 'skipped'
    case 'action_required': return 'manual'
    default: return nonEmptyText(conclusion) ?? 'success'
  }
}

/** A GitHub Actions run (`repos/:o/:r/actions/runs/:id`) and its jobs (`…/jobs`, null when unread). */
export function parseGitHubRun(ref: ForgeRef, stdout: string, jobsStdout: string | null): ForgePipelineDetails | null {
  const j: unknown = JSON.parse(stdout)
  if (!isRecord(j) || nonEmptyText(j.status) === null) return null
  const started = time(j.run_started_at) ?? time(j.created_at)
  const finished = j.status === 'completed' ? time(j.updated_at) : null
  const pr = Array.isArray(j.pull_requests) && isRecord(j.pull_requests[0]) ? countOf(j.pull_requests[0].number) : null
  const name = [nonEmptyText(j.name), nonEmptyText(j.display_title)].filter((x) => x !== null).join(': ')
  const jobs: unknown = jobsStdout === null ? null : JSON.parse(jobsStdout)
  const list = isRecord(jobs) && Array.isArray(jobs.jobs) ? jobs.jobs : null
  return {
    kind: 'pipeline',
    id: ref.iid,
    status: githubStatus(j.status, j.conclusion),
    name: name === '' ? null : name,
    ref: nonEmptyText(j.head_branch),
    sha: nonEmptyText(j.head_sha),
    mr: pr,
    source: nonEmptyText(j.event),
    user: isRecord(j.triggering_actor) ? nonEmptyText(j.triggering_actor.login) : isRecord(j.actor) ? nonEmptyText(j.actor.login) : null,
    createdAt: time(j.created_at),
    finishedAt: finished,
    durationS: started !== null && finished !== null ? Math.round((finished - started) / 1000) : null,
    jobs: list === null ? null : jobsOf(list.flatMap((x: unknown) => (isRecord(x) && nonEmptyText(x.name) !== null
      ? [{ status: githubStatus(x.status, x.conclusion), name: String(x.name), stage: null, allowFailure: false }]
      : []))),
  }
}

/** The `glab`/`gh` command that reads `ref`, and for a pipeline a second that reads its jobs. Every
 *  part of it was checked by `parseForgeRefUrl`. */
export function forgeCommand(ref: ForgeRef): { bin: 'glab' | 'gh'; args: string[]; jobs?: string[] } {
  if (ref.forge === 'gitlab') {
    const api = (path: string): string[] => ['api', '--hostname', ref.host, `projects/${encodeURIComponent(ref.project)}/${path}`]
    if (ref.kind === 'pipeline') return { bin: 'glab', args: api(`pipelines/${String(ref.iid)}`), jobs: api(`pipelines/${String(ref.iid)}/jobs?per_page=100`) }
    return { bin: 'glab', args: api(`${ref.kind === 'mr' ? 'merge_requests' : 'issues'}/${String(ref.iid)}`) }
  }
  const api = (path: string): string[] => ['api', '--hostname', ref.host, `repos/${ref.project}/${path}`]
  if (ref.kind === 'pipeline') return { bin: 'gh', args: api(`actions/runs/${String(ref.iid)}`), jobs: api(`actions/runs/${String(ref.iid)}/jobs?per_page=100`) }
  return { bin: 'gh', args: api(`${ref.kind === 'mr' ? 'pulls' : 'issues'}/${String(ref.iid)}`) }
}

interface Entry { at: number; details: ForgeRefDetails | null }

/**
 * What the hover card on an issue, merge request or pipeline link shows, through `glab` or `gh` (never a
 * token of Apiary's own). Any failure (no tool, not signed in, a 404, a timeout, odd JSON) is null:
 * the card then says it could not read it. One instance, built in the container.
 */
export class ForgeRefDetailsCache {
  /** Invalidated by age: an answer is kept `FRESH_MS`, a failure `FAILED_MS`. */
  private readonly cache = new Map<string, Entry>()
  private readonly inFlight = new Map<string, Promise<ForgeRefDetails | null>>()
  /** The tools found missing; not run again until Apiary restarts. */
  private readonly missing = new Set<string>()

  constructor(private readonly options: { exec: ForgeExec; now?: () => number; glabPath?: string }) {}

  async details(ref: ForgeRef): Promise<ForgeRefDetails | null> {
    const now = this.options.now ?? Date.now
    const key = `${ref.forge}|${ref.host}|${ref.project}|${ref.kind}|${String(ref.iid)}`
    const hit = this.cache.get(key)
    if (hit !== undefined && now() - hit.at < (hit.details === null ? FAILED_MS : FRESH_MS)) return hit.details
    const running = this.inFlight.get(key)
    if (running !== undefined) return running
    const promise = this.lookup(ref)
    this.inFlight.set(key, promise)
    try {
      const details = await promise
      this.cache.set(key, { at: now(), details })
      return details
    } finally {
      this.inFlight.delete(key)
    }
  }

  private async lookup(ref: ForgeRef): Promise<ForgeRefDetails | null> {
    const { bin, args, jobs } = forgeCommand(ref)
    if (this.missing.has(bin)) return null
    const file = bin === 'glab' ? this.options.glabPath ?? 'glab' : 'gh'
    const run = (a: string[]): Promise<string> => this.options.exec(file, a, homedir())
    try {
      if (ref.kind === 'pipeline' && jobs !== undefined) {
        const [stdout, jobsStdout] = await Promise.all([run(args), ignoreErrorsAsync(() => run(jobs), 'the jobs are extra: a card without them still says how the pipeline went')])
        return ref.forge === 'gitlab' ? parseGitLabPipeline(ref, stdout, jobsStdout ?? null) : parseGitHubRun(ref, stdout, jobsStdout ?? null)
      }
      const stdout = await run(args)
      return ref.forge === 'gitlab' ? parseGitLab(ref, stdout) : parseGitHub(ref, stdout)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') this.missing.add(bin)
      log.info('mr-status', 'reference details unavailable', { forge: ref.forge, kind: ref.kind, iid: ref.iid })
      return null
    }
  }
}
