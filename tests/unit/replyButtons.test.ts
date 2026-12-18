import { describe, it, expect } from 'vitest'
import { replyChoices, mrDeskButtons } from '@shared/replyButtons'

const tick = (s: string): string => '`' + s + '`'
const sends = (t: string): string[] => replyChoices(t).map((c) => c.send)

describe('replyChoices', () => {
  it('finds a reply the message asks for', () => {
    expect(sends('To approve it, reply' + tick('approve !1922') + '.')).toEqual(['approve !1922'])
    expect(sends('Reply with ' + tick('go') + ' please')).toEqual(['go'])
    expect(sends('Reply ' + tick('approve !1968'))).toEqual(['approve !1968'])
  })
  it('keeps order and drops repeats', () => {
    expect(sends('reply ' + tick('yes') + ' or reply ' + tick('no') + '. Again: reply ' + tick('yes'))).toEqual(['yes', 'no'])
  })
  it('ignores a 61-character reply and a fenced block', () => {
    expect(sends('reply ' + tick('a'.repeat(61)))).toEqual([])
    const fence = '`'.repeat(3)
    expect(sends(fence + '\nreply ' + tick('hidden') + '\n' + fence + '\nnothing else')).toEqual([])
  })
  it('reads the screenshot: both drafts after "Say ... or", grouped by their first word', () => {
    const t = "I approved !1968 at a41356f, so it now needs only Huy's approval. Review notes 1.1 and 1.2 are still unposted. Say " + tick('draft 1.1') + ' or ' + tick('draft 1.2') + ' if you want either written up for Luke.'
    expect(replyChoices(t)).toEqual([{ send: 'draft 1.1', group: 'draft' }, { send: 'draft 1.2', group: 'draft' }])
  })
  it('groups by the nearest MR in the sentence, a list item or the heading above', () => {
    const t = 'Say one of:\n\n### !1968\n- ' + tick('draft 1.1') + ' the first\n- ' + tick('draft 1.2') + '\n### !1971\n- ' + tick('draft 3.1') + '\nOr reply ' + tick('skip !1975') + '.'
    expect(replyChoices(t)).toEqual([
      { send: 'draft 1.1', group: '!1968' }, { send: 'draft 1.2', group: '!1968' },
      { send: 'draft 3.1', group: '!1971' }, { send: 'skip !1975', group: '!1975' },
    ])
  })
  it('lists 40 draft notes across 6 MRs', () => {
    const lines = [0, 1, 2, 3, 4, 5].flatMap((mi) => [`## !${String(1901 + mi)}`, ...Array.from({ length: mi < 4 ? 7 : 6 }, (_, n) => `- ${tick(`draft ${String(mi + 1)}.${String(n + 1)}`)} note`)])
    const got = replyChoices('Say any of these:\n' + lines.join('\n'))
    expect(got).toHaveLength(40)
    expect(new Set(got.map((c) => c.group)).size).toBe(6)
    expect(got[0]).toEqual({ send: 'draft 1.1', group: '!1901' })
  })
  it('yields nothing for code that is no invitation', () => {
    expect(sends('Use ' + tick('npm test') + ' to run it')).toEqual([])
    expect(sends('See ' + tick('src/main/a.ts') + ' for it. Run ' + tick('mra draft list') + ' to see them.')).toEqual([])
    expect(sends('Files:\n- ' + tick('src/a.ts') + '\n- ' + tick('src/b.ts'))).toEqual([])
  })
  it('takes only the spans right after the invitation, not code later in its sentence', () => {
    expect(sends('Luke will reply once ' + tick('rowDataKey') + ' is renamed in the grid.')).toEqual([])
    expect(sends('Type ' + tick('yes') + ' and I will rename ' + tick('rowDataKey') + '.')).toEqual(['yes'])
    expect(sends('Reply with ' + tick('go') + ', then ' + tick('done') + '.')).toEqual(['go', 'done'])
  })
  it('reads the 1.114 screenshot: bare alternatives in brackets become their own replies', () => {
    const t = 'Reply ' + tick('approve !1961') + ', ' + tick('draft 1.1') + ' (or 1.2, 1.3), or ' + tick('review !1968') + '.'
    expect(sends(t)).toEqual(['approve !1961', 'draft 1.1', 'draft 1.2', 'draft 1.3', 'review !1968'])
    expect(sends('Say ' + tick('draft 2.1') + ' (or 2.2) to write it.')).toEqual(['draft 2.1', 'draft 2.2'])
    expect(sends('Reply ' + tick('draft 1.1') + ' (or anything else you like).')).toEqual(['draft 1.1'])
  })
  it('puts lone first words in one Replies group', () => {
    expect(replyChoices('Reply ' + tick('yes') + ' or ' + tick('no'))).toEqual([{ send: 'yes', group: 'Replies' }, { send: 'no', group: 'Replies' }])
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
