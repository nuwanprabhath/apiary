import { stat } from 'node:fs/promises'
import { mostMentionedRepo } from '@shared/mentions/mentionedRepo'
import type { RepoWebLocation } from '@shared/mentions/repoWebLocation'
import { readTail } from '../sessions/backgroundTaskOutput'

/** How much of a session file's end is read: its recent turns name the work in hand. */
const SESSION_TAIL_BYTES = 4 * 1024 * 1024

/**
 * The repository a session's own file links to most (`mostMentionedRepo`), for a session whose
 * folder has none. Reads at most the file's last `SESSION_TAIL_BYTES`.
 */
export class MentionedRepoCache {
  /** By session file. Invalidated by the file's size and mtime, which each entry carries. */
  private readonly byFile = new Map<string, { size: number; mtimeMs: number; location: RepoWebLocation | null }>()

  async of(filePath: string): Promise<RepoWebLocation | null> {
    let size: number
    let mtimeMs: number
    try {
      ({ size, mtimeMs } = await stat(filePath))
    } catch {
      return null // no session file: nothing it links to
    }
    const cached = this.byFile.get(filePath)
    if (cached !== undefined && cached.size === size && cached.mtimeMs === mtimeMs) return cached.location
    const location = mostMentionedRepo(await readTail(filePath, SESSION_TAIL_BYTES))
    this.byFile.set(filePath, { size, mtimeMs, location })
    return location
  }
}
