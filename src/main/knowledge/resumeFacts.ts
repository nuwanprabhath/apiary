import type { ProjectInfo } from '@shared/types'
import type { StoredSession } from '../store/sessionStore'
import { decodeEntry } from '../transcript/claudeEntry'
import { withSource } from './readWindow'
import type { ResumeFacts } from './types'

/** How much of a transcript's end is read for what Claude last reported: a search result never reads more. */
const REPORTED_TAIL_BYTES = 256 * 1024

export type FactsSession = Pick<StoredSession, 'filePath' | 'fileSize' | 'messageCount' | 'gitBranch' | 'cwd' | 'projectPath' | 'lastActiveAtMs' | 'fileMtimeMs'>

/** `WorktreeResolver.resolveProject`, which caches: a folder already known costs no `git`. */
export type ProjectLookup = (path: string) => Promise<ProjectInfo>

interface Reported {
  tokens: number | null
  branch: string | null
}

/** The last branch and context size the transcript's end names; a compaction after a size makes it unknown. */
async function lastReported(file: string): Promise<Reported> {
  const text = await withSource(file, async (source) => {
    const start = Math.max(0, source.size - REPORTED_TAIL_BYTES)
    const buffer = Buffer.alloc(source.size - start)
    const got = await source.read(buffer, start)
    const all = buffer.subarray(0, got).toString('utf8')
    return start === 0 ? all : all.slice(all.indexOf('\n') + 1)
  })
  const found: Reported = { tokens: null, branch: null }
  let compacted = false
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0 && (found.branch === null || (found.tokens === null && !compacted)); i--) {
    const entry = decodeEntry(lines[i] ?? '')
    if (entry === null || entry.isSidechain) continue
    if (found.branch === null && entry.gitBranch !== undefined && entry.gitBranch !== '') found.branch = entry.gitBranch
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') compacted = true
    if (found.tokens === null && !compacted && entry.type === 'assistant') found.tokens = entry.contextTokens ?? null
  }
  return found
}

function sizeOf(tokens: number | null, s: FactsSession): ResumeFacts['size'] {
  if (tokens !== null) return { unit: 'tokens', count: tokens }
  if (s.messageCount !== null && s.messageCount > 0) return { unit: 'messages', count: s.messageCount }
  return s.fileSize > 0 ? { unit: 'bytes', count: s.fileSize } : null
}

async function folderChange(s: FactsSession, branch: string | null, lookup: ProjectLookup | undefined): Promise<ResumeFacts['folder']> {
  if (lookup === undefined) return null
  const now = await lookup(s.cwd ?? s.projectPath)
  if (!now.exists) return { state: 'gone' }
  // `HEAD` is what a transcript records for a detached checkout, which names no branch to compare.
  const comparable = branch !== null && branch !== 'HEAD'
  return comparable && now.branch !== null && now.branch !== branch ? { state: 'moved', branch: now.branch } : null
}

/** What a resident should know before it resumes a session; what cannot be read is left out. */
export async function resumeFacts(s: FactsSession, lookup?: ProjectLookup): Promise<ResumeFacts> {
  const reported = await lastReported(s.filePath).catch((): Reported => ({ tokens: null, branch: null }))
  const branch = reported.branch ?? s.gitBranch
  return {
    lastActive: s.lastActiveAtMs ?? s.fileMtimeMs,
    size: sizeOf(reported.tokens, s),
    branch: branch === 'HEAD' ? null : branch,
    folder: await folderChange(s, branch, lookup),
  }
}
