import { describe, expect, it } from 'vitest'
import type { SessionHit, SessionHitReason } from '@shared/domain/residents'
import { asSessionId } from '@shared/domain/ids'
import { instantHits, instantMatchPolicy } from '../../../src/main/residents/instantMatches'

const hit = (title: string, reason: SessionHitReason): SessionHit => ({
  sessionId: asSessionId(title), title, folder: 'app', branch: null, lastActive: 0, reason, topic: null, snippet: null,
})
const HITS = [hit('MR 1175 review', 'ref'), hit('Design the API interface', 'topic'), hit('API notes', 'title'), hit('Logging', 'text')]
const shown = (text: string): string[] => instantHits(instantMatchPolicy(text), HITS).map((h) => h.title)

describe('instantMatchPolicy', () => {
  it('a question or an instruction gets no matches', () => {
    expect(instantMatchPolicy('Can you check it now? I think you have access')).toEqual({ kind: 'none' })
    expect(instantMatchPolicy('Are you watching things in the background?')).toEqual({ kind: 'none' })
    expect(shown('Can you check it now? I think you have access')).toEqual([])
  })

  it('a ref gets only the ref hits', () => {
    expect(instantMatchPolicy('Open the session for !1175').kind).toBe('refs')
    expect(shown('Open the session for !1175')).toEqual(['MR 1175 review'])
    expect(shown('what happened in https://gitlab.com/g/p/-/merge_requests/1175')).toEqual(['MR 1175 review'])
    expect(instantMatchPolicy('where is ABC-123 at').kind).toBe('refs')
  })

  it('a lookup gets the top three, with a title hit only when it has every word asked for', () => {
    expect(instantMatchPolicy('bring up the session where we designed the API interface').kind).toBe('lookup')
    expect(shown('bring up the session where we designed the API interface')).toEqual(['MR 1175 review', 'Design the API interface', 'Logging'])
    expect(shown('find the session API notes')).toEqual(['MR 1175 review', 'Design the API interface', 'API notes'])
  })

  it('only a short message that opens by asking for a session is a lookup', () => {
    const long = 'There were two failures in the nightly of paratoo. And prossible bugs. You could have investigated these and let me know via slack as proactivity that is built on to you. Would it be possible to do this by yourself next time? Have a look at both nightlies in the morning like 7AM work days. Only let me know via slack potential bugs via slack. You could use release page to find these issues and dispach agens with actual code access and pull artifacts to get to the bottom of these issues rather than just looking into code side.'
    expect(instantMatchPolicy(long)).toEqual({ kind: 'none' })
    for (const t of ['Open the session for the API design', 'Where did we discuss the API interface design?', 'find the session about auth',
      'which session had the flaky test', 'bring up the pets work']) expect(instantMatchPolicy(t).kind).toBe('lookup')
    expect(instantMatchPolicy('Open the session for !1175').kind).toBe('refs')
    expect(instantMatchPolicy(`${long} !1175`).kind).toBe('refs')
    expect(instantMatchPolicy('Can you find out why the build failed and fix it?')).toEqual({ kind: 'none' })
    expect(instantMatchPolicy('open the session where we talked about one two three four five six seven eight')).toEqual({ kind: 'none' })
  })

  it('knows each lookup phrase', () => {
    const phrases = [
      'open auth', 'can you open auth', 'find the session auth', 'bring up auth', 'show me auth', 'pull up auth',
      'which session had auth', 'where did we do auth', 'where was auth', 'the session about auth', 'look for auth',
    ]
    for (const text of phrases) {
      expect(instantMatchPolicy(text).kind).toBe('lookup')
    }
  })

  it('the popup examples get the policy they advertise', () => {
    expect(instantMatchPolicy('Open the session for !1175').kind).toBe('refs')
    expect(instantMatchPolicy('Where did we discuss the API interface design?').kind).toBe('lookup')
    expect(instantMatchPolicy('What auth did we design between core and wildobs?')).toEqual({ kind: 'none' })
  })
})
