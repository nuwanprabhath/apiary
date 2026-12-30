import { GITLAB_READ_EXAMPLES, GITLAB_READ_SHAPES } from '@shared/gitlabReads'

const READ_QUERY = '(?:\\?[A-Za-z0-9_=&.%,-]*)?'

const READ_RES = GITLAB_READ_SHAPES.map((s) => new RegExp(`^${s}${READ_QUERY}$`))

export const READ_LIST = GITLAB_READ_EXAMPLES.join('; ')

export const isAllowedReadPath = (path: string): boolean =>
  !path.includes('..') && !/%2e/i.test(path) && !/%(?![0-9A-Fa-f]{2})/.test(path) && READ_RES.some((re) => re.test(path))

const RESOURCE = /^(pipelines|jobs|merge_requests|pipeline_schedules|runners|issues|repository|releases|milestones|labels|environments|deployments)(?=[/?]|$)/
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
  // A numeric id or an encoded path is whole already: what follows it is never part of the project's name.
  if (parts[1] === 'projects' && parts.length > 2 && !/^\d+$|%2f/i.test(parts[2] ?? '')) {
    let end = 3
    while (end < parts.length && !RESOURCE.test(parts[end] ?? '')) end++
    if (end > 3) parts.splice(2, end - 2, parts.slice(2, end).join('%2F'))
  }
  return `${parts.join('/')}${query}`
}

export function readRefusal(raw: string): string {
  return `That path is not one gitlab_read may read. Tried: ${normaliseReadPath(raw)}. Readable (GET only), and all below them: ${READ_LIST}. Variables, artifacts, hooks, keys and tokens are never read. A raw group/project, a host and /api/v4 are accepted and normalised.`
}
