import { parseForgeRefUrl } from '../domain/forgeRef'
import type { RepoWebLocation } from './repoWebLocation'

const FORGE_URL = /https?:\/\/[^\s"'<>()[\]`\\]+/gi

/**
 * The repository `text` links to most often through issue, merge request and pipeline URLs, or
 * null when it links to none. For a session whose folder has no repository (a scratch folder, one
 * since deleted), this is the project its `#12`, `!34` and pipeline numbers belong to.
 */
export function mostMentionedRepo(text: string): RepoWebLocation | null {
  const counts = new Map<string, { location: RepoWebLocation; n: number }>()
  for (const m of text.matchAll(FORGE_URL)) {
    const ref = parseForgeRefUrl(m[0])
    if (ref === null) continue
    const webUrl = `https://${ref.host}/${ref.project}`
    const entry = counts.get(webUrl) ?? { location: { forge: ref.forge, webUrl }, n: 0 }
    entry.n += 1
    counts.set(webUrl, entry)
  }
  let best: { location: RepoWebLocation; n: number } | null = null
  for (const entry of counts.values()) if (best === null || entry.n > best.n) best = entry
  return best?.location ?? null
}
