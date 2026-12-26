import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteOnceAnswered } from '../../../src/main/app/continuityContainer'
import { PromptRefusedError } from '../../../src/main/terminals/openQuestion'

const MINUTE = 60_000
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the resume note over an open question', () => {
  it('goes once, after the question is answered, and holds up nobody meanwhile', async () => {
    let open = true
    const typed: string[] = []
    await noteOnceAnswered(async () => {
      if (open) throw new PromptRefusedError('waiting', false)
      typed.push('note')
    })
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(typed).toEqual([])
    open = false
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(typed).toEqual(['note'])
  })

  it('gives up after half an hour', async () => {
    const send = vi.fn(() => Promise.reject(new PromptRefusedError('waiting', false)))
    await noteOnceAnswered(send)
    await vi.advanceTimersByTimeAsync(31 * MINUTE)
    const tries = send.mock.calls.length
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(send).toHaveBeenCalledTimes(tries)
  })

  it('is not typed twice, and another failure is reported at once', async () => {
    for (const error of [new PromptRefusedError('half typed', true), new Error('not running')]) {
      const send = vi.fn(() => Promise.reject(error))
      await expect(noteOnceAnswered(send)).rejects.toBe(error)
      await vi.advanceTimersByTimeAsync(60 * MINUTE)
      expect(send).toHaveBeenCalledTimes(1)
    }
  })
})
