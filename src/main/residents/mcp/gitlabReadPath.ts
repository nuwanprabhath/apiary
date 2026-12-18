import { GITLAB_PROJECT_SEGMENT } from '@shared/domain/proactive'

const SEG = GITLAB_PROJECT_SEGMENT
const READ_QUERY = '(?:\\?[A-Za-z0-9_=&.%,-]*)?'

/** Every shape `gitlab_read` reads (GET only), with the example the description and refusals show. */
const READ_SHAPES: ReadonlyArray<{ path: string; example: string }> = [
  { path: `/projects/${SEG}/pipelines`, example: '/projects/group%2Fproject/pipelines?ref=main&per_page=5' },
  { path: `/projects/${SEG}/pipelines/\\d+`, example: '/projects/group%2Fproject/pipelines/123' },
  { path: `/projects/${SEG}/pipelines/\\d+/jobs`, example: '/projects/group%2Fproject/pipelines/123/jobs' },
  { path: `/projects/${SEG}/jobs/\\d+`, example: '/projects/group%2Fproject/jobs/456' },
  { path: `/projects/${SEG}/jobs/\\d+/trace`, example: '/projects/group%2Fproject/jobs/456/trace (text: the last 300 lines)' },
  { path: `/projects/${SEG}/pipeline_schedules/\\d+/pipelines`, example: '/projects/group%2Fproject/pipeline_schedules/7/pipelines' },
  { path: `/projects/${SEG}/runners`, example: '/projects/group%2Fproject/runners' },
  { path: `/projects/${SEG}/merge_requests`, example: '/projects/group%2Fproject/merge_requests?state=opened' },
  { path: `/projects/${SEG}/merge_requests/\\d+`, example: '/projects/group%2Fproject/merge_requests/1934' },
  { path: `/projects/${SEG}/merge_requests/\\d+/pipelines`, example: '/projects/group%2Fproject/merge_requests/1934/pipelines' },
  { path: `/projects/${SEG}/merge_requests/\\d+/notes`, example: '/projects/group%2Fproject/merge_requests/1934/notes' },
  { path: `/projects/${SEG}/merge_requests/\\d+/discussions`, example: '/projects/group%2Fproject/merge_requests/1934/discussions' },
  { path: `/projects/${SEG}/issues/\\d+`, example: '/projects/group%2Fproject/issues/12' },
  { path: `/projects/${SEG}/repository/files/[A-Za-z0-9_.%-]+(?:/raw)?`, example: '/projects/group%2Fproject/repository/files/data%2Fresults.json/raw?ref=main' },
]

const READ_RES = READ_SHAPES.map((s) => new RegExp(`^${s.path}${READ_QUERY}$`))

export const READ_LIST = READ_SHAPES.map((s) => s.example).join('; ')

export const isAllowedReadPath = (path: string): boolean =>
  !path.includes('..') && !/%2e/i.test(path) && !/%(?![0-9A-Fa-f]{2})/.test(path) && READ_RES.some((re) => re.test(path))

const RESOURCE = /^(pipelines|jobs|merge_requests|pipeline_schedules|runners|issues|repository)(?=[/?]|$)/
const QUERY_ENCODE: Record<string, string> = { '/': '%2F', ':': '%3A', '+': '%2B', '[': '%5B', ']': '%5D', '@': '%40' }

/** The path as GitLab wants it: no host, no /api/v4, a leading slash, an encoded project, an encoded query. */
export function normaliseReadPath(raw: string): string {
  const short = /^mr:([^:?\s]+):(\d+)$/i.exec(raw.trim())
  if (short !== null) return `/projects/${short[1]!.replace(/\//g, '%2F')}/merge_requests/${short[2]!}`
  let p = raw.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?api\/v4(?=\/|$)/, '')
  if (!p.startsWith('/')) p = `/${p}`
  const [pathPart = '', ...q] = p.split('?')
  const query = q.length === 0 ? '' : `?${q.join('?').replace(/[/:+[\]@]/g, (c) => QUERY_ENCODE[c] ?? c)}`
  const parts = pathPart.split('/')
  if (parts[1] === 'projects' && parts.length > 2) {
    let end = 3
    while (end < parts.length && !RESOURCE.test(parts[end] ?? '')) end++
    // Only a raw group/sub/project (more than one piece) is joined; a numeric id or an encoded one is one piece.
    if (end > 3) parts.splice(2, end - 2, parts.slice(2, end).join('%2F'))
  }
  return `${parts.join('/')}${query}`
}

export function readRefusal(raw: string): string {
  return `That path is not one gitlab_read may read. Tried: ${normaliseReadPath(raw)}. Readable (GET only): ${READ_LIST}. A raw group/project, a host and /api/v4 are accepted and normalised.`
}
