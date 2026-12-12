import { describe, expect, it } from 'vitest'
import { LineBuffer, MAX_STREAM_LINE_CHARS } from '../../src/main/chat/chatSession'

describe('LineBuffer', () => {
  it('scans each delivered character once, however many chunks one line takes', () => {
    const buffer = new LineBuffer()
    const chunk = 'x'.repeat(64 * 1024)
    const chunks = 256 // a 16 MB line
    for (let i = 0; i < chunks; i++) expect(buffer.push(chunk)).toEqual([])
    const lines = buffer.push('tail\n')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toHaveLength(chunk.length * chunks + 4)
    expect(buffer.scanned).toBeLessThanOrEqual(chunk.length * chunks + 5)
  })

  it('splits several lines and keeps the partial one for the next chunk', () => {
    const buffer = new LineBuffer()
    expect(buffer.push('a\nb\nc')).toEqual(['a', 'b'])
    expect(buffer.push('d\n')).toEqual(['cd'])
  })

  it('drops a line over the cap and reports its length only', () => {
    const dropped: number[] = []
    const buffer = new LineBuffer((length) => dropped.push(length))
    buffer.push('y'.repeat(MAX_STREAM_LINE_CHARS))
    expect(buffer.push('zz\nok\n')).toEqual(['ok'])
    expect(dropped).toEqual([MAX_STREAM_LINE_CHARS + 2])
  })
})
