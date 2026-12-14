import { GITHUB_HOST, PATH_SEGMENT } from '../mentions/repoWebLocation'

/**
 * An issue, merge request, pull request or pipeline a link in Apiary points at, read off its URL,
 * and what the forge says about it (the hover card on a `#12`, a `!34` or a pipeline number). Main
 * asks `glab` or `gh`, which already hold the user's credentials; Apiary never sees a token.
 */
export interface ForgeRef {
  forge: 'gitlab' | 'github'
  host: string
  /** `group/sub/project` on GitLab, `owner/repo` on GitHub. */
  project: string
  /** GitHub's `/issues/N` may turn out to be a pull request; the details say which. A pipeline is
   *  GitLab's `/-/pipelines/N` or a GitHub Actions run. */
  kind: 'issue' | 'mr' | 'pipeline'
  /** The issue or MR number, or the pipeline's id. */
  iid: number
}

export type ForgeRefState = 'open' | 'closed' | 'merged' | 'locked'

export type ForgeRefDetails = ForgeItemDetails | ForgePipelineDetails

export interface ForgeItemDetails {
  kind: 'issue' | 'mr'
  iid: number
  title: string
  state: ForgeRefState
  draft: boolean
  author: string | null
  assignees: string[]
  /** Merge and pull requests only. */
  reviewers: string[]
  labels: string[]
  milestone: string | null
  /** Milliseconds since the epoch. */
  updatedAt: number | null
  comments: number | null
  /** Merge and pull requests only. */
  sourceBranch: string | null
  targetBranch: string | null
  /** The latest pipeline's status on a merge request (`success`, `failed`, `running`, …). */
  pipeline: string | null
  /** The opening of the description, as plain text. */
  summary: string
}

/** A pipeline or Actions run: how it went, what it ran on, and which jobs failed. */
export interface ForgePipelineDetails {
  kind: 'pipeline'
  id: number
  /** GitLab's words (`success`, `failed`, `running`, `pending`, `canceled`, `skipped`, `manual`, …);
   *  a GitHub run's are mapped onto them. */
  status: string
  /** The pipeline's name, or the run's workflow and title. */
  name: string | null
  /** The branch or tag; null when it ran on a merge request's ref. */
  ref: string | null
  sha: string | null
  /** The merge or pull request it ran for. */
  mr: number | null
  /** What started it (`push`, `merge_request_event`, `schedule`, …). */
  source: string | null
  user: string | null
  createdAt: number | null
  finishedAt: number | null
  durationS: number | null
  /** Null when the jobs could not be read. */
  jobs: ForgePipelineJobs | null
}

export interface ForgePipelineJobs {
  /** How many jobs ended each way, most first. */
  counts: Array<{ status: string; count: number }>
  failed: Array<{ name: string; stage: string | null; allowFailure: boolean }>
  running: string[]
}

const MAX_IID = 1e9
/** Pipeline and run ids passed 3e9 on gitlab.com. */
const MAX_PIPELINE_ID = Number.MAX_SAFE_INTEGER
/** GitLab's tabs on a pipeline's page, which still name the same pipeline. */
const PIPELINE_TABS = new Set(['failures', 'builds', 'test_report', 'dag', 'security', 'licenses', 'codequality_report'])

/**
 * The issue, merge request or pipeline an http(s) URL is the page of, or null. GitLab:
 * `https://host/group/project/-/issues/N`, `/-/merge_requests/N` and `/-/pipelines/N`, and `/-/work_items/N`,
 * GitLab's newer page for an issue (its issues API answers the same number); GitHub:
 * `https://github.com/owner/repo/issues/N`, `/pull/N` and `/actions/runs/N`. A fragment or query (a comment anchor)
 * still points at the same one.
 */
export function parseForgeRefUrl(href: string): ForgeRef | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  const all = url.pathname.replace(/\/+$/, '').split('/').slice(1)
  const dash = all.indexOf('-')
  // A pipeline's tab (`…/-/pipelines/N/failures`) is the same pipeline.
  const parts = dash >= 2 && all.length === dash + 4 && all[dash + 1] === 'pipelines' && PIPELINE_TABS.has(all[dash + 3] ?? '') ? all.slice(0, -1) : all
  const at = (i: number): string => parts[parts.length + i] ?? ''
  const iid = Number(at(-1))
  if (!/^\d+$/.test(at(-1)) || iid <= 0 || iid > MAX_PIPELINE_ID) return null
  const numbered = (kind: ForgeRef['kind']): boolean => kind === 'pipeline' || iid <= MAX_IID
  if (dash >= 2 && parts.length === dash + 3) {
    const kind = at(-2) === 'issues' || at(-2) === 'work_items' ? 'issue' : at(-2) === 'merge_requests' ? 'mr' : at(-2) === 'pipelines' ? 'pipeline' : null
    const project = parts.slice(0, dash)
    // A group's work item (an epic) has no project to ask.
    if (kind === null || !numbered(kind) || project[0] === 'groups' || !project.every((s) => PATH_SEGMENT.test(s))) return null
    return { forge: 'gitlab', host, project: project.join('/'), kind, iid }
  }
  if (!GITHUB_HOST.test(host) || !PATH_SEGMENT.test(parts[0] ?? '') || !PATH_SEGMENT.test(parts[1] ?? '')) return null
  const project = `${parts[0] ?? ''}/${parts[1] ?? ''}`
  if (parts.length === 4) {
    const kind = at(-2) === 'issues' ? 'issue' : at(-2) === 'pull' ? 'mr' : null
    if (kind === null || !numbered(kind)) return null
    return { forge: 'github', host, project, kind, iid }
  }
  if (parts.length === 5 && parts[2] === 'actions' && parts[3] === 'runs') return { forge: 'github', host, project, kind: 'pipeline', iid }
  return null
}
