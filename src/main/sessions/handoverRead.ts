/**
 * What a transcript says each side said, read in chunks from whichever end is wanted, so a large
 * file is never held whole. Tool calls, tool output, thinking and what Claude Code adds itself are
 * left out.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { INTERRUPTED } from '@shared/chatTimeline'
import { decodeEntry } from '../transcript/claudeEntry'
import { MAX_LINE_BYTES } from '../transcript/jsonlLines'
import { entryMessage } from '../transcript/transcriptReader'

export interface Said {
  role: 'user' | 'assistant'
  text: string
}

const HANDOVER_STEP = 256 * 1024
/** How far back from its end a file is read: a longer one would hold up the main process. */
const SAID_BYTES = 64 * 1024 * 1024
/** How far into a file the first request is looked for. */
const HEAD_BYTES = 4 * 1024 * 1024
const SAID_BREAK = 0x0a
/** What Claude Code writes as the person's words and is not. */
const NOT_SAID = /^<(local-command|command-|system-reminder|task-notification|bash-)/

/** One line as something a side said; null for everything else. */
function saidOf(bytes: Buffer): Said | null {
  // Cheap refusals first: tool output is most of a long transcript.
  if (bytes.length === 0 || bytes.includes('"type":"tool_result"') || bytes.includes('"model":"<synthetic>"')) return null
  if (!bytes.includes('"text"') && !bytes.includes('"content":"')) return null
  const entry = decodeEntry(bytes.toString('utf8'))
  if (entry === null || (entry.type !== 'user' && entry.type !== 'assistant') || entry.isSidechain) return null
  if (entry.type === 'user' && entry.isMeta) return null
  const message = entryMessage(entry)
  if (message === null || (message.role !== 'user' && message.role !== 'assistant')) return null
  const text = message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
  if (text === '' || (message.role === 'user' && (NOT_SAID.test(text) || INTERRUPTED.test(text)))) return null
  return { role: message.role, text }
}

/** Runs `read` on the open file; `fallback` when it cannot be opened. */
function withFile<T>(file: string, fallback: T, read: (fd: number, size: number) => T): T {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return fallback
  }
  try {
    return read(fd, fstatSync(fd).size)
  } finally {
    closeSync(fd)
  }
}

function chunkAt(fd: number, start: number, length: number): Buffer {
  const chunk = Buffer.allocUnsafe(length)
  return chunk.subarray(0, readSync(fd, chunk, 0, length, start))
}

/** Each thing said, newest first, until `visit` answers false; whether the start of the file was reached. */
export function forEachSaidFromEnd(file: string, visit: (said: Said) => boolean): boolean {
  return withFile(file, true, (fd, size) => {
    const floor = Math.max(0, size - SAID_BYTES)
    // The pieces of the line whose start has not been read, last piece first.
    let pieces: Buffer[] = []
    let held = 0
    const take = (head: Buffer): boolean => {
      const fits = held + head.length <= MAX_LINE_BYTES
      const said = fits ? saidOf(pieces.length === 0 ? head : Buffer.concat([head, ...pieces.reverse()])) : null
      pieces = []
      held = 0
      return said === null || visit(said)
    }
    for (let end = size; end > floor;) {
      const start = Math.max(floor, end - HANDOVER_STEP)
      const chunk = chunkAt(fd, start, end - start)
      end = start
      let lineEnd = chunk.length
      for (let at = chunk.lastIndexOf(SAID_BREAK); at !== -1; at = at === 0 ? -1 : chunk.lastIndexOf(SAID_BREAK, at - 1)) {
        if (!take(chunk.subarray(at + 1, lineEnd))) return false
        lineEnd = at
      }
      held += lineEnd
      // A line past the limit is only counted: it is skipped whole.
      if (held <= MAX_LINE_BYTES) pieces.push(chunk.subarray(0, lineEnd))
      else pieces = []
    }
    return floor === 0 && take(Buffer.alloc(0))
  })
}

/** The first thing the person asked, when it is near the start of the file. */
export function firstRequest(file: string): string | null {
  return withFile<string | null>(file, null, (fd, size) => {
    let rest: Buffer = Buffer.alloc(0)
    const limit = Math.min(size, HEAD_BYTES)
    for (let start = 0; start < limit; start += HANDOVER_STEP) {
      let data = Buffer.concat([rest, chunkAt(fd, start, Math.min(HANDOVER_STEP, limit - start))])
      for (let at = data.indexOf(SAID_BREAK); at !== -1; at = data.indexOf(SAID_BREAK)) {
        const said = saidOf(data.subarray(0, at))
        if (said?.role === 'user') return said.text
        data = data.subarray(at + 1)
      }
      rest = data
    }
    const last = saidOf(rest)
    return last?.role === 'user' ? last.text : null
  })
}
