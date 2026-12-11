import { describe, expect, it } from 'vitest'
import { NEW_UPDATE } from '@shared/domain/residents'
import { updateAttention } from '../../../src/main/residents/updateAttention'

describe('the attention an own turn\'s answer sets', () => {
  it('is NEW_UPDATE carrying the id of the message it wrote', () => {
    expect(updateAttention(null, 'assistant-3')).toEqual({ ...NEW_UPDATE, messageId: 'assistant-3' })
  })

  it('a second unread update counts both and keeps pointing at the oldest', () => {
    const first = updateAttention(null, 'assistant-3')
    expect(updateAttention(first, 'assistant-9')).toEqual({ count: 2, summary: '2 new updates', messageId: 'assistant-3' })
    expect(updateAttention(updateAttention(first, 'assistant-9'), 'assistant-12')).toEqual({ count: 3, summary: '3 new updates', messageId: 'assistant-3' })
  })

  it('replaces attention the resident set itself, which is about something else', () => {
    expect(updateAttention({ count: 2, summary: 'Two MRs wait' }, 'assistant-5')).toEqual({ ...NEW_UPDATE, messageId: 'assistant-5' })
  })
})
