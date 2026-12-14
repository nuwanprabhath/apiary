import type { RepoWebLocation } from './repoWebLocation'

/** The GitLab project mra reads: its path, and the host when the user gave a URL to one. */
export interface GitlabProject {
  project: string
  host: string | null
}

const PROJECT_PATH_RE = /^[\w.-]+(?:\/[\w.-]+)+$/

/**
 * The `project` option as mra wants it. A URL (`https://gitlab.example.com/group/sub/project`,
 * with or without `.git`, a trailing slash or a `/-/…` page) gives its path and host; a plain
 * `group/project` passes through. Null when it is neither.
 */
export function parseGitlabProject(value: string): GitlabProject | null {
  const text = value.trim()
  if (PROJECT_PATH_RE.test(text)) return { project: text.replace(/\.git$/, ''), host: null }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null // neither a path nor a URL: setup says what it should look like
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const path = (url.pathname.split('/-/')[0] ?? '').replace(/\/+$/, '').replace(/\.git$/, '').replace(/^\/+/, '')
  return PROJECT_PATH_RE.test(path) ? { project: path, host: url.host } : null
}

/** The project's page, for linking `#12` and `!34` in what a resident about it writes; gitlab.com when no host was given. */
export function gitlabProjectWebLocation(value: string): RepoWebLocation | null {
  const parsed = parseGitlabProject(value)
  return parsed === null ? null : { forge: 'gitlab', webUrl: `https://${parsed.host ?? 'gitlab.com'}/${parsed.project}` }
}

interface ProjectSource {
  config: { id: string; kind: string; options: Record<string, string> }
  /** The option key the resident's kind links references with, or undefined for a kind with none. */
  projectKey: string | undefined
}

/**
 * The project a resident's `#12` and `!34` link to: its own `linksReferences` option, or, for a kind
 * with none (Regent works across projects), the one project every other resident that names one
 * agrees on. Null when there is none, or when they name different projects and a guess could link
 * to the wrong ticket.
 */
export function referenceProject(residentId: string, sources: readonly ProjectSource[]): RepoWebLocation | null {
  const own = sources.find((s) => s.config.id === residentId)
  if (own === undefined) return null
  const locationOf = (s: ProjectSource): RepoWebLocation | null => s.projectKey === undefined ? null : gitlabProjectWebLocation(s.config.options[s.projectKey] ?? '')
  if (own.projectKey !== undefined) return locationOf(own)
  const named = sources.filter((s) => s !== own).map(locationOf).filter((l): l is RepoWebLocation => l !== null)
  const urls = new Set(named.map((l) => l.webUrl.toLowerCase()))
  return urls.size === 1 ? named[0] ?? null : null
}
