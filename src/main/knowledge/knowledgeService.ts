import { realPathInside } from '../fs/confine'
import type { SessionId } from '@shared/domain/ids'
import type { SessionHit, SessionHitReason } from '@shared/domain/residents'
import { queryTokens } from '../search/searchIndex'
import type { SearchService } from '../search/searchService'
import type { SessionStore, StoredSession } from '../store/sessionStore'
import { renderLine } from './digester'
import type { KnowledgeStore } from './knowledgeStore'
import { BestWindows, countNewlines, forwardLines, readTranscriptTail, withSource } from './readWindow'
import type { ReadOptions, ResumeFacts, SessionJobs, SessionKnowledge, SessionTopic } from './types'
import { resumeFacts, type ProjectLookup } from './resumeFacts'
import type { BackgroundTask } from '@shared/backgroundTasks'
import { sessionTitle } from '@shared/sessionTitle'
import { liveJobs, type ScheduledJob, type ScheduledJobReader } from './scheduledJobs'
import { readLastAnswer } from './lastAnswer'

/** A message read for a person (or a model answering one) is not cut as short as one read for a digest. */
const READ_MESSAGE_CHARS = 20_000
/** Rendered lines kept either side of a line that matched the query. */
const CONTEXT_LINES = 3
const BEST_MATCHES = 5

interface NumberedLine {
  n: number
  text: string
}

/**
 * Finds sessions by what they mention, what a digest says they were about, what was said in
 * them and what they are called, in that order; and reads the relevant part of one.
 */
export class KnowledgeService implements SessionKnowledge {
  constructor(private readonly deps: {
    store: Pick<SessionStore, 'getSession' | 'visibleSessions'>
    search: Pick<SearchService, 'search' | 'sessionsWithRefs'>
    knowledge: KnowledgeStore
    scheduled: ScheduledJobReader
    /** `userData/residents`: a session under it is a resident's own chat and is never a result. */
    residentsDir?: string
    /** The session's running background tasks (`TranscriptService.backgroundTaskList`); absent lists none. */
    backgroundTasks?: (sessionId: SessionId) => Promise<BackgroundTask[]>
    /** How a session's folder is now; absent says nothing about it. */
    project?: ProjectLookup
  }) {}

  async resumeFacts(sessionId: SessionId): Promise<ResumeFacts | null> {
    const session = this.deps.store.getSession(sessionId)
    return session === null ? null : resumeFacts(session, this.deps.project)
  }

  async jobs(sessionId: SessionId): Promise<SessionJobs | null> {
    const session = this.deps.store.getSession(sessionId)
    if (session === null) return null
    const [scheduled, background] = await Promise.all([this.deps.scheduled.jobs(session.filePath), this.deps.backgroundTasks?.(sessionId) ?? Promise.resolve([])])
    return { scheduled, background }
  }

  /** The scheduled jobs that can still fire, for the work log; none for an unknown session. Rejects when its file cannot be read. */
  async liveJobs(sessionId: string, now: number): Promise<ScheduledJob[]> {
    const session = this.deps.store.getSession(sessionId)
    return session === null ? [] : liveJobs(await this.deps.scheduled.jobs(session.filePath), now)
  }

  /** As `liveJobs`, from the last read that finished: never reads the file. */
  lastKnownJobs(sessionId: string, now: number): ScheduledJob[] {
    const session = this.deps.store.getSession(sessionId)
    return session === null ? [] : liveJobs(this.deps.scheduled.lastKnown(session.filePath), now)
  }

  async find(query: string, limit: number): Promise<SessionHit[]> {
    const { store, search, knowledge } = this.deps
    const hits: SessionHit[] = []
    const seen = new Set<string>()
    const add = async (id: string, reason: SessionHitReason, topic: string | null, snippet: string | null): Promise<void> => {
      if (hits.length >= limit || seen.has(id)) return
      const s = store.getSession(id)
      if (s === null || await this.isResident(s)) return
      if (seen.has(id)) return
      seen.add(id)
      hits.push(toHit(s, reason, topic, snippet))
    }
    const recentFirst = (ids: string[]): string[] => {
      const when = (id: string): number => store.getSession(id)?.lastActiveAtMs ?? 0
      return [...ids].sort((a, b) => when(b) - when(a))
    }

    for (const id of recentFirst(search.sessionsWithRefs(query))) await add(id, 'ref', null, null)
    for (const t of knowledge.search(query, limit * 3)) await add(t.sessionId, 'topic', t.title, t.snippet)
    for (const id of await search.search(query)) await add(id, 'text', null, null)

    const tokens = queryTokens(query)
    if (tokens.length > 0) {
      const matching = store.visibleSessions().filter((s) => {
        const haystack = `${s.title ?? ''} ${s.gitBranch ?? ''} ${s.cwd ?? s.projectPath}`.toLowerCase()
        return tokens.every((t) => haystack.includes(t))
      })
      for (const s of matching.sort((a, b) => (b.lastActiveAtMs ?? 0) - (a.lastActiveAtMs ?? 0))) {
        await add(s.sessionId, 'title', null, null)
      }
    }
    return hits
  }

  private async isResident(s: StoredSession): Promise<boolean> {
    const dir = this.deps.residentsDir
    return dir !== undefined && (await realPathInside(dir, s.cwd ?? s.projectPath)) !== null
  }

  topics(sessionId: SessionId): Promise<SessionTopic[]> {
    return Promise.resolve(this.deps.knowledge.topicsOf(sessionId))
  }

  async read(sessionId: SessionId, options: ReadOptions): Promise<string | null> {
    // The file comes from the session store, never from a path the caller names.
    const session = this.deps.store.getSession(sessionId)
    if (session === null) return null
    const file = session.filePath
    const { topicId, query, maxChars } = options
    if (options.lastAnswer === true) return (await readLastAnswer(file, options.offset ?? 0, maxChars)) ?? '[No assistant text in this session yet.]'
    if (options.fromLine !== undefined) return fromLine(await rangeLines(file, options.fromLine, Infinity, maxChars), maxChars)
    const topic = topicId === undefined ? null : this.deps.knowledge.topic(sessionId, topicId)
    if (topic !== null) return fit(await rangeLines(file, topic.startLine, topic.endLine, maxChars), maxChars, true)
    const tokens = queryTokens(query ?? '')
    if (tokens.length > 0) return fit(await bestLines(file, tokens, maxChars), maxChars, true)
    if (topicId !== undefined || query !== undefined) return fit(await rangeLines(file, 1, Infinity, maxChars), maxChars, true)
    return fit(await tailLines(file, maxChars), maxChars, false)
  }
}

const HIT_TITLE_MAX = 80

/** One line of at most 80 characters, cut at a word where there is one and marked with an ellipsis. */
function shortTitle(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text.length <= HIT_TITLE_MAX) return text
  const cut = text.slice(0, HIT_TITLE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > HIT_TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

const toHit = (s: StoredSession, reason: SessionHitReason, topic: string | null, snippet: string | null): SessionHit => ({
  sessionId: s.sessionId,
  title: shortTitle(sessionTitle(s, s.sessionId)),
  folder: s.cwd ?? s.projectPath,
  branch: s.gitBranch,
  lastActive: s.lastActiveAtMs ?? s.fileMtimeMs,
  reason,
  topic,
  snippet,
})

const render = (n: number, line: string): string | null => renderLine(n, line, READ_MESSAGE_CHARS, true)

/** The rendered lines numbered `start` to `end`, the read stopping once `maxChars` are held. */
async function rangeLines(file: string, start: number, end: number, maxChars: number): Promise<NumberedLine[]> {
  const out: NumberedLine[] = []
  let used = 0
  await forwardLines(file, (n, line) => {
    if (n > end) return true
    if (n < start) return false
    const text = render(n, line)
    if (text === null) return false
    out.push({ n, text })
    used += text.length + 1
    return used >= maxChars
  })
  return out
}

/** The best-matching lines with their context; the head of the file when nothing matches. */
async function bestLines(file: string, tokens: string[], maxChars: number): Promise<NumberedLine[]> {
  const windows = new BestWindows<NumberedLine>(BEST_MATCHES, CONTEXT_LINES)
  const head: NumberedLine[] = []
  let used = 0
  await forwardLines(file, (n, line) => {
    const text = render(n, line)
    if (text === null) return
    const lower = text.toLowerCase()
    windows.add({ n, text }, tokens.filter((t) => lower.includes(t)).length)
    if (used < maxChars) {
      head.push({ n, text })
      used += text.length + 1
    }
  })
  const best = windows.result()
  return best.length > 0 ? best : head
}

function tailLines(file: string, maxChars: number): Promise<NumberedLine[]> {
  return withSource(file, async (source) => {
    // renderLine writes `<n>: ` first, and n is unknown until the lines before the tail are counted.
    const tail = await readTranscriptTail(source, maxChars, (line) => renderLine(0, line, READ_MESSAGE_CHARS, true)?.slice(3) ?? null)
    const first = (await countNewlines(source, tail.startOffset)) + 1
    return tail.lines.map((l) => ({ n: first + l.index, text: `${String(first + l.index)}: ${l.text}` }))
  })
}

/** The lines from a chosen line on, with where to read on when `maxChars` cut them. */
function fromLine(lines: NumberedLine[], maxChars: number): string {
  if (lines.length === 0) return '[No text from that line on.]'
  const footer = 60
  const shown = fit(lines, maxChars - footer, true).split('\n')
  const lastShown = lines[shown.length - 1]
  if (lastShown === undefined) return shown.join('\n')
  const whole = shown.at(-1) === lastShown.text
  // A line cut short is read again from its start, unless it alone fills the read: then paging would never move.
  const alone = !whole && shown.length === 1
  const next = whole || alone ? lastShown.n + 1 : lastShown.n
  const more = !whole || shown.length < lines.length || lines.reduce((n, l) => n + l.text.length + 1, 0) >= maxChars
  const note = alone ? ` (line ${String(lastShown.n)} was cut; lastAnswer with offset pages a long answer)` : ''
  return more ? `${shown.join('\n')}\n[read on with fromLine ${String(next)}${note}]` : shown.join('\n')
}

/** Within `maxChars`: from the start of a chosen range, or the end of the whole transcript (the tail). */
function fit(lines: NumberedLine[], maxChars: number, fromStart: boolean): string {
  const kept: string[] = []
  let used = 0
  const ordered = fromStart ? lines : [...lines].reverse()
  for (const l of ordered) {
    const text = l.text.length + 1 > maxChars - used ? l.text.slice(0, Math.max(0, maxChars - used - 1)) : l.text
    if (text === '') break
    kept.push(text)
    used += text.length + 1
    if (used >= maxChars) break
  }
  return (fromStart ? kept : kept.reverse()).join('\n')
}
