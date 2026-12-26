/**
 * Apiary's own record of a non-Claude conversation: `<root>/<folder slug>/<session id>.jsonl`, in a
 * strict subset of Claude's entry shapes, so the scanner, reader and search index read it as they
 * are. The first line and the line ending each write are `ai-title` entries carrying the title and
 * the time of the last message: the scanner reads both from the ends of the file only.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SessionId } from '@shared/domain/ids'
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'
import { ensurePrivateDir, writePrivateText } from '../../fs/atomicWrite'
import { appendToFile, cutTornLine } from '../../fs/journalFile'
import { sessionFileIn } from '../../sources/claudeProjects'
import { decodeEntry } from '../../transcript/claudeEntry'
import { forEachLine, MAX_LINE_CHARS } from '../../transcript/jsonlLines'
import { forEachMessageFrom } from '../../transcript/transcriptLines'
import { entryMessage } from '../../transcript/transcriptReader'
import { isPlan, lacks } from './lost'
import { underKnownIds } from './sameCalls'
import type { EngineState, JournalHead, Reconciled, SessionJournal } from './types'

export interface JournalDeps {
  /** One provider's folder, `<userData>/journals/<provider>`. */
  root: string
  /** Text was rewritten or removed, not appended to: clear its search index and reload what shows it. */
  textReplaced: (sessionId: SessionId) => void | Promise<void>
  updateEngine: (sessionId: SessionId, patch: Partial<EngineState>) => void
  now: () => number
}

/** What the lines ending a journal say. */
interface Ending { title: string | null; atMs: number }

const ENDING_BYTES = 64 * 1024
const MAX_TITLE_CHARS = 500
const MAX_BLOCK_CHARS = 300_000

/** The entry's `timestamp`, as Claude stores it: the file is data, never text a person reads. */
const stored = (atMs: number): string => new Date(atMs).toISOString()

function titleLine(sessionId: SessionId, cwd: string, { title, atMs }: Ending): string {
  const entry = {
    type: 'ai-title', sessionId, cwd, timestamp: stored(atMs),
    ...(title === null ? {} : { aiTitle: title.slice(0, MAX_TITLE_CHARS) }),
  }
  return `${JSON.stringify(entry)}\n`
}

const cutShort = (text: string, cap: number): string => (text.length > cap ? `${text.slice(0, cap)}\n[cut short]` : text)

/** A block as Claude writes it; null for one that is only Claude's bookkeeping. */
function entryBlock(b: TranscriptBlock, cap: number): object | null {
  switch (b.type) {
    case 'thinking': return { type: 'thinking', thinking: cutShort(b.text, cap) }
    case 'tool_use': {
      const input = JSON.stringify(b.input) as string | undefined
      return { type: 'tool_use', id: b.id, name: b.name, input: (input?.length ?? 0) > cap ? { cut: input?.slice(0, cap) } : b.input }
    }
    case 'tool_result': return { type: 'tool_result', tool_use_id: b.toolUseId, content: cutShort(b.content, cap), is_error: b.isError }
    case 'image': return { type: 'text', text: '[image]' }
    case 'turn_end':
    case 'task_ended': return null
    case 'text':
    case 'recap':
    case 'peer_message':
    case 'loaded_context':
    case 'scheduled_prompt':
    case 'compact_summary': return { type: 'text', text: cutShort(b.text, cap) }
  }
}

/** One message as a line short enough for the reader to keep; null when there is nothing to write. */
function messageLine(m: TranscriptMessage, cwd: string, atMs: number): string | null {
  if (m.isSidechain) return null
  for (let cap = MAX_BLOCK_CHARS; ; cap = Math.floor(cap / 2)) {
    const content = m.blocks.map((b) => entryBlock(b, cap)).filter((b) => b !== null)
    if (content.length === 0) return null
    const line = JSON.stringify({
      type: m.role, uuid: m.uuid === '' ? randomUUID() : m.uuid, timestamp: stored(atMs), cwd,
      message: { role: m.role, content, ...(m.model === undefined ? {} : { model: m.model }) },
      ...(m.effort === undefined ? {} : { effort: m.effort }),
    })
    if (line.length <= MAX_LINE_CHARS || cap < 100) return `${line}\n`
  }
}

/** The message as the reader will give it back, so a replay is compared with the file like for like. */
function asRead(m: TranscriptMessage): TranscriptMessage | null {
  const line = messageLine(m, '', 0)
  const entry = line === null ? null : decodeEntry(line)
  return entry === null ? null : entryMessage(entry)
}

/** Role, text and tool-call ids; null for a message holding none of them (thinking alone). */
function saidKey(m: TranscriptMessage | null): string | null {
  if (m === null) return null
  const said = m.blocks.flatMap((b) => {
    if (b.type === 'thinking') return []
    if (b.type === 'tool_use') return [['use', b.id]]
    if (b.type === 'tool_result') return [['result', b.toolUseId]]
    return 'text' in b ? [['text', b.text]] : []
  })
  return said.length === 0 ? null : JSON.stringify([m.role, said])
}

async function linesBetween(file: string, start: number, end: number): Promise<string[]> {
  const lines: string[] = []
  await forEachLine(file, { start, end, maxLineBytes: MAX_LINE_CHARS * 3 }, (l) => { lines.push(l) })
  return lines
}

/** The working directory and start time the first line holds. */
async function headOf(file: string): Promise<{ cwd: string; startedAtMs: number }> {
  const [first] = await linesBetween(file, 0, Math.min(statSync(file).size, ENDING_BYTES))
  const head = first === undefined ? null : decodeEntry(first)
  if (head?.cwd === undefined || head.timestamp === undefined) throw new Error('This journal has no head line')
  return { cwd: head.cwd, startedAtMs: Date.parse(head.timestamp) }
}

/** Reads the title and last time from the tail, or the whole file when a crash left no title line there. */
async function endingOf(file: string, from = Math.max(0, statSync(file).size - ENDING_BYTES)): Promise<Ending> {
  let title: string | null = null
  let atMs = 0
  let titled = false
  for (const line of await linesBetween(file, from, statSync(file).size)) {
    const e = decodeEntry(line)
    if (e === null) continue
    if (e.type === 'ai-title') { titled = true; title = e.aiTitle ?? title }
    if (e.timestamp !== undefined) atMs = Date.parse(e.timestamp)
  }
  return !titled && from > 0 ? endingOf(file, 0) : { title, atMs }
}

async function messagesIn(file: string): Promise<TranscriptMessage[]> {
  const out: TranscriptMessage[] = []
  await forEachMessageFrom(file, 0, (m) => { out.push(m) })
  return out
}

/** Each replayed message beside the one of the journal that says the same, taken in order. */
function matchKnown(known: TranscriptMessage[], keys: (string | null)[]): (TranscriptMessage | undefined)[] {
  const bySaid = new Map<string, TranscriptMessage[]>()
  for (const m of known) {
    const key = saidKey(m)
    if (key !== null) bySaid.set(key, [...(bySaid.get(key) ?? []), m])
  }
  return keys.map((key) => (key === null ? undefined : bySaid.get(key)?.shift()))
}

/** A replayed message with what only the journal knows of it: its id, time and thinking. */
function withKnown(m: TranscriptMessage, known: TranscriptMessage | undefined): TranscriptMessage {
  if (known === undefined) return m
  const thinking = m.blocks.some((b) => b.type === 'thinking') ? [] : known.blocks.filter((b) => b.type === 'thinking')
  return { ...m, uuid: known.uuid, timestampMs: known.timestampMs, blocks: [...thinking, ...m.blocks] }
}

export function createSessionJournal(deps: JournalDeps): SessionJournal {
  /** The last operation on each journal: one writer at a time, so a rewrite cannot drop an append. */
  const queues = new Map<SessionId, Promise<unknown>>()

  function inTurn<T>(id: SessionId, run: () => Promise<T>): Promise<T> {
    const next = (queues.get(id) ?? Promise.resolve()).then(run, run)
    queues.set(id, next)
    const done = (): void => { if (queues.get(id) === next) queues.delete(id) }
    void next.then(done, done)
    return next
  }

  /** The journal's file, or null. The id names a file, so one that is a path is refused. */
  function find(id: SessionId): string | null {
    if (!/^[\w-]+$/.test(id)) throw new Error('A session id cannot name a journal')
    if (!existsSync(deps.root)) return null
    for (const folder of readdirSync(deps.root)) {
      const file = join(deps.root, folder, `${id}.jsonl`)
      if (existsSync(file)) return file
    }
    return null
  }

  function require(id: SessionId): string {
    const file = find(id)
    if (file === null) throw new Error(`No journal for session ${id}`)
    return file
  }

  /** Appends the lines and the title line that ends every write. */
  async function add(id: SessionId, messages: readonly TranscriptMessage[], fallbackMs: number, title?: string): Promise<void> {
    const file = require(id)
    cutTornLine(file)
    const { cwd } = await headOf(file)
    const ending = await endingOf(file)
    let text = ''
    for (const m of messages) {
      const atMs = m.timestampMs ?? fallbackMs
      const line = messageLine(m, cwd, atMs)
      if (line === null) continue
      text += line
      ending.atMs = atMs
    }
    appendToFile(file, text + titleLine(id, cwd, { ...ending, ...(title === undefined ? {} : { title }) }))
  }

  /** Replaces the file whole, through a temporary file and a rename. */
  async function replace(id: SessionId, file: string, lines: string, ending: Ending): Promise<void> {
    const { cwd, startedAtMs } = await headOf(file)
    writePrivateText(file, titleLine(id, cwd, { title: ending.title, atMs: startedAtMs }) + lines + titleLine(id, cwd, ending))
    await deps.textReplaced(id)
  }

  async function reconcile(id: SessionId, given: readonly TranscriptMessage[], updatedAtMs: number): Promise<Reconciled> {
    const file = require(id)
    const known = await messagesIn(file)
    const replay = underKnownIds(given, known)
    const read = replay.map(asRead)
    const keys = read.map(saidKey)
    const matches = matchKnown(known, keys)
    const lost = lacks(read.filter((m) => m !== null), known)
    const had = known.filter((m) => !isPlan(m)).map(saidKey).filter((k) => k !== null)
    const has = keys.filter((k) => k !== null)
    if (!lost && had.every((k, i) => k === has[i])) {
      if (had.length === has.length) return 'same'
      let left = had.length
      const from = left === 0 ? 0 : keys.findIndex((k) => k !== null && --left === 0) + 1
      await add(id, replay.slice(from), updatedAtMs)
      return 'appended'
    }
    // Only the replay's own messages survive a rewrite.
    if (lost || known.some(isPlan)) {
      const fresh = replay.filter((_, i) => keys[i] !== null && matches[i] === undefined)
      if (fresh.length > 0) await add(id, fresh, updatedAtMs)
      return lost ? 'kept' : 'appended'
    }
    const { cwd } = await headOf(file)
    let lines = ''
    let lastMs = updatedAtMs
    replay.forEach((m, i) => {
      const merged = withKnown(m, matches[i])
      const atMs = merged.timestampMs ?? updatedAtMs
      const line = messageLine(merged, cwd, atMs)
      if (line === null) return
      lines += line
      lastMs = atMs
    })
    await replace(id, file, lines, { title: (await endingOf(file)).title, atMs: lastMs })
    return 'rewritten'
  }

  return {
    create: ({ sessionId, cwd, title, startedAtMs }: JournalHead) => inTurn(sessionId, () => {
      if (find(sessionId) === null) {
        const file = sessionFileIn(deps.root, cwd, sessionId)
        ensurePrivateDir(dirname(file))
        writePrivateText(file, titleLine(sessionId, cwd, { title, atMs: startedAtMs }))
      }
      return Promise.resolve()
    }),
    append: (id, messages) => inTurn(id, () => add(id, messages, deps.now())),
    setTitle: (id, title) => inTurn(id, () => add(id, [], deps.now(), title)),
    reconcile: (id, replay, updatedAtMs) => inTurn(id, () => reconcile(id, replay, updatedAtMs)),
    trim: (id) => inTurn(id, async () => {
      const file = find(id)
      if (file === null) return
      cutTornLine(file)
      deps.updateEngine(id, { needsLoad: true })
      await replace(id, file, '', await endingOf(file))
    }),
  }
}
