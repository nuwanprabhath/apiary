import { describe, expect, it } from 'vitest'
import type { ResidentMessage } from '@shared/domain/residents'
import { upsertMessage } from '../../src/renderer/state/residentChat'

const msg = (id: string, role: ResidentMessage['role'], text: string, streaming = false): ResidentMessage => ({ id, role, text, at: 1, streaming })

describe('upsertMessage', () => {
  it('a message sent while an answer streamed stays above it, through every update of the answer', () => {
    const u1 = msg('u1', 'user', 'Run one MR desk cycle.')
    const u2 = msg('u2', 'user', 're "Tom asked…')
    let history = [u1]
    history = upsertMessage(history, msg('a1', 'assistant', 'Tom retargeted', true))
    history = upsertMessage(history, u2)
    expect(history.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
    history = upsertMessage(history, msg('a1', 'assistant', 'Tom retargeted … longer', true))
    expect(history.map((m) => m.id)).toEqual(['u1', 'u2', 'a1'])
    history = upsertMessage(history, msg('a1', 'assistant', 'Tom retargeted … longer', false))
    expect(history.map((m) => m.id)).toEqual(['u1', 'u2', 'a1'])
    expect(history[2]?.streaming).toBe(false)
  })

  it('an edit to a finished message stays in place, and a new message appends', () => {
    const history = [msg('n', 'user', 'note'), msg('a', 'assistant', 'done'), msg('u', 'user', 'next')]
    expect(upsertMessage(history, msg('n', 'user', 'edited')).map((m) => m.text)).toEqual(['edited', 'done', 'next'])
    expect(upsertMessage(history, msg('z', 'user', 'new')).map((m) => m.id)).toEqual(['n', 'a', 'u', 'z'])
  })
})
