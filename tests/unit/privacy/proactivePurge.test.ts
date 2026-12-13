import { describe, expect, it } from 'vitest'
import { isPurgeRequest, purgeFor } from '@shared/domain/privacy'

describe('what withdrawing a proactive consent offers to delete', () => {
  it('Regent and learning from actions delete the proactive data', () => {
    for (const feature of ['proactiveRegent', 'learningFromActions'] as const) {
      expect(purgeFor(feature)).toMatchObject({ proactiveData: true, slackMessages: false })
    }
  })

  it('Slack consent deletes Slack messages and the last 7 days of Regent posts, nothing else', () => {
    expect(purgeFor('proactiveSlack')).toMatchObject({ slackMessages: true, slackPostsDays: 7, proactiveData: false, digests: false })
  })

  it('the guard accepts the optional post window only as a whole number of days', () => {
    const base = purgeFor('proactiveRegent')
    expect(isPurgeRequest(base)).toBe(true)
    expect(isPurgeRequest({ ...base, slackPostsDays: 7 })).toBe(true)
    expect(isPurgeRequest({ ...base, slackPostsDays: '7' })).toBe(false)
    expect(isPurgeRequest({ ...base, slackPostsDays: -1 })).toBe(false)
    expect(isPurgeRequest({ ...base, extra: true })).toBe(false)
  })
})
