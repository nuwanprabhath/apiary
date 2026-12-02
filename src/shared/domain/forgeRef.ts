import { GITHUB_HOST, PATH_SEGMENT } from '../mentions/repoWebLocation'

/**
 * An issue, merge request or pull request a link in Apiary points at, read off its URL, and what
 * the forge says about it (the hover card on a `#12` or `!34`). Main asks `glab` or `gh`, which
 * already hold the user's credentials; Apiary never sees a token.
 */
export interface ForgeRef {
  forge: 'gitlab' | 'github'
  host: string
  /** `group/sub/project` on GitLab, `owner/repo` on GitHub. */
  project: string
  /** GitHub's `/issues/N` may turn out to be a pull request; the details say which. */
  kind: 'issue' | 'mr'
  iid: number
}

export type ForgeRefState = 'open' | 'closed' | 'merged' | 'locked'

export interface ForgeRefDetails {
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

const MAX_IID = 1e9

/**
 * The issue or merge request an http(s) URL is the page of, or null. GitLab:
 * `https://host/group/project/-/issues/N` and `/-/merge_requests/N`; GitHub:
 * `https://github.com/owner/repo/issues/N` and `/pull/N`. A fragment or query (a comment anchor)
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
  const parts = url.pathname.replace(/\/+$/, '').split('/').slice(1)
  const at = (i: number): string => parts[parts.length + i] ?? ''
  const iid = Number(at(-1))
  if (!/^\d+$/.test(at(-1)) || iid <= 0 || iid > MAX_IID) return null
  const dash = parts.indexOf('-')
  if (dash >= 2 && parts.length === dash + 3) {
    const kind = at(-2) === 'issues' ? 'issue' : at(-2) === 'merge_requests' ? 'mr' : null
    const project = parts.slice(0, dash)
    if (kind === null || !project.every((s) => PATH_SEGMENT.test(s))) return null
    return { forge: 'gitlab', host, project: project.join('/'), kind, iid }
  }
  if (GITHUB_HOST.test(host) && parts.length === 4) {
    const kind = at(-2) === 'issues' ? 'issue' : at(-2) === 'pull' ? 'mr' : null
    if (kind === null || !PATH_SEGMENT.test(parts[0] ?? '') || !PATH_SEGMENT.test(parts[1] ?? '')) return null
    return { forge: 'github', host, project: `${parts[0] ?? ''}/${parts[1] ?? ''}`, kind, iid }
  }
  return null
}
