import { describe, it, expect } from 'vitest'
import { replySuggestions } from '@shared/replyButtons'

const tick = (s: string): string => '`' + s + '`'

describe('replySuggestions', () => {
  it('finds a reply the message asks for', () => {
    expect(replySuggestions('To approve it, reply' + tick('approve !1922') + '.')).toEqual(['approve !1922'])
    expect(replySuggestions('Reply' + tick('login') + 'in this thread')).toEqual(['login'])
    expect(replySuggestions('Reply with ' + tick('go') + ' please')).toEqual(['go'])
  })
  it('keeps order and drops repeats', () => {
    expect(replySuggestions('reply ' + tick('yes') + ' or reply ' + tick('no') + '. Again: reply ' + tick('yes'))).toEqual(['yes', 'no'])
  })
  it('ignores a 61-character reply', () => {
    expect(replySuggestions('reply ' + tick('a'.repeat(61)))).toEqual([])
    expect(replySuggestions('reply ' + tick('a'.repeat(60)))).toEqual(['a'.repeat(60)])
  })
  it('ignores a fenced code block', () => {
    const fence = '`'.repeat(3)
    expect(replySuggestions(fence + '\nreply ' + tick('hidden') + '\n' + fence + '\nnothing else')).toEqual([])
  })
  it('returns nothing when no reply is asked for', () => {
    expect(replySuggestions('Use ' + tick('npm test') + ' to run it')).toEqual([])
  })
})
