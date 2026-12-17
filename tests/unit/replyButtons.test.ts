import { describe, it, expect } from 'vitest'
import { replySuggestions, mrDeskButtons } from '@shared/replyButtons'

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

describe('mrDeskButtons', () => {
  const real = "MR desk 17:53: no changes (27 watched).\nStill waiting on you: 1. [!1968](https://gitlab.example/g/p/-/merge_requests/1968) okay to approve since 17:26. That's 0 review blockers, 0 of your threads open and 0 of others' threads open. Review notes 1.1 and 1.2 aren't posted."
  it('offers Approve and Publish notes for the 17:53 update', () => {
    expect(mrDeskButtons(real)).toEqual([
      { label: 'Approve !1968', send: 'approve !1968' },
      { label: 'Publish notes !1968', send: 'publish !1968' },
    ])
  })
  it('offers one Approve per MR in a list, deduplicated', () => {
    const t = 'Still waiting on you:\n\n3. [!1](u) okay to approve since 12:11\n4. [!2](u) okay to approve since 12:12\n5. [!1](u) okay to approve'
    expect(mrDeskButtons(t).map((b) => b.send)).toEqual(['approve !1', 'approve !2'])
  })
  it('reads "Ready to approve" under an MR header', () => {
    expect(mrDeskButtons('1. [!77](u) fix: x\nReady to approve, no blockers.\nWhat it does: y').map((b) => b.send)).toEqual(['approve !77'])
    expect(mrDeskButtons('Ready to approve: !5, !6').map((b) => b.send)).toEqual(['approve !5', 'approve !6'])
  })
  it('offers nothing for not ready, blocked, CI or a mention', () => {
    expect(mrDeskButtons('1. [!9](u) x\nNot ready to approve: pipeline failed.')).toEqual([])
    expect(mrDeskButtons('[!9](u) is not okay to approve yet')).toEqual([])
    expect(mrDeskButtons('[!9](u) blocked, waiting on CI')).toEqual([])
    expect(mrDeskButtons('I looked at !9 and !10 today.')).toEqual([])
  })
})
