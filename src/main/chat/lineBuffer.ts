/** A line longer than this (in characters) is dropped: no stream-json event is that large. */
export const MAX_STREAM_LINE_CHARS = 64 * 1024 * 1024

/**
 * Splits a stream into lines in time linear in its length: the unterminated tail is kept as parts,
 * and only each new chunk is searched for a newline.
 */
export class LineBuffer {
  /** Characters searched for a newline so far. */
  scanned = 0
  private parts: string[] = []
  private length = 0
  private discarding = false

  constructor(private readonly onDropped: (length: number) => void = () => {}) {}

  push(chunk: string): string[] {
    const lines: string[] = []
    let start = 0
    for (;;) {
      const newline = chunk.indexOf('\n', start)
      this.scanned += (newline < 0 ? chunk.length : newline) - start
      if (newline < 0) break
      const piece = chunk.slice(start, newline)
      const total = this.length + piece.length
      if (this.discarding || total > MAX_STREAM_LINE_CHARS) {
        this.onDropped(total)
      } else {
        this.parts.push(piece)
        lines.push(this.parts.length === 1 ? piece : this.parts.join(''))
      }
      this.parts = []
      this.length = 0
      this.discarding = false
      start = newline + 1
    }
    const rest = start === 0 ? chunk : chunk.slice(start)
    if (rest === '') return lines
    this.length += rest.length
    if (this.discarding) return lines
    if (this.length > MAX_STREAM_LINE_CHARS) {
      this.parts = []
      this.discarding = true
    } else this.parts.push(rest)
    return lines
  }
}
