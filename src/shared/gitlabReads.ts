import { GITLAB_PROJECT_SEGMENT } from './domain/proactive'

const SEG = GITLAB_PROJECT_SEGMENT
/** A commit, or a branch with its slashes as %2F. */
const REF = '[A-Za-z0-9_.%-]+'

/** One `gitlab_read` call: the path, and which part of a long answer is wanted (null: from its start, or a job log's end). */
export interface GitlabReadRequest {
  path: string
  fromLine: number | null
  search: string | null
  /** Keep only these keys of a JSON answer, wherever they are in it. */
  fields: string[] | null
}

/** Every shape `gitlab_read` reads (GET only), which the queue that runs it accepts too: one list, so neither offers what the other refuses, with the example the description and refusals show. */
export const GITLAB_READ_SHAPES: ReadonlyArray<{ path: string; example: string }> = [
  { path: `/projects/${SEG}/pipelines`, example: '/projects/group%2Fproject/pipelines?ref=main&per_page=5' },
  { path: `/projects/${SEG}/pipelines/\\d+`, example: '/projects/group%2Fproject/pipelines/123 (a failed one says why GitLab rejected it, in error_messages)' },
  { path: `/projects/${SEG}/pipelines/\\d+/(?:jobs|bridges|test_report_summary)`, example: '/projects/group%2Fproject/pipelines/123/jobs (or /bridges, /test_report_summary)' },
  { path: `/projects/${SEG}/jobs/\\d+`, example: '/projects/group%2Fproject/jobs/456' },
  { path: `/projects/${SEG}/jobs/\\d+/trace`, example: '/projects/group%2Fproject/jobs/456/trace (text: the last 300 lines)' },
  { path: `/projects/${SEG}/pipeline_schedules`, example: '/projects/group%2Fproject/pipeline_schedules' },
  { path: `/projects/${SEG}/pipeline_schedules/\\d+`, example: '/projects/group%2Fproject/pipeline_schedules/7 (its inputs too; variable values are hidden)' },
  { path: `/projects/${SEG}/pipeline_schedules/\\d+/pipelines`, example: '/projects/group%2Fproject/pipeline_schedules/7/pipelines' },
  { path: `/projects/${SEG}/runners`, example: '/projects/group%2Fproject/runners' },
  { path: `/projects/${SEG}/merge_requests`, example: '/projects/group%2Fproject/merge_requests?state=opened' },
  { path: `/projects/${SEG}/merge_requests/\\d+`, example: '/projects/group%2Fproject/merge_requests/1934' },
  { path: `/projects/${SEG}/merge_requests/\\d+/pipelines`, example: '/projects/group%2Fproject/merge_requests/1934/pipelines' },
  { path: `/projects/${SEG}/merge_requests/\\d+/(?:notes|commits|approvals|closes_issues)`, example: '/projects/group%2Fproject/merge_requests/1934/notes (or /commits, /approvals, /closes_issues)' },
  { path: `/projects/${SEG}/merge_requests/\\d+/discussions`, example: '/projects/group%2Fproject/merge_requests/1934/discussions' },
  { path: `/projects/${SEG}/merge_requests/\\d+/diffs`, example: '/projects/group%2Fproject/merge_requests/1934/diffs?per_page=10&page=1 (what it changes, file by file)' },
  { path: `/projects/${SEG}/issues`, example: '/projects/group%2Fproject/issues?state=opened&search=runner' },
  { path: `/projects/${SEG}/issues/\\d+`, example: '/projects/group%2Fproject/issues/12' },
  { path: `/projects/${SEG}/issues/\\d+/(?:notes|discussions|links|related_merge_requests|closed_by)`, example: '/projects/group%2Fproject/issues/12/notes?sort=desc (its comments; or /discussions, /links, /related_merge_requests, /closed_by)' },
  { path: `/projects/${SEG}/repository/(?:commits|branches)(?:/${REF})?`, example: '/projects/group%2Fproject/repository/commits?ref_name=main&per_page=10 (or /branches; one of either by its sha or name)' },
  { path: `/projects/${SEG}/repository/commits/${REF}/diff`, example: '/projects/group%2Fproject/repository/commits/1a2b3c4d/diff' },
  { path: `/projects/${SEG}/repository/(?:compare|tree)`, example: '/projects/group%2Fproject/repository/compare?from=main&to=develop (or /tree?path=src&ref=main)' },
  { path: `/projects/${SEG}/releases`, example: '/projects/group%2Fproject/releases?per_page=5' },
  { path: '/runners/\\d+', example: '/runners/42' },
  { path: '/runners/\\d+/jobs', example: '/runners/42/jobs?order_by=id&sort=desc&per_page=5 (newest first)' },
  { path: `/projects/${SEG}/repository/files/[A-Za-z0-9_.%-]+(?:/raw)?`, example: '/projects/group%2Fproject/repository/files/data%2Fresults.json/raw?ref=main' },
]

/** Reads answered in plain text, not JSON: a job's log and a raw file. */
export const isGitlabTraceRead = (path: string): boolean => /\/jobs\/\d+\/trace(\?|$)/.test(path)
export const isGitlabFileRead = (path: string): boolean => /\/repository\/files\/[^/?]+\/raw(\?|$)/.test(path)
export const isGitlabPipelineRead = (path: string): boolean => /\/pipelines\/\d+(\?|$)/.test(path)
