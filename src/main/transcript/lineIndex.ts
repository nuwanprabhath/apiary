import { createReadStream } from 'node:fs'
import { MAX_LINE_CHARS } from './jsonlLines'

/** Whether a raw line is a message someone wrote — by substring, without parsing. A message sent
 *  mid-turn counts (it is recorded as a `queued_command` attachment); turn ends and recaps, which
 *  `toMessage` also returns, do not: this is the count the session list shows. */
function countsAsMessage(line: string): boolean {
  return line.includes('"type":"user"') || line.includes('"type":"assistant"') || line.includes('"queued_command"')
}

/**
 * Records the byte offset of every non-empty line from `startByte` up to `endByte`, and counts message
 * lines by substring test. No JSON parsing, so this stays cheap on multi-megabyte files.
 */
export async function scanFrom(
  filePath: string,
  startByte: number,
  /** Where to stop. A line written past it while this reads is the next scan's, or it is counted twice. */
  endByte: number,
): Promise<{ offsets: number[]; messageCount: number; endsWithNewline: boolean }> {
  const offsets: number[] = []
  let messageCount = 0
  if (endByte <= startByte) return { offsets, messageCount, endsWithNewline: true }
  let position = startByte
  let lineStart = startByte
  let pending = ''
  // True byte length of the current unterminated line: `pending` stops growing at `MAX_LINE_CHARS`,
  // but later lines' offsets must stay exact.
  let pendingBytes = 0
  let endsWithNewline = true

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath, { encoding: 'utf8', start: startByte, end: endByte - 1 })
    stream.on('data', (chunk: string | Buffer) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      let from = 0
      for (;;) {
        const nl = text.indexOf('\n', from)
        const segment = text.slice(from, nl === -1 ? undefined : nl)
        pendingBytes += Buffer.byteLength(segment, 'utf8')
        if (pending.length < MAX_LINE_CHARS) pending += segment.slice(0, MAX_LINE_CHARS - pending.length)
        if (nl === -1) break

        const line = pending
        pending = ''
        if (line.length > 0) {
          offsets.push(lineStart)
          if (countsAsMessage(line)) messageCount++
        }
        position = lineStart + pendingBytes + 1
        lineStart = position
        pendingBytes = 0
        from = nl + 1
      }
      position = lineStart + pendingBytes
    })
    stream.on('end', () => {
      if (pending.length > 0) {
        offsets.push(lineStart)
        if (countsAsMessage(pending)) messageCount++
        endsWithNewline = false
      }
      resolve()
    })
    stream.on('error', reject)
  })

  return { offsets, messageCount, endsWithNewline }
}
