import { open } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { MAX_LINE_BYTES, MAX_LINE_CHARS, readExact } from '../transcript/jsonlLines'

const STEP_BYTES = 1024 * 1024
const LF_BYTE = 0x0a
/** `renderLine` puts `<n>: ` before the text, and n has at least one digit. */
const LEAST_NUMBER_PREFIX = 3

export interface ByteSource {
  size: number
  /** Fills `buffer` from `position`; returns the bytes read (fewer only at the end of the file). */
  read(buffer: Buffer, position: number): Promise<number>
}

export async function withSource<T>(file: string, use: (source: ByteSource) => Promise<T>): Promise<T> {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    return await use({ size, read: (buffer, position) => readExact(handle, buffer, position) })
  } finally {
    await handle.close()
  }
}

export interface TailLine {
  /** Position among the held region's lines, empty ones included, counted from its first. */
  index: number
  text: string
}

export interface Tail {
  /** Where the held region starts; always the start of a line. */
  startOffset: number
  lines: TailLine[]
}

/**
 * Reads backwards from the end in 1 MB steps until the rendered lines held reach `maxChars`. A line
 * cut by a step's start is completed by the next step. A line over `MAX_LINE_CHARS` characters is
 * skipped; one that fills a whole step is never held, only its bytes after the last newline counted.
 */
export async function readTranscriptTail(
  source: ByteSource, maxChars: number, render: (line: string) => string | null,
): Promise<Tail> {
  const held: TailLine[] = []
  let heldChars = 0
  let end = source.size
  let carry: Buffer = Buffer.alloc(0)
  let dropping = false
  let piecesAfter = 0
  let startOffset = source.size
  while (end > 0 && heldChars < maxChars) {
    const start = Math.max(0, end - STEP_BYTES)
    const fresh = Buffer.alloc(end - start)
    const got = await source.read(fresh, start)
    const buf = Buffer.concat([fresh.subarray(0, got), carry])
    let from = 0
    // While dropping, this step's last piece is the start of the dropped line.
    const lastIsDropped = dropping
    if (start > 0) {
      const first = buf.indexOf(LF_BYTE)
      if (first === -1) {
        dropping = dropping || buf.length > MAX_LINE_BYTES
        carry = dropping ? Buffer.alloc(0) : buf
        end = start
        continue
      }
      from = first + 1
      carry = buf.subarray(0, first)
    } else {
      carry = Buffer.alloc(0)
    }
    dropping = false
    startOffset = start + from
    const pieces: Buffer[] = []
    for (let lo = from; ; ) {
      const nl = buf.indexOf(LF_BYTE, lo)
      pieces.push(buf.subarray(lo, nl === -1 ? buf.length : nl))
      if (nl === -1) break
      lo = nl + 1
    }
    if (end === source.size && pieces.at(-1)?.length === 0) pieces.pop()
    pieces.reverse()
    for (const [k, piece] of pieces.entries()) {
      const at = piecesAfter
      piecesAfter += 1
      if ((k === 0 && lastIsDropped) || piece.length > MAX_LINE_BYTES) continue
      const line = piece.toString('utf8').replace(/\r$/, '')
      if (line.length > MAX_LINE_CHARS) continue
      const text = render(line)
      if (text === null) continue
      held.push({ index: at, text })
      heldChars += text.length + LEAST_NUMBER_PREFIX + 1
    }
    end = start
  }
  const lines = held.map((l) => ({ index: piecesAfter - 1 - l.index, text: l.text })).reverse()
  return { startOffset: end === 0 && heldChars < maxChars ? 0 : startOffset, lines }
}

/** How many newlines lie in `[0, end)`, read in steps and never held. */
export async function countNewlines(source: ByteSource, end: number): Promise<number> {
  const buffer = Buffer.alloc(STEP_BYTES)
  let count = 0
  for (let at = 0; at < end; at += buffer.length) {
    const want = Math.min(buffer.length, end - at)
    const got = await source.read(buffer.subarray(0, want), at)
    if (got === 0) break
    for (let from = buffer.indexOf(LF_BYTE); from !== -1 && from < got; from = buffer.indexOf(LF_BYTE, from + 1)) count++
  }
  return count
}

/** Every line of the file in order, numbered from 1 as a reader of the file counts them. Return true to stop. */
export async function forwardLines(file: string, visit: (n: number, line: string) => boolean | void): Promise<void> {
  const reader = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
  try {
    let n = 0
    for await (const line of reader) {
      n += 1
      if (visit(n, line) === true) break
    }
  } finally {
    reader.close()
  }
}

interface Candidate<T> {
  i: number
  score: number
  window: Map<number, T>
}

/**
 * Keeps the `best` highest-scoring lines of a forward pass (a tie goes to the later line) with
 * `context` lines either side, so memory stays at a few windows however long the pass is.
 */
export class BestWindows<T> {
  private readonly before: { i: number; item: T }[] = []
  private readonly kept: Candidate<T>[] = []
  private index = 0

  constructor(private readonly best: number, private readonly context: number) {}

  add(item: T, score: number): void {
    const i = this.index
    this.index += 1
    for (const c of this.kept) if (i <= c.i + this.context) c.window.set(i, item)
    if (score > 0) {
      const worst = this.worst()
      if (this.kept.length < this.best || (worst !== undefined && score >= worst.score)) {
        if (this.kept.length >= this.best && worst !== undefined) this.kept.splice(this.kept.indexOf(worst), 1)
        const window = new Map<number, T>(this.before.map((b) => [b.i, b.item]))
        window.set(i, item)
        this.kept.push({ i, score, window })
      }
    }
    this.before.push({ i, item })
    if (this.before.length > this.context) this.before.shift()
  }

  /** The kept windows merged, in file order; empty when nothing scored. */
  result(): T[] {
    const merged = new Map<number, T>()
    for (const c of this.kept) for (const [i, t] of c.window) merged.set(i, t)
    return [...merged].sort((a, b) => a[0] - b[0]).map(([, t]) => t)
  }

  private worst(): Candidate<T> | undefined {
    return this.kept.reduce<Candidate<T> | undefined>(
      (w, c) => (w === undefined || c.score < w.score || (c.score === w.score && c.i < w.i) ? c : w), undefined,
    )
  }
}
